import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isInstalledPresetSkillUpToDate,
  listWritingSkillPresetPacks,
  loadPresetPackSkillPayloads,
  PRESET_PACK_SPECS,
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
})
