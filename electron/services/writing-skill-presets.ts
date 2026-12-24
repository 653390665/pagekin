import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { OutdatedBundledWritingSkill, WritingSkillPresetPackSummary } from '../../src/shared/ipc-channels'
import {
  inspectWritingSkillMarkdown,
  WRITING_SKILL_NAME_PATTERN,
  type WritingSkillBundledFile,
  type WritingSkillInspection,
} from '../../src/shared/writing-skills'
import {
  loadLocalWritingSkill,
  WRITING_SKILL_BUNDLE_MANIFEST,
  writingSkillBundleManifest,
} from './writing-skill-package'

interface PromptSkillsIndexAsset {
  disposition?: string
  skillId?: string
  line?: string
  retired?: boolean
  supersededBy?: readonly string[]
  variants?: readonly string[]
}

interface PresetPackSpec {
  readonly id: WritingSkillPresetPackSummary['id']
  readonly titleZh: string
  readonly titleEn: string
  readonly descriptionZh: string
  readonly descriptionEn: string
  readonly lines?: readonly string[]
  readonly explicitSkillIds?: readonly string[]
}

const AUTHORED_STYLE_IDS = [
  'style-deslop-restrained',
  'style-plain-colloquial',
  'style-tomato-serial',
  'style-zhihu-paid-short',
  'writing-style-executable-rules',
  'world-setting-conflict-generator',
  'golden-finger-no-upgrade',
  'global-guidance-this-book-only',
  'protagonist-weakness-is-the-cost',
  'global-config-causal-chain',
] as const

export const PRESET_PACK_SPECS: readonly PresetPackSpec[] = [
  {
    id: 'style-essentials',
    titleZh: '去 AI 腔与文风基础包（10 件套）',
    titleEn: 'Pagekin Style & Craft Essentials (10 Skills)',
    descriptionZh: '强化人物弱点、冲突设计、金手指防膨胀与克制/口语/节奏语体，不限定小说题材。',
    descriptionEn: 'Genre-agnostic craft & prose rules for restrained pacing, grounded conflict, and crisp narration.',
    explicitSkillIds: AUTHORED_STYLE_IDS,
  },
  {
    id: 'serial-long',
    titleZh: '中文长篇通用包（脑洞→大纲→分章细纲→正文）',
    titleEn: 'Chinese Serial Long-Form Pack',
    descriptionZh: '打包长篇通用全链路方法档（含 1–10 章与 11+ 章自动分模式细纲）及番茄/克制语体。',
    descriptionEn: 'Full Chinese long-form pipeline from premise and outline to mode-routed chapter beats and prose.',
    lines: ['xfj-long'],
    explicitSkillIds: ['style-deslop-restrained', 'style-tomato-serial', 'style-plain-colloquial'],
  },
  {
    id: 'short-burst',
    titleZh: '短篇爆款创作包（盐选 / 脑洞反转）',
    titleEn: 'Short-Form Viral Fiction Pack',
    descriptionZh: '适合 1–3 万字短篇与付费短篇：含拆文脑洞、短篇大纲、节奏正文与盐选语体。',
    descriptionEn: 'Short-story pipeline with hook extraction, condensed outline, punchy prose, and paid-short style.',
    lines: ['xfj-short', 'fh-short-paid'],
    explicitSkillIds: ['style-zhihu-paid-short', 'style-deslop-restrained'],
  },
  {
    id: 'cthulhu-ms',
    titleZh: '悬疑与奇幻长篇包（沐殇定制）',
    titleEn: 'Mystery & Dark Fantasy Pack',
    descriptionZh: '涵盖超宏大世界观、分模式细纲（1–10 章与后续循环）与人物核心信息卡规则。',
    descriptionEn: 'Deep worldbuilding, character dossier rules, and mode-routed chapter beats for dark fantasy.',
    lines: ['ms-cthulhu'],
  },
] as const

export function resolvePresetSkillsRoot(): string | null {
  const candidates = app?.isPackaged
    ? [path.join(process.resourcesPath, 'presets', 'skills')]
    : [
        ...(typeof app?.getAppPath === 'function'
          ? [path.join(app.getAppPath(), 'data', 'prompt-skills')]
          : []),
        path.join(process.cwd(), 'data', 'prompt-skills'),
      ]
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'individual'))) return candidate
  }
  return null
}

function readPresetIndexAssets(root: string): PromptSkillsIndexAsset[] {
  const indexPath = path.join(root, 'index.json')
  if (!fs.existsSync(indexPath)) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as { assets?: unknown }
    return Array.isArray(parsed.assets) ? (parsed.assets as PromptSkillsIndexAsset[]) : []
  } catch {
    return []
  }
}

export function resolvePresetPackSkillIds(root: string, spec: PresetPackSpec): string[] {
  const assets = readPresetIndexAssets(root)
  const ids = new Set<string>(spec.explicitSkillIds ?? [])
  if (spec.lines?.length) {
    const wantedLines = new Set(spec.lines)
    for (const asset of assets) {
      if (
        asset.disposition === 'bound'
        && !asset.retired
        && (!asset.supersededBy || asset.supersededBy.length === 0)
        && asset.line
        && wantedLines.has(asset.line)
      ) {
        if (Array.isArray(asset.variants) && asset.variants.length > 0) {
          for (const variantId of asset.variants) {
            if (typeof variantId === 'string' && variantId) ids.add(variantId)
          }
        } else if (typeof asset.skillId === 'string' && asset.skillId) {
          ids.add(asset.skillId)
        }
      }
    }
  }
  const individualRoot = path.join(root, 'individual')
  return [...ids].filter(id => fs.existsSync(path.join(individualRoot, id, 'SKILL.md')))
}

function normalizeLf(value: string): string {
  return value.replace(/\r\n/g, '\n')
}

export function isInstalledPresetSkillUpToDate(
  presetsRoot: string,
  skillId: string,
  installedDir: string,
): boolean {
  const installedSkillFile = path.join(installedDir, 'SKILL.md')
  if (!fs.existsSync(installedSkillFile)) return false
  const sourceDir = path.join(presetsRoot, 'individual', skillId)
  if (!fs.existsSync(path.join(sourceDir, 'SKILL.md'))) return true
  try {
    const payload = loadLocalWritingSkill({ kind: 'folder', path: sourceDir })
    const installedRaw = fs.readFileSync(installedSkillFile, 'utf8')
    if (normalizeLf(installedRaw) !== normalizeLf(payload.raw)) return false
    const installedManifestPath = path.join(installedDir, WRITING_SKILL_BUNDLE_MANIFEST)
    const expectedManifest = writingSkillBundleManifest(payload.bundledFiles)
    if (!fs.existsSync(installedManifestPath)) {
      return payload.bundledFiles.length === 0
    }
    const installedManifest = fs.readFileSync(installedManifestPath, 'utf8')
    if (normalizeLf(installedManifest) !== normalizeLf(expectedManifest)) return false
    for (const file of payload.bundledFiles) {
      const target = path.join(installedDir, ...file.path.split('/'))
      if (!fs.existsSync(target)) return false
      if (normalizeLf(fs.readFileSync(target, 'utf8')) !== normalizeLf(file.content)) return false
    }
    return true
  } catch {
    return false
  }
}

export function listWritingSkillPresetPacks(
  installedUserSkillNames: ReadonlySet<string>,
  presetsRoot = resolvePresetSkillsRoot(),
  installedRoot?: string,
): WritingSkillPresetPackSummary[] {
  if (!presetsRoot) return []
  return PRESET_PACK_SPECS
    .map(spec => {
      const skillIds = resolvePresetPackSkillIds(presetsRoot, spec)
      const installedIds = skillIds.filter(id => installedUserSkillNames.has(id))
      const installedCount = installedIds.length
      const outdatedCount = installedRoot
        ? installedIds.filter(id => !isInstalledPresetSkillUpToDate(presetsRoot, id, path.join(installedRoot, id))).length
        : 0
      return {
        id: spec.id,
        title: { zhCN: spec.titleZh, enUS: spec.titleEn },
        description: { zhCN: spec.descriptionZh, enUS: spec.descriptionEn },
        skillIds,
        totalCount: skillIds.length,
        installedCount,
        ...(installedRoot ? { outdatedCount } : {}),
      }
    })
    .filter(pack => pack.totalCount > 0)
}

export interface BundledWritingSkillPayload {
  skillId: string
  raw: string
  inspection: WritingSkillInspection
  bundledFiles: readonly WritingSkillBundledFile[]
}

/**
 * 扫描全部已安装但落后于随包内置版本的 Skill（覆盖 index 全部产品线，不局限于 4 个预设包）。
 * 已在仓库标记 `retired: true` 的 Skill 不提醒更新，避免干扰作者。
 */
export function listOutdatedBundledWritingSkills(
  installedUserSkillNames: ReadonlySet<string>,
  presetsRoot = resolvePresetSkillsRoot(),
  installedRoot?: string,
): OutdatedBundledWritingSkill[] {
  if (!presetsRoot || !installedRoot) return []
  const individualRoot = path.join(presetsRoot, 'individual')
  if (!fs.existsSync(individualRoot)) return []
  const outdated: OutdatedBundledWritingSkill[] = []
  const sortedNames = [...installedUserSkillNames].sort((left, right) => left.localeCompare(right))
  for (const skillId of sortedNames) {
    if (!WRITING_SKILL_NAME_PATTERN.test(skillId) || skillId === '.' || skillId === '..') continue
    const sourceDir = path.join(individualRoot, skillId)
    const sourceSkillFile = path.join(sourceDir, 'SKILL.md')
    const installedDir = path.join(installedRoot, skillId)
    const installedSkillFile = path.join(installedDir, 'SKILL.md')
    if (!fs.existsSync(sourceSkillFile) || !fs.existsSync(installedSkillFile)) continue
    if (isInstalledPresetSkillUpToDate(presetsRoot, skillId, installedDir)) continue
    try {
      const bundled = loadLocalWritingSkill({ kind: 'folder', path: sourceDir })
      if (!bundled.inspection.compatible || bundled.inspection.metadata.retired) continue
      const installedRaw = fs.readFileSync(installedSkillFile, 'utf8')
      const installedInspection = inspectWritingSkillMarkdown(installedRaw)
      outdated.push({
        skillId,
        displayName: bundled.inspection.metadata.displayName || bundled.inspection.metadata.name,
        language: bundled.inspection.metadata.language,
        installedAppliesTo: installedInspection.metadata.appliesTo ?? [],
        bundledAppliesTo: bundled.inspection.metadata.appliesTo ?? [],
      })
    } catch {
      // 跳过单个损坏文件夹，不阻断其余内置 Skill 的过期检查。
    }
  }
  return outdated
}

/** 按指定 ID 加载仓库内置 Skill 的最新原文与附带文件，用于预设安装或全量同步。 */
export function loadBundledWritingSkillPayloads(
  skillIds: readonly string[],
  presetsRoot = resolvePresetSkillsRoot(),
): BundledWritingSkillPayload[] {
  if (!presetsRoot) return []
  const individualRoot = path.join(presetsRoot, 'individual')
  const loaded: BundledWritingSkillPayload[] = []
  const seen = new Set<string>()
  for (const skillId of skillIds) {
    if (!WRITING_SKILL_NAME_PATTERN.test(skillId) || skillId === '.' || skillId === '..') continue
    if (seen.has(skillId)) continue
    seen.add(skillId)
    const skillDir = path.join(individualRoot, skillId)
    if (!fs.existsSync(path.join(skillDir, 'SKILL.md'))) continue
    const result = loadLocalWritingSkill({ kind: 'folder', path: skillDir })
    if (!result.inspection.compatible) continue
    loaded.push({
      skillId,
      raw: result.raw,
      inspection: result.inspection,
      bundledFiles: result.bundledFiles,
    })
  }
  return loaded
}

export function loadPresetPackSkillPayloads(
  packId: WritingSkillPresetPackSummary['id'],
  presetsRoot = resolvePresetSkillsRoot(),
): BundledWritingSkillPayload[] {
  if (!presetsRoot) return []
  const spec = PRESET_PACK_SPECS.find(item => item.id === packId)
  if (!spec) return []
  return loadBundledWritingSkillPayloads(resolvePresetPackSkillIds(presetsRoot, spec), presetsRoot)
}

const BUNDLED_SKILLS_SEED_MARKER = '.bundled-skills-seeded.json'

interface PromptSkillsIndexDocument {
  assets?: readonly PromptSkillsIndexAsset[]
  parents?: ReadonlyArray<{ skillId?: string }>
}

function readPresetIndexDocument(root: string): PromptSkillsIndexDocument {
  const indexPath = path.join(root, 'index.json')
  if (!fs.existsSync(indexPath)) return {}
  try {
    return JSON.parse(fs.readFileSync(indexPath, 'utf8')) as PromptSkillsIndexDocument
  } catch {
    return {}
  }
}

/**
 * 列出随包内置目录中所有可安装的活跃写作 Skill（跳过已拆分的父本与已退役条目，
 * 同时包含手动放进 individual/ 的补充 Skill，例如 style-novel-humanizer-zh）。
 */
export function listAllActiveBundledWritingSkillIds(
  presetsRoot = resolvePresetSkillsRoot(),
): string[] {
  if (!presetsRoot) return []
  const individualRoot = path.join(presetsRoot, 'individual')
  if (!fs.existsSync(individualRoot)) return []
  const indexDoc = readPresetIndexDocument(presetsRoot)
  const parentIds = new Set(
    (indexDoc.parents ?? [])
      .map(entry => entry.skillId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  )
  const retiredIds = new Set(
    (indexDoc.assets ?? [])
      .filter(asset => asset.retired)
      .map(asset => asset.skillId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  )

  const skillIds: string[] = []
  for (const entry of fs.readdirSync(individualRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    const skillId = entry.name
    if (!WRITING_SKILL_NAME_PATTERN.test(skillId) || skillId === '.' || skillId === '..') continue
    if (parentIds.has(skillId) || retiredIds.has(skillId)) continue
    if (!fs.existsSync(path.join(individualRoot, skillId, 'SKILL.md'))) continue
    skillIds.push(skillId)
  }
  return skillIds.sort((left, right) => left.localeCompare(right))
}

function isInsideDirectory(parentDir: string, candidatePath: string): boolean {
  const relative = path.relative(parentDir, candidatePath)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function hasAnyInstalledSkill(skillsRoot: string): boolean {
  if (!fs.existsSync(skillsRoot)) return false
  try {
    for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      if (fs.existsSync(path.join(skillsRoot, entry.name, 'SKILL.md'))) return true
    }
  } catch {
    return false
  }
  return false
}

/**
 * 首次在新机器初始化全局数据时，自动把全部活跃的随包内置提示词装入用户 Skill 库，
 * 做到开箱即用；已有 Skill 库或已初始化过时直接跳过，绝不覆盖用户修改或恢复用户删掉的条目。
 */
export function seedBundledWritingSkillsIfFresh(
  velaHome: string,
  presetsRoot = resolvePresetSkillsRoot(),
): { seeded: boolean; installedCount: number } {
  if (!presetsRoot || !velaHome || !fs.existsSync(velaHome)) {
    return { seeded: false, installedCount: 0 }
  }
  const homeInfo = fs.lstatSync(velaHome)
  if (homeInfo.isSymbolicLink() || !homeInfo.isDirectory()) {
    return { seeded: false, installedCount: 0 }
  }

  const markerPath = path.join(velaHome, BUNDLED_SKILLS_SEED_MARKER)
  if (fs.existsSync(markerPath)) {
    return { seeded: false, installedCount: 0 }
  }

  const skillsRoot = path.join(velaHome, 'skills')
  if (fs.existsSync(skillsRoot)) {
    const skillsInfo = fs.lstatSync(skillsRoot)
    if (skillsInfo.isSymbolicLink() || !skillsInfo.isDirectory()) {
      return { seeded: false, installedCount: 0 }
    }
    if (hasAnyInstalledSkill(skillsRoot)) {
      fs.writeFileSync(
        markerPath,
        `${JSON.stringify({ version: 1, seededAt: new Date().toISOString(), skippedExisting: true }, null, 2)}\n`,
        'utf8',
      )
      return { seeded: false, installedCount: 0 }
    }
  } else {
    fs.mkdirSync(skillsRoot, { recursive: true })
  }

  const canonicalSkillsRoot = fs.realpathSync.native(skillsRoot)
  const individualRoot = path.join(presetsRoot, 'individual')
  const activeIds = listAllActiveBundledWritingSkillIds(presetsRoot)
  let installedCount = 0

  for (const skillId of activeIds) {
    const sourceDir = path.join(individualRoot, skillId)
    const targetDir = path.join(canonicalSkillsRoot, skillId)
    if (!isInsideDirectory(canonicalSkillsRoot, targetDir)) continue
    if (fs.existsSync(targetDir)) continue
    try {
      const loaded = loadLocalWritingSkill({ kind: 'folder', path: sourceDir })
      if (!loaded.inspection.compatible || loaded.inspection.metadata.retired) continue
      fs.mkdirSync(targetDir, { recursive: true })
      fs.writeFileSync(
        path.join(targetDir, WRITING_SKILL_BUNDLE_MANIFEST),
        writingSkillBundleManifest(loaded.bundledFiles),
        { encoding: 'utf8', mode: 0o600, flag: 'wx' },
      )
      fs.writeFileSync(path.join(targetDir, 'SKILL.md'), loaded.raw, { encoding: 'utf8', mode: 0o600 })
      for (const file of loaded.bundledFiles) {
        const dest = path.resolve(targetDir, ...file.path.split('/'))
        if (!isInsideDirectory(targetDir, dest)) {
          throw new Error(`Bundled file escapes skill directory: ${file.path}`)
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.writeFileSync(dest, file.content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      }
      installedCount += 1
    } catch (error) {
      fs.rmSync(targetDir, { recursive: true, force: true })
      console.warn(`[Skills] 跳过无法自动安装的内置 Skill (${skillId}):`, error)
    }
  }

  if (installedCount > 0) {
    fs.writeFileSync(
      markerPath,
      `${JSON.stringify({ version: 1, seededAt: new Date().toISOString(), installedCount }, null, 2)}\n`,
      'utf8',
    )
    return { seeded: true, installedCount }
  }
  return { seeded: false, installedCount: 0 }
}
