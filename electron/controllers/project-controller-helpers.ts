import { app } from 'electron'
import { readJsonFile, writeJsonFile, RECENT_PROJECTS_PATH } from '../utils/config-utils'
import {
  ProjectData,
  type ProjectSessionContext,
} from '../../src/shared/ipc-channels'
import { sameProjectPathKey } from '../../src/shared/project-session-context'
import {
  closeProjectDatabase,
  getCurrentProjectPath,
  getProjectDb,
  initProjectDatabase,
} from '../database'
import {
  type ProjectCoreData,
} from '../repositories/project-core-repository'
import { projectAccess, ProjectSessionStaleError, type ProjectSessionLease } from '../services/project-access'
import { mainText } from '../i18n'
import { isRegisteredErrorCode } from '../../src/i18n/app-errors'
import { FinalizationRepository } from '../repositories/finalization-repository'
import type { FinalizationRepairOnOpen } from '../../src/shared/finalization-repair'
import { REPLACED_FINAL_CLEANUP_STEP_LABELS } from '../../src/shared/finalization-step-error'

export function repairDuplicateFinalizationsOnOpen(): FinalizationRepairOnOpen {
  try {
    return {
      status: 'checked',
      ...FinalizationRepository.repairDuplicateFinalizations({
        remove_replaced_knowledge: text(...REPLACED_FINAL_CLEANUP_STEP_LABELS.remove_replaced_knowledge),
        remove_replaced_manuscripts: text(...REPLACED_FINAL_CLEANUP_STEP_LABELS.remove_replaced_manuscripts),
      }),
    }
  } catch (error) {
    console.error('[Project] 遗留重复定稿修复失败:', error)
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}

/** 按作者保存的界面语言选文案；没保存过时按系统语言，与渲染层一致。 */
export function text(zhCNText: string, enUSText: string): string {
  return mainText(app.getLocale(), zhCNText, enUSText)
}

/** 新建失败交给界面的码：登记过的码原样交出，其余系统报错按作者能做的事归成两类，原文只进日志。 */
export function projectCreateFailure(error: unknown): string {
  if (isRegisteredErrorCode(error)) return String(error)
  console.error('[Project] 新建失败:', error)
  const code = systemCode(error)
  return code === 'EPERM' || code === 'EACCES' ? 'PROJECT_CREATE_ACCESS_DENIED' : 'PROJECT_CREATE_FAILED'
}

/**
 * 打开项目时被拒的原因都是错误码，渲染层按 app-errors.ts 登记的文案解释。
 * 旧版项目与「选了上级目录」两种还带 errorCode：渲染层据此分流到导入旧项目，或提示改选项目根。
 */
export function projectRootSelectionFailure(error: unknown) {
  if (error instanceof Error && error.message === 'PROJECT_LEGACY_IMPORT_REQUIRED') {
    return { errorCode: 'PROJECT_LEGACY_IMPORT_REQUIRED' as const, error: error.message }
  }
  if (
    typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 'PROJECT_ROOT_REQUIRED'
  ) {
    return { errorCode: 'PROJECT_ROOT_REQUIRED' as const, error: 'PROJECT_ROOT_REQUIRED' }
  }
  return null
}

/**
 * SQLite 3.53 的 Windows 实现截断不了别的进程还映射着的 project.db-shm，报 SQLITE_IOERR_TRUNCATE。
 * 强杀书童后旧进程先放开锁、过一会儿才拆映射，这段空档里打开就会撞上；失败的那次不改作品文件。
 */
export const FILES_BUSY_RETRY_MS = 3_000

/** SQLite 的扩展码或 Node 文件系统的 errno 码（worker 里抛的也带回来了）。 */
export function systemCode(error: unknown): string | undefined {
  const code = error instanceof Error ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : undefined
}

export const DELETE_FAILURE_CODES: Readonly<Record<string, string>> = {
  EBUSY: 'PROJECT_DELETE_FILES_BUSY',
  EPERM: 'PROJECT_DELETE_ACCESS_DENIED',
  EACCES: 'PROJECT_DELETE_ACCESS_DENIED',
}

export const filesStillMapped = (error: unknown) => systemCode(error) === 'SQLITE_IOERR_TRUNCATE'

/** 按前缀从上往下认，TRUNCATE 要排在别的 IOERR 前面。 */
const PROJECT_FILE_FAILURES = [
  ['SQLITE_IOERR_TRUNCATE', 'PROJECT_OPEN_FILES_BUSY'],
  ['SQLITE_IOERR', 'PROJECT_OPEN_IO_FAILED'],
  ['SQLITE_READONLY', 'PROJECT_OPEN_FILES_LOCKED'],
  ['SQLITE_CORRUPT', 'PROJECT_OPEN_DAMAGED'],
  ['SQLITE_NOTADB', 'PROJECT_OPEN_DAMAGED'],
  ['EBUSY', 'PROJECT_OPEN_FILES_LOCKED'],
  ['EPERM', 'PROJECT_OPEN_ACCESS_DENIED'],
  ['EACCES', 'PROJECT_OPEN_ACCESS_DENIED'],
] as const

export function projectFilesFailure(error: unknown) {
  const code = systemCode(error)
  const errorCode = code && PROJECT_FILE_FAILURES.find(([prefix]) => code.startsWith(prefix))?.[1]
  return errorCode ? { errorCode, error: errorCode } : null
}

export interface RecentProject {
  name: string
  path: string
  updatedAt: string
  projectId?: string
}

export interface ProjectDatabaseState {
  databaseRestored: boolean
  dbReady: boolean
  activeProjectPath: string | null
}

/**
 * A rollback boundary may only use authority observed and validated by the
 * main process before this create/open operation changes the database. The
 * renderer's remembered path is response metadata, never restoration input.
 */
export interface TrustedProjectRollbackSnapshot {
  session: ProjectSessionLease
  rootPath: string
  databaseRoot: string
}

export type ProjectRollbackBoundary =
  | { kind: 'trusted'; snapshot: TrustedProjectRollbackSnapshot }
  | { kind: 'neutral' }
  | { kind: 'untrusted' }

export function sameProjectPath(left: string | null, right: string | null): boolean {
  if (left === null || right === null) return left === right
  return projectAccess.sameCanonicalProjectRoot(left, right)
}

// 最近项目是导航元数据，删除后目录可能已经不存在，不能只依赖 realpath。
// 用主进程 canonical root 优先，失败时退回与渲染端一致的 Windows 词法路径键。
export function sameRecentProjectPath(left: string, right: string): boolean {
  return sameProjectPath(left, right) || sameProjectPathKey(left, right)
}

export function creativeStrategyCoreUpdate(
  novelConfig: ProjectData['novelConfig'],
): Pick<Partial<ProjectCoreData>, 'creativeStrategy'> {
  return novelConfig.creativeStrategy
    ? { creativeStrategy: novelConfig.creativeStrategy }
    : {}
}

export function narrativeThreadSettingsCoreUpdate(
  novelConfig: ProjectData['novelConfig'],
): Pick<Partial<ProjectCoreData>, 'narrativeThreadDormantChapterThreshold'> {
  return novelConfig.narrativeThreadDormantChapterThreshold === undefined
    ? {}
    : { narrativeThreadDormantChapterThreshold: novelConfig.narrativeThreadDormantChapterThreshold }
}

/** 项目配置读写必须显式携带当前会话租约，路径本身不是授权。 */
export function assertRequiredProjectSession(
  projectId: string,
  data: Partial<ProjectData>,
  currentProjectPath: string | null,
  context: ProjectSessionContext | undefined,
): void {
  if (!context) {
    throw new Error('PROJECT_SESSION_REQUIRED')
  }
  if (
    !projectId
    || context.projectId !== projectId
    || (data.id && data.id !== projectId)
    || (data.sessionLease !== undefined && data.sessionLease !== context.leaseId)
  ) {
    throw new Error('PROJECT_SESSION_IDENTITY_MISMATCH')
  }
  const active = projectAccess.assertCurrentProjectContext(context, currentProjectPath)
  if (
    !sameProjectPath(active.rootPath, currentProjectPath)
    || (data.path !== undefined && !sameProjectPath(active.rootPath, data.path))
  ) {
    throw new ProjectSessionStaleError('PROJECT_SESSION_ROOT_MISMATCH')
  }
}

export function databaseStateFor(expectedProjectPath: string | null): ProjectDatabaseState {
  const activeProjectPath = getCurrentProjectPath()
  const dbReady = getProjectDb() !== null
    && sameProjectPath(activeProjectPath, expectedProjectPath)
  return {
    databaseRestored: dbReady,
    dbReady,
    activeProjectPath,
  }
}

export function failedDatabaseState(): ProjectDatabaseState {
  // 回滚快照缺失、过期或恢复失败时，不能留下指向半切换项目的数据库或租约。
  // close 先于 invalidate，避免后续 IPC 将旧租约误认为仍可写。
  try {
    closeProjectDatabase()
  } catch (closeError) {
    console.error('[Project] 关闭不可信项目数据库失败:', closeError)
  } finally {
    projectAccess.invalidateCurrentSession()
  }
  return {
    databaseRestored: false,
    dbReady: false,
    activeProjectPath: getCurrentProjectPath(),
  }
}

export function neutralDatabaseState(): ProjectDatabaseState {
  const activeProjectPath = getCurrentProjectPath()
  const neutral = activeProjectPath === null
    && getProjectDb() === null
    && projectAccess.captureCurrentSession() === null
  return {
    databaseRestored: neutral,
    dbReady: neutral,
    activeProjectPath,
  }
}

export function requireReadyDatabase(
  databaseState: ProjectDatabaseState,
  code: 'PROJECT_ROLLBACK_DATABASE_UNAVAILABLE' | 'PROJECT_OPEN_DATABASE_UNAVAILABLE',
): ProjectDatabaseState {
  if (!databaseState.databaseRestored || !databaseState.dbReady) {
    throw new Error(code)
  }
  return databaseState
}

export function captureProjectRollbackBoundary(): ProjectRollbackBoundary {
  const databaseRoot = getCurrentProjectPath()
  const database = getProjectDb()
  const capturedSession = projectAccess.captureCurrentSession()
  if (!databaseRoot && !database && !capturedSession) return { kind: 'neutral' }
  if (!databaseRoot || !database || !capturedSession) return { kind: 'untrusted' }

  try {
    const activeSession = projectAccess.assertCurrentSession(capturedSession)
    if (
      !sameProjectPath(activeSession.rootPath, capturedSession.rootPath)
      || !sameProjectPath(activeSession.rootPath, databaseRoot)
    ) {
      return { kind: 'untrusted' }
    }

    return {
      kind: 'trusted',
      snapshot: Object.freeze({
        session: Object.freeze({ ...activeSession }),
        rootPath: activeSession.rootPath,
        databaseRoot,
      }),
    }
  } catch {
    return { kind: 'untrusted' }
  }
}

function restoreTrustedProjectDatabase(
  snapshot: TrustedProjectRollbackSnapshot,
): ProjectDatabaseState {
  // A matching path is not enough: reopening it creates a fresh lease. Check
  // the frozen lease before any filesystem/database side effect.
  const activeSession = projectAccess.assertCurrentSession(snapshot.session)
  if (
    !sameProjectPath(activeSession.rootPath, snapshot.rootPath)
    || !sameProjectPath(snapshot.databaseRoot, snapshot.rootPath)
  ) {
    throw new Error('PROJECT_ROLLBACK_SNAPSHOT_STALE')
  }

  initProjectDatabase(snapshot.rootPath)
  const restoredSession = projectAccess.assertCurrentProjectContext({
    projectId: snapshot.session.projectId,
    leaseId: snapshot.session.leaseId,
    projectPath: snapshot.rootPath,
  }, getCurrentProjectPath())
  if (!sameProjectPath(restoredSession.rootPath, snapshot.rootPath)) {
    throw new Error('PROJECT_ROLLBACK_ROOT_MISMATCH')
  }
  return databaseStateFor(snapshot.rootPath)
}

export function databaseStateForRollbackBoundary(
  boundary: ProjectRollbackBoundary,
): ProjectDatabaseState {
  if (boundary.kind === 'trusted') return databaseStateFor(boundary.snapshot.rootPath)
  if (boundary.kind === 'neutral') return neutralDatabaseState()
  return failedDatabaseState()
}

export function restoreProjectRollbackBoundary(
  boundary: ProjectRollbackBoundary,
): ProjectDatabaseState {
  if (boundary.kind === 'trusted') {
    return restoreTrustedProjectDatabase(boundary.snapshot)
  }
  if (boundary.kind === 'untrusted') {
    throw new Error('PROJECT_ROLLBACK_UNTRUSTED')
  }

  // 首次启动没有旧项目可恢复。创建只负责落盘，因此显式关闭刚创建的
  // 数据库并清空租约，保持 renderer 随后调用 project:open 前的中立态。
  closeProjectDatabase()
  projectAccess.invalidateCurrentSession()
  const databaseState = neutralDatabaseState()
  if (!databaseState.databaseRestored || !databaseState.dbReady) {
    throw new Error('PROJECT_ROLLBACK_NEUTRAL_FAILED')
  }
  return databaseState
}

export function loadRecentProjects(): RecentProject[] {
  return readJsonFile<RecentProject[]>(RECENT_PROJECTS_PATH, [])
}

/** 最近项目导航元数据的唯一写入口。 */
export function registerRecentProject(project: RecentProject): void {
  const list = loadRecentProjects()
  const filtered = list.filter((p) => !sameRecentProjectPath(p.path, project.path))
  filtered.unshift(project)
  const trimmed = filtered.slice(0, 20)
  writeJsonFile(RECENT_PROJECTS_PATH, trimmed)
}

export function removeRecentProject(projectPath: string) {
  const filtered = loadRecentProjects().filter((p) => !sameRecentProjectPath(p.path, projectPath))
  writeJsonFile(RECENT_PROJECTS_PATH, filtered)
}
