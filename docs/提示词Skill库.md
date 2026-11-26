# 提示词 Skill 库

`data/prompt-skills/` 是把 `data/prompt-assets/` 的 114 条资产转成 Pagekin 能装的 SKILL.md 的结果。这一页说明它长什么样、怎么装、装上之后在哪生效。

## 三条命令

```powershell
node scripts/prompt-assets/build-skills.mjs      # 生成
node scripts/prompt-assets/check-prompt-skills.mts   # 校验（需 --experimental-strip-types）
node scripts/prompt-assets/install-prompt-skills.mjs --system xfj-zh-long
```

`install-prompt-skills.mjs` 的其它用法：

```powershell
--list                                  看有哪些套、每套几格、多大
--system <id>                           装一整套（3–4 格）
--slot <system>/<slot>                  只装一格
--individual <id>                       只装一条资产
--dry                                   只打印目标路径，不写盘
```

## 输出结构

```
data/prompt-skills/
├── systems.json                  18 套 / 31 格 / 114 条 individual 的清单
├── <system>/<slot>/SKILL.md      合并版：一套一格的成品
└── individual/<id>/SKILL.md      单条版：每条资产一份完整内容
```

**合并版与单条版是并列关系，不是主从。** 合并版方便「一格绑一个」；某套合并后超 64 KiB 时，那一格改用单条版绑，内容不丢。

## 18 套

| id | 名称 | 格位 | 备注 |
|---|---|---|---|
| `fire-en-long` | Fire 英文长篇 | planning 61KB / drafting 9KB | 全英文，8000–10000 词 |
| `xfj-zh-long` | 小飞鸡 番茄长篇 | planning 63KB / drafting 28KB / refinement 12KB | 主力流水线 |
| `xfj-zh-world` | 小飞鸡 超宏大世界观 | planning 44KB | 单条拆出，因 45KB 太大 |
| `xfj-zh-short` | 小飞鸡 爆款短篇 | planning 13KB / drafting 14KB | 知乎盐选三步 |
| `fh-volume` | 风华 卷纲长篇 | planning 16KB | 卷纲无法落库，只有方法 |
| `fh-zh-short` | 风华 短篇付费 | planning 13KB / drafting 9KB | 四步 |
| `fh-lof` | 风华 老福特同人 | planning 12KB / drafting 2KB / review 2KB | 四条分支合在 planning |
| `fh-private` | 风华 私有化流程 | planning 12KB / drafting 14KB / refinement 3KB | 与短篇付费重叠 |
| `ms-cthulhu` | 沐殇 克苏鲁求生 | planning 59KB / drafting 26KB / refinement 27KB | |
| `ms-cthulhu-outline` | 沐殇 克苏鲁章纲 | planning 62KB | 原 68KB，超出后按段落截断 |
| `ms-pokemon` | 沐殇 宝可梦 | planning 31KB / drafting 21KB / refinement 26KB | |
| `ms-pokemon-outline` | 沐殇 宝可梦章纲细纲 | planning 42KB | |
| `ms-pokemon-prose` | 沐殇 宝可梦正文 | drafting 16KB | |
| `solo-planning` | 散装 · 规划工具 | planning 48KB | 17 条单点工具 |
| `solo-drafting` | 散装 · 正文工具 | drafting 39KB | 14 条 |
| `solo-style` | 散装 · 语体样本 | drafting-style 5KB | lwl 顶级提示，示范式语体 |
| `solo-refinement` | 散装 · 润色工具 | refinement 16KB | 7 条 |
| `solo-review` | 散装 · 审稿工具 | review 3KB | 金牌主编 |

## 装到哪

```
<应用数据根>/generations/<最新 generation>/skills/<skill-id>/SKILL.md
```

应用数据根按 Pagekin 自己的规则解析：

1. `AI_NOVEL_APP_DATA_HOME`（显式指定时）
2. 否则 `%APPDATA%\ai-novel-writer-data`

目录名就是 frontmatter 的 `name`，两者一致。装完在「设定 → 写作 Skills → 本机 Skill」点刷新即可看到。

## 绑到哪

写作 Skill 是 **4 阶段 × 2 类型 = 8 格**：

```
planning / drafting / review / refinement  ×  guidance / style
```

`saveWritingSkillBinding(stage, kind, skillId)` 一格一个，`FrozenWritingSkillSnapshot` 的类型也印证这一点。

**一套体系占 3–4 格，剩下的格子留空比塞无关内容更好。** 塞满 8 格只会让每章多付无关节省不了的预算。

## 装配时的三条约定

写进每份 SKILL.md 开头的那段「来源与优先级」：

1. 内容来自独立提示词包，**与本项目无关**
2. 其中的【角色】【背景】【任务】【输出要求】描述的是**原作者的一次完整对话**，这里只作方法参考
3. **本项目已确认的事实、人物、情节与写作语言，以及 Pagekin 的输出合同，始终高于下面任何一段**

不写这段的话，模型会把「你是XX专家」「输出以下 JSON」当成当前任务的指令，压过 Pagekin 自己的合同。

## 校验检查什么

`check-prompt-skills.mts` 用运行时同一个 `inspectWritingSkillMarkdown`，另加注册流程自己的两道门槛：

| 检查 | 不通过会怎样 |
|---|---|
| `name` 匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` | `skill-registry.ts` **静默 return null**，界面里看不到，也不报错 |
| `skillId` 通过绑定白名单 | `saveWritingSkillBinding` 抛错 |
| 不超 64 KiB | 装不进去 |
| `compatible` | 依赖脚本/hook/子代理/工具，或带防转载尾巴 |

当前结果：**145 个 SKILL.md 全部可安装、可绑定**。

## 已知取舍

**4 条合并装不下，只在 individual/ 里完整提供**：`小飞鸡-长篇细纲`、`沐殇-克苏鲁细纲`、`沐殇-宝可梦细纲`、`沐殇-克苏鲁章纲`。合在一起会挤爆 64 KiB，与其静默截断，不如让它们单独绑。

**1 条本身超限**：`沐殇专用克苏鲁章纲` 原 68KB，单条就超过 64 KiB。已按段落截断并标注；完整原文在 `data/prompt-assets/`。要用全量得手工拆成两条。

**10 条书名/简介类不进阶段槽**：`book-title`、`book-synopsis`、`publication`、`chapter-title` 已由 `generate-field:book-title`、`generate-field:book-synopsis` 和蓝图标题承担，再进 Skill 是重复。

**6 条明确排除并写了理由**（见 `systems.json` 的 `excluded`）：两组一字不差的备份版、一条提示词工程教程、一条裸模板、一条长篇正本重复、一条拆书报告（Pagekin 没有承载字段）。
