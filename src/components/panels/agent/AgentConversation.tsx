import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, Trash2, Workflow } from 'lucide-react'
import { useAgentStore } from '../../../stores/agent-store'
import { navigate } from '../../../stores/navigation/navigation-intents'
import { APP_BRAND } from '../../../shared/brand'
import AgentMessage from './AgentMessage'
import AgentInputBox from './AgentInputBox'
import { formatRelativeTime } from '../../../utils/time'
import { useLocaleStore } from '../../../stores/locale-store'
import { useStageStore } from '../../../stores/navigation/stage-store'
import { useProjectStore } from '../../../stores/project-store'
import { skillRegistry, type LoadedSkill } from '../../../services/agent/skill-registry'
import { globalEventBus } from '../../../shared/event-bus'
import { sameProjectSessionContext } from '../../../shared/project-session-context'
import { resolveWritingLanguage } from '../../../shared/writing-language'
import {
  inferProjectLengthCategory,
  inferWritingSkillLengthCategory,
  writingSkillLengthSortRank,
} from '../../../shared/writing-skills'

/**
 * 对话区域主组件
 * - 空状态：居中显示欢迎词 + 输入框 + 最近会话（参考 agent1.html pt-[30vh] 设计）
 * - 有会话：消息列表 + 底部固定输入框
 */
export default function AgentConversation() {
  const showHistory = useAgentStore(s => s.showHistory)
  const hasActiveMessages = useAgentStore(s => {
    const conv = s.conversations.find(c => c.id === s.activeConversationId)
    return Boolean(conv && conv.messages.length > 0)
  })

  // 历史面板模式
  if (showHistory) {
    return <AgentHistoryPanel />
  }

  // 空状态（无活跃会话）
  if (!hasActiveMessages) {
    return <EmptyState />
  }

  // 有消息的对话视图
  return <ActiveConversation />
}

// ===== 空状态视图 =====

function EmptyState() {
  const text = useLocaleStore(s => s.text)
  const currentProject = useProjectStore(s => s.currentProject)
  const hasProject = Boolean(currentProject)
  const projectPath = currentProject?.path ?? null
  const sessionLease = currentProject?.sessionLease ?? null
  const writingLanguage = resolveWritingLanguage(currentProject?.novelConfig?.writingLanguage)
  const projectLength = inferProjectLengthCategory(
    currentProject?.novelConfig?.totalChapters,
    currentProject?.novelConfig?.wordsPerChapter,
  )
  const conversations = useAgentStore(s => s.conversations)
  const selectConversation = useAgentStore(s => s.selectConversation)
  const [brainstormSkills, setBrainstormSkills] = useState<LoadedSkill[]>([])
  // 取最近 3 条历史会话（不包含当前空会话）
  const recentConvs = conversations
    .filter(c => c && c.messages.length > 0)
    .slice(0, 3)

  useEffect(() => {
    if (!hasProject) return
    let cancelled = false
    const refreshChips = () => {
      void skillRegistry.loadAllShared().then(() => {
        if (cancelled) return
        const rankOf = (skill: LoadedSkill) => writingSkillLengthSortRank(
          inferWritingSkillLengthCategory(skill.writingSkill.metadata),
          projectLength,
        )
        const candidates = skillRegistry.listAll().filter(skill => {
          if (!skill.writingSkill.compatible) return false
          const meta = skill.writingSkill.metadata
          if (meta.retired || meta.supersededBy?.length) return false
          if (meta.language !== 'bilingual' && meta.language !== writingLanguage) return false
          const appliesTo = meta.appliesTo ?? []
          return appliesTo.includes('generate-core-seed')
            || appliesTo.includes('generate-field-core-outline')
            || skill.skillId === 'builtin:brainstorm'
        })
        const preferred = candidates.filter(skill => rankOf(skill) < 2)
        const pool = preferred.length > 0 ? preferred : candidates
        pool.sort((left, right) => {
          const rankDiff = rankOf(left) - rankOf(right)
          if (rankDiff !== 0) return rankDiff
          const sourceDiff = Number(right.source === 'user') - Number(left.source === 'user')
          if (sourceDiff !== 0) return sourceDiff
          const leftName = left.writingSkill.metadata.displayName ?? left.metadata.displayName ?? left.metadata.name
          const rightName = right.writingSkill.metadata.displayName ?? right.metadata.displayName ?? right.metadata.name
          return leftName.localeCompare(rightName, 'zh')
        })
        setBrainstormSkills(pool.slice(0, 2))
      }).catch(() => {})
    }
    refreshChips()
    const unsubscribe = globalEventBus.on('REFRESH_RESOURCE', payload => {
      if (!projectPath || !sessionLease) return
      if (!sameProjectSessionContext(
        { projectId: currentProject?.id ?? '', projectPath, leaseId: sessionLease },
        payload.projectSession,
      )) return
      if (payload.resources.includes('all') || payload.resources.includes('writingSkills')) {
        refreshChips()
      }
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [hasProject, currentProject?.id, projectPath, sessionLease, writingLanguage, projectLength])
  const visibleBrainstormSkills = hasProject ? brainstormSkills : []

  const seedSetupPrompt = (zh: string, en: string) => {
    useStageStore.setState({ sheet: { kind: 'agent', promptSeed: text(zh, en) } })
  }

  return (
    <div className="h-full overflow-y-auto">
      <div
        className="px-4"
        style={{ paddingTop: 'max(22vh, 48px)', paddingBottom: 24 }}
      >
        {/* 标题 */}
        <div className="mb-1 pl-1 text-base font-semibold" style={{ color: 'var(--color-text)' }}>
          {text(APP_BRAND.zhName, APP_BRAND.enName)}
        </div>
        {/* 副标题 */}
        <div className="mb-3 pl-1 text-xs" style={{ color: 'var(--color-text-muted)' }}>
          {text('你的 AI 创作助手 — 支持', 'Your AI creative assistant — use')} <code className="px-1 py-0.5 rounded text-[0.68rem]" style={{ backgroundColor: 'var(--color-hover)', color: 'var(--color-accent)' }}>/</code> {text('命令和', 'commands and')} <code className="px-1 py-0.5 rounded text-[0.68rem]" style={{ backgroundColor: 'var(--color-hover)', color: 'var(--color-accent)' }}>@</code> {text('引用', 'mentions')}
        </div>

        {/* 输入框 */}
        <AgentInputBox />

        {hasProject && (
          <div className="mt-3 space-y-1.5 pl-1">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className="rounded-full border border-[var(--color-border)] bg-[var(--color-panel)] px-2.5 py-1 text-[0.7rem] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-hover)]"
                onClick={() => seedSetupPrompt(
                  '我想写一部新书，先跟我对话聊出核心卖点、书名、题材、篇幅和一句话核心立意，确认后直接帮我写入本作设定。',
                  'I am starting a new novel. Ask me a few focused questions to settle the book title, genre, target length, POV, and a single converged core premise, then propose saving the setup once I confirm.',
                )}
              >
                {text('对话定调：书名 / 题材 / 核心立意', 'Guided onboarding: charter & premise')}
              </button>
              {visibleBrainstormSkills.map(skill => {
                const label = skill.writingSkill.metadata.displayName ?? skill.metadata.displayName ?? skill.metadata.name
                return (
                  <button
                    key={skill.skillId}
                    type="button"
                    className="rounded-full border border-[var(--color-border)] bg-[var(--color-panel)] px-2.5 py-1 text-[0.7rem] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-hover)]"
                    onClick={() => {
                      useStageStore.setState({ sheet: { kind: 'agent', promptSeed: `/${skill.metadata.name} ` } })
                    }}
                  >
                    /{label}
                  </button>
                )
              })}
            </div>
            <p className="text-[0.68rem] leading-4" style={{ color: 'var(--color-text-muted)' }}>
              {text(
                '输入 / 可直接调用已安装的脑洞或写作 Skill（如 /brainstorm）配合构思卖点，聊定后确认写入设定。',
                'Type / to invoke an installed brainstorming or writing Skill (such as /brainstorm) to explore hooks, then confirm to save your setup.',
              )}
            </p>
          </div>
        )}



        {/* 最近会话（如有） */}
        {recentConvs.length > 0 && (
          <div className="mt-6">
            <div className="flex flex-col gap-0">
              {recentConvs.map(conv => (
                <RecentConversationItem
                  key={conv.id}
                  title={conv.title}
                  updatedAt={conv.updatedAt}
                  onClick={() => selectConversation(conv.id)}
                  onDelete={() => useAgentStore.getState().deleteConversation(conv.id)}
                />
              ))}
            </div>
            {conversations.filter(c => c.messages.length > 0).length > 3 && (
              <button
                onClick={() => useAgentStore.getState().setShowHistory(true)}
                className="mt-4 text-left text-xs transition-all hover:underline"
                style={{ color: 'var(--color-text-muted)' }}
                onMouseEnter={e => (e.currentTarget.style.opacity = '0.8')}
                onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
              >
                {text('查看全部对话', 'View all conversations')}
              </button>
            )}
          </div>
        )}

        {/* 底部提示 */}
        <div className="pt-8 text-xs font-medium" style={{ color: 'var(--color-text-muted)' }}>
          {text('AI 生成内容仅供参考，重要信息请自行核实。', 'AI-generated content is for reference only. Verify important information.')}
        </div>
      </div>
    </div>
  )
}

// ===== 活跃对话视图 =====

function ActiveConversation() {
  const text = useLocaleStore(s => s.text)
  const activeConv = useAgentStore(s => s.conversations.find(c => c.id === s.activeConversationId) ?? null)
  const generating = useAgentStore(s => s.generating)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [isAtBottom, setIsAtBottom] = useState(true)

  // 消息变化时自动滚动到底部；流式输出期间用 instant 避免逐字动画排队抖动
  useEffect(() => {
    if (isAtBottom && scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: generating ? 'auto' : 'smooth',
      })
    }
  }, [activeConv?.messages, generating, isAtBottom])

  // 监听滚动位置判断是否在底部
  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setIsAtBottom(distanceFromBottom < 60)
  }

  /** 跳转到底部 */
  const scrollToBottom = () => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    })
  }

  if (!activeConv) return null

  return (
    <div className="flex flex-col h-full relative">
      {/* 消息列表滚动区 */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 py-4"
      >
        <div className="flex flex-col">
          {activeConv.messages
            .filter(m => m.role !== 'system')
            .map(msg => (
              <AgentMessage key={msg.id} message={msg} />
            ))}
        </div>
        {/* 底部空间 */}
        <div className="h-4" />
      </div>

      {/* 跳到底部浮动按钮 */}
      {!isAtBottom && (
        <button
          onClick={scrollToBottom}
          className="absolute z-10 flex items-center justify-center w-7 h-7 rounded-full shadow-md transition-all"
          style={{
            right: 16,
            bottom: 100,
            backgroundColor: 'var(--color-sidebar)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text-secondary)',
          }}
          title={text('回到底部', 'Back to bottom')}
          onMouseEnter={e => {
            e.currentTarget.style.borderColor = 'var(--color-accent)'
            e.currentTarget.style.color = 'var(--color-accent)'
          }}
          onMouseLeave={e => {
            e.currentTarget.style.borderColor = 'var(--color-border)'
            e.currentTarget.style.color = 'var(--color-text-secondary)'
          }}
        >
          <ArrowDown size={13} strokeWidth={2.25} />
        </button>
      )}

      {/* 底部工具栏 + 输入区 */}
      <div
        className="flex-shrink-0 px-3 pb-3 pt-2"
        style={{ borderTop: '1px solid var(--color-border)' }}
      >
        <AgentToolbar />
        <AgentInputBox />
      </div>
    </div>
  )
}

// ===== Agent 底部工具栏（小说创作场景） =====

/**
 * 重构后的工具栏：贴合小说创作场景
 * 左侧：快速引用按钮（架构、角色、蓝图）
 * 右侧：打开运行侧页的按钮
 */
function AgentToolbar() {
  const text = useLocaleStore(s => s.text)

  return (
    <div className="flex items-center justify-end mb-1.5">

      {/* 右侧：打开运行侧页 */}
      <button
        onClick={() => navigate({ kind: 'run', facet: 'output' })}
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all select-none"
        style={{
          color: 'var(--color-text-muted)',
          border: '1px solid var(--color-border)',
        }}
        title={text('切换到 AI 输出面板', 'Switch to AI output panel')}
        onMouseEnter={e => {
          e.currentTarget.style.backgroundColor = 'var(--color-hover)'
          e.currentTarget.style.color = 'var(--color-text)'
        }}
        onMouseLeave={e => {
          e.currentTarget.style.backgroundColor = 'transparent'
          e.currentTarget.style.color = 'var(--color-text-muted)'
        }}
      >
        <Workflow size={12} strokeWidth={1.75} />
        {text('AI 工作流', 'AI workflow')}
      </button>
    </div>
  )
}

// ===== 历史面板 =====

function AgentHistoryPanel() {
  const text = useLocaleStore(s => s.text)
  const conversations = useAgentStore(s => s.conversations)
  const activeConversationId = useAgentStore(s => s.activeConversationId)
  const selectConversation = useAgentStore(s => s.selectConversation)
  const deleteConversation = useAgentStore(s => s.deleteConversation)
  const setShowHistory = useAgentStore(s => s.setShowHistory)

  // 按更新时间倒序排列
  const sorted = useMemo(
    () => [...conversations].sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations],
  )

  return (
    <div className="flex flex-col h-full">
      {/* 面板标题 */}
      <div
        className="flex items-center justify-between px-3 py-2 flex-shrink-0"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <span className="text-xs font-medium" style={{ color: 'var(--color-text-secondary)' }}>
          {text('全部对话', 'All conversations')}
        </span>
        <button
          onClick={() => setShowHistory(false)}
          className="text-xs px-2 py-0.5 rounded transition-colors"
          style={{ color: 'var(--color-text-muted)' }}
          onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--color-hover)')}
          onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
        >
          {text('关闭', 'Close')}
        </button>
      </div>

      {/* 会话列表 */}
      <div className="flex-1 overflow-y-auto px-2 py-2">
        {sorted.length === 0 ? (
          <div className="flex items-center justify-center h-24 text-xs" style={{ color: 'var(--color-text-muted)' }}>
            {text('暂无对话记录', 'No conversation history')}
          </div>
        ) : (
          sorted.map(conv => (
            <RecentConversationItem
              key={conv.id}
              title={conv.title}
              updatedAt={conv.updatedAt}
              isActive={conv.id === activeConversationId}
              onClick={() => selectConversation(conv.id)}
              onDelete={() => deleteConversation(conv.id)}
            />
          ))
        )}
      </div>
    </div>
  )
}

// ===== 最近会话列表项 =====

function RecentConversationItem({
  title,
  updatedAt,
  isActive,
  onClick,
  onDelete,
}: {
  title: string
  updatedAt: number
  isActive?: boolean
  onClick: () => void
  onDelete: () => void
}) {
  const locale = useLocaleStore(s => s.locale)
  const text = useLocaleStore(s => s.text)
  return (
    <div
      className="group w-full flex flex-row items-center justify-between overflow-hidden rounded box-border transition-colors"
      style={{ backgroundColor: isActive ? 'var(--color-hover)' : 'transparent' }}
      onMouseEnter={e => { if (!isActive) e.currentTarget.style.backgroundColor = 'var(--color-hover)' }}
      onMouseLeave={e => { if (!isActive) e.currentTarget.style.backgroundColor = 'transparent' }}
    >
      <button
        type="button"
        onClick={onClick}
        className="flex items-center gap-x-1 overflow-hidden flex-1 min-w-0 py-1.5 pl-2 text-left"
      >
        <div
          className="truncate text-xs"
          style={{ color: 'var(--color-text)', opacity: isActive ? 1 : 0.65 }}
        >
          {title}
        </div>
      </button>

      {/* 右侧：时间 or 删除（悬停或键盘聚焦时显示删除按钮，避免嵌套 button） */}
      <div className="flex-shrink-0 ml-2 pr-2">
        <button
          type="button"
          onClick={onDelete}
          aria-label={text('删除对话', 'Delete conversation')}
          className="hidden group-hover:flex group-focus-within:flex items-center justify-center w-4 h-4 rounded opacity-50 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
          style={{ color: 'var(--color-text-secondary)' }}
          title={text('删除对话', 'Delete conversation')}
        >
          <Trash2 size={12} />
        </button>
        <span
          className="group-hover:hidden group-focus-within:hidden text-[0.7rem] whitespace-nowrap"
          style={{ color: 'var(--color-text-muted)', opacity: 0.6 }}
        >
          {formatRelativeTime(updatedAt, locale)}
        </span>
      </div>
    </div>
  )
}
