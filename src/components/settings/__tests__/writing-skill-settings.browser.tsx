import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { useLocaleStore } from '../../../stores/locale-store'
import { useProjectStore } from '../../../stores/project-store'
import SkillSettings from '../SkillSettings'
import { leaveSettings } from '../unsaved-settings'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLDivElement | undefined
const invoke = vi.fn()
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()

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

describe('writing skill settings', () => {
  it('inspects a local skill folder picked in the main process and lists what it merges and skips', async () => {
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

    const library = page.getByRole('region', { name: 'Skill library' })
    // beforeEach 里这个项目没有写 writingLanguage，于是按 zh-CN 计。
    await expect.element(library.getByText('Language mismatch', { exact: true })).toBeVisible()
    await expect.element(library.getByText(/writes in en-US but the book is zh-CN/u)).toBeVisible()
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
    await expect.element(library.getByText(/pre-split parent/u)).toBeVisible()
    await expect.element(library.getByText(/user:cast-main, user:cast-minor/u)).toBeVisible()
    // 下拉里不出现——否则作者在三个几乎同名的选项里选，选错就退回拆分前。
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
        return { success: true, content: JSON.stringify({ version: 2, bindings: { planning: { guidance: 'user:cast-parent' } } }) }
      }
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:cast-parent"]')).not.toBeNull())
    const select = container?.querySelector<HTMLSelectElement>('select[aria-label="Planning guidance skill"]')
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
      await page.getByLabelText('Planning guidance skill').selectOptions('user:book-breakdown')
    })
    // 取消：不写绑定文件。
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await act(async () => page.getByRole('button', { name: 'Cancel' }).click())
    await vi.waitFor(() => expect(page.getByRole('dialog').query()).toBeNull())
    expect(invoke).not.toHaveBeenCalledWith('fs:write-file', expect.anything(), expect.anything(), expect.anything())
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
            'domain: cthulhu',
            'styles: [tomato, colloquial]',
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
    // 「长篇 · 克苏鲁」一行，外加以 chips 显示的语体。
    await expect.element(library.getByText('Long · Cthulhu')).toBeVisible()
    await expect.element(library.getByText('Tomato', { exact: true })).toBeVisible()
    await expect.element(library.getByText('Colloquial', { exact: true })).toBeVisible()
  })

  it('omits the tag line when a skill has neither format nor domain', async () => {
    // 内置 Skill 没有这些字段；不能显示成空字符串或“undefined · undefined”。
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
            '---', 'name: cthulhu-beats', 'description: Cthulhu beats', 'language: bilingual',
            'stage: planning', 'kind: guidance', 'format: long', 'domain: cthulhu', '---', 'Beats.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
        {
          name: 'pokemon-beats',
          baseDir: 'managed://skills/pokemon-beats',
          filePath: 'managed://skills/pokemon-beats/SKILL.md',
          content: [
            '---', 'name: pokemon-beats', 'description: Pokémon beats', 'language: bilingual',
            'stage: planning', 'kind: guidance', 'format: short', 'domain: pokemon', '---', 'Beats.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
        {
          name: 'pokemon-world',
          baseDir: 'managed://skills/pokemon-world',
          filePath: 'managed://skills/pokemon-world/SKILL.md',
          content: [
            '---', 'name: pokemon-world', 'description: Pokémon world', 'language: bilingual',
            'stage: planning', 'kind: guidance', 'format: short', 'domain: pokemon', '---', 'World.',
          ].join('\n'),
          bundle: { status: 'none' },
        },
      ]
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return { success: true, content: JSON.stringify({ version: 2, bindings: { planning: { guidance: 'user:pokemon-beats' } } }) }
      }
      return ipcResult(channel)
    })
    await act(async () => root?.unmount())
    root = createRoot(container!)
    await act(async () => root?.render(<SkillSettings />))

    await vi.waitFor(() => expect(container?.querySelector('option[value="user:cthulhu-beats"]')).not.toBeNull())

    await act(async () => {
      await page.getByLabelText('Filter skills').fill('克苏鲁')
    })
    // 只留下克苏鲁那条；未绑的 pokemon 那条被筛掉。
    await vi.waitFor(() => {
      expect(container?.querySelector('option[value="user:cthulhu-beats"]')).not.toBeNull()
      expect(container?.querySelector('option[value="user:pokemon-world"]')).toBeNull()
    })
    // 已绑的 pokemon-beats 仍在下拉里，select 的 value 才指得到实体。
    expect(container?.querySelector('option[value="user:pokemon-beats"]')).not.toBeNull()
    const boundSelect = container?.querySelector<HTMLSelectElement>('select[aria-label="Planning guidance skill"]')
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

  it('inspects a GitHub candidate before offering installation', async () => {
    await act(async () => {
      await page.getByLabelText('GitHub skill URL').fill('https://github.com/acme/scene-craft')
      await page.getByRole('button', { name: 'Inspect' }).click()
    })
    await expect.element(page.getByText('scene-craft', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Confirm install' })).toBeEnabled()
    expect(invoke).toHaveBeenCalledWith('skills:inspect-github', 'https://github.com/acme/scene-craft')
  })

  it('uses the application confirmation dialog before installation', async () => {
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

  it('shows four project stages and persists one selected skill id', async () => {
    await expect.element(page.getByLabelText('Planning guidance skill')).toBeVisible()
    await expect.element(page.getByLabelText('Chapter drafting guidance skill')).toBeVisible()
    await expect.element(page.getByLabelText('AI review guidance skill')).toBeVisible()
    await expect.element(page.getByLabelText('Revision and pre-final polish guidance skill')).toBeVisible()
    // 同一阶段现在有方法档和风格档两格；风格档只收 kind=style 的 Skill。
    await expect.element(page.getByLabelText('Chapter drafting style skill')).toBeVisible()

    await act(async () => {
      await page.getByLabelText('Revision and pre-final polish guidance skill')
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

  it('uses an English separator when one skill is enabled for multiple stages', async () => {
    await act(async () => {
      await page.getByLabelText('Planning guidance skill').selectOptions('builtin:long-form-continuity')
    })
    await expect.element(page.getByLabelText('Chapter drafting guidance skill')).toBeEnabled()
    await act(async () => {
      await page.getByLabelText('Chapter drafting guidance skill').selectOptions('builtin:long-form-continuity')
    })

    const library = container?.querySelector('section[aria-labelledby="writing-skill-library-title"]')
    await vi.waitFor(() => expect(library?.textContent).toContain('Planning, Chapter drafting'))
    expect(library?.textContent).not.toContain('Planning、Chapter drafting')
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
})
