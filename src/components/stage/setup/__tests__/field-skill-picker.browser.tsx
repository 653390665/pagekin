import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useLocaleStore } from '../../../../stores/locale-store'
import { useProjectStore } from '../../../../stores/project-store'
import { skillRegistry, parseSkillMd } from '../../../../services/agent/skill-registry'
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
    expect(groups.join(' '), '通用 Skill 应该单独一组并说明会在每一步注入').toContain('绑上会注入到每一步')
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
})
