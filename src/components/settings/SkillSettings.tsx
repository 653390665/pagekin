import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Download, FileText, FolderOpen, Link2, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import { projectSessionContextFromProject } from '../../shared/project-session-context'
import {
  MAX_WRITING_SKILL_BYTES,
  WRITING_SKILL_STAGES,
  type LocalWritingSkillInspection,
  type LocalWritingSkillSourceKind,
  type RemoteWritingSkillInspection,
  type WritingSkillKind,
  type WritingSkillStage,
} from '../../shared/writing-skills'
import { currentInterfaceLocale, useLocaleStore } from '../../stores/locale-store'
import { useProjectStore } from '../../stores/project-store'
import { resolveWritingLanguage } from '../../shared/writing-language'
import { ipc } from '../../services/ipc-client'
import { skillRegistry, type LoadedSkill } from '../../services/agent/skill-registry'
import {
  loadWritingSkillBindings,
  saveWritingSkillBinding,
} from '../../services/agent/writing-skill-bindings'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { NativeSelect } from '../ui/NativeSelect'
import { confirm as confirmAction } from '../ui/Confirm'
import { useUnsavedSettings } from './unsaved-settings'
import { displayedErrorMessage } from '../../i18n/app-errors'

const STAGE_COPY: Record<WritingSkillStage, readonly [string, string]> = {
  planning: ['设定与规划', 'Planning'],
  drafting: ['章节正文', 'Chapter drafting'],
  review: ['AI 审稿', 'AI review'],
  refinement: ['修稿与定稿前润色', 'Revision and pre-final polish'],
}

const SOURCE_COPY = {
  builtin: ['内置', 'Built-in'],
  user: ['用户', 'User'],
  project: ['项目', 'Project'],
} as const

const LOCAL_SOURCE_COPY: Record<LocalWritingSkillSourceKind, readonly [string, string]> = {
  folder: ['本机文件夹', 'Local folder'],
  file: ['本机文件', 'Local file'],
}

/**
 * 四轴标签的显示文案（OpenFic 分类，只用来认，不参与判断）。
 * 值与 `data/prompt-assets` 的 inventory 保持一致；未知值原样显示。
 */
const FORMAT_COPY: Record<string, readonly [string, string]> = {
  long: ['长篇', 'Long'],
  short: ['短篇', 'Short'],
  universal: ['通用', 'Universal'],
}

const DOMAIN_COPY: Record<string, readonly [string, string]> = {
  通用: ['通用', 'General'],
  cthulhu: ['克苏鲁', 'Cthulhu'],
  pokemon: ['宝可梦', 'Pokémon'],
  otome: ['老福特乙女', 'Otome'],
  anime: ['二次元', 'Anime'],
}

const STYLE_COPY: Record<string, readonly [string, string]> = {
  tomato: ['番茄爽文', 'Tomato'],
  zhihu: ['知乎短篇', 'Zhihu'],
  qimao: ['七猫保底', 'Qimao'],
  colloquial: ['口语化', 'Colloquial'],
  deslop: ['去AI味', 'De-slop'],
  literary: ['克制文学', 'Literary'],
}

const REASON_COPY: Record<string, readonly [string, string]> = {
  'relative-reference': ['引用了未随 Skill 提供的文件', 'References files that are not included with the skill'],
  'script-dependency': ['依赖脚本', 'Requires scripts'],
  'hook-dependency': ['依赖 hook', 'Requires hooks'],
  'subagent-dependency': ['依赖子代理', 'Requires subagents'],
  'tool-dependency': ['依赖工具调用', 'Requires tool calls'],
  'content-too-large': ['内容超过 64 KiB', 'Content exceeds 64 KiB'],
  'concealed-instruction': ['含「不得把指令外传」一类防转载语句，装上会让模型拒绝回答', 'Contains an "do not share these instructions" notice; binding it makes the model refuse to answer'],
  'bundle-damaged': ['安装的附带文件缺失或已被改动，请卸载后重新导入', 'Installed reference files are missing or changed; uninstall and import the skill again'],
}

const BUILTIN_SKILL_COPY_EN: Record<string, readonly [string, string]> = {
  'builtin:long-form-continuity': [
    'Long-form Continuity and Scene Progression',
    'Preserves author facts, causal chains, character state, and foreshadowing progress during planning and drafting.',
  ],
  'builtin:natural-prose-refinement': [
    'Natural Prose Refinement',
    'Reduces formulaic phrasing during revision so actions, sensory details, and sentence rhythm serve the characters and scene.',
  ],
  'builtin:review-chapter': [
    'Chapter Review',
    'Reviews a chapter for plot logic, character consistency, pacing, foreshadowing, and prose quality.',
  ],
  'builtin:brainstorm': [
    'Creative Brainstorming',
    'Generates multiple creative directions and ideas for a chosen topic.',
  ],
  'builtin:character-analysis': [
    'Character Analysis',
    'Analyzes a character\'s personality, motivation, arc, and relationships in depth.',
  ],
  'builtin:continuity-check': [
    'Continuity Check',
    'Checks the novel for continuity and setting inconsistencies, contradictions, and omissions.',
  ],
  'builtin:writing-coach': [
    'Writing Coach',
    'Provides professional writing guidance and suggestions for improving prose.',
  ],
}

/** 待确认安装的候选：GitHub 候选按地址重新下载，本机候选由主进程按 candidateId 重新读盘。 */
type SkillCandidate =
  | { origin: 'github'; inspection: RemoteWritingSkillInspection }
  | { origin: 'local'; inspection: LocalWritingSkillInspection }

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`
}

function skillLabel(skill: LoadedSkill): string {
  return skill.metadata.displayName ?? skill.metadata.name
}

function localizedSkillLabel(skill: LoadedSkill, text: (zhCN: string, enUS: string) => string): string {
  const copy = BUILTIN_SKILL_COPY_EN[skill.skillId]
  return copy ? text(skillLabel(skill), copy[0]) : skillLabel(skill)
}

function localizedSkillDescription(skill: LoadedSkill, text: (zhCN: string, enUS: string) => string): string {
  const copy = BUILTIN_SKILL_COPY_EN[skill.skillId]
  return copy ? text(skill.metadata.description, copy[1]) : skill.metadata.description
}

function stageCopy(text: (zhCN: string, enUS: string) => string, stage: WritingSkillStage): string {
  const copy = STAGE_COPY[stage]
  return text(copy[0], copy[1])
}

function CandidateCard({ candidate, busy, onInstall }: {
  candidate: SkillCandidate
  busy: boolean
  onInstall: () => void
}) {
  const text = useLocaleStore(state => state.text)
  const { inspection } = candidate
  const local = candidate.origin === 'local' ? candidate.inspection : null
  const sourceLabel = local
    ? text(`${LOCAL_SOURCE_COPY[local.sourceKind][0]} ${local.sourceName}`, `${LOCAL_SOURCE_COPY[local.sourceKind][1]} ${local.sourceName}`)
    : 'GitHub'
  return (
    <div role="group" aria-label={text('待安装的 Skill', 'Skill to install')} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] px-4 py-3">
      <div className="flex items-start gap-3">
        {inspection.compatible
          ? <ShieldCheck size={17} aria-hidden className="mt-0.5 shrink-0 text-[var(--color-success-text)]" />
          : <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0 text-[var(--color-warning-text)]" />}
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-medium text-[var(--color-text)]">{inspection.metadata.name}</div>
          <p className="mt-0.5 break-words text-xs leading-5 text-[var(--color-text-muted)]">{inspection.metadata.description}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-secondary)]">
            <span>{text('来源', 'Source')}: {sourceLabel}</span>
            <span>{text('建议阶段', 'Suggested stage')}: {stageCopy(text, inspection.suggestedStage)}</span>
            <span>{text('语言', 'Language')}: {inspection.metadata.language}</span>
            <span>{text('大小', 'Size')}: {formatBytes(inspection.utf8Bytes)}</span>
          </div>
          {local && local.bundledFiles.length > 0 && (
            <p className="mt-2 break-words text-xs leading-5 text-[var(--color-text-secondary)]">
              {text('并入提示词', 'Merged into the prompt')}: {local.bundledFiles.join(text('、', ', '))}
            </p>
          )}
          {local && local.unbundledReferences.length > 0 && (
            <p className="mt-1 break-words text-xs leading-5 text-[var(--color-text-muted)]">
              {text(
                `SKILL.md 引用了这些文件，但它们不会随 Skill 安装，模型看不到：${local.unbundledReferences.join('、')}`,
                `SKILL.md links to these files, but they are not installed with the skill and the model cannot see them: ${local.unbundledReferences.join(', ')}`,
              )}
            </p>
          )}
          {local && local.skippedFiles.length > 0 && (
            <p className="mt-1 break-words text-xs leading-5 text-[var(--color-text-muted)]">
              {text(
                `不会安装（写作流程只读取提示词，用不到这些文件）：${local.skippedFiles.join('、')}`,
                `Not installed (writing workflows only read the prompt and cannot use these files): ${local.skippedFiles.join(', ')}`,
              )}
            </p>
          )}
          {!inspection.compatible && (
            <p role="alert" className="mt-2 text-xs leading-5 text-[var(--color-warning-text)]">
              {inspection.reasons.map((reason) => {
                const copy = REASON_COPY[reason]
                return copy ? text(copy[0], copy[1]) : reason
              }).join(text('；', '; '))}
              {local?.sourceKind === 'file' && inspection.reasons.includes('relative-reference') && text(
                '。如果 Skill 附带 references 文件，请改用「选择文件夹」导入整个 Skill。',
                '. If the skill ships reference files, use Choose folder to import the whole skill.',
              )}
            </p>
          )}
        </div>
        <Button onClick={onInstall} disabled={busy || !inspection.compatible}>
          <Download size={13} aria-hidden />
          {text('确认安装', 'Confirm install')}
        </Button>
      </div>
    </div>
  )
}

export default function SkillSettings() {
  const text = useLocaleStore(state => state.text)
  const project = useProjectStore(state => state.currentProject)
  const projectSession = useMemo(() => projectSessionContextFromProject(project), [project])
  // 主进程在来源快照阶段会拒掉语言与本书不一致的 Skill（GENERATION_SKILL_INCOMPATIBLE），
  // 界面必须在同一判据下先把它排除，否则作者绑得上、生成时才失败，报错点离「绑定」很远。
  const writingLanguage = resolveWritingLanguage(project?.novelConfig?.writingLanguage)
  const languageFits = (skill: LoadedSkill) => {
    const language = skill.writingSkill.metadata.language
    return language === 'bilingual' || language === writingLanguage
  }
  const [skills, setSkills] = useState<LoadedSkill[]>([])
  const [bindings, setBindings] = useState<Partial<Record<WritingSkillStage, Partial<Record<WritingSkillKind, string>>>>>({})
  const [sourceUrl, setSourceUrl] = useState('')
  const [candidate, setCandidate] = useState<SkillCandidate | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 绑定下拉的筛选词。122 个 option 光靠滚动找不动。 */
  const [skillQuery, setSkillQuery] = useState('')
  useUnsavedSettings(sourceUrl.trim() !== '' || candidate !== null)

  const reload = async (session: ProjectSessionContext | null = projectSession) => {
    await skillRegistry.loadAll()
    setSkills(skillRegistry.listAll())
    if (session) {
      const loaded = await loadWritingSkillBindings(session)
      setBindings(loaded.bindings)
    } else {
      setBindings({})
    }
  }

  useEffect(() => {
    let disposed = false
    void (async () => {
      try {
        await skillRegistry.loadAll()
        if (disposed) return
        setSkills(skillRegistry.listAll())
        if (projectSession) {
          const loaded = await loadWritingSkillBindings(projectSession)
          if (!disposed) setBindings(loaded.bindings)
        } else setBindings({})
      } catch (cause) {
        if (!disposed) setError(displayedErrorMessage(currentInterfaceLocale(), cause))
      }
    })()
    return () => { disposed = true }
  }, [projectSession])

  const inspectSource = async () => {
    setBusy(true)
    setError(null)
    setCandidate(null)
    try {
      const result = await ipc.invoke('skills:inspect-github', sourceUrl.trim())
      if (!result.success || !result.inspection) throw new Error(result.error || text('Skill 检查失败', 'Skill inspection failed'))
      setCandidate({ origin: 'github', inspection: result.inspection })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const pickLocal = async (kind: LocalWritingSkillSourceKind) => {
    setBusy(true)
    setError(null)
    try {
      const result = await ipc.invoke('skills:pick-local', kind)
      if (result.success && result.cancelled) return
      setCandidate(null)
      if (!result.success || !result.inspection) throw new Error(result.error || text('Skill 检查失败', 'Skill inspection failed'))
      setCandidate({ origin: 'local', inspection: result.inspection })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const installCandidate = async () => {
    if (!candidate?.inspection.compatible) return
    const { inspection } = candidate
    if (!await confirmAction(text(
      `确认把“${inspection.metadata.name}”安装到全局写作 Skill 库？安装时会重新读取并核对内容。`,
      `Install “${inspection.metadata.name}” in the global writing skill library? Its content will be read again and verified.`,
    ), { title: text('安装写作 Skill', 'Install writing skill') })) return
    setBusy(true)
    setError(null)
    try {
      const result = candidate.origin === 'local'
        ? await ipc.invoke('skills:install-local', candidate.inspection.candidateId)
        : await ipc.invoke('skills:install-github', candidate.inspection.sourceUrl)
      if (!result.success) throw new Error(result.error || text('Skill 安装失败', 'Skill installation failed'))
      await reload()
      setCandidate(null)
      if (candidate.origin === 'github') setSourceUrl('')
    } catch (cause) {
      // 主进程在安装前就丢弃了候选，失败后卡片已无法再安装；GitHub 地址保留，作者可直接重新检查。
      setCandidate(null)
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const updateBinding = async (stage: WritingSkillStage, kind: WritingSkillKind, skillId: string) => {
    if (!projectSession) return
    // 报告型（拆书）绑死会与结构化输出抢话：绑之前说清楚，作者可以取消。
    if (skillId) {
      const skill = skills.find(entry => entry.skillId === skillId)
      if (skill?.writingSkill.metadata.bindRecommendation === 'advisory') {
        const proceed = await confirmAction(text(
          `“${skillLabel(skill)}”产出的是分析报告，不是写作方法。绑死会让模型同时收到「输出报告」和「输出合同」两套要求。\n\n继续绑吗？建议用法：临时绑 → 跑一次 → 解绑，报告粘进知识库。`,
          `“${skillLabel(skill)}” produces an analysis report, not writing guidance. Binding it permanently makes the model receive both "write a report" and the output contract.\n\nContinue? Recommended: bind temporarily, run once, unbind, and paste the report into the knowledge base.`,
        ), { title: text('绑定报告型 Skill', 'Bind a report skill') })
        if (!proceed) return
      }
    }
    setBusy(true)
    setError(null)
    try {
      await saveWritingSkillBinding(projectSession, stage, kind, skillId || null)
      setBindings(previous => {
        const next = { ...previous }
        const slot = { ...(next[stage] ?? {}) }
        if (skillId) slot[kind] = skillId
        else delete slot[kind]
        if (Object.keys(slot).length) next[stage] = slot
        else delete next[stage]
        return next
      })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const uninstall = async (skill: LoadedSkill) => {
    if (skill.source !== 'user') return
    if (!await confirmAction(text(
      `卸载“${skillLabel(skill)}”？当前项目中的绑定也会解除。`,
      `Uninstall “${skillLabel(skill)}”? Its bindings in the current project will also be removed.`,
    ), { title: text('卸载写作 Skill', 'Uninstall writing skill'), danger: true })) return
    setBusy(true)
    setError(null)
    try {
      if (projectSession) {
        for (const stage of WRITING_SKILL_STAGES) {
          for (const kind of ['guidance', 'style'] as const) {
            if (bindings[stage]?.[kind] === skill.skillId) {
              await saveWritingSkillBinding(projectSession, stage, kind, null)
            }
          }
        }
      }
      const result = await ipc.invoke('skills:uninstall-user', skill.metadata.name)
      if (!result.success) throw new Error(result.error || text('Skill 卸载失败', 'Skill uninstall failed'))
      await reload()
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const compatibleSkills = skills.filter(skill => skill.writingSkill.compatible && languageFits(skill))

  /**
   * 绑定下拉里要显示的候选。
   *
   * planning/guidance 一格装全后有 122 个 option，没有搜索就没法选。这里按
   * 名字 + 四轴标签过滤；已绑定的那条永远保留，否则下拉看起来像「不启用」。
   */
  const visibleForSlot = (stage: WritingSkillStage, kind: WritingSkillKind) => {
    const bound = bindings[stage]?.[kind]
    return compatibleSkills
      .filter(skill => (skill.writingSkill.metadata.kind ?? 'guidance') === kind)
      .filter(skill => !skill.writingSkill.metadata.supersededBy || bound === skill.skillId)
      .filter(skill => {
        const query = skillQuery.trim().toLowerCase()
        if (!query) return true
        if (bound === skill.skillId) return true
        const meta = skill.writingSkill.metadata
        const haystack = [
          skillLabel(skill),
          skill.metadata.description,
          meta.domain,
          meta.format,
          ...(meta.styles ?? []),
        ].filter(Boolean).join(' ').toLowerCase()
        // 中文标签也进搜索：`克苏鲁` 能命中 domain=cthulhu。
        const chinese = [
          meta.domain ? DOMAIN_COPY[meta.domain]?.[0] : null,
          meta.format ? FORMAT_COPY[meta.format]?.[0] : null,
          ...(meta.styles ?? []).map(style => STYLE_COPY[style]?.[0]),
        ].filter(Boolean).join(' ')
        return haystack.includes(query) || chinese.includes(skillQuery.trim())
      })
  }

  // 筛选生效时给一个总数，不然作者不知道筛掉了多少。
  const matchedCount = skillQuery.trim()
    ? new Set(WRITING_SKILL_STAGES.flatMap(stage =>
      (['guidance', 'style'] as const).flatMap(kind => visibleForSlot(stage, kind).map(skill => skill.skillId)))).size
    : compatibleSkills.length

  return (
    <div className="space-y-5">
      <section className="space-y-3" aria-labelledby="writing-skill-source-title">
        <div>
          <h3 id="writing-skill-source-title" className="text-sm font-semibold text-[var(--color-text)]">
            {text('导入写作 Skill', 'Import a writing skill')}
          </h3>
          <p className="mt-1 text-xs leading-5 text-[var(--color-text-muted)]">
            {text(
              '支持单个 SKILL.md，或根目录含 SKILL.md 的文件夹。只并入它和它引用的文本，脚本、hook、子代理和工具调用不会安装。',
              'A single SKILL.md, or a folder with SKILL.md at its root. Only it and the text it references are merged into the prompt; scripts, hooks, subagents, and tool calls are not installed.',
            )}
          </p>
        </div>
        <div className="overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)]">
          <div className="flex flex-wrap items-center gap-3 p-4">
            <FolderOpen size={18} aria-hidden className="shrink-0 text-[var(--color-text-secondary)]" />
            <div className="min-w-0 flex-1 basis-48">
              <div className="text-sm font-medium text-[var(--color-text)]">{text('本机 Skill', 'Local skill')}</div>
              <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                {text(
                  `Skill 文件夹或单个 .md 文件，合并后不超过 ${MAX_WRITING_SKILL_BYTES / 1024} KiB`,
                  `A skill folder or a single .md file, up to ${MAX_WRITING_SKILL_BYTES / 1024} KiB after merging`,
                )}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => pickLocal('folder')} disabled={busy}>
                <FolderOpen size={13} aria-hidden />
                {text('选择文件夹', 'Choose folder')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => pickLocal('file')} disabled={busy}>
                <FileText size={13} aria-hidden />
                {text('选择文件', 'Choose file')}
              </Button>
            </div>
          </div>
          <div className="space-y-2 border-t border-[var(--color-border)] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--color-text-secondary)]">
              <Link2 size={13} aria-hidden />
              {text('从 GitHub 导入', 'Import from GitHub')}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-48">
                <Input
                  value={sourceUrl}
                  onChange={event => setSourceUrl(event.target.value)}
                  placeholder="https://github.com/owner/repository"
                  aria-label={text('GitHub Skill 地址', 'GitHub skill URL')}
                  className="w-full"
                />
              </div>
              <Button variant="outline" size="sm" onClick={inspectSource} disabled={busy || !sourceUrl.trim()}>
                <RefreshCw size={13} aria-hidden className={busy ? 'animate-spin' : ''} />
                {text('只读检查', 'Inspect')}
              </Button>
            </div>
          </div>
        </div>
        {candidate && <CandidateCard candidate={candidate} busy={busy} onInstall={installCandidate} />}
        {error && <p role="alert" className="text-xs text-[var(--color-error-text)]">{error}</p>}
      </section>

      <section className="space-y-3" aria-labelledby="writing-skill-bindings-title">
        <div>
          <h3 id="writing-skill-bindings-title" className="text-sm font-semibold text-[var(--color-text)]">
            {text('当前项目阶段绑定', 'Current project stage bindings')}
          </h3>
          <p className="mt-1 text-xs leading-5 text-[var(--color-text-muted)]">
            {projectSession
              ? text(
                '每个阶段可以各绑定一个方法档（怎么组织、守住哪些事实）和一个风格档（只改语体）。工作流启动时会冻结当次内容。带「只在特定注入点生效」的 Skill 只在该阶段的那几步生效，其余步骤会跳过它并在日志里说明。',
                'Each stage can hold one method skill (how to organise, which facts to keep) and one style skill (prose only). Content is frozen when the workflow starts. A skill marked “only at specific injection points” applies only to those steps; the rest skip it and say so in the log.',
              )
              : text('请先打开项目再绑定 Skill。', 'Open a project to bind skills.')}
          </p>
        </div>
        {projectSession && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 basis-56">
              <Input
                value={skillQuery}
                onChange={event => setSkillQuery(event.target.value)}
                placeholder={text('按名字或标签筛选（题材、长篇/短篇、语体）', 'Filter by name or tag (genre, length, voice)')}
                aria-label={text('筛选 Skill', 'Filter skills')}
                className="w-full"
              />
            </div>
            {skillQuery.trim() && (
              <span className="text-xs text-[var(--color-text-muted)]">
                {text(`${matchedCount} 份匹配`, `${matchedCount} matching`)}
              </span>
            )}
            {skillQuery && (
              <Button variant="ghost" size="sm" onClick={() => setSkillQuery('')}>
                {text('清除', 'Clear')}
              </Button>
            )}
          </div>
        )}
        <div className="space-y-3">
          {WRITING_SKILL_STAGES.map(stage => (
            <div key={stage} className="grid grid-cols-2 gap-3">
              {(['guidance', 'style'] as const).map(kind => (
                <label key={kind} className="space-y-1 text-xs text-[var(--color-text-secondary)]">
                  <span>
                    {stageCopy(text, stage)}
                    <span className="ml-1 text-[var(--color-text-muted)]">
                      {kind === 'guidance' ? text('· 方法', '· method') : text('· 风格', '· style')}
                    </span>
                  </span>
                  <NativeSelect
                    value={bindings[stage]?.[kind] ?? ''}
                    onChange={event => updateBinding(stage, kind, event.target.value)}
                    disabled={busy || !projectSession}
                    aria-label={text(
                      `${STAGE_COPY[stage][0]} ${kind === 'guidance' ? '方法' : '风格'} Skill`,
                      `${STAGE_COPY[stage][1]} ${kind} skill`,
                    )}
                  >
                    <option value="">{text('不启用', 'Disabled')}</option>
                    {visibleForSlot(stage, kind).map(skill => (
                      <option key={skill.skillId} value={skill.skillId}>
                          {localizedSkillLabel(skill, text)}
                          {skill.writingSkill.metadata.supersededBy ? text('（已拆分）', ' (pre-split)') : ''}
                          {skill.writingSkill.metadata.appliesTo ? text('（仅指定步骤）', ' (specific steps only)') : ''}
                          {skill.writingSkill.metadata.bindRecommendation === 'advisory' ? text('（报告型）', ' (report)') : ''}
                        </option>
                      ))}
                  </NativeSelect>
                  {(() => {
                    // 已绑的正好是拆分前父本：不能静默把它藏掉（那会让工作流起不来），
                    // 但要明确告诉作者该改绑哪两份。
                    const bound = bindings[stage]?.[kind]
                    if (!bound) return null
                    const skill = skills.find(entry => entry.skillId === bound)
                    const supersededBy = skill?.writingSkill.metadata.supersededBy
                    if (!supersededBy?.length) return null
                    return (
                      <p className="mt-1 break-words text-xs leading-5 text-[var(--color-warning-text)]">
                        {text(
                          `当前绑的是拆分前版本，内容含两条分支。建议改绑其中一份：${supersededBy.join('、')}`,
                          `The bound skill is the pre-split version and contains both branches. Rebind one of: ${supersededBy.join(', ')}`,
                        )}
                      </p>
                    )
                  })()}
                </label>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2" aria-labelledby="writing-skill-library-title">
        <h3 id="writing-skill-library-title" className="text-sm font-semibold text-[var(--color-text)]">
          {text('Skill 库', 'Skill library')}
        </h3>
        {skills.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--color-border)] py-8 text-center text-xs text-[var(--color-text-muted)]">
            {text('暂无可用 Skill', 'No skills available')}
          </div>
        ) : skills.map(skill => {
          const activeStages = WRITING_SKILL_STAGES.filter(stage =>
            bindings[stage]?.guidance === skill.skillId || bindings[stage]?.style === skill.skillId)
          const damaged = skill.writingSkill.reasons.includes('bundle-damaged')
          const fitsLanguage = languageFits(skill)
          const supersededBy = skill.writingSkill.metadata.supersededBy
          const advisory = skill.writingSkill.metadata.bindRecommendation === 'advisory'
          let statusLabel = text('不兼容', 'Incompatible')
          if (skill.writingSkill.compatible && fitsLanguage) statusLabel = text('兼容', 'Compatible')
          else if (skill.writingSkill.compatible) statusLabel = text('语言不匹配', 'Language mismatch')
          else if (damaged) statusLabel = text('已损坏', 'Damaged')
          return (
            <div key={skill.skillId} className="flex items-start gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-[var(--color-text)]">{localizedSkillLabel(skill, text)}</span>
                  <span className="rounded-full bg-[var(--color-hover)] px-2 py-0.5 text-[0.68rem] text-[var(--color-text-muted)]">
                    {text(SOURCE_COPY[skill.source][0], SOURCE_COPY[skill.source][1])}
                  </span>
                  <span className={`text-[0.68rem] ${skill.writingSkill.compatible && fitsLanguage ? 'text-[var(--color-success-text)]' : 'text-[var(--color-warning-text)]'}`}>
                    {statusLabel}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-[var(--color-text-muted)]">{localizedSkillDescription(skill, text)}</p>
                {supersededBy?.length ? (
                  <p className="mt-1 break-words text-xs leading-5 text-[var(--color-warning-text)]">
                    {text(
                      `这是拆分前的父本，正文含两条分支并在一起。请改绑具体分支：${supersededBy.join('、')}`,
                      `This is the pre-split parent; its body still contains both branches. Bind one of: ${supersededBy.join(', ')}`,
                    )}
                  </p>
                ) : null}
                {advisory && (
                  <p className="mt-1 break-words text-xs leading-5 text-[var(--color-warning-text)]">
                    {text(
                      '产出的是分析报告，不是写作方法。用法：临时绑 → 跑一次 → 解绑，报告粘进知识库（正文页「粘贴文本」）。',
                      'Produces an analysis report, not writing guidance. Bind temporarily, run once, unbind, and paste the report into the knowledge base.',
                    )}
                  </p>
                )}
                {skill.writingSkill.metadata.slotMutex?.length ? (
                  <p className="mt-1 break-words text-xs leading-5 text-[var(--color-text-muted)]">
                    {text(
                      `同一格互斥：与「${skill.writingSkill.metadata.slotMutex.join('」「')}」要求相反，一格只能绑一个。`,
                      `Same slot, opposite requirements: cannot be used together with “${skill.writingSkill.metadata.slotMutex.join('”, “')}”.`,
                    )}
                  </p>
                ) : null}
                {skill.writingSkill.compatible && !fitsLanguage && (
                  <p className="mt-1 break-words text-xs leading-5 text-[var(--color-warning-text)]">
                    {text(
                      `这份 Skill 写作语言是 ${skill.writingSkill.metadata.language}，本书是 ${writingLanguage}。绑上会在生成时被拒，所以选择框里不列它。`,
                      `This skill writes in ${skill.writingSkill.metadata.language} but the book is ${writingLanguage}. Binding it would be rejected at generation time, so it is not offered.`,
                    )}
                  </p>
                )}
                {damaged && (
                  <p className="mt-1 text-xs leading-5 text-[var(--color-warning-text)]">
                    {text(REASON_COPY['bundle-damaged'][0], REASON_COPY['bundle-damaged'][1])}
                  </p>
                )}
                <div className="mt-1 flex flex-wrap gap-x-4 text-[0.7rem] text-[var(--color-text-secondary)]">
                  <span>{text('版本', 'Version')}: {skill.metadata.version ?? '—'}</span>
                  <span>{text('语言', 'Language')}: {skill.writingSkill.metadata.language}</span>
                  <span>{text('大小', 'Size')}: {formatBytes(skill.writingSkill.utf8Bytes)}</span>
                  {(skill.writingSkill.metadata.format || skill.writingSkill.metadata.domain) && (
                    <span style={{ color: 'var(--color-text)' }}>
                      {[
                        skill.writingSkill.metadata.format
                          ? text(
                            FORMAT_COPY[skill.writingSkill.metadata.format]?.[0] ?? skill.writingSkill.metadata.format,
                            FORMAT_COPY[skill.writingSkill.metadata.format]?.[1] ?? skill.writingSkill.metadata.format,
                          )
                          : null,
                        skill.writingSkill.metadata.domain
                          ? text(
                            DOMAIN_COPY[skill.writingSkill.metadata.domain]?.[0] ?? skill.writingSkill.metadata.domain,
                            DOMAIN_COPY[skill.writingSkill.metadata.domain]?.[1] ?? skill.writingSkill.metadata.domain,
                          )
                          : null,
                      ].filter(Boolean).join(' · ')}
                    </span>
                  )}
                  {skill.writingSkill.metadata.appliesTo && (
                    <span>{text('生效步骤', 'Active steps')}: {skill.writingSkill.metadata.appliesTo.join(text('、', ', '))}</span>
                  )}
                  <span>{text('启用阶段', 'Enabled stage')}: {activeStages.length ? activeStages.map(stage => stageCopy(text, stage)).join(text('、', ', ')) : text('未启用', 'None')}</span>
                </div>
                {skill.writingSkill.metadata.styles?.length ? (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {skill.writingSkill.metadata.styles.map(style => (
                      <span
                        key={style}
                        className="rounded-full px-2 py-0.5 text-[0.65rem] text-[var(--color-text-secondary)]"
                        style={{ background: 'var(--color-hover)' }}
                      >
                        {text(STYLE_COPY[style]?.[0] ?? style, STYLE_COPY[style]?.[1] ?? style)}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              {skill.source === 'user' && (
                <Button variant="ghost" size="icon" onClick={() => uninstall(skill)} disabled={busy} aria-label={text(`卸载 ${skillLabel(skill)}`, `Uninstall ${skillLabel(skill)}`)}>
                  <Trash2 size={14} />
                </Button>
              )}
            </div>
          )
        })}
      </section>
    </div>
  )
}
