import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { WritingSkillPresetPackSummary } from '../../src/shared/ipc-channels'
import type { WritingSkillBundledFile, WritingSkillInspection } from '../../src/shared/writing-skills'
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
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'presets', 'skills')]
    : [
        path.join(app.getAppPath(), 'data', 'prompt-skills'),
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

export function loadPresetPackSkillPayloads(
  packId: WritingSkillPresetPackSummary['id'],
  presetsRoot = resolvePresetSkillsRoot(),
): Array<{
  skillId: string
  raw: string
  inspection: WritingSkillInspection
  bundledFiles: readonly WritingSkillBundledFile[]
}> {
  if (!presetsRoot) return []
  const spec = PRESET_PACK_SPECS.find(item => item.id === packId)
  if (!spec) return []
  const skillIds = resolvePresetPackSkillIds(presetsRoot, spec)
  const individualRoot = path.join(presetsRoot, 'individual')
  const loaded: Array<{
    skillId: string
    raw: string
    inspection: WritingSkillInspection
    bundledFiles: readonly WritingSkillBundledFile[]
  }> = []
  for (const skillId of skillIds) {
    const skillDir = path.join(individualRoot, skillId)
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
