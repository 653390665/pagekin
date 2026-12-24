import {
  WRITING_SKILL_PURPOSES,
  isWritingSkillPurpose,
  purposeAcceptsSkillAppliesTo,
  type WritingSkillKind,
  type WritingSkillPurpose,
} from '../../../shared/writing-skills'
import { globalEventBus } from '../../../shared/event-bus'
import { resolveWritingLanguage } from '../../../shared/writing-language'
import { useProjectStore } from '../../../stores/project-store'
import { saveWritingSkillBinding } from '../writing-skill-bindings'
import { skillRegistry } from '../skill-registry'
import { buildAgentTool } from '../tool-registry'
import { agentToolText, assertAgentToolActive, requireAgentProject } from './project-context'

export const bindWritingSkillTool = buildAgentTool({
  name: 'bind_writing_skill',
  userFacingName: '绑定写作 Skill',
  description: '在用户确认后，把一个已安装且兼容的写作 Skill 绑定到当前项目的一个注入点；同一注入点同类的原绑定会被替换。',
  descriptionEn: 'After explicit user confirmation, bind one installed, compatible writing Skill to one injection point of the current project, replacing the previous binding of the same kind for that injection point.',
  source: 'builtin',
  inputSchema: {
    type: 'object',
    properties: {
      skill_id: {
        type: 'string',
        description: '已检查并安装的 Skill 标识，例如 user:scene-craft',
        descriptionEn: 'Identifier of an inspected and installed Skill, for example user:scene-craft',
      },
      purpose: {
        type: 'string',
        enum: [...WRITING_SKILL_PURPOSES],
        description: '注入点，例如 generate-core-seed（脑洞）、chapter-draft（起草正文）、review-chapter（审稿）',
        descriptionEn: 'Injection point, for example generate-core-seed, chapter-draft, or review-chapter',
      },
      kind: {
        type: 'string',
        enum: ['guidance', 'style'],
        description: 'guidance 是创作方法，style 是只改语体的风格档；缺省按 guidance',
        descriptionEn: 'guidance for craft method, style for prose style only; defaults to guidance',
      },
    },
    required: ['skill_id', 'purpose'],
  },
  requiresConfirmation: true,
  isReadOnly: false,
  execute: async (args, context) => {
    const text = (zhCN: string, enUS: string) => agentToolText(context, zhCN, enUS)
    const skillId = args.skill_id
    const purpose = args.purpose
    if (typeof skillId !== 'string' || typeof purpose !== 'string' || !isWritingSkillPurpose(purpose)) {
      return { success: false, content: '', error: text('skill_id 或 purpose 无效', 'The skill_id or purpose is invalid') }
    }
    const skill = skillRegistry.getById(skillId)
    if (!skill || !skill.writingSkill.compatible) {
      return { success: false, content: '', error: text('该 Skill 不存在或不兼容提示词型写作流程', 'The Skill does not exist or is incompatible with the prompt-only writing workflow') }
    }
    const meta = skill.writingSkill.metadata
    if (meta.retired) {
      return {
        success: false,
        content: '',
        error: text('该 Skill 已退役，不再适用任何写作步骤，无法绑定。', 'This Skill is retired and matches no writing step, so it cannot be bound.'),
      }
    }
    if (meta.supersededBy?.length) {
      return {
        success: false,
        content: '',
        error: text('该 Skill 已有新版或已拆分，请改绑新版或具体分支。', 'This Skill has been superseded or split; bind its newer version or branch instead.'),
      }
    }
    const { projectSession } = requireAgentProject(context)
    assertAgentToolActive(context)
    const bookLang = context?.writingLanguage
      ?? resolveWritingLanguage(useProjectStore.getState().currentProject?.novelConfig?.writingLanguage)
    if (meta.language !== 'bilingual' && meta.language !== bookLang) {
      return {
        success: false,
        content: '',
        error: text(
          `该 Skill 语言为 ${meta.language}，与当前作品写作语言（${bookLang}）不匹配，无法绑定。`,
          `This Skill targets ${meta.language}, which does not match this book's writing language (${bookLang}).`,
        ),
      }
    }
    const rawKind = args.kind
    const kind: WritingSkillKind = rawKind === 'style' ? 'style' : 'guidance'
    const target: WritingSkillPurpose = purpose
    if (meta.appliesTo?.length && !purposeAcceptsSkillAppliesTo(meta.appliesTo, target)) {
      return {
        success: false,
        content: '',
        error: text(
          `该 Skill 仅适用于 ${meta.appliesTo.join('、')}，不覆盖 ${target} 注入点。`,
          `This Skill applies only to ${meta.appliesTo.join(', ')} and does not cover the ${target} injection point.`,
        ),
      }
    }
    if (context?.abortSignal) {
      await saveWritingSkillBinding(
        projectSession,
        target,
        kind,
        skillId,
        context.abortSignal,
        context.markSideEffectStarted,
      )
    } else {
      await saveWritingSkillBinding(projectSession, target, kind, skillId)
    }
    globalEventBus.emit('REFRESH_RESOURCE', {
      resources: ['writingSkills'],
      projectPath: projectSession.projectPath,
      projectSession,
    })
    return {
      success: true,
      content: text(
        `已将“${skill.metadata.displayName ?? skill.metadata.name}”绑定到 ${target} 注入点。`,
        `Bound "${skill.metadata.displayName ?? skill.metadata.name}" to the ${target} injection point.`,
      ),
    }
  },
})
