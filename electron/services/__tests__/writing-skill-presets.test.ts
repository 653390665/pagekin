import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isInstalledPresetSkillUpToDate,
  listAllActiveBundledWritingSkillIds,
  listOutdatedBundledWritingSkills,
  listWritingSkillPresetPacks,
  loadBundledWritingSkillPayloads,
  loadPresetPackSkillPayloads,
  PRESET_PACK_SPECS,
  seedBundledWritingSkillsIfFresh,
} from '../writing-skill-presets'

const REPO_PRESETS_ROOT = path.resolve('data/prompt-skills')
const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('writing-skill-presets', () => {
  it('lists curated preset packs backed by real data/prompt-skills assets and counts installed skills', () => {
    const packs = listWritingSkillPresetPacks(new Set(['style-deslop-restrained']), REPO_PRESETS_ROOT)
    expect(packs).toHaveLength(PRESET_PACK_SPECS.length)

    const essentials = packs.find(pack => pack.id === 'style-essentials')
    expect(essentials?.totalCount).toBe(10)
    expect(essentials?.installedCount).toBe(1)

    const serialLong = packs.find(pack => pack.id === 'serial-long')
    expect(serialLong?.totalCount).toBeGreaterThanOrEqual(8)
    expect(serialLong?.skillIds).toContain('asset-xfj-beats-beats-b72693-mode-main')
    expect(serialLong?.skillIds).toContain('asset-xfj-beats-beats-b72693-mode-minor')
  })

  it('loads compatible self-contained SKILL.md payloads for preset installation', () => {
    const payloads = loadPresetPackSkillPayloads('style-essentials', REPO_PRESETS_ROOT)
    expect(payloads).toHaveLength(10)
    for (const item of payloads) {
      expect(item.inspection.compatible).toBe(true)
      expect(item.raw.length).toBeGreaterThan(20)
    }
  })

  it('detects outdated installed preset skills when user copy differs from repo payload', () => {
    const installedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pagekin-preset-outdated-'))
    tempDirs.push(installedRoot)
    const staleSkillDir = path.join(installedRoot, 'asset-xfj-setting-cast-mode-main')
    fs.mkdirSync(staleSkillDir, { recursive: true })
    fs.writeFileSync(path.join(staleSkillDir, 'SKILL.md'), '---\nname: asset-xfj-setting-cast-mode-main\napplies_to: [generate-field-protagonist-profile]\n---\nstale', 'utf8')

    expect(isInstalledPresetSkillUpToDate(REPO_PRESETS_ROOT, 'asset-xfj-setting-cast-mode-main', staleSkillDir)).toBe(false)
    const packs = listWritingSkillPresetPacks(new Set(['asset-xfj-setting-cast-mode-main']), REPO_PRESETS_ROOT, installedRoot)
    const serialLong = packs.find(pack => pack.id === 'serial-long')
    expect(serialLong?.outdatedCount).toBe(1)

    const freshRaw = fs.readFileSync(path.join(REPO_PRESETS_ROOT, 'individual', 'asset-xfj-setting-cast-mode-main', 'SKILL.md'), 'utf8')
    fs.writeFileSync(path.join(staleSkillDir, 'SKILL.md'), freshRaw, 'utf8')
    fs.writeFileSync(path.join(staleSkillDir, 'writing-skill-bundle.json'), JSON.stringify({ version: 1, files: [] }), 'utf8')
    expect(isInstalledPresetSkillUpToDate(REPO_PRESETS_ROOT, 'asset-xfj-setting-cast-mode-main', staleSkillDir)).toBe(true)
  })

  it('lists and loads outdated bundled skills outside the 4 preset packs while skipping retired skills', () => {
    const installedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pagekin-all-outdated-'))
    tempDirs.push(installedRoot)

    // 1) ms-pokemon（不在 4 个预设包内）：旧版指向设定页槽位，仓库最新版指向 character-architecture-details
    const pokemonDir = path.join(installedRoot, 'asset-ms-setting-state')
    fs.mkdirSync(pokemonDir, { recursive: true })
    fs.writeFileSync(
      path.join(pokemonDir, 'SKILL.md'),
      '---\nname: asset-ms-setting-state\ndisplay_name: 沐殇专用宝可梦配角信息卡\ndescription: state\nlanguage: zh-CN\nstage: planning\nkind: guidance\napplies_to: [generate-field-supporting-characters]\n---\nStale pokemon body.',
      'utf8',
    )

    // 2) fire-en（不在 4 个预设包内，en-US）
    const fireDir = path.join(installedRoot, 'asset-xfj-setting-cast-1ed94f-mode-main')
    fs.mkdirSync(fireDir, { recursive: true })
    fs.writeFileSync(
      path.join(fireDir, 'SKILL.md'),
      '---\nname: asset-xfj-setting-cast-1ed94f-mode-main\ndisplay_name: fire角色定制 · 主角 / 重要配角详档\ndescription: cast\nlanguage: en-US\nstage: planning\nkind: guidance\napplies_to: [generate-field-protagonist-profile]\n---\nStale fire body.',
      'utf8',
    )

    // 3) 仓库标记 retired: true 的过期文件：应跳过，避免打扰作者
    const retiredDir = path.join(installedRoot, 'asset-ms-setting-state-cbe96e')
    fs.mkdirSync(retiredDir, { recursive: true })
    fs.writeFileSync(
      path.join(retiredDir, 'SKILL.md'),
      '---\nname: asset-ms-setting-state-cbe96e\ndescription: retired\nlanguage: zh-CN\nstage: planning\n---\nOld retired.',
      'utf8',
    )

    // 4) 用户自建 Skill（仓库不存在）：不列入内置更新清单
    const customDir = path.join(installedRoot, 'my-custom-skill')
    fs.mkdirSync(customDir, { recursive: true })
    fs.writeFileSync(
      path.join(customDir, 'SKILL.md'),
      '---\nname: my-custom-skill\ndescription: custom\nlanguage: zh-CN\nstage: drafting\n---\nCustom.',
      'utf8',
    )

    const installed = new Set([
      'asset-ms-setting-state',
      'asset-xfj-setting-cast-1ed94f-mode-main',
      'asset-ms-setting-state-cbe96e',
      'my-custom-skill',
    ])

    const outdated = listOutdatedBundledWritingSkills(installed, REPO_PRESETS_ROOT, installedRoot)
    expect(outdated.map(item => item.skillId)).toEqual([
      'asset-ms-setting-state',
      'asset-xfj-setting-cast-1ed94f-mode-main',
    ])
    expect(outdated[0]).toMatchObject({
      skillId: 'asset-ms-setting-state',
      language: 'zh-CN',
      installedAppliesTo: ['generate-field-supporting-characters'],
      bundledAppliesTo: ['character-architecture-details'],
    })

    const payloads = loadBundledWritingSkillPayloads(outdated.map(item => item.skillId), REPO_PRESETS_ROOT)
    expect(payloads).toHaveLength(2)
    for (const payload of payloads) {
      const targetDir = path.join(installedRoot, payload.skillId)
      fs.writeFileSync(path.join(targetDir, 'SKILL.md'), payload.raw, 'utf8')
      fs.writeFileSync(
        path.join(targetDir, 'writing-skill-bundle.json'),
        JSON.stringify({ version: 1, files: payload.bundledFiles.map(f => ({ path: f.path, sha256: '' })) }),
        'utf8',
      )
    }

    expect(listOutdatedBundledWritingSkills(installed, REPO_PRESETS_ROOT, installedRoot)).toEqual([])
  })

  it('auto-seeds all active bundled skills including style-novel-humanizer-zh on fresh global data root only once', () => {
    const velaHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pagekin-fresh-seed-'))
    tempDirs.push(velaHome)

    const activeIds = listAllActiveBundledWritingSkillIds(REPO_PRESETS_ROOT)
    expect(activeIds.length).toBeGreaterThanOrEqual(110)
    expect(activeIds).toContain('style-novel-humanizer-zh')
    expect(activeIds).toContain('style-deslop-restrained')
    expect(activeIds).not.toContain('asset-ms-setting-state-cbe96e')
    expect(activeIds).not.toContain('asset-xfj-setting-cast')

    const first = seedBundledWritingSkillsIfFresh(velaHome, REPO_PRESETS_ROOT)
    expect(first.seeded).toBe(true)
    expect(first.installedCount).toBeGreaterThanOrEqual(110)
    expect(fs.existsSync(path.join(velaHome, 'skills', 'style-novel-humanizer-zh', 'SKILL.md'))).toBe(true)

    // Deleting a skill after initial seed must not bring it back on next launch.
    fs.rmSync(path.join(velaHome, 'skills', 'style-novel-humanizer-zh'), { recursive: true, force: true })
    const second = seedBundledWritingSkillsIfFresh(velaHome, REPO_PRESETS_ROOT)
    expect(second).toEqual({ seeded: false, installedCount: 0 })
    expect(fs.existsSync(path.join(velaHome, 'skills', 'style-novel-humanizer-zh'))).toBe(false)
  })
})
