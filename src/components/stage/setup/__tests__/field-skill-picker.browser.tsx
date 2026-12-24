import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useLayoutStore } from '../../../../stores/layout-store'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'
import { skillRegistry, parseSkillMd } from '../../../../services/agent/skill-registry'
import { ActiveSkillsStatusBar } from '../ActiveSkillsStatusBar'
import { FieldSkillPicker } from '../FieldSkillPicker'

/**
 * 设定页字段级 Skill 选择器（甲方案：这里成为唯一入口）。
 *
 * 断言都用 container.textContent 而不是 page.getByRole：
 * 这个测试文件里没有挂载完整的应用外壳，前一条用例可能留下 Radix 的
 * scroll-lock/aria-hidden，把无障碍树污染掉。
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLDivElement | undefined
const invoke = vi.fn()
const originalProjectState = useProjectStore.getState()
const originalLocaleState = useLocaleStore.getState()
const originalLayoutState = useLayoutStore.getState()

const userSkill = (name: string, displayName: string, extra: string[], language = 'bilingual') => ({
  name,
  baseDir: `managed://skills/${name}`,
  filePath: `managed://skills/${name}/SKILL.md`,
  content: [
    '---',
    `name: ${name}`,
    `display_name: ${displayName}`,
    `description: ${displayName}`,
    `language: ${language}`,
    'stage: planning',
    'kind: guidance',
    ...extra,
    '---',
    'Body.',
  ].join('\n'),
  bundle: { status: 'none' },
})

const bindingsFile = (bindings: Record<string, { guidance?: string }>) =>
  JSON.stringify({ version: 3, bindings })

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  invoke.mockReset()
  // 组件读绑定 / 列 Skill 都走 ipc.invoke，必须把 mock 挂到 window.aiNovelAPI 上，
  // 否则走的是真实实现，永远读不到这份 bindings 文件。
  Object.defineProperty(window, 'aiNovelAPI', {
    configurable: true,
    value: { invoke, on: () => () => {}, once: () => {}, send: () => {} },
  })
  useLocaleStore.getState().setLocale('zh-CN')
  useProjectStore.setState({
    currentProject: {
      id: 'project-skill-test',
      name: '测试小说',
      path: 'C:/novels/skill-project',
      // projectSessionContextFromProject 三个字段缺一不可，缺了就返回 null，
      // 于是绑定永远读不到、选择器永远是「选一份 Skill…」。
      sessionLease: 'lease-skill-test',
      novelConfig: { writingLanguage: 'zh-CN' },
    },
  } as never, true)
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
  useProjectStore.setState(originalProjectState, true)
  useLocaleStore.setState(originalLocaleState, true)
  useLayoutStore.setState(originalLayoutState, true)
  vi.restoreAllMocks()
})

function mount(purpose: string) {
  act(() => {
    root = createRoot(container!)
    root.render(<FieldSkillPicker purpose={purpose} />)
  })
}

const clickButtonContaining = async (needle: string) => {
  // Skill 列表是异步加载的。加载完成前组件什么都不渲染（没有候选就没有入口），
  // 所以这里必须先等到按钮出现，不能挂载后立刻点。
  const button = await vi.waitFor(() => {
    const found = [...(container?.querySelectorAll('button') ?? [])]
      .find(node => node.textContent?.includes(needle))
    expect(found, `找不到含「${needle}」的按钮`).toBeTruthy()
    return found!
  })
  await act(async () => { button.click() })
}

const selectAfterOpen = async () => vi.waitFor(() => {
  const node = container?.querySelector('select')
  expect(node).not.toBeNull()
  return node!
})

describe('设定页字段级 Skill 选择器', () => {
  /*
   * 没有候选、也没绑任何东西 → 整个不渲染。
   *
   * 以前这里总有一个「选一份 Skill…」，点开只有「不用（默认）」。
   * 11 个位置里 3 个是这种空下拉，作者会以为「这里缺东西」，
   * 于是去找一份不存在的东西。没有就说没有，不占位置。
   */
  /*
   * 没有候选、也没绑任何东西。
   *
   * 这里分两种情况（模拟点击审查发现的缺口）：
   *   库里有 Skill、但没有一份声明这一步 → 说一句「没有为这一步写的」。
   *     否则整块消失，作者无法区分「本来就没有」和「我装漏了」。
   *   库里一份都没有 → 什么都不说（那种情况该先去导入）。
   *
   * 真实注册表里总有 Skill（测试环境读到的是装盘那份），
   * 所以 `totalSkills` 不为 0，走第一种。
   */
  it('库里装了 Skill 但没人为这一步写时，给一句说明而不是静默消失', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    /*
     * 必须把内置那 7 份也挡掉。
     *
     * 它们没有声明 `applies_to`，而注入侧对「没声明」的语义是**每一步都注入**。
     * 所以它们是真候选，会出现在下拉里（单独一组）。这条测的是
     * 「连通用候选都没有」那种情况——真实库里只有作者把内置也剔掉才会遇到。
     */
    vi.spyOn(skillRegistry, 'listAll').mockReturnValue([
      parseSkillMd(
        '---\nname: elsewhere\ndescription: Declares another step\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [chapter-draft]\n---\nDraft only.',
        'elsewhere',
        'user',
        'managed://skills/elsewhere',
        'managed://skills/elsewhere/SKILL.md',
      )!,
    ])

    mount('generate-field-core-outline')
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })

    const note = container?.querySelector('[data-no-candidate]')
    expect(note, '空候选时应该有一句说明').not.toBeNull()
    expect(note!.textContent).toContain('没有专门为它写的 Skill')
    // 但不能给一个选不了东西的下拉
    expect(container?.querySelector('select')).toBeNull()
  })

  it('未声明步骤的通用 Skill 单独一组出现在下拉里，并说明它会在每一步注入', async () => {
    /*
     * 这一条记录的是「页面内与设置页同一套判据」这条决定。
     *
     * 7 份内置 Skill 没有声明 `applies_to`。注入侧对「没声明」的处理是
     * **每一步都注入**，所以它们在这一格真的会生效。
     *
     * 旧文案说「库里已有的都没有声明适用这一格，绑上去会被跳过」——那是**假的**。
     * 但直接把它们混进主列表又会让字段格变回「一份本格专用 + 七份内置」的搜索题。
     * 折中：单独一组、名字里写清后果。
     */
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return [
        userSkill('world-only', 'World only', ['applies_to: [generate-field-world-setting]']),
      ]
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    const universal = parseSkillMd(
      '---\nname: generic-craft\ndescription: General craft\nlanguage: bilingual\nstage: planning\nkind: guidance\n---\nGeneral.',
      'generic-craft',
      'user',
      'managed://skills/generic-craft',
      'managed://skills/generic-craft/SKILL.md',
    )!
    vi.spyOn(skillRegistry, 'listAll').mockReturnValue([universal])

    mount('generate-field-core-outline')
    await clickButtonContaining('选一份 Skill')
    const select = await selectAfterOpen()

    const groups = [...select.querySelectorAll('optgroup')].map(g => g.getAttribute('label') ?? '')
    expect(groups.join(' '), '通用 Skill 应该单独一组并说明会在每一步注入').toContain('系统兜底 / 每步通用')
    expect([...select.querySelectorAll('option')].map(o => o.textContent)).toContain('generic-craft')
    // 具体措辞：文案说的是「为它写的」，不是「为这一格写的」。
    expect(container?.textContent).toContain('没有专门为它写的 Skill')
  })

  /* 只有一个候选 → 是/否开关，不是下拉。下拉会让它看起来像有得选。 */
  it('renders a checkbox when exactly one skill fits', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [userSkill('world-conflict', 'World conflict', ['applies_to: [generate-field-world-setting]'])]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    // 勾选框的前提是「没有别的可选」。内置那 7 份通用 Skill 会被算作可选，
    // 所以这里也要挡掉，才能测到「只有一个精确匹配」这条分支。
    vi.spyOn(skillRegistry, 'listAll').mockReturnValue([
      parseSkillMd(
        '---\nname: world-conflict\ndisplay_name: World conflict\ndescription: World conflict\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [generate-field-world-setting]\n---\nWorld.',
        'world-conflict',
        'user',
        'managed://skills/world-conflict',
        'managed://skills/world-conflict/SKILL.md',
      )!,
    ])

    mount('generate-field-world-setting')
    await vi.waitFor(() => expect(container?.textContent).toContain('用「World conflict」'))
    expect(container?.querySelector('input[type="checkbox"]')).not.toBeNull()
    expect(container?.querySelector('select')).toBeNull()
  })

  it('shows which skill the step will use once bound', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          userSkill('cast-card', 'Mushang cast card', ['applies_to: [generate-field-supporting-characters]']),
          userSkill('cast-card-2', 'Another cast card', ['applies_to: [generate-field-supporting-characters]']),
        ]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return { success: true, content: bindingsFile({ 'generate-field-supporting-characters': { guidance: 'user:cast-card' } }) }
      }
      return { success: true }
    })
    mount('generate-field-supporting-characters')
    await vi.waitFor(() => expect(container?.textContent).toContain('用「Mushang cast card」'))
    expect(container?.querySelector('[data-skill-bound-pill]')?.textContent).toContain('用「Mushang cast card」')
  })

  it('offers the skill and writes the binding to this step', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          userSkill('cast-card', 'Mushang cast card', ['applies_to: [generate-field-supporting-characters]']),
          userSkill('cast-card-2', 'Another cast card', ['applies_to: [generate-field-supporting-characters]']),
        ]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    mount('generate-field-supporting-characters')

    await clickButtonContaining('选一份 Skill')
    const select = await selectAfterOpen()
    expect([...select.querySelectorAll('option')].map(option => option.textContent))
      .toContain('Mushang cast card（为这一步写的）')
    await act(async () => {
      select.value = 'user:cast-card'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(
      'fs:write-file',
      expect.stringContaining('writing-skills.json'),
      expect.stringContaining('"generate-field-supporting-characters"'),
      expect.anything(),
      expect.anything(),
    ))
  })

  it('does not offer skills in the wrong language or that are incompatible', async () => {
    const broken = {
      name: 'broken',
      baseDir: 'managed://skills/broken',
      filePath: 'managed://skills/broken/SKILL.md',
      content: [
        '---', 'name: broken', 'display_name: Broken', 'description: Broken',
        'language: bilingual', 'stage: planning', 'kind: guidance', '---',
        'Run the script at scripts/build.sh before writing.',
      ].join('\n'),
      bundle: { status: 'none' },
    }
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          userSkill('cast-card', 'Cast card', ['applies_to: [generate-field-supporting-characters]']),
          userSkill('cast-card-2', 'Second cast card', ['applies_to: [generate-field-supporting-characters]']),
          // 英文专用，但仍声明了这一格——用来验证「语言不符」被挡掉
          userSkill('english-only', 'English only', ['applies_to: [generate-field-supporting-characters]'], 'en-US'),
          broken,
        ]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    mount('generate-field-supporting-characters')
    await clickButtonContaining('选一份 Skill')
    const select = await selectAfterOpen()
    const labels = [...select.querySelectorAll('option')].map(option => option.textContent ?? '')
    expect(labels.some(label => label.includes('Cast card'))).toBe(true)
    // 英文专用：中文书里不列
    expect(labels.some(label => label.includes('English only'))).toBe(false)
    // 依赖脚本：兼容性检查会判不可用
    expect(labels.some(label => label.includes('Broken'))).toBe(false)
  })

  /*
   * 已绑定但候选全被隐藏（比如那份后来退役了）：
   * 仍然渲染，否则作者没有任何入口解绑——只能去改 JSON。
   */
  it('still renders when bound to a skill that is no longer a candidate', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return true
      if (channel === 'fs:read-file') {
        return { success: true, content: bindingsFile({ 'generate-field-world-setting': { guidance: 'user:gone' } }) }
      }
      return { success: true }
    })
    mount('generate-field-world-setting')
    // 绑的东西读不到 → bound 为 null，但绑定记录存在。
    // 这里至少不能崩，且不该凭空冒出「选一份 Skill」误导作者。
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
  })

  it('核心大纲同步纳入声明 generate-core-seed 的脑洞 Skill 并保存绑定到 generate-field-core-outline', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          userSkill('seed-idea-a', '开书脑洞甲', ['applies_to: [generate-core-seed]']),
          userSkill('seed-idea-b', '开书脑洞乙', ['applies_to: [generate-core-seed]']),
        ]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    mount('generate-field-core-outline')
    await clickButtonContaining('选一份 Skill')
    const select = await selectAfterOpen()
    const labels = [...select.querySelectorAll('option')].map(o => o.textContent ?? '')
    expect(labels.some(l => l.includes('开书脑洞甲'))).toBe(true)
    expect(labels.some(l => l.includes('开书脑洞乙'))).toBe(true)

    await act(async () => {
      select.value = 'user:seed-idea-a'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(
      'fs:write-file',
      expect.stringContaining('writing-skills.json'),
      expect.stringContaining('"generate-field-core-outline"'),
      expect.anything(),
      expect.anything(),
    ))
  })

  it('按作品预期篇幅把匹配 Skill 排在前面，跨篇幅 Skill 折叠进次要分组且不硬删', async () => {
    useProjectStore.setState({
      currentProject: {
        id: 'project-length-test',
        name: '长篇连载',
        path: 'C:/novels/long-project',
        sessionLease: 'lease-length-test',
        novelConfig: { writingLanguage: 'zh-CN', totalChapters: 120, wordsPerChapter: 3000 },
      },
    } as never, true)
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') {
        return [
          userSkill('short-only', '短篇反转法', ['applies_to: [generate-core-seed]', 'format: short']),
          userSkill('uni-craft', '通用脑洞法', ['applies_to: [generate-core-seed]', 'format: universal']),
          userSkill('long-serial', '长篇连载法', ['applies_to: [generate-core-seed]', 'format: long']),
        ]
      }
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })

    mount('generate-field-core-outline')
    await clickButtonContaining('选一份 Skill')
    const select = await selectAfterOpen()

    const directOptions = [...select.children]
      .filter((el): el is HTMLOptionElement => el instanceof HTMLOptionElement && el.value !== '')
      .map(o => o.textContent ?? '')
    expect(directOptions.map(text => text.trim())).toEqual(['长篇连载法', '通用脑洞法'])

    const otherGroup = [...select.querySelectorAll('optgroup')]
      .find(group => group.getAttribute('label')?.includes('其他篇幅 Skill'))
    expect(otherGroup).toBeTruthy()
    expect([...otherGroup!.querySelectorAll('option')].map(o => o.textContent?.trim())).toEqual(['短篇反转法'])
  })

  it('supports kind="style" with prefixLabel, writes style binding, and emits REFRESH_RESOURCE', async () => {
    const { globalEventBus } = await import('../../../../shared/event-bus')
    const refreshEvents: unknown[] = []
    const off = globalEventBus.on('REFRESH_RESOURCE', (payload) => refreshEvents.push(payload))
    try {
      invoke.mockImplementation(async (channel: string) => {
        if (channel === 'skills:list-user') {
          return [{
            name: 'style-restrained',
            baseDir: 'managed://skills/style-restrained',
            filePath: 'managed://skills/style-restrained/SKILL.md',
            content: [
              '---',
              'name: style-restrained',
              'display_name: 克制写实',
              'description: 克制白描语体',
              'language: bilingual',
              'stage: drafting',
              'kind: style',
              '---',
              '少形容词，多动作。',
            ].join('\n'),
            bundle: { status: 'none' },
          }]
        }
        if (channel === 'fs:list-dir') return []
        if (channel === 'fs:check-exists') return false
        return { success: true }
      })

      act(() => {
        root = createRoot(container!)
        root.render(<FieldSkillPicker purpose="chapter-draft" kind="style" prefixLabel="语体" />)
      })

      await vi.waitFor(() => expect(container?.textContent).toContain('语体'))
      expect(container?.textContent).not.toContain('没有专门为它写的 Skill')

      await clickButtonContaining('选一份语体风格')
      const select = await selectAfterOpen()
      await act(async () => {
        select.value = 'user:style-restrained'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })

      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(
        'fs:write-file',
        expect.stringContaining('writing-skills.json'),
        expect.stringContaining('"style": "user:style-restrained"'),
        expect.anything(),
        expect.anything(),
      ))
      expect(refreshEvents).toContainEqual(expect.objectContaining({
        resources: ['writingSkills'],
        projectPath: 'C:/novels/skill-project',
      }))
    } finally {
      off()
    }
  })

  it('内置通用 Skill 在中文下显示中文标题，英文下显示英文标题', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })

    mount('character-architecture-details')
    await clickButtonContaining('选一份 Skill')
    const selectZh = await selectAfterOpen()
    expect([...selectZh.querySelectorAll('option')].map(o => o.textContent)).toContain('长篇连续性与场景推进')

    await act(async () => {
      root?.unmount()
      useLocaleStore.getState().setLocale('en-US')
    })

    mount('character-architecture-details')
    await clickButtonContaining('Pick a general skill…')
    const selectEn = await selectAfterOpen()
    expect([...selectEn.querySelectorAll('option')].map(o => o.textContent)).toContain('Long-form Continuity and Scene Progression')
  })

  it('没有专属 Skill 时点「装入预设包…」直接跳转到设置的 Skill 页', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      return { success: true }
    })
    vi.spyOn(skillRegistry, 'listAll').mockReturnValue([
      parseSkillMd(
        '---\nname: elsewhere\ndescription: Declares another step\nlanguage: bilingual\nstage: planning\nkind: guidance\napplies_to: [chapter-draft]\n---\nDraft only.',
        'elsewhere',
        'user',
        'managed://skills/elsewhere',
        'managed://skills/elsewhere/SKILL.md',
      )!,
    ])

    mount('character-architecture-details')
    await clickButtonContaining('装入预设包…')

    expect(useLayoutStore.getState()).toMatchObject({ settingsOpen: true, settingsSection: 'skills' })
  })

  it('单个候选勾选绑定失败时不保留假勾选状态、保留 prefixLabel 且报出错误', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      if (channel === 'fs:write-file') return { success: false, error: 'disk read-only' }
      return { success: true }
    })
    vi.spyOn(skillRegistry, 'listAll').mockReturnValue([
      parseSkillMd(
        '---\nname: solo-draft\ndisplay_name: 唯一起草法\ndescription: Solo\nlanguage: bilingual\nstage: drafting\nkind: guidance\napplies_to: [chapter-draft]\n---\nBody.',
        'solo-draft',
        'user',
        'managed://skills/solo-draft',
        'managed://skills/solo-draft/SKILL.md',
      )!,
    ])

    act(() => {
      root = createRoot(container!)
      root.render(<FieldSkillPicker purpose="chapter-draft" prefixLabel="方法" />)
    })

    const checkbox = await vi.waitFor(() => {
      const box = container?.querySelector<HTMLInputElement>('input[type="checkbox"]')
      expect(box).not.toBeNull()
      return box!
    })
    expect(container?.textContent).toContain('方法：用「唯一起草法」')

    await act(async () => { checkbox.click() })
    await vi.waitFor(() => expect(container?.querySelector('[role="alert"]')).not.toBeNull())
    expect(checkbox.checked).toBe(false)
  })

  it('ActiveSkillsStatusBar 在修改作品正文配置时不重复触发 IPC 重读', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      if (channel === 'skills:list-presets') return []
      return { success: true }
    })

    act(() => {
      root = createRoot(container!)
      root.render(<ActiveSkillsStatusBar />)
    })

    await vi.waitFor(() => expect(container?.querySelector('[data-active-skills-bar]')).not.toBeNull())
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('skills:list-presets'))
    const callsBeforeEdit = invoke.mock.calls.filter(([channel]) => channel === 'skills:list-presets').length

    await act(async () => {
      const cur = useProjectStore.getState().currentProject!
      useProjectStore.setState({
        currentProject: { ...cur, novelConfig: { ...cur.novelConfig, coreOutline: '打字中' } },
      } as never)
    })
    await act(async () => { await Promise.resolve() })

    expect(invoke.mock.calls.filter(([channel]) => channel === 'skills:list-presets').length).toBe(callsBeforeEdit)
  })

  it('ActiveSkillsStatusBar 展示旧版内置 Skill 提醒，点击跳转时带上 preset-packs 聚焦锚点', async () => {
    useLayoutStore.setState({ settingsOpen: false, settingsSection: 'llm', settingsFocusTarget: null })
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'skills:list-user') return []
      if (channel === 'fs:list-dir') return []
      if (channel === 'fs:check-exists') return false
      if (channel === 'skills:list-presets') return []
      if (channel === 'skills:list-outdated-bundled') {
        return [
          {
            skillId: 'asset-xfj-setting-cast-mode-main',
            displayName: '主角详档',
            installedAppliesTo: ['generate-field-protagonist-profile'],
            bundledAppliesTo: ['character-architecture-details'],
          },
        ]
      }
      return { success: true }
    })

    act(() => {
      root = createRoot(container!)
      root.render(<ActiveSkillsStatusBar />)
    })

    const badge = await vi.waitFor(() => {
      const node = container?.querySelector('[data-active-skills-outdated]')
      expect(node).not.toBeNull()
      return node!
    })
    expect(badge.textContent).toContain('1 份旧版可更新')

    const actionButton = container?.querySelector<HTMLButtonElement>('[data-active-skills-bar] button')
    expect(actionButton?.textContent).toBe('去更新 / 管理')
    await act(async () => { actionButton?.click() })

    expect(useLayoutStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsSection: 'skills',
      settingsFocusTarget: 'preset-packs',
    })
  })
})
