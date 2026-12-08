import { ipcMain, dialog } from 'electron'
import { showOpenDialogInLastDirectory } from '../utils/remembered-dialog'
import fs from 'node:fs'
import path from 'node:path'
import { removeDirectoryWithWindowsRetry } from '../utils/remove-directory'
import {
  ProjectData,
  type CreateProjectConfig,
  type ProjectSessionContext,
  type ProjectOpenTarget,
  type ProjectDirectoryGrant,
} from '../../src/shared/ipc-channels'
import { DIR_PROMPTS } from '../../src/shared/project-paths'
import {
  resolveWritingLanguage,
} from '../../src/shared/writing-language'
import {
  closeProjectDatabase,
  createProjectDatabase,
  getCurrentProjectPath,
  getProjectDb,
  initProjectDatabase,
} from '../database'
import { closeConnection as closeVectorConnection } from '../vector-store'
import { externalFileGrants } from '../services/external-file-grant-service'
import {
  ProjectCoreRepository,
} from '../repositories/project-core-repository'
import { projectAccess, ProjectSessionStaleError } from '../services/project-access'
import { assertExpectedProjectPath, assertRequiredExpectedProjectPath } from '../utils/project-context'
import { sanitizeProjectName } from './project-path'
import { stopPortableExports } from '../services/portable-export-host'
import { projectStoragePreflightFailure } from '../services/project-storage-preflight'
import { verifyCanonicalProjectData } from '../services/project-data-locator'
import type { LedgerAdmission } from '../repositories/generation-ledger-admission'
import { projectPeekService } from '../services/project-peek'
import { probeProjectSqlite } from '../services/sqlite-project-migration'
import { adoptTransferredCharacterContinuityOnOpen } from '../services/transferred-character-continuity'
import {
  DELETE_FAILURE_CODES,
  FILES_BUSY_RETRY_MS,
  assertRequiredProjectSession,
  captureProjectRollbackBoundary,
  creativeStrategyCoreUpdate,
  databaseStateFor,
  databaseStateForRollbackBoundary,
  failedDatabaseState,
  filesStillMapped,
  loadRecentProjects,
  narrativeThreadSettingsCoreUpdate,
  projectCreateFailure,
  projectFilesFailure,
  projectRootSelectionFailure,
  registerRecentProject,
  removeRecentProject,
  repairDuplicateFinalizationsOnOpen,
  requireReadyDatabase,
  restoreProjectRollbackBoundary,
  sameProjectPath,
  sameRecentProjectPath,
  systemCode,
  text,
  type ProjectDatabaseState,
} from './project-controller-helpers'

export { registerRecentProject, type RecentProject } from './project-controller-helpers'

let latestProjectOpenRequestToken: string | null = null
let projectOpenQueue: Promise<void> = Promise.resolve()
const recentPreviewCapabilities = new Map<string, string>()

function revokeRecentPreviewCapabilities(projectPath?: string): void {
  for (const [capabilityId, capabilityPath] of recentPreviewCapabilities) {
    if (projectPath && !sameRecentProjectPath(capabilityPath, projectPath)) continue
    projectPeekService.revokeCapability(capabilityId)
    recentPreviewCapabilities.delete(capabilityId)
  }
}

function serializeProjectOpen<T>(operation: () => Promise<T>): Promise<T> {
  const result = projectOpenQueue.then(operation, operation)
  projectOpenQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

function yieldToPendingOpenRequests(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/** 换库前等当前这本书的在途导出停完：worker 还在读它时关库，会读到半关的库。 */
async function stopExportsOfClosingProject(): Promise<void> {
  const closing = getCurrentProjectPath()
  if (closing) await stopPortableExports(closing)
}

export interface ProjectControllerOptions {
  /** Called only after the project directory is confirmed absent. */
  removeDeletedProjectBinding?(projectId: string): void
}

export function registerProjectController(options: ProjectControllerOptions = {}) {
  const issueDirectoryGrant = (event: Electron.IpcMainInvokeEvent, directoryPath: string,
    operation: 'project-create' | 'project-open' | 'legacy-import') => {
    const grant = externalFileGrants.issueDirectory({
      webContentsId: event.sender.id, directoryPath, operations: [operation], ttlMs: 10 * 60 * 1_000,
    })
    event.sender.once('destroyed', () => externalFileGrants.revokeWebContents(event.sender.id))
    return { grantId: grant.grantId, displayName: path.basename(directoryPath) }
  }
  ipcMain.handle('dialog:select-legacy-project', async (event) => {
    const result = await showOpenDialogInLastDirectory('legacy-project', {
      title: text('选择旧版小说项目文件夹', 'Choose the legacy novel project folder'),
      properties: ['openDirectory'],
    })
    return result.canceled || !result.filePaths[0] ? null
      : issueDirectoryGrant(event, result.filePaths[0], 'legacy-import')
  })

  ipcMain.handle('project:import-legacy-copy', async (
    event: { sender: { id: number } },
    sourceGrantId: string,
    targetGrantId: string,
  ) => {
    if (typeof sourceGrantId !== 'string' || typeof targetGrantId !== 'string') {
      return { state: 'blocked' as const, code: 'LEGACY_IMPORT_PATH_INVALID' }
    }
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      buttons: [text('取消', 'Cancel'), text('开始导入', 'Start import')],
      defaultId: 0,
      cancelId: 0,
      message: text(
        '请先保存并关闭旧版程序，以及正在同步或编辑这个项目的程序。',
        'First save and close the legacy app and any program that is syncing or editing this project.',
      ),
      detail: text(
        '导入期间不要打开或修改旧项目。导入会建一份独立的新副本，旧项目保留，之后两份的修改不会同步。',
        'Do not open or change the legacy project during the import. The import creates an independent new copy; the legacy project is kept, and later changes to either do not sync.',
      ),
    })
    if (confirmation.response !== 1) return { state: 'cancelled' as const }
    // 副本位置只来自 dialog:select-project-restore-target 签发、绑定本窗口的一次性授权。
    let targetRoot: string
    let sourceRoot: string
    try {
      sourceRoot = externalFileGrants.resolveDirectoryPath({
        grantId: sourceGrantId, webContentsId: event.sender.id, operation: 'legacy-import',
      })
      targetRoot = externalFileGrants.resolveExactPath({
        grantId: targetGrantId,
        webContentsId: event.sender.id,
        operation: 'create',
      })
    } catch {
      return { state: 'blocked' as const, code: 'LEGACY_IMPORT_PATH_INVALID' }
    }
    let result: Awaited<ReturnType<typeof import('../services/legacy-project-copy-import').importLegacyProjectCopy>>
    try {
      const { importLegacyProjectCopy } = await import('../services/legacy-project-copy-import')
      result = await importLegacyProjectCopy({ sourceRoot, targetRoot })
    } catch {
      return { state: 'blocked' as const, code: 'LEGACY_IMPORT_IO_FAILED' }
    }
    if (result.state === 'ready') {
      try {
        registerRecentProject({ name: path.basename(sourceRoot), path: result.targetRoot, projectId: result.projectId, updatedAt: new Date().toISOString() })
      } catch {
        return { ...result, warning: 'LEGACY_IMPORT_RECENT_LIST_FAILED' }
      }
    }
    return result
  })

  ipcMain.handle('project:get-runtime-context', async () => {
    const activeProjectPath = getCurrentProjectPath()
    const database = getProjectDb()
    return {
      activeProjectPath,
      dbReady: activeProjectPath === null ? database === null : database !== null,
    }
  })

  ipcMain.handle('project:smoke-open-request', async () => {
    const projectPath = process.env.AI_NOVEL_SMOKE_OPEN_PROJECT?.trim()
    const markerPath = process.env.AI_NOVEL_SMOKE_PROJECT_MARKER?.trim()
    return projectPath && markerPath ? { projectPath, markerPath } : null
  })

  ipcMain.handle('project:smoke-open-confirm', async (_event, projectPath: string) => {
    try {
      const requestedProjectPath = process.env.AI_NOVEL_SMOKE_OPEN_PROJECT?.trim()
      const markerPath = process.env.AI_NOVEL_SMOKE_PROJECT_MARKER?.trim()
      const currentProjectPath = getCurrentProjectPath()
      if (
        !requestedProjectPath
        || !markerPath
        || !currentProjectPath
        || path.resolve(projectPath) !== path.resolve(requestedProjectPath)
        || path.resolve(currentProjectPath) !== path.resolve(requestedProjectPath)
      ) {
        // i18n-exempt: 只供打包烟测脚本确认项目已打开，不进界面
        return { success: false, error: '烟测项目未在应用中成功打开' }
      }
      fs.writeFileSync(markerPath, JSON.stringify({
        projectPath: path.resolve(currentProjectPath),
        openedAt: new Date().toISOString(),
      }), 'utf8')
      return { success: true }
    } catch (error) {
      return { success: false, error: String(error) }
    }
  })

  // 创建新项目
  ipcMain.handle('project:create', async (
    event,
    config: CreateProjectConfig,
    requestToken: string,
  ) => {
    latestProjectOpenRequestToken = requestToken
    return serializeProjectOpen(async () => {
      await yieldToPendingOpenRequests()
      await stopExportsOfClosingProject()
      const isLatestRequest = () => latestProjectOpenRequestToken === requestToken
      const rollbackBoundary = captureProjectRollbackBoundary()
      if (!isLatestRequest()) {
        const databaseState = databaseStateForRollbackBoundary(rollbackBoundary)
        return {
          success: false,
          projectId: '',
          requestToken,
          stale: true,
          ...databaseState,
        }
      }

      try {
        const projectName = sanitizeProjectName(config.name)
        const parentPath = externalFileGrants.resolveDirectoryPath({
          grantId: config.parentGrantId, webContentsId: event.sender.id, operation: 'project-create',
        })
        const createdProject = projectAccess.createProject(parentPath, projectName)
        const projectId = createdProject.projectId
        const projectDir = createdProject.rootPath

        fs.mkdirSync(path.join(projectDir, DIR_PROMPTS), { recursive: true })
        createProjectDatabase(projectDir)
        initProjectDatabase(projectDir)
        ProjectCoreRepository.init(projectName, resolveWritingLanguage(config.writingLanguage))
        ProjectCoreRepository.update({
          genre: config.genre,
          targetAudience: config.targetAudience,
        })

        const updatedAt = new Date().toISOString()
        if (!isLatestRequest()) {
          let databaseState: ProjectDatabaseState
          try {
            databaseState = requireReadyDatabase(
              restoreProjectRollbackBoundary(rollbackBoundary),
              'PROJECT_ROLLBACK_DATABASE_UNAVAILABLE',
            )
          } catch (restoreError) {
            databaseState = failedDatabaseState()
            return {
              success: false,
              projectId: '',
              requestToken,
              stale: true,
              ...databaseState,
              error: String(restoreError),
            }
          }
          return {
            success: false,
            projectId: '',
            requestToken,
            stale: true,
            ...databaseState,
          }
        }

        registerRecentProject({
          name: projectName,
          path: projectDir,
          projectId,
          updatedAt,
        })
        // 创建只提交磁盘数据；渲染进程随后通过同一串行队列执行打开。
        // 在此之前恢复旧项目，避免主进程与仍显示旧项目的界面身份分裂。
        const databaseState = requireReadyDatabase(
          restoreProjectRollbackBoundary(rollbackBoundary),
          'PROJECT_ROLLBACK_DATABASE_UNAVAILABLE',
        )
        return {
          success: true,
          projectId,
          projectPath: projectDir,
          requestToken,
          ...databaseState,
        }
      } catch (error) {
        let databaseState: ProjectDatabaseState
        try {
          databaseState = requireReadyDatabase(
            restoreProjectRollbackBoundary(rollbackBoundary),
            'PROJECT_ROLLBACK_DATABASE_UNAVAILABLE',
          )
        } catch (restoreError) {
          console.error('[Project] 新建失败后没能回到原来的作品:', restoreError)
          databaseState = failedDatabaseState()
        }
        return {
          success: false,
          projectId: '',
          requestToken,
          ...databaseState,
          ...(projectStoragePreflightFailure(error) ?? {}),
          error: projectCreateFailure(error),
        }
      }
    })
  })

  // 打开现有项目
  ipcMain.handle('project:open', async (
    event,
    target: ProjectOpenTarget,
    requestToken: string,
  ) => {
    latestProjectOpenRequestToken = requestToken
    return serializeProjectOpen(async () => {
      // 让已经发出的后续打开请求先登记身份，避免旧请求抢先切换全局数据库。
      await yieldToPendingOpenRequests()
      const isLatestRequest = () => latestProjectOpenRequestToken === requestToken
      const rollbackBoundary = captureProjectRollbackBoundary()
      if (!isLatestRequest()) {
        const databaseState = databaseStateForRollbackBoundary(rollbackBoundary)
        return {
          success: false,
          project: null,
          requestToken,
          stale: true,
          ...databaseState,
        }
      }

      let legacyImportSource: ProjectDirectoryGrant | undefined
      let currentProjectClosed = false
      let openStep: 'resolve' | 'verify' | 'connect' | 'load' = 'resolve'
      try {
        const recent = typeof target === 'string'
          ? loadRecentProjects().find(project => project.path === target) : undefined
        const smokePath = process.env.AI_NOVEL_SMOKE_OPEN_PROJECT?.trim()
        // Persisted recent entries are main-owned project references, not arbitrary path authority.
        const projectPath = typeof target === 'string'
          ? recent?.path ?? (smokePath && target === smokePath ? smokePath : null)
          : externalFileGrants.resolveDirectoryPath({
            grantId: target?.grantId, webContentsId: event.sender.id, operation: 'project-open',
          })
        if (!projectPath) throw new Error('PROJECT_OPEN_GRANT_REQUIRED')
        const probedProject = projectAccess.probeExistingProject(projectPath)
        if (probedProject.kind === 'legacy' || probedProject.storageFormat === 'legacy') {
          if (recent?.projectId && (probedProject.kind !== 'manifest' || recent.projectId !== probedProject.projectId)) {
            throw new Error('PROJECT_OPEN_RECENT_IDENTITY_CHANGED')
          }
          if (fs.existsSync(path.join(probedProject.rootPath, '.ai-novel-migration'))) {
            throw new Error('PROJECT_MIGRATION_RECOVERY_REQUIRED')
          }
          const sqlite = probeProjectSqlite({ databasePath: path.join(probedProject.rootPath, '.vela', 'vela.db') })
          if (sqlite.schemaVersion !== 0) throw new Error('LEGACY_IMPORT_UNSUPPORTED_SOURCE')
          legacyImportSource = issueDirectoryGrant(event, probedProject.rootPath, 'legacy-import')
          throw new Error('PROJECT_LEGACY_IMPORT_REQUIRED')
        }
        const trustedProject = projectAccess.adoptLegacyProject(probedProject)
        const resolvedProjectPath = trustedProject.rootPath
        if (recent?.projectId && recent.projectId !== trustedProject.projectId) {
          throw new Error('PROJECT_OPEN_RECENT_IDENTITY_CHANGED')
        }
        const staleBeforeSwitch = () =>
          ({ success: false, project: null, requestToken, stale: true, ...databaseStateForRollbackBoundary(rollbackBoundary) })
        let admission: LedgerAdmission | undefined
        let busySince: number | undefined
        for (let attempt = 1; !admission; attempt++) {
          try {
            openStep = 'verify'
            // 重开当前这本时主进程正持有它，不另起 worker 校验（它已是当前版本）。
            const verified = sameProjectPath(getCurrentProjectPath(), resolvedProjectPath)
              ? undefined
              : await verifyCanonicalProjectData(resolvedProjectPath)
            if (!isLatestRequest()) return staleBeforeSwitch()
            // 校验期间旧书照常开着、可能又起了导出，所以紧挨换库再停。
            await stopExportsOfClosingProject()
            if (!isLatestRequest()) return staleBeforeSwitch()
            openStep = 'connect'
            currentProjectClosed = true
            admission = initProjectDatabase(resolvedProjectPath, verified)
          } catch (error) {
            busySince ??= Date.now()
            if (!filesStillMapped(error) || Date.now() - busySince >= FILES_BUSY_RETRY_MS) throw error
            // 等待期间别的请求要看到一本开着的书：先回到打开前的状态再等。
            if (currentProjectClosed) {
              requireReadyDatabase(restoreProjectRollbackBoundary(rollbackBoundary), 'PROJECT_ROLLBACK_DATABASE_UNAVAILABLE')
              currentProjectClosed = false
            }
            if (!isLatestRequest()) return staleBeforeSwitch()
            await new Promise(resolve => setTimeout(resolve, Math.min(25 * attempt, 200)))
            if (!isLatestRequest()) return staleBeforeSwitch()
          }
        }
        if (busySince !== undefined) console.warn('[Project] 作品文件暂时被占用，等它放开后打开', { waitedMs: Date.now() - busySince })
        openStep = 'load'
        const { sealedRootCount } = admission
        const openedDatabase = getProjectDb()
        if (openedDatabase) adoptTransferredCharacterContinuityOnOpen({ database: openedDatabase,
          projectRoot: resolvedProjectPath, projectId: trustedProject.projectId })

        // 从数据库读取配置
        const coreData = ProjectCoreRepository.get()
        if (!coreData) {
          // 如果是从空目录新建并打开，尝试初始化
          const folderName = path.basename(resolvedProjectPath)
          ProjectCoreRepository.init(folderName)
        }

        // 组装返回给前端的数据结构
        const updatedCoreData = ProjectCoreRepository.get()!
        const projectData: ProjectData = {
          id: trustedProject.projectId,
          name: updatedCoreData.projectName,
          path: resolvedProjectPath,
          novelConfig: {
            writingLanguage: updatedCoreData.writingLanguage,
            genre: updatedCoreData.genre,
            subGenre: updatedCoreData.subGenre,
            targetAudience: updatedCoreData.targetAudience,
            totalChapters: updatedCoreData.totalChapters,
            wordsPerChapter: updatedCoreData.wordsPerChapter,
            creativeStrategy: updatedCoreData.creativeStrategy,
            narrativeThreadDormantChapterThreshold: updatedCoreData.narrativeThreadDormantChapterThreshold,
            plotStructure: updatedCoreData.plotStructure as 'three_act' | 'heros_journey' | 'save_the_cat' | 'kishotenketsu' | 'multi_thread' | 'freeform',
            narrativePOV: updatedCoreData.narrativePov as 'third_limited' | 'first_person' | 'third_omniscient' | 'multi_pov',
            coreOutline: updatedCoreData.coreOutline,
            worldSetting: updatedCoreData.worldSetting,
            goldenFinger: updatedCoreData.goldenFinger,
            protagonistProfile: updatedCoreData.protagonistProfile,
            supportingCharacters: updatedCoreData.supportingCharacters,
            globalGuidance: updatedCoreData.globalGuidance,
            writingStyle: updatedCoreData.writingStyle,
            referenceWorks: updatedCoreData.referenceWorks,
            bookSynopsis: updatedCoreData.bookSynopsis,
          },
          aiSources: ProjectCoreRepository.getAiSources(),
          characterStates: updatedCoreData.characterStates,
          createdAt: new Date().toISOString(), // 数据库中实际上有，但这里先提供时间值避免前端报错
          updatedAt: new Date().toISOString(),
        }

        // 初始化与读取期间若同步触发了更新请求，旧事务必须恢复渲染进程仍展示的项目。
        // 此处不再主动让出事件循环，避免其他项目级进程通信观察到尚未提交的数据库连接。
        if (!isLatestRequest()) {
          let databaseState: ProjectDatabaseState
          try {
            databaseState = requireReadyDatabase(
              restoreProjectRollbackBoundary(rollbackBoundary),
              'PROJECT_ROLLBACK_DATABASE_UNAVAILABLE',
            )
          } catch (restoreError) {
            databaseState = failedDatabaseState()
            return {
              success: false,
              project: null,
              requestToken,
              stale: true,
              ...databaseState,
              error: String(restoreError),
            }
          }
          return {
            success: false,
            project: null,
            requestToken,
            stale: true,
            ...databaseState,
          }
        }

        registerRecentProject({
          name: projectData.name,
          path: resolvedProjectPath,
          updatedAt: projectData.updatedAt,
          projectId: trustedProject.projectId,
        })

        const databaseState = requireReadyDatabase(
          databaseStateFor(resolvedProjectPath),
          'PROJECT_OPEN_DATABASE_UNAVAILABLE',
        )
        const session = projectAccess.beginSession(trustedProject)
        projectData.sessionLease = session.leaseId
        revokeRecentPreviewCapabilities()
        const finalizationRepair = repairDuplicateFinalizationsOnOpen()
        return {
          success: true,
          project: projectData,
          requestToken,
          ...databaseState,
          finalizationRepair,
          sealedGenerationCount: sealedRootCount,
        }
      } catch (error) {
        let databaseState: ProjectDatabaseState
        try {
          databaseState = requireReadyDatabase(
            currentProjectClosed
              ? restoreProjectRollbackBoundary(rollbackBoundary)
              : databaseStateForRollbackBoundary(rollbackBoundary),
            'PROJECT_ROLLBACK_DATABASE_UNAVAILABLE',
          )
        } catch (restoreError) {
          console.error('[Project] 打开失败后没能回到原来的作品:', restoreError)
          databaseState = failedDatabaseState()
        }
        if (!legacyImportSource) console.error('[Project] 打开失败', { step: openStep, name: error instanceof Error ? error.name : typeof error, code: systemCode(error) })
        const selectionFailure = projectStoragePreflightFailure(error) ?? projectRootSelectionFailure(error) ?? projectFilesFailure(error)
        return {
          success: false,
          project: null,
          requestToken,
          ...databaseState,
          ...(selectionFailure ?? {}),
          ...(legacyImportSource ? { legacyImportSource } : {}),
          error: selectionFailure?.error ?? String(error),
        }
      }
    })
  })

  // 保存/更新项目配置
  // 注意：这个接口前端可能还传入许多小说配置字段，需要映射到数据库。
  ipcMain.handle('project:save', async (
    _event,
    _projectId: string,
    data: Partial<ProjectData>,
    expectedProjectPath?: string,
    context?: ProjectSessionContext,
    clearedFields?: readonly string[],
  ) => {
    try {
      if (!data.path) return { success: false, error: 'PROJECT_CONTEXT_REQUIRED' }
      assertRequiredExpectedProjectPath(getCurrentProjectPath(), expectedProjectPath)
      assertExpectedProjectPath(data.path, expectedProjectPath)
      assertRequiredProjectSession(_projectId, data, getCurrentProjectPath(), context)

      const coreUpdate: Parameters<typeof ProjectCoreRepository.update>[0] = {}
      if (data.novelConfig) {
        if (data.novelConfig.writingLanguage !== undefined) {
          coreUpdate.writingLanguage = resolveWritingLanguage(data.novelConfig.writingLanguage)
        }
        /*
         * 叙述字段的「空值防线」。
         *
         * 这些字段（世界观、大纲、人设……）是成段正文，一旦被空字符串覆盖，
         * 作者看到的就是「我写了 1400 字，打开一看没了」。而 payload 上的
         * 空字符串分不出两种含义：
         *   ① 作者把这一栏删干净了
         *   ② 渲染层压根没读到内容（会话漂移、读库失败、切项目）
         *
         * 判据放在这里而不是界面：界面有一处漏判就前功尽弃，而这里只需判一次。
         * 只有调用方显式声明 `clearedFields` 里包含这个字段，才允许写成空；
         * 否则空值跳过——库里原来的正文原样保留。
         */
        const cleared = new Set(clearedFields ?? [])
        const guarded = (field: string, value: string | undefined) => {
          if (value === undefined) return
          if (value.trim() === '' && !cleared.has(field)) return
          ;(coreUpdate as Record<string, unknown>)[field] = value
        }
        Object.assign(coreUpdate, {
          genre: data.novelConfig.genre,
          subGenre: data.novelConfig.subGenre,
          targetAudience: data.novelConfig.targetAudience,
          totalChapters: data.novelConfig.totalChapters,
          wordsPerChapter: data.novelConfig.wordsPerChapter,
          ...creativeStrategyCoreUpdate(data.novelConfig),
          ...narrativeThreadSettingsCoreUpdate(data.novelConfig),
          plotStructure: data.novelConfig.plotStructure,
          narrativePov: data.novelConfig.narrativePOV,
        })
        guarded('goldenFinger', data.novelConfig.goldenFinger)
        guarded('globalGuidance', data.novelConfig.globalGuidance)
        guarded('coreOutline', data.novelConfig.coreOutline)
        guarded('worldSetting', data.novelConfig.worldSetting)
        guarded('protagonistProfile', data.novelConfig.protagonistProfile)
        guarded('supportingCharacters', data.novelConfig.supportingCharacters)
        guarded('writingStyle', data.novelConfig.writingStyle)
        guarded('referenceWorks', data.novelConfig.referenceWorks)
        guarded('bookSynopsis', data.novelConfig.bookSynopsis)
      }

      if (data.name) {
        coreUpdate.projectName = data.name
      }

      if (data.characterStates !== undefined) {
        coreUpdate.characterStates = data.characterStates
      }

      const db = getProjectDb()
      if (!db) throw new Error('PROJECT_NOT_OPEN')
      db.transaction(() => {
        ProjectCoreRepository.update(coreUpdate)
        if (data.aiSources) ProjectCoreRepository.setAiSources(data.aiSources)
      })()

      // 最近项目是导航便利数据，不属于项目核心提交。写入失败不能把已经
      // 已提交的数据库保存即使被误报为失败，也不能让渲染进程保留过期草稿。
      try {
        registerRecentProject({
          name: data.name ?? ProjectCoreRepository.get()?.projectName ?? 'Unknown',
          path: data.path,
          projectId: _projectId,
          updatedAt: new Date().toISOString(),
        })
        return { success: true, recentProjectUpdated: true }
      } catch (recentProjectError) {
        console.warn('[Project] 项目核心数据已保存，但最近项目列表更新失败:', recentProjectError)
        return {
          success: true,
          recentProjectUpdated: false,
          warning: 'PROJECT_RECENT_LIST_UPDATE_FAILED',
        }
      }
    } catch (error) {
      return { success: false, error: String(error) }
    }
  })

  // 项目配置更新遵循相同规则。
  ipcMain.handle('project:update-config', async (
    _event,
    _projectId: string,
    data: Partial<ProjectData>,
    expectedProjectPath?: string,
    context?: ProjectSessionContext,
  ) => {
    try {
      assertRequiredExpectedProjectPath(getCurrentProjectPath(), expectedProjectPath)
      assertRequiredProjectSession(_projectId, data, getCurrentProjectPath(), context)
      if (data.novelConfig || (typeof data.name === 'string' && data.name.trim())) {
        ProjectCoreRepository.update({
          ...(typeof data.name === 'string' && data.name.trim() ? { projectName: data.name.trim() } : {}),
          ...(data.novelConfig ? {
            genre: data.novelConfig.genre,
            subGenre: data.novelConfig.subGenre,
            targetAudience: data.novelConfig.targetAudience,
            totalChapters: data.novelConfig.totalChapters,
            wordsPerChapter: data.novelConfig.wordsPerChapter,
            ...creativeStrategyCoreUpdate(data.novelConfig),
            ...narrativeThreadSettingsCoreUpdate(data.novelConfig),
            plotStructure: data.novelConfig.plotStructure,
            narrativePov: data.novelConfig.narrativePOV,
            goldenFinger: data.novelConfig.goldenFinger,
            globalGuidance: data.novelConfig.globalGuidance,
            coreOutline: data.novelConfig.coreOutline,
            worldSetting: data.novelConfig.worldSetting,
            protagonistProfile: data.novelConfig.protagonistProfile,
            supportingCharacters: data.novelConfig.supportingCharacters ?? '',
            writingStyle: data.novelConfig.writingStyle ?? '',
            referenceWorks: data.novelConfig.referenceWorks ?? '',
            bookSynopsis: data.novelConfig.bookSynopsis ?? '',
          } : {}),
        })
      }
      return { success: true }
    } catch (error) {
      return { success: false, error: String(error) }
    }
  })

  ipcMain.handle('project:recent-list', async () => {
    revokeRecentPreviewCapabilities()
    return loadRecentProjects().map(project => {
      const capability = projectPeekService.issueCapability(project.path)
      if (!capability) return project
      recentPreviewCapabilities.set(capability.capabilityId, project.path)
      return {
        ...project,
        previewCapabilityId: capability.capabilityId,
        projectId: capability.projectId,
      }
    })
  })

  ipcMain.handle('project:peek-overview', async (_event, capabilityId: string) => {
    if (!recentPreviewCapabilities.has(capabilityId)) return { state: 'unavailable' as const }
    return projectPeekService.peek(capabilityId)
  })

  ipcMain.handle('project:overview-current', async (_event, context?: ProjectSessionContext) => {
    try {
      const active = projectAccess.assertCurrentProjectContext(context, getCurrentProjectPath())
      const database = getProjectDb()
      if (!database) return { state: 'unavailable' as const }
      return projectPeekService.readCurrent(active.projectId, database)
    } catch {
      return { state: 'unavailable' as const }
    }
  })

  ipcMain.handle('project:recent-remove', async (_event, projectPath: string) => {
    try {
      removeRecentProject(projectPath)
      revokeRecentPreviewCapabilities(projectPath)
      return { success: true }
    } catch (error) {
      return { success: false, error: String(error) }
    }
  })

  ipcMain.handle(
    'project:delete',
    async (
      _event,
      projectPath: string,
      _legacyProjectId: string,
      _legacySessionLease: string,
      context?: ProjectSessionContext,
    ) => {
    let resolvedPath: string
    let deletedProjectId: string
    let deletedLeaseId: string
    let deletingCurrentProject = false
    let databaseClosed = false
    try {
      const activeSession = projectAccess.assertCurrentProjectContext(
        context,
        getCurrentProjectPath(),
      )
      deletedProjectId = activeSession.projectId
      deletedLeaseId = activeSession.leaseId
      resolvedPath = projectAccess.authorizeDeletion({
        projectId: activeSession.projectId,
        leaseId: activeSession.leaseId,
      }, projectPath)
      const currentProjectPath = getCurrentProjectPath()
      if (!sameProjectPath(currentProjectPath, resolvedPath)) {
        throw new ProjectSessionStaleError('PROJECT_SESSION_DATABASE_MISMATCH')
      }
      deletingCurrentProject = true

      if (deletingCurrentProject) {
        // 在途导出占着知识库闸门和源库句柄，先停掉再关库删目录；等待期间作品可能被切走、目录可能被换，停完按删除授权重新核对。
        await stopPortableExports(resolvedPath)
        projectAccess.assertCurrentProjectContext(context, getCurrentProjectPath())
        const reauthorized = projectAccess.authorizeDeletion({
          projectId: activeSession.projectId,
          leaseId: activeSession.leaseId,
        }, projectPath)
        if (!sameProjectPath(getCurrentProjectPath(), resolvedPath) || !sameProjectPath(reauthorized, resolvedPath)) {
          throw new ProjectSessionStaleError('PROJECT_SESSION_DATABASE_MISMATCH')
        }
        closeVectorConnection(resolvedPath)
        closeProjectDatabase()
        databaseClosed = true
      }
    } catch (error) {
      return {
        success: false,
        directoryDeleted: false,
        databaseRestored: true,
        error: String(error),
      }
    }

    let deletionError: unknown
    try {
      await removeDirectoryWithWindowsRetry(resolvedPath)
    } catch (error) {
      deletionError = error
    }

    // 删除目录是不可逆提交点。rmSync 即使抛错也可能已经完成删除，
    // 因此必须以磁盘事实决定返回语义，而不是只看异常。
    const directoryDeleted = !fs.existsSync(resolvedPath)
    if (deletionError) console.error('[Project] 删除作品文件夹时出错:', deletionError)
    if (!directoryDeleted) {
      let databaseRestored = !deletingCurrentProject || !databaseClosed
      if (deletingCurrentProject && databaseClosed) {
        try {
          initProjectDatabase(resolvedPath)
          databaseRestored = true
        } catch (restoreError) {
          console.error('[Project] 删除没删完后没能重新打开作品:', restoreError)
          databaseRestored = false
        }
      }
      return { success: false, directoryDeleted: false, databaseRestored, error: DELETE_FAILURE_CODES[systemCode(deletionError) ?? ''] ?? 'PROJECT_DELETE_FAILED' }
    }

    let bindingCleanupWarning: string | undefined
    try {
      options.removeDeletedProjectBinding?.(deletedProjectId)
    } catch {
      bindingCleanupWarning = text(
        '项目目录已删除，但本机云备份绑定暂未清理',
        'The project folder was deleted, but its local cloud backup binding was not cleaned up yet',
      )
    }
    // 删目录时没占着打开队列，期间可能已经开了另一本书。
    if (projectAccess.captureCurrentSession()?.leaseId === deletedLeaseId) projectAccess.invalidateCurrentSession()
    try {
      removeRecentProject(resolvedPath)
      return {
        success: true,
        directoryDeleted: true,
        databaseRestored: false,
        ...(bindingCleanupWarning ? { warning: bindingCleanupWarning } : {}),
      }
    } catch (recentProjectError) {
      console.error('[Project] 作品已删除，但最近项目列表更新失败:', recentProjectError)
      return {
        success: true,
        directoryDeleted: true,
        databaseRestored: false,
        warning: [
          bindingCleanupWarning,
          text(
            '项目目录已删除，但最近项目列表更新失败',
            'The project folder was deleted, but the recent project list could not be updated',
          ),
        ].filter(Boolean).join(text('；', '; ')),
      }
    }
    },
  )

  ipcMain.handle('dialog:select-folder', async (event, purpose: 'project-create' | 'project-open') => {
    if (purpose !== 'project-create' && purpose !== 'project-open') throw new Error('PROJECT_DIRECTORY_GRANT_PURPOSE_INVALID')
    const result = await showOpenDialogInLastDirectory(purpose, {
      properties: ['openDirectory', 'createDirectory'],
      title: purpose === 'project-create'
        ? text('选择项目保存位置', 'Choose where to save the project')
        : text('选择项目目录', 'Choose the project folder'),
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return issueDirectoryGrant(event, result.filePaths[0], purpose)
  })
}
