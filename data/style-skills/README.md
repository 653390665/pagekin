# 风格档（prose style skills）

四种自写风格档，`kind: style`。只约束**怎么写**（句长、口语度、节奏、用词、去 AI 腔），
不决定写什么；与人物、事实、情节、结构冲突时一律以材料为准。

## 为什么要和「方法档」分开

授权提示词包里 28 份 drafting 阶段的正文提示词，差别几乎全在语体。原来的单槽位绑定
只能二选一：绑了方法就把风格挤掉，绑了风格就把方法挤掉。分成两个槽位后，同一阶段可以
同时持有：

- `guidance` 槽：创作方法（怎么组织、守住哪些事实）
- `style` 槽：语体（只改表达）

两份内容各自作为独立的 `promptBudget` 段（`writing-skill` / `writing-style`）记账。

## 四个档

| 目录 | 名称 | 适用 |
|---|---|---|
| `tomato-serial` | 番茄连载 | 番茄/飞卢风格连载，短句成段、爽点前置、对话口语化 |
| `zhihu-paid-short` | 知乎付费短篇 | 知乎盐选付费短篇，第一人称、开篇即爆点、付费点前后节奏切换 |
| `plain-colloquial` | 平实口语 | 默认语体，日常剧情与过渡章 |
| `deslop-restrained` | 去AI味·克制 | 抑制模型腔与陈词，删弱动词、去解释性旁白 |

每份约 1.7–2.0 KB（远低于 64 KB 上限），因为它是语体约束，不该带情节模板。

## 安装

这些已并入统一的构建产物与账本：`build-skills.mjs` 会把它们写进
`data/prompt-skills/individual/<name>/`，并登记在 `index.json` 的 `styleSkills` 与 `loose` 里。

```powershell
node scripts/prompt-assets/install-prompt-skills.mjs --search 番茄     # 按语体搜
node scripts/prompt-assets/install-prompt-skills.mjs --all             # 连它们一起装
node scripts/prompt-assets/install-prompt-skills.mjs --all --dry       # 只看会装哪些
```

也可以在工作台「设置 → 写作 Skills → 本机 Skill → 选择文件夹」逐个选这里的子目录。
安装后落在应用数据根的 `generations/<receipt 里的 generation>/skills/` 下，在任何项目里都能选。

## 绑定

「设置 → 写作 Skills → 当前项目阶段绑定」，每个阶段两个下拉：

```
起草 · 方法  [不启用 ▾]    起草 · 风格  [番茄连载 ▾]
```

风格下拉只列出 `kind: style` 的 Skill，方法下拉只列 `kind: guidance` 的。
绑错槽位会被 `saveWritingSkillBinding` 拒绝。

工作流启动时冻结当次内容（`freezeWritingSkillsSnapshot`），运行中改配置不影响已启动的任务。

## 自查

```powershell
node --experimental-strip-types scripts/prompt-assets/check-style-skills.mjs
```

逐份校验：frontmatter 能否解析、是否 `kind: style`、是否兼容（无脚本/hook/相对引用）、
字节数。任一不满足即退出码 1。

## 内容来源

全部为自写，不含授权提示词包里的原文。语体规则取自四份授权资产里"可复用的工程模式"
（短句成段、去 AI 连接词、每 300 字感官锚点、比喻密度上限），表述与条目全部重写。
