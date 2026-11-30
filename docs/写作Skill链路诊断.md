# 写作 Skill 链路诊断

把链路拆成五段，逐段查过。**4 个缺陷，其中 1 个会让整个项目报废。**

```
① 装 → ② 注册 → ③ 绑 → ④ 冻结 → ⑤ 注入
```

---

## 🔴 致命：③ 写 v2，④ 只认 v1

| 段 | 文件 | 版本 |
|---|---|---|
| ③ 绑（渲染层保存） | `src/services/agent/writing-skill-bindings.ts:175` | **v2** |
| ④ 冻结（主进程读） | `electron/services/generation-source-binding.ts:537` | **只认 v1** |

写进去的形状：

```json
{ "version": 2, "bindings": { "planning": { "guidance": "user:xxx", "style": "user:yyy" } } }
```

主进程原来的判断：

```ts
if (bindings.version !== 1 || …) fail('GENERATION_SKILL_BINDINGS_INVALID')
```

### 后果不是「Skill 不生效」

是**这个项目之后每一次生成都起不来**——起草、蓝图、审稿、润色，全部。因为来源快照是每次生成的第一步。

而 `GENERATION_SKILL_BINDINGS_INVALID` 在 `generation-error-codes.test.ts` 里被列进 `contractViolation` 豁免名单（「只有我们自己的代码缺陷、被篡改的 IPC 或被外部改坏的作品库才会触发，界面给不出作者能照做的建议」）。所以作者看到的是**裸错误码**，而报错点是「来源快照校验」——离「绑定 Skill」隔着三屏。

### 成因

`67dc391` 那次把 guidance/style 拆成双槽位，改了渲染端的写、共享解析器的读、以及设置页，**漏了主进程这个读取点**。它自己有一份手写的格式校验，不共用 `parseBindings`。

### 修复

```ts
// 两个版本都认；v1 的 stage 值是字符串，算作 guidance
if ((bindings.version !== 1 && bindings.version !== 2) || …) fail('GENERATION_SKILL_BINDINGS_INVALID')

const bindingIdFor = (stage: string, kind: 'guidance' | 'style'): unknown => {
    const slot = bindings.bindings[stage]
    if (typeof slot === 'string') return kind === 'guidance' ? slot : undefined
    if (typeof slot === 'object' && !Array.isArray(slot)) return slot[kind]
    return undefined
}
```

**关键：`skills` 数组的形状保持 `{stage, identity, hash}` 不变**，且未绑 style 时不 push。这样 v1 文件与「只绑 guidance 的 v2」产出的哈希与改动前逐字节一致——在跑的续跑任务不会因为这次修复被判成「来源已变更」而中断。只有真的绑了 style 才多一条。

---

## 🟠 严重：④ 冻结漏了 style 类

同一个函数里：

```ts
for (const stage of input.skillStages) {
    const id = bindings.bindings[stage]   // v2 这里是 {guidance, style}
```

`id` 拿到的是对象，`typeof id !== 'string'` → `fail('GENERATION_SKILL_ID_INVALID')`。即使版本号改对，**style 也永远进不了快照**。

后果：改了语体档，快照哈希不变。续跑时会用旧语体，或者反过来判不出「语体被换了」。

修复后同时读两个类，换了风格会被认作来源变更。

---

## 🟡 中等：⑤ 注入撞 32 KiB 硬上限

`character-architecture` 的两次请求都自带上限：

```ts
const MAX_CHARACTER_STRUCTURED_CONTEXT_UTF8_BYTES = 32_768   // architecture.command.ts:591
```

`injectWritingSkillIntoTask` **保留**调用方给的上限，只把 Skill 拼到 user message 前面：

```ts
limitUtf8Bytes: task.promptBudget?.limitUtf8Bytes ?? <注入后的总字节>
```

所以注入的 Skill 直接吃这个额度。超了会怎样：

```ts
// generation-harness.ts:619
if (promptBudget?.errorCode === 'PROMPT_BUDGET_EXHAUSTED') {
  throw new PromptBudgetExceededError(promptBudget)   // throw，不是降级
}
```

| Skill | 作者设定 | 结果 |
|---|---|---|
| 6KB（脑洞） | 9.6KB | ✅ OK |
| **29.3KB（万字大纲）** | 9.6KB | ❌ 抛错 |

**为什么难查**：只有规划里的角色架构那两步设了显式上限。`generate-draft`、`chapter-blueprint-directory` 都没设，同一份 Skill 在那些点不报错。所以现象是「规划前半段正常，到角色架构就崩」。

复现测试：`src/services/workflows/commands/__tests__/planning-skill-budget-collision.test.ts`（3 例全过）。

---

## 🟡 中等：⑤ 六步挤一格

11 条资产 → 12 份 Skill → 10 步 → **3 格**。

planning 的 9 个注入点全部真注入，而且全是同一个 stage：

| 注入点 | 注入方式 |
|---|---|
| `generate-global-config` | `writingSkillStage: 'planning'` |
| `generate-core-seed` | 同上 |
| `character-architecture-manifest` | 同上 + 32 KiB 上限 |
| `generate-world-building` | 同上 |
| `generate-plot-outline` | `callLLMWithAppendContinuation` + 同上 |
| `chapter-blueprint-directory` | `injectWritingSkillIntoSession` |
| `generate-field:*` | `writingSkillStage: 'planning'` |
| `import-global-facts` / `import-blueprints` | `injectWritingSkillIntoSession` |
| `planning-material-character-extraction` | `injectWritingSkillIntoSession` |

小飞鸡那套的 6 步（脑洞/世界观/角色卡/大纲/细纲/章纲）是**一条流水线的 6 步**，绑任何一步，9 个点全都拿到它。绑「万字大纲」会让「核心创意」那一刻也被要求写万字大纲。

---

## ⚪ 隐性：每份 Skill 自己写着「你可以无视我」

```markdown
> 本项目已确认的事实、人物、情节与写作语言，以及 Pagekin 的输出合同，**始终高于下面任何一段**。
```

这句是为防污染加的（必要），但它同时给了模型**无视整份 Skill** 的授权。

所以「注入成功」和「真的起作用」是两件事。日志只说前者：

```
本次 drafting 阶段使用已冻结写作 Skill：XXX
```

---

## 修复清单

| 状态 | 项 | 位置 |
|---|---|---|
| ✅ 已修 | 主进程认 v2，兼容 v1 | `generation-source-binding.ts` |
| ✅ 已修 | style 进快照，换语体判为变更 | 同上 |
| ✅ 已修 | 两个码有文案，作者知道能做什么 | `app-errors.ts` + 3 个语言文件 |
| ✅ 已修 | 注入日志带 Skill 体积与预算占用 | `writingSkillSizeNote`（`base-command.ts`） |
| ✅ 已加测试 | v1/v2/空绑定/坏版本/哈希一致/换语体/只绑 style | `writing-skill-binding-version.test.ts`（7 例） |
| ✅ 已加测试 | 29KB Skill 撞 32 KiB 上限会抛错 | `planning-skill-budget-collision.test.ts`（3 例） |
| ✅ 已加测试 | 体积说明的 5 种情形 | `writing-skill-size-note.test.ts`（5 例） |
| ✅ 已修 | `applies_to` 按注入点收窄 | frontmatter 解析 + 冻结透传 + 注入过滤 |
| ✅ 已加测试 | applies_to 的 8 种注入情形 | `writing-skill-applies-to.test.ts`（8 例） |
| ✅ 已加测试 | frontmatter 三种写法与空数组 | `writing-skill-applies-to-parse.test.ts`（7 例） |
| ✅ 已加测试 | **真实产物端到端**：从 `data/prompt-skills/` 读回来再注入 | `prompt-skills-applies-to-end-to-end.test.ts`（3 例） |
| ✅ 已加测试 | 大 Skill 声明 applies_to 后不可能顶爆 32 KiB | `planning-skill-budget-collision.test.ts` 第 3 例 |
| ⬜ 不做 | 拆 planning 4→8 格 | 收益不匹配成本 |

### 错误码文案

原来 `GENERATION_SKILL_BINDINGS_INVALID` 和 `GENERATION_SKILL_ID_INVALID` 被列进
`generation-error-codes.test.ts` 的 `contractViolation` 豁免名单，理由是「只有我们自己的代码
缺陷、被篡改的 IPC 或被外部改坏的作品库才会触发，界面给不出作者能照做的建议」。

但这两条**有一条作者能照做的动作**：回设置页重绑一次（保存会按当前格式重写文件）。所以移出
豁免名单，登记为 `error.generationSkillBindingsUnreadable`：

> 这本书的写作 Skill 绑定记录没能读出来（格式旧了，或文件被改过），这次没有生成。
> 到「设置 → 写作 Skills」把这个项目的绑定重新选一遍再试——保存时会按当前格式重写它。

### 注入日志

```
本次 planning 阶段使用已冻结写作 Skill：长篇通用大纲-万字版
  （Skill 28.6KB，本请求 31.4KB / 上限 32.0KB）
```

不带这两个数时，作者只能看到「跑了几步突然失败」，无从判断是不是 Skill 太大。
`generate-draft` 与 `directory` 的日志也接上了同一段说明（它们只有 session 级注入，
手上没有具体 task，所以只报 Skill 体积）。

### `applies_to`：按注入点收窄（已实现）

拆格要动 `WRITING_SKILL_STAGES`（4→8）、绑定文件 v2→v3 迁移、9 处注入点的 stage 参数。

而 `base-command.ts` 构造 task 时**已经有 purpose**：

```ts
const baseTask: GenerationTask = { purpose: options?.purpose ?? 'workflow', … }
const injection = writingSkillStage && context
  ? injectWritingSkillIntoTask(baseTask, context, writingSkillStage)   // task.purpose 就在手上
```

所以只加了三层，**绑定文件不动、stage 枚举不动、9 处调用点不动**：

| 层 | 改动 |
|---|---|
| frontmatter | `applies_to: [chapter-blueprint-directory]`（数组 / 单值 / JSON 字符串三种写法都认） |
| 冻结 | `FrozenWritingSkill.appliesTo` 透传，判定不变 |
| 注入 | 声明了且 `task.purpose` 不匹配 → 跳过，并把「为什么跳过」交给调用方 |

匹配按**前缀**而不是全等，因为 purpose 常带后缀：

```
generate-plot-architecture        ← generate-plot-architecture-batch / -resume
chapter-blueprint-directory       ← chapter-blueprint-directory:compact-single:chapter-3
```

不反向匹配（声明比 purpose 更细时不命中），避免「写得太细」意外抓到别的操作。

**没有 `applies_to` 的旧 Skill 行为完全不变**——这是这套改动最重要的约束，有专门测试锁住。

### 实际绑定的 30 条（44 份 Skill）

```
xfj-long（小飞鸡通用长篇）
  脑洞        → generate-core-seed
  世界观      → generate-world-building
  角色卡      → character-architecture-details（2 份分支）
  万字大纲    → generate-plot-architecture
  细纲        → chapter-blueprint-directory（2 份分支）
  章纲        → chapter-blueprint-directory

ms-cthulhu（克苏鲁）
  世界观 / 大纲 / 章纲 / 细纲（2 份分支）→ 各自那一步
  2 张信息卡  → character-architecture-details

ms-pokemon（宝可梦）
  细纲（2 份分支）/ 章纲 → chapter-blueprint-directory
  4 张信息卡  → character-architecture-details

xfj-pkm（沐殇定制）
  大纲 → generate-plot-architecture
  细纲（2 份分支）/ 章纲 → chapter-blueprint-directory

fire-en（英文长篇）
  脑洞 → generate-core-seed
  世界观 → generate-world-building
  角色卡（2 份分支）→ character-architecture-details
  大纲 → generate-plot-architecture
  细纲（2 份分支）/ 章纲 → chapter-blueprint-directory

拆书 3 条
  → planning-material-character-extraction
```

父本与分支写同一组（build 会把 `applies_to` 复制到每一份变体），所以 30 条资产对应 44 份文件。
其余 88 份保持缺省（该阶段全注入）——其中没有规划阶段的份**全部小于 20.2KB**，
全注入不会被角色架构那两步的 32 KiB 上限顶爆（`prompt-skill-real-file-budget.test.ts` 断言）。

### 效果与一处仍存在的重叠

`planning` 那 6 步现在各占不同注入点，绑一条只影响它自己那一步。两个例外：

| 位置 | 情况 |
|---|---|
| `chapter-blueprint-directory` | 细纲与章纲都指向它 —— **真的可以二选一或合并**，这不是缺陷，是页面上确实只有「一次出 N 章蓝图」这一个动作 |
| 6 张信息卡 | 都指向 `character-architecture-details` —— 同样是「一次为所有角色出详情」，一格只能挑一张信息卡 |

`check-prompt-skills.mts` 会把这类重叠打出来（`N 条共享注入点 M 处重复`），不是报错，是提醒。

顺带的好处：**角色架构那两步的 32 KiB 上限不再有撞上的可能**——29KB 的大纲提示词根本不会被送进去。这一条有专门测试（`planning-skill-budget-collision.test.ts` 第 3 例）。

### 写错注入点会怎样

不会静默失效。构建脚本对着 `INJECTION_POINTS` 表逐个校验，写错一个字母就：

```
!! applies_to 有错（写错注入点会让 Skill 静默失效）
   【小飞鸡】长篇通用大纲-万字版：applies_to 里的 generate-plot-architectur 不是已知注入点
```

这份表同时是 `index.json` 的 `injectionPoints`，`check` 会再核一遍。

一次绑一个、用对一个。想同时用「世界观 + 角色卡 + 细纲」才需要拆格——那是真正的产品决策。
