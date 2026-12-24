import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { useEditorStore } from '../../../stores/editor-store'
import { useLayoutStore } from '../../../stores/layout-store'
import { useLocaleStore } from '../../../stores/locale-store'
import { useProjectStore } from '../../../stores/project-store'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { parseSkillMd, skillRegistry } from '../../../services/agent/skill-registry'
import SkillSettings, { VISIBLE_WRITING_SKILL_SLOT_COUNT } from '../SkillSettings'
import { leaveSettings } from '../unsaved-settings'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLDivElement | undefined
const invoke = vi.fn()
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()
const originalLayoutState = useLayoutStore.getState()
const originalEditorState = useEditorStore.getState()

const localInspection = {
  candidateId: 'candidate-1',
  sourceKind: 'folder',
  sourceName: 'scene-voice',
  contentSha256: 'a'.repeat(64),
  metadata: { name: 'scene-voice', description: 'Keep a steady narrative voice', language: 'bilingual' },
  compatible: true,
  reasons: [],
  suggestedStage: 'drafting',
  utf8Bytes: 2048,
  bundledFiles: ['references/voice.md'],
  unbundledReferences: [] as string[],
  skippedFiles: ['scripts/lint.py'],
}

function ipcResult(channel: string) {
  if (channel === 'skills:list-user') return []
  if (channel === 'skills:list-presets') return []
  if (channel === 'skills:list-outdated-bundled') return []
  if (channel === 'fs:list-dir') return []
  if (channel === 'fs:check-exists') return false
  if (channel === 'fs:read-file') return { success: false, content: '', error: 'missing' }
  if (channel === 'fs:write-file') return { success: true }
  if (channel === 'config:set') return { success: true }
  if (channel === 'skills:pick-local') return { success: true, cancelled: false, inspection: localInspection }
  if (channel === 'skills:install-local') return { success: true, skill: { name: 'scene-voice' } }
  if (channel === 'skills:inspect-github') return {
    success: true,
    inspection: {
      sourceUrl: 'https://github.com/acme/scene-craft',
      resolvedUrl: 'https://raw.githubusercontent.com/acme/scene-craft/main/SKILL.md',
      metadata: { name: 'scene-craft', description: 'Concrete scene craft', language: 'en-US' },
      compatible: true,
      reasons: [],
      suggestedStage: 'drafting',
      utf8Bytes: 128,
    },
  }
  throw new Error(`Unexpected IPC channel ${channel}`)
}

/** 声明只覆盖「情节大纲」的 Skill。测试「默认只显示适用这一步」的两条分支都靠它。 */
function plotOutlineSkill() {
  return {
    name: 'plot-outline',
    baseDir: 'managed://skills/plot-outline',
    filePath: 'managed://skills/plot-outline/SKILL.md',
    content: [
      '---', 'name: plot-outline', 'description: Long plot outline', 'language: bilingual',
      'stage: planning', 'kind: guidance', 'applies_to: [generate-plot-architecture]', '---', 'Outline only.',
    ].join('\n'),
    bundle: { status: 'none' },
  }
}

/** 没写 applies_to 的 Skill：按旧语义在每个注入点都注入。 */
function universalSkill(name: string) {
  return {
    name,
    baseDir: `managed://skills/${name}`,
    filePath: `managed://skills/${name}/SKILL.md`,
    content: `---\nname: ${name}\ndescription: ${name}\nlanguage: bilingual\nstage: drafting\nkind: guidance\n---\nGuide.`,
    bundle: { status: 'none' },
  }
}

beforeEach(async () => {
  invoke.mockImplementation(async (channel: string) => ipcResult(channel))
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => {}, once: () => {}, send: () => {} },
  })
  useLocaleStore.setState({ locale: 'en-US' })
  useProjectStore.setState({
    currentProject: {
      id: 'skill-project',
      name: 'Skill project',
      path: 'C:/novels/skill-project',
      sessionLease: 'skill-project-lease',
      novelConfig: {},
    } as never,
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(<SkillSettings />))
  await act(async () => {
    await vi.waitFor(() => expect(container?.querySelector('option[value^="builtin:"]')).not.toBeNull())
  })
  // 库里按产品线分组，散件组默认收起。测试用的 Skill 都没有 line_label，
  // 会落进散件组，所以展开一次再断言。
  const expandAll = [...(container?.querySelectorAll('button') ?? [])]
    .find(button => button.textContent === 'Expand all')
  if (expandAll) await act(async () => expandAll.click())
})

afterEach(async () => {
  await act(async () => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
  useProjectStore.setState(originalProjectState)
  useLocaleStore.setState(originalLocaleState)
  vi.restoreAllMocks()
})

async function expandManualImport() {
  const toggle = container?.querySelector<HTMLButtonElement>('[data-toggle-manual-import]')
  if (toggle?.getAttribute('aria-expanded') !== 'true') {
    await act(async () => toggle?.click())
  }
}

describe('writing skill settings', () => {
  it('collapses manual local/GitHub import by default and expands it on demand', async () => {
    expect(container?.querySelector('[data-toggle-manual-import]')?.getAttribute('aria-expanded')).toBe('false')
    expect(page.getByRole('button', { name: 'Choose folder' }).query()).toBeNull()
    expect(page.getByLabelText('GitHub skill URL').query()).toBeNull()

    await expandManualImport()
    expect(container?.querySelector('[data-toggle-manual-import]')?.getAttribute('aria-expanded')).toBe('true')
    await expect.element(page.getByRole('button', { name: 'Choose folder' })).toBeVisible()
    await expect.element(page.getByLabelText('GitHub skill URL')).toBeVisible()
  })

  it('inspects a local skill folder picked in the main process and lists what it merges and skips', async () => {
    await expandManualImport()
    await act(async () => page.getByRole('button', { name: 'Choose folder' }).click())
    const card = page.getByRole('group', { name: 'Skill to install' })
    await expect.element(card.getByText('scene-voice', { exact: true })).toBeVisible()
    await expect.element(card.getByText(/references\/voice\.md/u)).toBeVisible()
    await expect.element(card.getByText(/scripts\/lint\.py/u)).toBeVisible()
    expect(invoke).toHaveBeenCalledWith('skills:pick-local', 'folder')
    await expect.element(page.getByRole('button', { name: 'Confirm install' })).toBeEnabled()
  })

  it('lists links the skill cites but cannot install while still allowing installation', async () => {
    invoke.mockImplementation(async (channel: string) => channel === 'skills:pick-local'
      ? { success: true, cancelled: false, inspection: { ...localInspection, unbundledReferences: ['FORMS.md', 'image.png'] } }
      : ipcResult(channel))
    await expandManualImport()
    await act(async () => page.getByRole('button', { name: 'Choose folder' }).click())
    const card = page.getByRole('group', { name: 'Skill to install' })
    await expect.element(card.getByText(/the model cannot see them: FORMS\.md, image\.png/u)).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Confirm install' })).toBeEnabled()

    // text 是稳定函数，切换语言不触发重渲染；重新检查一次让卡片按中文重绘。
    useLocaleStore.setState({ locale: 'zh-CN' })
    await act(async () => page.getByRole('button', { name: 'Choose folder' }).click())
    await expect.element(page.getByRole('group', { name: '待安装的 Skill' })
      .getByText('SKILL.md 引用了这些文件，但它们不会随 Skill 安装，模型看不到：FORMS.md、image.png')).toBeVisible()
  })

  it('installs a local candidate by its id after the application confirmation', async () => {
    await expandManualImport()
    await act(async () => page.getByRole('button', { name: 'Choose file' }).click())
    await expect.element(page.getByRole('group', { name: 'Skill to install' })).toBeVisible()
    await act(async () => page.getByRole('button', { name: 'Confirm install' }).click())
    await act(async () => page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click())
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('skills:install-local', 'candidate-1'))
    expect(invoke).toHaveBeenCalledWith('skills:pick-local', 'file')
    expect(invoke).not.toHaveBeenCalledWith('skills:install-github', expect.anything())
    await vi.waitFor(() => expect(page.getByRole('group', { name: 'Skill to install' }).query()).toBeNull())
  })

  it('drops the candidate the main process discarded when installation fails', async () => {
    let answerInstall: (result: { success: false; error: string }) => void = () => {}
    const installRequested = new Promise<void>(requested => {
      invoke.mockImplementation(async (channel: string) => channel === 'skills:install-local'
        ? new Promise(answer => { answerInstall = answer; requested() })
        : ipcResult(channel))
    })
    await expandManualImport()
    await act(async () => page.getByRole('button', { name: 'Choose folder' }).click())
    await act(async () => page.getByRole('button', { name: 'Confirm install' }).click())
    await act(async () => page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click())
    await installRequested
    await act(async () => answerInstall({
      success: false,
      error: 'The skill files could not be written, so nothing was installed. Choose the skill again to retry.',
    }))

    expect(page.getByRole('alert').element()).toHaveTextContent(/Choose the skill again to retry/u)
    expect(page.getByRole('group', { name: 'Skill to install' }).query()).toBeNull()
    const leave = vi.fn()
    leaveSettings(leave)
    expect(leave).toHaveBeenCalledOnce()
  })

  it('keeps the page unchanged when the picker is cancelled and shows main-process errors', async () => {
    invoke.mockImplementation(async (channel: string) => channel === 'skills:pick-local'
      ? { success: true, cancelled: true }
      : ipcResult(channel))
    await expandManualImport()
    await act(async () => page.getByRole('button', { name: 'Choose folder' }).click())
    expect(page.getByRole('group', { name: 'Skill to install' }).query()).toBeNull()
    expect(page.getByRole('alert').query()).toBeNull()

    invoke.mockImplementation(async (channel: string) => channel === 'skills:pick-local'
      ? { success: false, error: 'The skill contains a symbolic link or junction and was rejected' }
      : ipcResult(channel))
    await act(async () => page.getByRole('button', { name: 'Choose folder' }).click())
    await expect.element(page.getByRole('alert')).toHaveTextContent(/symbolic link/u)
  })

  it('marks an installed skill whose reference files were damaged and keeps it out of stage bindings', async () => {
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'scene-voice',
          baseDir: 'managed://skills/scene-voice',
          filePath: 'managed://skills/scene-voice/SKILL.md',
          content: '---\nname: scene-voice\ndescription: Keep a steady narrative voice\n---\nFollow references/voice.md.',
          bundle: { status: 'damaged' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const library = page.getByRole('region', { name: 'Skill library' })
    await expect.element(library.getByText('Damaged', { exact: true })).toBeVisible()
    await expect.element(library.getByText(/uninstall and import the skill again/u)).toBeVisible()
    expect(container?.querySelector('option[value="user:scene-voice"]')).toBeNull()
  })

  it('keeps a skill whose writing language differs from the book out of the binding selects', async () => {
    // 主进程在来源快照阶段会拒掉语言不匹配的 Skill（GENERATION_SKILL_INCOMPATIBLE）。
    // 界面若仍把它列进下拉，作者绑得上、生成时才失败，而且报错点离「绑定」很远。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'english-voice',
          baseDir: 'managed://skills/english-voice',
          filePath: 'managed://skills/english-voice/SKILL.md',
          content: '---\nname: english-voice\ndescription: English prose rhythm\nlanguage: en-US\nstage: drafting\n---\nKeep sentences short.',
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    // beforeEach 里这个项目没有写 writingLanguage，于是按 zh-CN 计。
    //
    // 它既要进不了下拉，也不该出现在库里：这件事在这本书里根本绑不上，
    // 列出来只是噪声。以前库里照列，中文书里会出现一整屏「Language mismatch」。
    await vi.waitFor(() => {
      const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
      expect(library?.textContent).not.toContain('English prose rhythm')
    })
    expect(container?.querySelector('option[value="user:english-voice"]')).toBeNull()
  })

  it('offers a bilingual skill to either language', async () => {
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'scene-voice',
          baseDir: 'managed://skills/scene-voice',
          filePath: 'managed://skills/scene-voice/SKILL.md',
          content: '---\nname: scene-voice\ndescription: Steady narrative voice\nlanguage: bilingual\nstage: drafting\n---\nStay close to the scene.',
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:scene-voice"]')).not.toBeNull())
  })

  it('marks a skill limited to specific injection points in the binding selects', async () => {
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'plot-outline',
          baseDir: 'managed://skills/plot-outline',
          filePath: 'managed://skills/plot-outline/SKILL.md',
          content: '---\nname: plot-outline\ndescription: Long plot outline\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [generate-plot-architecture]\n---\nOutline only.',
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    // applies_to 只在日志与 frontmatter 里看得到时，作者会以为「绑了没生效」。
    await vi.waitFor(() => {
      const option = container?.querySelector('option[value="user:plot-outline"]')
      expect(option?.textContent).toContain('(specific steps only)')
    })
  })

  it('keeps a pre-split parent out of the selects and says how to rebind', async () => {
    // 父本正文是两条分支拼起来的原文。它能装、能绑，但绑它等于退回拆分前，
    // 而且名字和两条分支几乎一样——所以默认不给选。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'cast-parent',
          baseDir: 'managed://skills/cast-parent',
          filePath: 'managed://skills/cast-parent/SKILL.md',
          content: '---\nname: cast-parent\ndescription: Cast cards\nlanguage: bilingual\nstage: planning\nkind: guidance\nsuperseded_by: [user:cast-main, user:cast-minor]\n---\nBoth branches.',
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const library = page.getByRole('region', { name: 'Skill library' })
    expect(container?.querySelector('option[value="user:cast-parent"]')).toBeNull()
    expect(library.query()?.textContent).not.toContain('Both branches.')
    await act(async () => {
      await page.getByRole('button', { name: /Show archived \(1\)/ }).click()
    })
    await expect.element(library.getByText(/pre-split parent/u)).toBeVisible()
    await expect.element(library.getByText(/user:cast-main, user:cast-minor/u)).toBeVisible()
    // 下拉里仍然不出现——否则作者在三个几乎同名的选项里选，选错就退回拆分前。
    expect(container?.querySelector('option[value="user:cast-parent"]')).toBeNull()
  })

  it('still shows a pre-split parent that is already bound, and tells the author what to rebind', async () => {
    // 已经绑了父本的项目不能把选项藏掉：那会让 select 的 value 指向不存在的 option，
    // 界面显示成「不启用」，而实际绑定还在，工作流起不来时作者完全看不懂。
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [{
        name: 'cast-parent',
        baseDir: 'managed://skills/cast-parent',
        filePath: 'managed://skills/cast-parent/SKILL.md',
        content: '---\nname: cast-parent\ndescription: Cast cards\nlanguage: bilingual\nstage: planning\nkind: guidance\nsuperseded_by: [user:cast-main, user:cast-minor]\n---\nBoth branches.',
        bundle: { status: 'none' },
      }]
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return { success: true, content: JSON.stringify({ version: 3, bindings: { 'plot-outline:chapter': { guidance: 'user:cast-parent' } } }) }
      }
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:cast-parent"]')).not.toBeNull())
    const select = container?.querySelector<HTMLSelectElement>('select[aria-label="Plot outline guidance skill"]')
    await vi.waitFor(() => expect(select?.value).toBe('user:cast-parent'))
    // 两处提示：绑定控件旁（可执行）与库里（解释这是什么）。
    const bindings = container?.querySelector('section[aria-labelledby="writing-skill-bindings-title"]')
    expect(bindings?.textContent).toContain('contains both branches')
    expect(bindings?.textContent).toContain('user:cast-main, user:cast-minor')
  })

  it('asks before binding a report-type skill', async () => {
    // 拆书类产出的是 4000 字报告，绑死会与 JSON 合同抢话。装盘时打印过一次，之后就没有提示了。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'book-breakdown',
          baseDir: 'managed://skills/book-breakdown',
          filePath: 'managed://skills/book-breakdown/SKILL.md',
          content: '---\nname: book-breakdown\ndescription: Breakdown report\nlanguage: bilingual\nstage: planning\nkind: guidance\nbind_recommendation: advisory\n---\nWrite a long report.',
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:book-breakdown"]')).not.toBeNull())
    await act(async () => {
      await page.getByLabelText('Chapter blueprints guidance skill').selectOptions('user:book-breakdown')
    })
    // 取消：不写绑定文件。
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await act(async () => page.getByRole('button', { name: 'Cancel' }).click())
    await vi.waitFor(() => expect(page.getByRole('dialog').query()).toBeNull())
    expect(invoke).not.toHaveBeenCalledWith('fs:write-file', expect.anything(), expect.anything(), expect.anything())
  })

  it('describes a shape-conflict skill as a format problem, not as an analysis report', async () => {
    // 章纲类被标 advisory 的原因是「输出格式与那一步的 JSON 合同对不上」，
    // 不是「产出的是分析报告」。用同一句话解释两者，作者看到章纲会说
    // 「我装的是章纲，怎么说是报告」。

    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'pokemon-beats',
          baseDir: 'managed://skills/pokemon-beats',
          filePath: 'managed://skills/pokemon-beats/SKILL.md',
          content: '---\nname: pokemon-beats\ndescription: Pokemon chapter beats\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [chapter-blueprint-directory]\nbind_recommendation: advisory\nadvisory_reason: shape-conflict\n---\nOutput a markdown beat sheet.',
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:pokemon-beats"]')).not.toBeNull())

    // 下拉里的短标签：格式冲突，不是报告型。这个是英文测试环境，文案是 (format conflict)。
    expect(container?.querySelector('option[value="user:pokemon-beats"]')?.textContent)
      .toContain('format conflict')
    expect(container?.querySelector('option[value="user:pokemon-beats"]')?.textContent)
      .not.toContain('(report)')

    // 库卡片的警示句说的是「字段数对不上」，不是「分析报告」。
    // 卡片和下拉是两处独立渲染，只说对一处仍然会让作者困惑。
    const text = container!.textContent ?? ''
    expect(text).toContain('dossier of a dozen-plus sections')
    expect(text, '角色卡不该被说成分析报告').not.toContain('Produces an analysis report')
  })

  it('shows the four-axis tags so a skill is recognisable without reading its name', async () => {
    // 原始资产声明了 format / domain / styles，但以前装配时丢掉了，
    // 装到应用里只剩名字。现在它们写进 SKILL.md 并在库里显示。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'cthulhu-beats',
          baseDir: 'managed://skills/cthulhu-beats',
          filePath: 'managed://skills/cthulhu-beats/SKILL.md',
          content: [
            '---',
            'name: cthulhu-beats',
            'description: Cthulhu chapter beats',
            'language: bilingual',
            'stage: planning',
            'kind: guidance',
            'format: long',
            '---',
            'Beats.',
          ].join('\n'),
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const library = page.getByRole('region', { name: 'Skill library' })
    // 只显示形态。题材与语体是 ingest 猜的，已从产物和界面上去掉。
    await expect.element(library.getByText('Long-form', { exact: true })).toBeVisible()
    // 「长篇 · 克苏鲁」这种拼接行已经不存在了。
    expect(library.element().textContent ?? '').not.toContain('Long-form · ')
    // 语体 chips 也没有了。
    expect(library.element().textContent ?? '').not.toContain('Tomato')
  })

  it('omits the tag line when a skill has no format', async () => {
    // 内置 Skill 没有 format；不能显示成空字符串或“undefined”。
    const library = page.getByRole('region', { name: 'Skill library' })
    await expect.element(library.getByText('Long-form Continuity and Scene Progression')).toBeVisible()
    expect(library.element().textContent ?? '').not.toContain('undefined')
  })

  it('filters the binding selects by tag, and labels the select when a hidden skill is bound', async () => {
    // planning/guidance 装全后有 122 个 option。没有搜索就只能滚。
    // 已绑的那条被筛掉时，它的 option 会保留（否则 select 显示成「不启用」，而绑定还在）。
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [
        {
          name: 'cthulhu-beats',
          baseDir: 'managed://skills/cthulhu-beats',
          filePath: 'managed://skills/cthulhu-beats/SKILL.md',
          content: [
            '---', 'name: cthulhu-beats', 'display_name: Cthulhu beats', 'description: Cthulhu beats', 'language: bilingual',
            'stage: planning', 'kind: guidance', 'format: long', '---', 'Beats.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
        {
          name: 'pokemon-beats',
          baseDir: 'managed://skills/pokemon-beats',
          filePath: 'managed://skills/pokemon-beats/SKILL.md',
          content: [
            '---', 'name: pokemon-beats', 'display_name: Pokemon beats', 'description: Pokémon beats', 'language: bilingual',
            'stage: planning', 'kind: guidance', 'format: short', '---', 'Beats.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
        {
          name: 'pokemon-world',
          baseDir: 'managed://skills/pokemon-world',
          filePath: 'managed://skills/pokemon-world/SKILL.md',
          content: [
            '---', 'name: pokemon-world', 'display_name: Pokemon world', 'description: Pokémon world', 'language: bilingual',
            'stage: planning', 'kind: guidance', 'format: short', '---', 'World.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
      ]
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return { success: true, content: JSON.stringify({ version: 3, bindings: { 'plot-outline:chapter': { guidance: 'user:pokemon-beats' } } }) }
      }
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:cthulhu-beats"]')).not.toBeNull())

    // 按名字筛（题材标签已经没有了，作者也只能靠名字认）。
    await act(async () => {
      await page.getByLabelText('Filter skills').fill('cthulhu')
    })
    // 只留下克苏鲁那条；未绑的 pokemon-world 被筛掉。
    await vi.waitFor(() => {
      expect(container?.querySelector('option[value="user:cthulhu-beats"]')).not.toBeNull()
      expect(container?.querySelector('option[value="user:pokemon-world"]')).toBeNull()
    })
    // 已绑的 pokemon-beats 仍在下拉里，select 的 value 才指得到实体。
    expect(container?.querySelector('option[value="user:pokemon-beats"]')).not.toBeNull()
    const boundSelect = container?.querySelector<HTMLSelectElement>('select[aria-label="Plot outline guidance skill"]')
    expect(boundSelect?.value).toBe('user:pokemon-beats')

    await act(async () => page.getByLabelText('Filter skills').fill(''))
    await vi.waitFor(() => expect(container?.querySelector('option[value="user:pokemon-beats"]')).not.toBeNull())
  })

  it('shows the mutex note when two skills in one slot require opposite things', async () => {
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'short-direct',
          baseDir: 'managed://skills/short-direct',
          filePath: 'managed://skills/short-direct/SKILL.md',
          content: [
            '---', 'name: short-direct', 'description: One-shot short', 'language: bilingual',
            'stage: drafting', 'kind: guidance',
            'slot_mutex: ["【风华出品】短篇专用，一键生成正文（第三步）"]', '---', 'Write it in one pass.',
          ].join('\n'),
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const library = page.getByRole('region', { name: 'Skill library' })
    await expect.element(library.getByText(/Same slot, opposite requirements/u)).toBeVisible()
    await expect.element(library.getByText(/短篇专用，一键生成正文/u)).toBeVisible()
  })

  it('groups the binding options by product line and leaves loose skills in their own group', async () => {
    // 装全之后一格仍有几十条，平铺成一个下拉没法选。按产品线分组（optgroup），
    // 散件单独一组排最后，并标出作者。四个 Skill 都声明覆盖「情节大纲」，
    // 否则它们会被收进「其他（不会在这一步生效）」——那正是默认该折叠的地方。
    const make = (name: string, extra: string) => ({
      name,
      baseDir: `managed://skills/${name}`,
      filePath: `managed://skills/${name}/SKILL.md`,
      content: [
        '---', `name: ${name}`, `description: ${name}`, 'language: bilingual',
        'stage: planning', 'kind: guidance', 'applies_to: [generate-plot-architecture]', extra, '---', 'Body.',
      ].join('\n'),
      bundle: { status: 'none' },
    })
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [
        make('ms-world', 'author: "沐殇"\nline: "ms-cthulhu"\nline_label: "沐殇 · 克苏鲁求生"'),
        make('ms-beats', 'author: "沐殇"\nline: "ms-cthulhu"\nline_label: "沐殇 · 克苏鲁求生"'),
        make('xfj-world', 'author: "小飞鸡"\nline: "xfj-long"\nline_label: "小飞鸡 · 中文长篇通用"'),
        make('lwl-outline', 'author: "lwl"\nline: "(散件)"\nline_label: "散件（不属于任何产品线）"'),
      ]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:lwl-outline"]')).not.toBeNull())
    const groups = [...(container?.querySelectorAll('select[aria-label="Plot outline guidance skill"] optgroup') ?? [])]
      .map(group => group.getAttribute('label') ?? '')
    expect(groups).toContain('沐殇 · 克苏鲁求生（2）')
    expect(groups).toContain('小飞鸡 · 中文长篇通用（1）')
    // 散件固定最后。内置 Skill 没有 line_label 也没有 applies_to，会归到「全注入」组，
    // 那一组排在所有具名产品线之后——它的名字以 Other 开头。
    expect(groups.at(-1)?.startsWith('Other')).toBe(true)
  })

  it('shows how many of the binding slots are bound and can unbind them all', async () => {
    // 122 份装进应用后「绑了什么」比「有哪些」更难看清，所以给一个总览 + 一键清空。
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return {
          success: true,
          content: JSON.stringify({
            version: 3,
            bindings: {
              'generate-core-seed': { guidance: 'builtin:long-form-continuity' },
              'chapter-draft': { guidance: 'builtin:long-form-continuity', style: 'builtin:natural-prose-refinement' },
            },
          }),
        }
      }
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    // 总数写成 2 × purpose 数：加注入点时这条断言跟着数据走，不会变成一个没人核对的旧数字。
    const slots = VISIBLE_WRITING_SKILL_SLOT_COUNT
    await expect.element(page.getByText(`3 of ${slots} slots bound`)).toBeVisible()
    await act(async () => page.getByRole('button', { name: 'Unbind all' }).click())
    await act(async () => page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click())
    // 三格各写一次 null。
    await vi.waitFor(() => {
      const writes = invoke.mock.calls.filter(([channel]) => channel === 'fs:write-file')
      expect(writes).toHaveLength(3)
    })
    await vi.waitFor(() => expect(page.getByText(`3 of ${slots} slots bound`).query()).toBeNull())
  })

  it('groups loose skills by author instead of piling them into one bucket', async () => {
    // 44 份散件分属 8 个作者。全塞进「散件（不属于任何产品线）」一组时，
    // 下拉里会出现一个 44 项的单组，等于没有分组。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [
        {
          name: 'feng-prompt',
          baseDir: 'managed://skills/feng-prompt',
          filePath: 'managed://skills/feng-prompt/SKILL.md',
          content: [
            '---', 'name: feng-prompt', 'display_name: Feng prompt', 'description: Feng',
            'language: bilingual', 'stage: planning', 'kind: guidance',
            'author: Feng', 'line: "(散件)"', 'line_label: "Loose (not part of a product line)"',
            '---', 'Body.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
        {
          name: 'lwl-prompt',
          baseDir: 'managed://skills/lwl-prompt',
          filePath: 'managed://skills/lwl-prompt/SKILL.md',
          content: [
            '---', 'name: lwl-prompt', 'display_name: Lwl prompt', 'description: Lwl',
            'language: bilingual', 'stage: planning', 'kind: guidance',
            'author: lwl', 'line: "(散件)"', 'line_label: "Loose (not part of a product line)"',
            '---', 'Body.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
      ]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => {
      const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
      expect(library?.textContent).toContain('Loose · Feng')
      expect(library?.textContent).toContain('Loose · lwl')
    })
    const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    // 不该再出现把所有散件揉在一起的那个笼统组名。
    expect(library?.textContent).not.toContain('Loose (not part of a product line)')
  })

  it('shows only one notice per card, so warnings never stack', async () => {
    // 一份 Skill 可能同时命中 advisory + 互斥 + 语言不符。以前每种各占一段，
    // 卡片上堆两三段红字，读起来像三件互不相干的事；其实它们都在回答「要不要绑」。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'noisy',
          baseDir: 'managed://skills/noisy',
          filePath: 'managed://skills/noisy/SKILL.md',
          content: [
            '---', 'name: noisy', 'display_name: Noisy beats', 'description: Noisy',
            'language: bilingual', 'stage: planning', 'kind: guidance',
            'applies_to: [chapter-blueprint-directory]',
            'bind_recommendation: advisory', 'advisory_reason: shape-conflict',
            'slot_mutex: ["Another skill"]',
            '---', 'Beats.',
          ].join('\n'),
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => {
      const text = container?.textContent ?? ''
      expect(text).toContain('dossier of a dozen-plus sections')
    })
    const text = container?.textContent ?? ''
    // 互斥那条被更严重的一条盖住了，不再堆在卡片上。
    expect(text).not.toContain('opposite requirements')
  })

  it('orders skills inside a group by series then step, so a chain reads top to bottom', async () => {
    // 作者在标题里标了「（第一步）（第二步）」，这是链路顺序的唯一硬证据。
    // 同一组里如果混着两个系列，必须先把系列分开，否则两个「第一步」会挨在一起，
    // 看着像一条连续的链，其实是两条。
    const base = (name: string, displayName: string, extra: string[]) => ({
      name,
      baseDir: `managed://skills/${name}`,
      filePath: `managed://skills/${name}/SKILL.md`,
      content: [
        '---',
        `name: ${name}`,
        `display_name: ${displayName}`,
        `description: ${displayName}`,
        'language: bilingual',
        'stage: planning',
        'kind: guidance',
        'author: Same Author',
        'line: "(散件)"',
        'line_label: "Loose (not part of a product line)"',
        ...extra,
        '---',
        'Body.',
      ].join('\n'),
      bundle: { status: 'none' },
    })
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [
        // 故意打乱顺序：B 系列第一步、A 系列第二步、A 系列第一步、B 系列第二步
        base('b-one', 'B one', ['step: 1', 'series: "B series"']),
        base('a-two', 'A two', ['step: 2', 'series: "A series"']),
        base('a-one', 'A one', ['step: 1', 'series: "A series"']),
        base('b-two', 'B two', ['step: 2', 'series: "B series"']),
      ]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => {
      const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
      expect(library?.textContent).toContain('A one')
    })

    // 取库里所有卡片的标题顺序。
    const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    const order = [...(library?.querySelectorAll('span') ?? [])]
      .map(node => node.textContent ?? '')
      .filter(label => /^[ABV] (one|two)$/.test(label))
    // A 系列的两步必须相邻且按步号；B 系列同理。
    const aFirst = order.indexOf('A one')
    const aSecond = order.indexOf('A two')
    const bFirst = order.indexOf('B one')
    const bSecond = order.indexOf('B two')
    expect(aFirst).toBeLessThan(aSecond)
    expect(bFirst).toBeLessThan(bSecond)
    // A 系列整体在 B 系列之前（按系列名排序）。
    expect(aSecond).toBeLessThan(bFirst)
  })

  it('hides an older version from the selects and points to the newer one', async () => {
    // 「沐殇定制」5 份是小飞鸡 2025-11 做的，沐殇 2025-12 扩写成「沐殇专用」并持续更新。
    // 以沐殇版为准：旧版默认不给绑（否则作者会绑到没在维护的那份）。
    const skill = (name: string, displayName: string, extra: string[]) => ({
      name,
      baseDir: `managed://skills/${name}`,
      filePath: `managed://skills/${name}/SKILL.md`,
      content: [
        '---',
        `name: ${name}`,
        `display_name: ${displayName}`,
        `description: ${displayName}`,
        'language: bilingual',
        'stage: planning',
        'kind: guidance',
        'author: Same Author',
        'applies_to: [chapter-blueprint-directory]',
        ...extra,
        '---',
        'Body.',
      ].join('\n'),
      bundle: { status: 'none' },
    })
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [
        skill('new-beats', 'New beats', []),
        skill('old-beats', 'Old beats', ['superseded_by: ["user:new-beats"]', 'superseded_kind: newer-version']),
      ]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => {
      expect(container?.querySelector('option[value="user:new-beats"]')).not.toBeNull()
    })
    // 新版在下拉里，旧版不在。
    expect(container?.querySelector('option[value="user:old-beats"]')).toBeNull()

    // 旧版卡片默认隐藏在归档切换后，展开「Show archived」后说清「已有更新版本」而不是「拆分前父本」。
    const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    expect(library?.textContent).not.toContain('Old beats')
    await act(async () => {
      await page.getByRole('button', { name: /Show archived \(1\)/ }).click()
    })
    expect(library?.textContent).toContain('Old beats')
    expect(library?.textContent).toContain('newer version exists')
    expect(library?.textContent).not.toContain('pre-split parent')
  })

  it('tells a style skill it belongs to the drafting style slot, not "every step"', async () => {
    // style 档没有 applies_to，会落进「所属阶段的所有步骤都能用」的兜底文案。
    // 但它不能当方法用，绑到规划/审稿那些步骤上纯属占预算。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'style-pack',
          baseDir: 'managed://skills/style-pack',
          filePath: 'managed://skills/style-pack/SKILL.md',
          content: [
            '---', 'name: style-pack', 'display_name: Style pack', 'description: Style',
            'language: bilingual', 'stage: drafting', 'kind: style', '---', 'Short sentences.',
          ].join('\n'),
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const library = page.getByRole('region', { name: 'Skill library' })
    // 这一行只出现在卡片上，description 里没有。
    await expect.element(library.getByText('Style slot of Chapter drafting only; pick one')).toBeVisible()
  })

  it('points a supporting-character card at the supporting-cast field, not the protagonist one', async () => {
    // 配角卡和主角卡的档案要落到不同字段。界面前一条文案写死「设定 → 主角」，
    // 配角的档案会被写进主角人设、覆盖掉原有内容。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [
        {
          name: 'support-card',
          baseDir: 'managed://skills/support-card',
          filePath: 'managed://skills/support-card/SKILL.md',
          content: [
            '---', 'name: support-card', 'display_name: Support card', 'description: Support',
            'language: bilingual', 'stage: planning', 'kind: guidance',
            'applies_to: [character-architecture-details]',
            'bind_recommendation: advisory', 'advisory_reason: shape-conflict',
            'dossier_field: supportingCharacters',
            '---', 'Body.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
        {
          name: 'protagonist-card',
          baseDir: 'managed://skills/protagonist-card',
          filePath: 'managed://skills/protagonist-card/SKILL.md',
          content: [
            '---', 'name: protagonist-card', 'display_name: Protagonist card', 'description: Protagonist',
            'language: bilingual', 'stage: planning', 'kind: guidance',
            'applies_to: [character-architecture-details]',
            'bind_recommendation: advisory', 'advisory_reason: shape-conflict',
            'dossier_field: protagonistProfile',
            '---', 'Body.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
      ]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => {
      const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
      expect(library?.textContent).toContain('Settings → Supporting cast')
      expect(library?.textContent).toContain('Settings → Protagonist')
    })
  })

  it('does not list the setup-page field bindings here — their entry lives next to each field', async () => {
    // 甲方案：设定页每个字段旁边的 FieldSkillPicker 是唯一入口。
    // 设置页再列一遍 = 同一件事两个编辑入口，迟早不一致。
    expect(container?.querySelector('div[data-purpose="generate-field"]')).toBeNull()
    expect(container?.querySelector('div[data-purpose="generate-field-supporting-characters"]')).toBeNull()
    // 其余步骤仍然在设置页里。
    expect(container?.querySelector('div[data-purpose="chapter-draft"]')).not.toBeNull()
  })

  it('simplifies bindings to 8 primary creator slots and hides legacy internal contract rows by default', async () => {
    expect(VISIBLE_WRITING_SKILL_SLOT_COUNT).toBe(16)
    expect(container?.querySelector('div[data-purpose="generate-global-config"]')).toBeNull()
    expect(container?.querySelector('div[data-purpose="character-architecture-manifest"]')).toBeNull()
    expect(container?.querySelector('div[data-purpose="plot-outline:chapter"]')).not.toBeNull()
    expect(container?.textContent ?? '').not.toContain('binding one is skipped')
  })

  it('inspects a GitHub candidate before offering installation', async () => {
    await expandManualImport()
    await act(async () => {
      await page.getByLabelText('GitHub skill URL').fill('https://github.com/acme/scene-craft')
      await page.getByRole('button', { name: 'Inspect' }).click()
    })
    await expect.element(page.getByText('scene-craft', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Confirm install' })).toBeEnabled()
    expect(invoke).toHaveBeenCalledWith('skills:inspect-github', 'https://github.com/acme/scene-craft')
  })

  it('uses the application confirmation dialog before installation', async () => {
    await expandManualImport()
    await act(async () => {
      await page.getByLabelText('GitHub skill URL').fill('https://github.com/acme/scene-craft')
      await page.getByRole('button', { name: 'Inspect' }).click()
      await page.getByRole('button', { name: 'Confirm install' }).click()
    })
    await expect.element(page.getByRole('dialog')).toBeVisible()
    expect(invoke).not.toHaveBeenCalledWith('skills:install-github', expect.anything())
    await act(async () => page.getByRole('button', { name: 'Cancel' }).click())
    await vi.waitFor(() => expect(page.getByRole('dialog').query()).toBeNull())
  })

  it('shows one select per injection point and persists one selected skill id', async () => {
    // 一注入点一格：标签是步骤名，不是阶段名。每个阶段下面挂它自己的 purpose。
    await expect.element(page.getByLabelText('Core premise guidance skill')).toBeVisible()
    await expect.element(page.getByLabelText('Chapter drafting guidance skill')).toBeVisible()
    await expect.element(page.getByLabelText('AI review guidance skill')).toBeVisible()
    await expect.element(page.getByLabelText('Revision guidance skill')).toBeVisible()
    // 每格有方法档和风格档两个下拉；风格档只收 kind=style 的 Skill。
    await expect.element(page.getByLabelText('Chapter drafting style skill')).toBeVisible()
    // 每个注入点 × 2 个槽位，全部渲染出来（内置 Skill 没有 applies_to，所以没有空状态）。
    expect(container?.querySelectorAll('section[aria-labelledby="writing-skill-bindings-title"] select'))
      .toHaveLength(VISIBLE_WRITING_SKILL_SLOT_COUNT)

    await act(async () => {
      await page.getByLabelText('Revision guidance skill')
        .selectOptions('builtin:natural-prose-refinement')
    })
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(
      'fs:write-file',
      'C:/novels/skill-project/.ai-novel/writing-skills.json',
      expect.stringContaining('builtin:natural-prose-refinement'),
      'C:/novels/skill-project',
      expect.objectContaining({ projectId: 'skill-project', leaseId: 'skill-project-lease' }),
    ))
  })

  it('uses an English separator when one skill is bound at multiple injection points', async () => {
    await act(async () => {
      await page.getByLabelText('Core premise guidance skill').selectOptions('builtin:long-form-continuity')
    })
    await expect.element(page.getByLabelText('Chapter drafting guidance skill')).toBeEnabled()
    await act(async () => {
      await page.getByLabelText('Chapter drafting guidance skill').selectOptions('builtin:long-form-continuity')
    })

    const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    await vi.waitFor(() => expect(library?.textContent).toContain('Core premise, Chapter drafting'))
    expect(library?.textContent).not.toContain('Core premise、Chapter drafting')
  })

  it('lists only skills that declare this step by default', async () => {
    // 默认摊开所有下拉还不够糟：每个下拉里再塞一百多份别的步骤的 Skill，
    // 等于把「这一步该选什么」重新变成搜索题。所以只列声明覆盖这一步的。
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [plotOutlineSkill(), universalSkill('plain-guide')]
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:plot-outline"]')).not.toBeNull())
    const optionIn = (purpose: string) => container?.querySelector(`select[aria-label="${purpose} guidance skill"] option[value="user:plot-outline"]`)
    // 声明了 generate-plot-architecture：只在这一格出现。
    expect(optionIn('Plot outline')).not.toBeNull()
    expect(optionIn('Core premise')).toBeNull()
    // 没声明 applies_to = 全注入：每一格都能选。
    expect(container?.querySelector('select[aria-label="Core premise guidance skill"] option[value="user:plain-guide"]')).not.toBeNull()
    expect(container?.querySelector('select[aria-label="Plot outline guidance skill"] option[value="user:plain-guide"]')).not.toBeNull()
  })

  it('reveals skills that do not apply to this step only after the author asks', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [plotOutlineSkill(), universalSkill('plain-guide')]
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const row = (purpose: string) => container?.querySelector(`div[data-purpose="${purpose}"]`)
    await vi.waitFor(() => expect(row('generate-core-seed')?.textContent).toContain('Show 1 inactive'))
    expect(row('generate-core-seed')?.querySelector('option[value="user:plot-outline"]')).toBeNull()

    const reveal = [...(row('generate-core-seed')?.querySelectorAll('button') ?? [])]
      .find(button => button.textContent?.startsWith('Show 1 inactive'))
    await act(async () => reveal?.click())

    await vi.waitFor(() => {
      const inactive = row('generate-core-seed')?.querySelector('option[value="user:plot-outline"]')
      expect(inactive).not.toBeNull()
      // 组标题必须说清「绑了也不会生效」，否则作者会以为是普通的可选清单。
      expect(inactive?.closest('optgroup')?.getAttribute('label')).toContain('Others (inactive at this step)')
    })
    // 展开的只是这一格，别的格子不受影响。
    expect(row('plot-outline:chapter')?.textContent).not.toContain('Show')
  })

  it('still shows a skill bound here even when it does not apply, so it can be unbound', async () => {
    // 已绑但声明不含这一步：藏掉会让 select 的 value 指向不存在的 option，
    // 界面显示成「不启用」而绑定还在，作者根本没法解绑。
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [plotOutlineSkill(), universalSkill('plain-guide')]
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return {
          success: true,
          content: JSON.stringify({ version: 3, bindings: { 'generate-core-seed': { guidance: 'user:plot-outline' } } }),
        }
      }
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => {
      const select = container?.querySelector<HTMLSelectElement>('select[aria-label="Core premise guidance skill"]')
      expect(select?.value).toBe('user:plot-outline')
    })
    const option = container?.querySelector('option[value="user:plot-outline"]')
    // 单独一组的标签说清「绑了也不生效」，比在 option 文本里加后缀更难漏看。
    expect(option?.closest('optgroup')?.getAttribute('label')).toContain('Currently bound (inactive at this step)')
    // 已绑的那份默认就在这一格，不必先点「显示 N 份不适用的」；
    // 而同一格里另一份真正不适用的（这里没有）才需要点开。
    const row = container?.querySelector('div[data-purpose="generate-core-seed"]')
    expect(row?.textContent).not.toContain('Show')
  })

  it('explains a step with no applicable skill instead of showing two empty selects', async () => {
    // 库里只剩一份只声明「情节大纲」的 Skill：其余 17 个注入点一个候选都没有。
    // 那时摆两个只能选「不启用」的下拉会让人以为「还没装够」；说清为什么没有更有用。
    // 用桩替换注册中心，是因为内置 Skill 都没写 applies_to、会在每一格兜底，
    // 真实库里碰不到这个分支——但它仍然是「作者只装了自己那份」时的真实形状。
    const parsed = parseSkillMd(
      '---\nname: plot-outline\ndescription: Long plot outline\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [generate-plot-architecture]\n---\nOutline only.',
      'plot-outline',
      'user',
      'managed://skills/plot-outline',
      'managed://skills/plot-outline/SKILL.md',
    )!
    vi.spyOn(skillRegistry, 'listAll').mockReturnValue([parsed])
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const row = () => container?.querySelector('div[data-purpose="generate-core-seed"]')
    await vi.waitFor(() => expect(row()?.textContent).toContain('No applicable skill'))
    expect(row()?.textContent).toContain('No installed skill declares this step.')
    // 一行说明 + 一个 disabled 的下拉，不是并排两个空框。
    const selects = [...(row()?.querySelectorAll('select') ?? [])]
    expect(selects).toHaveLength(1)
    expect((selects[0] as HTMLSelectElement).disabled).toBe(true)
    // 有适用候选的那一格不受影响。
    const plotOutlineRow = container?.querySelector('div[data-purpose="plot-outline:chapter"]')
    expect(plotOutlineRow?.textContent).not.toContain('No applicable skill')
    expect(plotOutlineRow?.querySelector('option[value="user:plot-outline"]')).not.toBeNull()
  })

  it('localizes bundled skill metadata while preserving its Chinese copy', async () => {
    const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    const builtinOptions = () => [...(container?.querySelectorAll('select option') ?? [])]
      .filter(option => (option as HTMLOptionElement).value.startsWith('builtin:'))
      .map(option => option.textContent ?? '')

    expect(library?.textContent).not.toMatch(/[\u3400-\u9fff]/u)
    expect(builtinOptions().join(' ')).not.toMatch(/[\u3400-\u9fff]/u)

    await act(async () => useLocaleStore.getState().setLocale('zh-CN'))

    expect(library?.textContent).toContain('长篇连续性与场景推进')
    expect(builtinOptions()).toContain('自然语言润色')
  })

  it('does not repeat the author name when the product-line label already starts with it', async () => {
    // `lineLabel` 的形状就是 `作者 · 产品线`（`沐殇 · 宝可梦（自有）`）。
    // 以前卡片又把 `author` 拼在前面，78 条全显示成「沐殇 · 沐殇 · 宝可梦（自有）」。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'pokemon-beats',
          baseDir: 'managed://skills/pokemon-beats',
          filePath: 'managed://skills/pokemon-beats/SKILL.md',
          content: [
            '---',
            'name: pokemon-beats',
            'display_name: Pokemon chapter beats',
            'description: Pokemon beats',
            'language: bilingual',
            'stage: planning',
            'kind: guidance',
            'author: Mushang',
            'line: ms-pokemon',
            'line_label: Mushang · Pokemon',
            '---',
            'Beats.',
          ].join('\n'),
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => {
      const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
      expect(library?.textContent).toContain('Mushang · Pokemon')
    })
    const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    // 关键：不能出现两次作者名。
    expect(library?.textContent).not.toContain('Mushang · Mushang')
  })

  it('leaves skills that do not match the book language out of the library', async () => {
    // 主进程在来源快照阶段会直接拒掉语言不符的 Skill，绑不上。
    // 以前照样列在库里，中文书里出现一整屏「语言不匹配」，是噪声不是信息。
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [
        {
          name: 'english-only',
          baseDir: 'managed://skills/english-only',
          filePath: 'managed://skills/english-only/SKILL.md',
          content: [
            '---',
            'name: english-only',
            'display_name: English only prompt',
            'description: English only',
            'language: en-US',
            'stage: drafting',
            'kind: guidance',
            '---',
            'Write in English.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
        {
          name: 'bilingual-one',
          baseDir: 'managed://skills/bilingual-one',
          filePath: 'managed://skills/bilingual-one/SKILL.md',
          content: [
            '---',
            'name: bilingual-one',
            'display_name: Bilingual prompt',
            'description: Bilingual',
            'language: bilingual',
            'stage: drafting',
            'kind: guidance',
            '---',
            'Write well.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
      ]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => {
      const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
      expect(library?.textContent).toContain('Bilingual prompt')
    })
    const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    // 中文书：英文独用的那份不进库，双语的留着。
    expect(library?.textContent).not.toContain('English only prompt')
    expect(library?.textContent).toContain('Bilingual prompt')
  })

  it('按篇幅和产品线筛选，把候选缩到可选范围', async () => {
    // 三份正文 Skill：长篇/短篇/长短篇均可，分属两条产品线。
    // 这正是「27 份正文里挑一份」的最小复现。
    const drafting = (name: string, format: string, lineLabel: string) => ({
      name,
      baseDir: `managed://skills/${name}`,
      filePath: `managed://skills/${name}/SKILL.md`,
      content: [
        '---',
        `name: ${name}`,
        `display_name: ${name}`,
        `description: ${name}`,
        'language: bilingual',
        'stage: drafting',
        'kind: guidance',
        `format: ${format}`,
        `line: line-${lineLabel}`,
        `line_label: "${lineLabel}"`,
        'applies_to: [chapter-draft]',
        '---',
        'Write well.',
      ].join('\n'),
      bundle: { status: 'none' },
    })

    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [
        drafting('long-a', 'long', 'Line A'),
        drafting('short-b', 'short', 'Line A'),
        drafting('any-c', 'universal', 'Line B'),
      ]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const library = () => container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    await vi.waitFor(() => {
      expect(library()?.textContent).toContain('long-a')
      expect(library()?.textContent).toContain('short-b')
      expect(library()?.textContent).toContain('any-c')
    })

    // 「篇幅」组里选「短篇」：只剩 short-b。
    // 按钮文案随 locale 变（Short / 短篇），所以按位置取第 2 个（all / long / short / universal 的顺序）。
    const lengthGroup = () => container?.querySelector('[role="group"][aria-label="Filter by length"]')
    expect(lengthGroup(), '找不到篇幅筛选组').toBeTruthy()
    const shortButton = lengthGroup()!.querySelectorAll('button')[2]
    expect(shortButton, '找不到「短篇」按钮').toBeTruthy()
    await act(async () => { shortButton.click() })

    await vi.waitFor(() => {
      expect(library()?.textContent).toContain('short-b')
      expect(library()?.textContent).not.toContain('long-a')
      expect(library()?.textContent).not.toContain('any-c')
    })
    // 再叠「产品线 Line A」：还是 short-b（它就在 A 线）。
    const lineGroup = () => container?.querySelector('[role="group"][aria-label="Filter by product line"]')
    expect(lineGroup(), '找不到产品线筛选组').toBeTruthy()
    // 第 1 个是「全部」，第 2 个按份数排序，Line A 和 Line B 各 1 份——取以 Line 开头的那个。
    const lineA = [...lineGroup()!.querySelectorAll('button')]
      .find(button => button.textContent?.includes('Line A'))
    expect(lineA, '找不到「Line A」按钮').toBeTruthy()
    await act(async () => { lineA!.click() })
    await vi.waitFor(() => expect(library()?.textContent).toContain('short-b'))

    // 重置后三份都回来。按钮文案随 locale，按 aria-label 找不到文字，所以遍历找「不是筛选组里的」重置键。
    const reset = [...(container?.querySelectorAll('button') ?? [])]
      .find(button => /Reset filters|重置筛选/.test(button.textContent ?? ''))
    expect(reset, '找不到重置按钮').toBeTruthy()
    await act(async () => { reset!.click() })
    await vi.waitFor(() => {
      expect(library()?.textContent).toContain('long-a')
      expect(library()?.textContent).toContain('any-c')
    })
  })

  it('excludes tool-calling builtin skills and report-type analysis skills from workflow writing-skill slots', async () => {
    invoke.mockImplementation(async (channel: string) => channel === 'skills:list-user'
      ? [{
          name: 'analysis-report',
          baseDir: 'managed://skills/analysis-report',
          filePath: 'managed://skills/analysis-report/SKILL.md',
          content: '---\nname: analysis-report\ndescription: Analysis report\nlanguage: bilingual\nstage: planning\nkind: guidance\nbind_recommendation: advisory\nadvisory_reason: report\n---\nWrite an analysis report.',
          bundle: { status: 'none' },
        }]
      : ipcResult(channel))
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="builtin:long-form-continuity"]')).not.toBeNull())
    const allOptions = [...(container?.querySelectorAll('select option') ?? [])].map(option => (option as HTMLOptionElement).value)
    expect(allOptions).toContain('builtin:long-form-continuity')
    expect(allOptions).toContain('builtin:natural-prose-refinement')
    for (const agentOnly of ['builtin:review-chapter', 'builtin:brainstorm', 'builtin:character-analysis', 'builtin:continuity-check', 'builtin:writing-coach', 'user:analysis-report']) {
      expect(allOptions).not.toContain(agentOnly)
    }
  })

  it('lists and installs curated preset skill packs and warns about active run snapshots', async () => {
    useWorkflowStore.setState({
      activeRuns: [{
        id: 'active-run-1',
        title: 'Generate Story Architecture',
        projectPath: 'C:\\novels\\skill-project',
        status: 'running',
      } as never],
    })
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-presets') {
        return [{
          id: 'style-essentials',
          title: { zhCN: '去 AI 腔与文风基础包', enUS: 'Style & Craft Essentials' },
          description: { zhCN: '防膨胀与文风。', enUS: 'Craft & prose essentials.' },
          skillIds: ['style-deslop-restrained'],
          totalCount: 1,
          installedCount: 0,
        }]
      }
      if (channel === 'skills:install-preset-pack') {
        return { success: true, installedCount: 1, skippedCount: 0 }
      }
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await expect.element(page.getByText('Style & Craft Essentials')).toBeVisible()
    await expect.element(page.getByRole('status')).toHaveTextContent(/active runs keep the Skill & model snapshot frozen/i)

    await act(async () => {
      await page.getByRole('button', { name: 'Install pack' }).click()
    })
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await act(async () => {
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click()
    })
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('skills:install-preset-pack', 'style-essentials'))
    useWorkflowStore.setState({ activeRuns: [] })
  })

  it('shows read-only book skill overview, fills empty or replaces conflicts, and clears book bindings', async () => {
    const worldSkill = {
      name: 'world-conflict',
      baseDir: 'managed://skills/world-conflict',
      filePath: 'managed://skills/world-conflict/SKILL.md',
      content: [
        '---',
        'name: world-conflict',
        'display_name: World Conflict',
        'description: World rules',
        'language: bilingual',
        'stage: planning',
        'kind: guidance',
        'applies_to: [generate-world-building]',
        '---',
        'Build world tension.',
      ].join('\n'),
      bundle: { status: 'none' },
    }
    const seedSkill = {
      name: 'seed-hook',
      baseDir: 'managed://skills/seed-hook',
      filePath: 'managed://skills/seed-hook/SKILL.md',
      content: [
        '---',
        'name: seed-hook',
        'display_name: Seed Hook',
        'description: Premise hook',
        'language: bilingual',
        'stage: planning',
        'kind: guidance',
        'applies_to: [generate-core-seed]',
        '---',
        'Build premise.',
      ].join('\n'),
      bundle: { status: 'none' },
    }
    let storedBindings: Record<string, { guidance?: string; style?: string }> = {
      'generate-core-seed': { guidance: 'user:existing-seed' },
    }
    invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
      if (channel === 'skills:list-user') return [worldSkill, seedSkill]
      if (channel === 'skills:list-presets') {
        return [{
          id: 'serial-long',
          title: { zhCN: '中文长篇通用包', enUS: 'Chinese Serial Long-Form Pack' },
          description: { zhCN: '长篇包', enUS: 'Long pack' },
          skillIds: ['world-conflict', 'seed-hook'],
          totalCount: 2,
          installedCount: 2,
        }]
      }
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return {
          success: true,
          content: JSON.stringify({ version: 3, bindings: storedBindings }),
        }
      }
      if (channel === 'fs:write-file') {
        storedBindings = (JSON.parse(String(args[1])) as { bindings: typeof storedBindings }).bindings
        return { success: true }
      }
      return ipcResult(channel)
    })

    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await expect.element(page.getByText('Chinese Serial Long-Form Pack')).toBeVisible()
    const overview = container?.querySelector('[data-book-skills-overview]')
    expect(overview).toBeTruthy()
    expect(overview?.textContent).toContain('Active skills for “Skill project”')
    expect(overview?.textContent).toContain('1 bound')
    expect(overview?.querySelectorAll('select')).toHaveLength(0)

    const packCard = container?.querySelector('[data-preset-pack="serial-long"]')
    expect(packCard?.querySelector('[data-pack-book-status]')?.textContent).toContain('1/2 slots bound elsewhere')

    // 1) 仅补齐空位：不覆盖 existing-seed，只补上 world-conflict
    invoke.mockClear()
    await act(async () => {
      await page.getByRole('button', { name: 'Fill empty' }).click()
    })
    await vi.waitFor(() => {
      const write = invoke.mock.calls.find(([ch]) => ch === 'fs:write-file')
      expect(write).toBeTruthy()
      const written = JSON.parse(String(write![2])) as { bindings: Record<string, { guidance?: string }> }
      expect(written.bindings['generate-core-seed']?.guidance).toBe('user:existing-seed')
      expect(written.bindings['generate-world-building']?.guidance).toBe('user:world-conflict')
    })

    // 2) 替换当前绑定：把 existing-seed 替换为 seed-hook
    invoke.mockClear()
    await act(async () => {
      await page.getByRole('button', { name: 'Replace bindings' }).click()
    })
    await vi.waitFor(() => {
      const write = invoke.mock.calls.find(([ch]) => ch === 'fs:write-file')
      expect(write).toBeTruthy()
      const written = JSON.parse(String(write![2])) as { bindings: Record<string, { guidance?: string }> }
      expect(written.bindings['generate-core-seed']?.guidance).toBe('user:seed-hook')
      expect(written.bindings['generate-world-building']?.guidance).toBe('user:world-conflict')
    })
    await vi.waitFor(() => {
      expect(overview?.textContent).toContain('2 bound')
      expect(packCard?.querySelector('[data-pack-book-status]')?.textContent).toContain('2/2 active')
    })

    // 3) 清空本书绑定（带二次确认）
    invoke.mockClear()
    await act(async () => {
      const clearButtons = [...(container?.querySelectorAll('button') ?? [])].filter(b => b.textContent?.includes('Clear book bindings'))
      clearButtons[0]?.click()
    })
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await act(async () => {
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click()
    })
    await vi.waitFor(() => {
      const write = invoke.mock.calls.find(([ch]) => ch === 'fs:write-file')
      expect(write).toBeTruthy()
      expect(JSON.parse(String(write![2]))).toEqual({ version: 3, bindings: {} })
    })
  })

  it('shows Update pack when outdatedCount > 0, refreshes outdated skills before apply, and wraps line filter cleanly', async () => {
    const staleCast = {
      name: 'asset-xfj-setting-cast-mode-main',
      baseDir: 'managed://skills/asset-xfj-setting-cast-mode-main',
      filePath: 'managed://skills/asset-xfj-setting-cast-mode-main/SKILL.md',
      content: '---\nname: asset-xfj-setting-cast-mode-main\ndisplay_name: Cast Main\ndescription: cast\nlanguage: bilingual\nstage: planning\nkind: guidance\nline: "xfj-long"\nline_label: "XFJ"\napplies_to: [generate-field-protagonist-profile]\n---\nBody',
      bundle: { status: 'none' },
    }
    const freshCast = {
      ...staleCast,
      content: staleCast.content.replace('generate-field-protagonist-profile', 'character-architecture-details'),
    }
    let refreshed = false
    let storedBindings: Record<string, { guidance?: string; style?: string }> = {}
    invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
      if (channel === 'skills:list-user') return [refreshed ? freshCast : staleCast]
      if (channel === 'skills:list-presets') {
        return [{
          id: 'serial-long',
          title: { zhCN: '中文长篇通用包', enUS: 'Chinese Serial Long-Form Pack' },
          description: { zhCN: '长篇包', enUS: 'Long pack' },
          skillIds: ['asset-xfj-setting-cast-mode-main'],
          totalCount: 1,
          installedCount: 1,
          outdatedCount: refreshed ? 0 : 1,
        }]
      }
      if (channel === 'skills:install-preset-pack') {
        refreshed = true
        return { success: true, installedCount: 0, updatedCount: 1, skippedCount: 0 }
      }
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') return { success: true, content: JSON.stringify({ version: 3, bindings: storedBindings }) }
      if (channel === 'fs:write-file') {
        storedBindings = (JSON.parse(String(args[1])) as { bindings: typeof storedBindings }).bindings
        return { success: true }
      }
      return ipcResult(channel)
    })

    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const packCard = container?.querySelector('[data-preset-pack="serial-long"]')
    expect(packCard?.textContent).toContain('Update pack (1)')
    const lineFilterGroup = container?.querySelector('[role="group"][aria-label="Filter by product line"]')
    expect(lineFilterGroup?.getAttribute('data-wrap')).toBe('true')

    await act(async () => {
      await page.getByRole('button', { name: 'Apply to book' }).click()
    })
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('skills:install-preset-pack', 'serial-long')
      expect(storedBindings['character-architecture-details']?.guidance).toBe('user:asset-xfj-setting-cast-mode-main')
    })
  })

  it('toggles advanced injection points even with bound secondary slots and removes orphaned overview bindings', async () => {
    let storedBindings: Record<string, { guidance?: string; style?: string }> = {
      'import-inference': { guidance: 'user:gone-import-skill' },
      'generate-plot-architecture': { guidance: 'user:legacy-outline' },
      'generate-core-seed': { guidance: 'user:valid-seed' },
    }
    const validSeed = {
      name: 'valid-seed',
      baseDir: 'managed://skills/valid-seed',
      filePath: 'managed://skills/valid-seed/SKILL.md',
      content: '---\nname: valid-seed\ndisplay_name: Valid Seed\ndescription: seed\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [generate-core-seed]\n---\nBody',
      bundle: { status: 'none' },
    }
    invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
      if (channel === 'skills:list-user') return [validSeed]
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') return { success: true, content: JSON.stringify({ version: 3, bindings: storedBindings }) }
      if (channel === 'fs:write-file') {
        storedBindings = (JSON.parse(String(args[1])) as { bindings: typeof storedBindings }).bindings
        return { success: true }
      }
      return ipcResult(channel)
    })

    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    const toggleButton = await vi.waitFor(() => {
      const btn = [...(container?.querySelectorAll('button') ?? [])].find(b =>
        b.getAttribute('aria-expanded') !== null && b.textContent?.includes('advanced injection points'),
      )
      expect(btn).toBeTruthy()
      return btn!
    })
    await vi.waitFor(() => {
      expect(toggleButton.getAttribute('aria-expanded')).toBe('true')
    })

    await act(async () => {
      toggleButton.click()
    })
    expect(toggleButton.getAttribute('aria-expanded')).toBe('false')

    const overview = container?.querySelector('[data-book-skills-overview]')
    expect(overview?.querySelectorAll('select')).toHaveLength(0)

    const removeLegacyBtn = [...(overview?.querySelectorAll('button') ?? [])].find(btn =>
      btn.getAttribute('aria-label')?.includes('Remove'),
    )
    expect(removeLegacyBtn).toBeTruthy()
    await act(async () => {
      removeLegacyBtn!.click()
    })

    await vi.waitFor(() => {
      expect(storedBindings['generate-core-seed']?.guidance).toBe('user:valid-seed')
      expect(
        !storedBindings['import-inference']?.guidance || !storedBindings['generate-plot-architecture']?.guidance,
      ).toBe(true)
    })
  })

  it('Skill 仓库卡片显示本书生效态徽章，并可滚动聚焦到设置页注入点或直达业务舞台页（且卡片内不渲染 select）', async () => {
    try {
      useLocaleStore.setState({ locale: 'zh-CN' })
      useLayoutStore.setState({ settingsOpen: true, settingsSection: 'skills' })
      invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
        if (channel === 'skills:list-user') {
          return [
            {
              name: 'draft-bound',
              baseDir: 'managed://skills/draft-bound',
              filePath: 'managed://skills/draft-bound/SKILL.md',
              content: '---\nname: draft-bound\ndisplay_name: 短篇起草主法\ndescription: Draft\nlanguage: bilingual\nstage: drafting\nkind: guidance\napplies_to: [chapter-draft]\n---\nDraft.',
              bundle: { status: 'none' },
            },
            {
              name: 'import-unbound',
              baseDir: 'managed://skills/import-unbound',
              filePath: 'managed://skills/import-unbound/SKILL.md',
              content: '---\nname: import-unbound\ndisplay_name: 导入反推助手\ndescription: Import\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [import-inference]\n---\nImport.',
              bundle: { status: 'none' },
            },
            {
              name: 'hook-arch',
              baseDir: 'managed://skills/hook-arch',
              filePath: 'managed://skills/hook-arch/SKILL.md',
              content: '---\nname: hook-arch\ndisplay_name: 金手指卖点锚定\ndescription: Hook\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [generate-field-golden-finger]\n---\nHook.',
              bundle: { status: 'none' },
            },
          ]
        }
        if (channel === 'fs:check-exists') return String(args[0] ?? '').includes('writing-skills.json')
        if (channel === 'fs:read-file') {
          return {
            success: true,
            content: JSON.stringify({
              version: 3,
              bindings: { 'chapter-draft': { guidance: 'user:draft-bound' } },
            }),
          }
        }
        return ipcResult(channel)
      })

      await act(async () => root?.unmount())
      root = createRoot(container!)
      await act(async () => root?.render(<SkillSettings />))

      await vi.waitFor(() => {
        expect(container?.querySelector('[data-skill-card="user:draft-bound"]')).not.toBeNull()
      })

      const library = container!.querySelector('section[aria-labelledby="writing-skill-library-title"]')!
      expect(library.querySelectorAll('select')).toHaveLength(0)

      const boundCard = container!.querySelector('[data-skill-card="user:draft-bound"]')!
      expect(boundCard.querySelector('[data-skill-active-badge="bound"]')?.textContent).toBe('本书已启用 · 起草正文')

      // 本书生效总览卡里的正常已绑项支持一键定位（且总览卡内不放 select）
      const overview = container!.querySelector('[data-book-skills-overview]')!
      expect(overview.querySelectorAll('select')).toHaveLength(0)
      const overviewLocate = overview.querySelector<HTMLButtonElement>('[data-overview-locate="chapter-draft"]')
      expect(overviewLocate).not.toBeNull()
      const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined)
      await act(async () => {
        overviewLocate!.click()
      })
      expect(container?.querySelector('[data-binding-purpose="chapter-draft"]')?.getAttribute('data-binding-highlighted')).toBe('true')
      expect(scrollSpy).toHaveBeenCalled()

      const unboundCard = container!.querySelector('[data-skill-card="user:import-unbound"]')!
      expect(unboundCard.querySelector('[data-skill-active-badge="inactive"]')?.textContent).toBe('当前作品未启用')

      // 点击次要注入点 Skill 的「去绑定」：自动展开高级注入点、滚动并高亮目标行
      await act(async () => {
        unboundCard.querySelector<HTMLButtonElement>('[data-skill-locate-binding]')!.click()
      })
      const targetRow = await vi.waitFor(() => {
        const el = container?.querySelector<HTMLElement>('[data-binding-purpose="import-inference"]')
        expect(el).not.toBeNull()
        return el!
      })
      expect(targetRow.getAttribute('data-binding-highlighted')).toBe('true')
      expect(scrollSpy).toHaveBeenCalled()

      // 点击归属架构页锚点的 Skill 的「去绑定」：退出设置并切换到架构舞台页
      const hookCard = container!.querySelector('[data-skill-card="user:hook-arch"]')!
      await act(async () => {
        hookCard.querySelector<HTMLButtonElement>('[data-skill-locate-binding]')!.click()
      })
      await vi.waitFor(() => expect(useLayoutStore.getState().settingsOpen).toBe(false))
      expect(useEditorStore.getState().tabs.some(tab => tab.type === 'world-building')).toBe(true)
    } finally {
      useLayoutStore.setState(originalLayoutState, true)
      useEditorStore.setState(originalEditorState, true)
    }
  })

  it('shows outdated bundled banner & library badge for skills outside preset packs, syncs all without modal confirmation, and focuses preset packs via anchor', async () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined)
    try {
      const stalePokemon = {
        name: 'asset-ms-setting-state',
        baseDir: 'managed://skills/asset-ms-setting-state',
        filePath: 'managed://skills/asset-ms-setting-state/SKILL.md',
        content: '---\nname: asset-ms-setting-state\ndisplay_name: Pokemon Supporting Cast\ndescription: state\nlanguage: bilingual\nstage: planning\nkind: guidance\nline_label: Pokemon Line\napplies_to: [generate-field-supporting-characters]\n---\nOld.',
        bundle: { status: 'none' },
      }
      const freshPokemon = {
        ...stalePokemon,
        content: stalePokemon.content.replace('generate-field-supporting-characters', 'character-architecture-details'),
      }
      let synced = false
      invoke.mockImplementation(async (channel: string) => {
        if (channel === 'skills:list-user') return [synced ? freshPokemon : stalePokemon]
        if (channel === 'skills:list-outdated-bundled') {
          return synced
            ? []
            : [{
                skillId: 'asset-ms-setting-state',
                displayName: 'Pokemon Supporting Cast',
                language: 'bilingual',
                installedAppliesTo: ['generate-field-supporting-characters'],
                bundledAppliesTo: ['character-architecture-details'],
              }]
        }
        if (channel === 'skills:sync-outdated-bundled') {
          synced = true
          return { success: true, updatedCount: 1, updatedIds: ['asset-ms-setting-state'] }
        }
        if (channel === 'skills:list-presets') {
          return [{
            id: 'serial-long',
            title: { zhCN: '中文长篇通用包', enUS: 'Chinese Serial Long-Form Pack' },
            description: { zhCN: '长篇包', enUS: 'Long pack' },
            skillIds: ['style-deslop-restrained'],
            totalCount: 1,
            installedCount: 1,
          }]
        }
        return ipcResult(channel)
      })

      useLayoutStore.setState({
        settingsOpen: true,
        settingsSection: 'skills',
        settingsFocusTarget: 'preset-packs',
      })
      await act(async () => root?.unmount())
      root = createRoot(container!)
      await act(async () => root?.render(<SkillSettings />))

      const banner = await vi.waitFor(() => {
        const el = container?.querySelector('[data-outdated-bundled-banner]')
        expect(el).not.toBeNull()
        return el!
      })
      expect(banner.textContent).toContain('1 installed built-in skill has updates')
      expect(scrollSpy).toHaveBeenCalled()
      expect(container?.querySelector('[data-preset-packs-highlighted="true"]')).not.toBeNull()
      expect(useLayoutStore.getState().settingsFocusTarget).toBeNull()

      const expandAll = [...(container?.querySelectorAll('button') ?? [])]
        .find(button => button.textContent === 'Expand all')
      if (expandAll) await act(async () => expandAll.click())
      const card = container?.querySelector('[data-skill-card="user:asset-ms-setting-state"]')
      expect(card?.querySelector('[data-skill-outdated-badge]')?.textContent).toBe('Update available')

      await act(async () => {
        await page.getByRole('button', { name: 'Update all outdated (1)' }).click()
      })
      expect(page.getByRole('dialog').query()).toBeNull()
      await vi.waitFor(() => {
        expect(invoke).toHaveBeenCalledWith('skills:sync-outdated-bundled')
        expect(container?.querySelector('[data-outdated-bundled-banner]')).toBeNull()
      })
      expect(container?.querySelector('[data-skill-card="user:asset-ms-setting-state"] [data-skill-outdated-badge]')).toBeNull()
    } finally {
      scrollSpy.mockRestore()
      useLayoutStore.setState(originalLayoutState, true)
    }
  })
})
