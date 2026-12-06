# 提示词 Skill 链路：修复计划

> 基线：`e53bfda`（前段判据对齐）。本计划只列**那次之后仍未修**的问题。
> 评分用 ICE（Impact × Confidence × Ease，各自 1–10），分高先做。
>
> **后续轮次又清掉了 C3（`slotMutex`）、自写风格档进产物、`--search` 扩到四轴标签、
> 设置页按标签筛选、以及全部硬编码份数。数字已从 118 变为 122（+4 份自写风格档）。**

---

## 0. 状态（已实施）

批次 A / B / C 已落地，提交见 `git log --oneline -- docs/提示词Skill修复计划.md`。

| # | 项 | 状态 | 落点 |
|---|---|---|---|
| A0 | `index.json` 增 `parents[]` / `loose[]` / `classification` | ✅ | `build-skills.mjs`、`check-prompt-skills.mts` |
| A1 | 装盘按 `.migration/receipt.json` 选 generation | ✅ | `install-prompt-skills.mjs` |
| A2 | fire 英文线标 `en-US`（脑洞保持 `zh-CN`） | ✅ | `build-skills.mjs` 的 `TARGET_LANGUAGE` |
| A3 | `--all` 默认跳过 7 份父本，`--with-parents` 才装 | ✅ | `install-prompt-skills.mjs` |
| B1 | 父本不进出下拉，已绑的例外并提示改绑 | ✅ | `SkillSettings.tsx` + `superseded_by` |
| B2 | `advisory` 进 runtime，绑定前确认 | ✅ | `writing-skills.ts`、`SkillSettings.tsx` |
| B3 | `--list` 分三块；`--lines` 提示散件 | ✅ | `install-prompt-skills.mjs` |
| B4 | `--verify` 逐字节核对 | ✅ | `install-prompt-skills.mjs` |
| C1 | 语言门补括号 + 锁住「内置不豁免语言」 | ✅ | `generation-source-binding.ts` |
| C2 | check 加孤儿 / `kind` / 父本分支断言，并**真的设置退出码** | ✅ | `check-prompt-skills.mts` |
| C4 | 文档数字改为指向 `index.json` / 命令输出 | ✅ | `docs/提示词Skill库.md`、`docs/写作Skill链路诊断.md` |
| C5 | 全链路用例改断规则、补 `chapter-draft` 三个后缀 | ✅ | `prompt-skills-full-chain.test.ts` |
| C3 | `slotMutex` 进设置页 | ✅ | 改为写进 frontmatter 的 `slot_mutex`，不依赖 `index.json`（它不随应用打包） |

**两个决策已按推荐执行**：`fire-en` 标 `en-US`；`--all` 默认不装父本。

---

## 0.0 第四轮：绑定粒度改成 16 个注入点（本轮）

用户在验证「从 0 写到成稿该怎么配置」时提出核心问题：**一条产品线有 5 个规划步骤
（脑洞→世界观→角色→大纲→章纲），但 v2 绑定只有 4 个阶段，planning 一格同时只能绑 1 条。**
`applies_to` 只能做到「绑了这条就只在那一步生效」，做不到「五步各用各的」。

### 做了两件事

**第一步（止血，不改绑定结构）**：

| # | 事项 | 落点 |
|---|---|---|
| D1 | 补 29 份 planning 散件的 `applies_to`（30 → 59 条资产） | `build-skills.mjs` 的 `APPLIES_TO` |
| D2 | 发现 12 份章纲/细纲的输出格式与蓝图 JSON 合同冲突 → 标 `advisory` | `OUTPUT_SHAPE_CONFLICT` |
| D3 | 「短篇拆文仿写」stage 从 planning 改判 drafting（它产正文） | `STAGE_OVERRIDE` |
| D4 | 修「续写路径不注入」：`plot-outline:chapter:*` 收进第 17 个注入点 | `INJECTION_POINTS` + 18 份大纲资产 |

**第二步（绑定 v3）**：

| # | 事项 | 落点 |
|---|---|---|
| D5 | 绑定文件 v3：`bindings[purpose][kind]`，v1/v2 仍可读并展开 | `writing-skill-bindings.ts` |
| D6 | 注入改按 `task.purpose` 查表（精确 + 最长前缀回退） | `base-command.ts` 的 `resolveWritingSkillSlot` |
| D7 | `injectWritingSkillIntoTask/Session` 去掉 stage 参数 | `base-command.ts` |
| D8 | `WorkflowLLMOptions.writingSkillStage` → `writingSkill?: true` | 4 个命令文件 |
| D9 | 设置页 8 个下拉 → 32 个，按「声明优先」折叠 | `SkillSettings.tsx` |
| D10 | `skillSnapshotHash` 形状保持 `{stage, identity, hash}`，v1/v2 指纹逐字节不变 | `generation-source-binding.ts` |
| D11 | 前缀匹配抽成 `writingSkillPurposeMatches`，界面与注入共用 | `shared/writing-skills.ts` |

### 这轮新发现的四个问题

| # | 问题 | 证据 | 严重性 |
|---|---|---|---|
| R1 | **14 条大纲 Skill 在「续写第 N 章」路径上静默失效** | `architecture.command.ts:2235` 传 `plot-outline:chapter:1:normal`，而 `appliesToPurpose` 只认 `entry === purpose` / `entry-` / `entry:` 三种前缀，`plot-outline:` 开头就不同 | 高：只有第一次生成注入，续写从不注入，且无提示 |
| R2 | **12 份章纲类绑上会解析失败**（不是效果打折） | 蓝图那步要 `{blueprints:[{chapterNumber,title,role,...}]}`，章纲 Skill 要 `### 一、任务确认` 或 `[{title,outline}]` | 高：直接抛错 |
| R3 | **「短篇拆文仿写」分类错误** | inventory 标 `micro/outline`，正文末段写「全文拆解仿写，必须 10 章」= 正文 | 中 |
| R4 | **`generate-draft` 一个 session 覆盖 5 个 purpose** | `chapter-draft-short-outline` / `-continuation` / `-condense` / `-no-progress-recovery` / `chapter-draft`，v2 用一个 stage 参数根本表达不了 | 中：v3 才解决得了 |

R1 值得单独说：它解释了为什么这条链路一直「看着能用」——**测试只覆盖了第一次生成**。

### 为什么 `applies_to` 在 v3 之后还要保留

不是在走两套逻辑。保留它有三个具体理由：

1. **v1/v2 迁移**：旧文件只有 stage，展开后一条 Skill 会落到该阶段全部注入点；
   不靠 `applies_to` 收窄，一份 43KB 世界观会挤进 32 KiB 的 manifest。
2. **内置 Skill**：`builtin-writing-skills.ts` 的定义里没有 `applies_to`，靠缺省＝全注入。
3. **子后缀收敛**：绑定在 `chapter-draft` 上该不该进 `-short-outline`（那一步产计划不产正文），
   只能由 `applies_to` 表达。

---

## 0.1 实施时新发现的问题（不在原计划里）

| # | 问题 | 证据 | 处理 |
|---|---|---|---|
| N1 | `check-prompt-skills.mts` **从不设置退出码** | 全文件没有 `process.exit`；打印 `!!` 也 exit 0 | 已修：统一收进 `failures[]`，末尾 `process.exitCode` |
| N2 | 乐乐乐 6 份 style 的 `variant_of` 指向**另一条资产**的 id | 两个资产撞了同一个 slug，`base` 归了「小红书爆款短篇第三步」 | 已修：改指 `source_asset`（源资产名） |
| N3 | `.gitignore` 的 `__screenshots__/` 规则在 `fd7364b` 里丢了 | 三行注释被并进各自的 pattern | 已在上一提交修；本轮跑浏览器测试确认不再产生截图目录 |

N1 值得单独说：它意味着**过去所有「check exit 0」都不构成证据**。上面表格里那些断言
以前只打印、不失败。现在任一项不通过就 `exit 1`，并且有一条用例（删一份 `kind:`）验证过这条路径。

---

## 0.2 本轮验证（第三轮：测试验证）

| 项 | 结果 |
|---|---|
| `tsc --noEmit` | 0 error |
| `src/__tests__` + `src/shared` + `src/services/workflows` + `src/services/agent` + 相关套件 | **149 文件 / 2840 passed / 1 skipped** |
| 提示词链路专项 | 全链路 8 例、applies_to 端到端 3 例、真实文件预算 7 例、绑定版本 10 例、已装运行时 2 例，全过 |
| 浏览器（本机 Chrome） | 写作 Skill 设置 17 例 + 知识库 62 例 |
| 装盘（新） | `install-prompt-skills.test.ts` 13 例：receipt 权威 / 多目录报错 / `--all` 跳 7 父本 / `--line` 默认不装父本 / `--verify` 改一份与删一份都 exit 1 / 范围外多出的份不判失败 |
| check 失败路径（新） | `check-prompt-skills-exit.test.ts` 6 例：删 `kind` / 改错 `applies_to` / 删文件 / 删分支声明 都 exit 1 并点名；跑完仓库产物仍一致 |
| 负向手工验证 | `C:\Users\1\AppData\Local\Temp\negative-tests.mjs` 共 24 项断言（check 4 组 + 装盘 5 组 + 多 generation 1 组），24/24 通过 |
| `scripts/__tests__` 全量 | 29 failed / 702 passed —— **全部** 是 release/CI/打包夹具类（要 `pwsh`、要同上签名或云端夹具），`git stash` 掉本轮改动后同样失败，与本轮无关 |

### 0.2.1 这轮发现的两个新问题（都已修）

| # | 问题 | 证据 | 处理 |
|---|---|---|---|
| N4 | `--verify` 的默认范围是「现在磁盘上有什么」 | 删掉一份后它从期望集合里消失，`--verify` 报「缺失 0」——把删除本身也藏起来了 | 改成读 `installed.json` 记录的「上次装了什么」；没有记录时才退回磁盘现况 |
| N5 | `--line` 不接受 `--with-parents` | `--line xfj-long --with-parents` 仍只装 12 份，且没有任何提示 | `--line` 也认这个开关；默认打印「这条线的 N 份父本没装」 |
| N6 | check 读的是 `index.json` 的 `appliesTo`，不读文件里的 `applies_to` | 手改一份 SKILL.md 的 `applies_to` 后 check 仍 exit 0 | 新增「文件与账本逐份对齐」检查（`stage` / `kind` / `applies_to` / 父本必须有 `superseded_by`） |
| N7 | 装盘测试会把 `installed.json` 写进仓库 | 测试不带 `--dry` 的 `--line` 会跑到真实 `data/prompt-skills` | 测试改 cwd 到沙箱副本；`installed.json` 也加进 `.gitignore` |

### 0.2.2 一个与本仓库无关的环境问题

本机 node v22.22.2 **从 `G:` 往 `C:` 做 `fs.cpSync(…, { recursive: true })` 会让进程直接崩掉**
（退出码 `-1073740791` / `0xC0000409`），同盘 `C: → C:` 正常。崩在子进程里时 vitest 只报
「Worker exited unexpectedly」，看不出原因。

`install-prompt-skills.mjs` 早就在注释里记过「Windows 上 cpSync 往 APPDATA 写会 ESRCH」，
所以它本来就是读+写；这轮两个新测试也改用自己写的递归复制。**别在这台机器上用跨盘 `cpSync`。**

---

## 1. 原问题清单（保留作为背景）

### 1.1 已修（`e53bfda`，不再列条目）

| 问题 | 现象 |
|---|---|
| 语言门不一致 | 中文 Skill 在英文项目里选得上，生成时 `GENERATION_SKILL_INCOMPATIBLE` |
| 12 份超大 planning Skill | 绑上顶爆 `character-architecture-manifest` 的 32 KiB |
| `applies_to` 不可见 | 跳过 6/7 个注入点，界面看起来「绑了没生效」 |
| 两个假注入点 | `batch-chapters` / `editor-inline` 永远不是 `task.purpose` |
| 知识库粘贴用例断言错位 | 比的是 `call[3]`（项目路径）而不是 `call[2]`（文件名） |
| `.gitignore` 被合并坏 | 丢 `__screenshots__/`，每跑一次失败测试就往仓库写截图 |

### 1.2 未修

| # | 问题 | 影响 | 证据 | ICE |
|---|---|---|---|---|
| **A1** | 装盘脚本按「`generations/` 字典序最大」选目录；应用按 `.migration/receipt.json` 里的 generation 读 | 迁移后可能写进**应用不读**的目录，且不报错 | `install-prompt-skills.mjs:39-45` vs `global-data-migration.ts:155-161`、`app-data-locator.ts:46` | **648** |
| **A2** | `fire-en` 10 份正文要求「输出纯英文」，`language` 却写 `zh-CN` | 英文项目下整条线被语言门挡住，一份用不了 | 10 份含 `纯英文` 标记；`generation-source-binding.ts:590` | 294 |
| **A3** | `--all` 把 7 份「拆分前父本」也装上 | 父本正文是**两套口径混在一起**的原文，绑上等于退回拆分前 | `picks.push(...units)`；父本正文无「只执行一条分支」说明 | **432** |
| **B1** | 父本与它的 2 个分支同时出现在下拉里，名字语义相同 | 作者分不清该绑哪个，极可能选到父本 | `index.assets[].variants` 有，但 UI 不区分 | 336 |
| **B2** | 3 份拆书的 `bind_recommendation: advisory` 运行时被丢弃 | 装完只剩 stdout 一闪而过；设置页看不到「别绑死」 | `inspectSkill` 的 `metadata` 不映射该字段 | 270 |
| **B3** | 40 份散件 `--line` 装不到，且没有任何地方说「只能 `--all`/`--search`/`--id`」 | 作者按 `--line` 装完以为漏装 | 118 份里 71 份在产品线，7 父本 + 40 散件装不到 | **360** |
| **B4** | 装完无法自检「装进去的和 `data/prompt-skills` 是否一致」 | 这次是我手工算 hash 才发现两边一致 | 脚本没有 `--verify` | 336 |
| **C1** | 主进程语言门 `A && B \|\| C` 缺括号 | builtin 目前全是 bilingual 所以没炸；加一份中文 builtin 就会 | `generation-source-binding.ts:590` | 400 |
| **C2** | check 不检查：孤儿 Skill、父本与分支并存、`kind` 是否显式声明 | 加一条线漏登记不会被发现；缺 `kind` 会走启发式猜错 | `check-prompt-skills.mts` 无相关断言 | 288 |
| **C3** | `slotMutex` 只在装盘时打印 | 设置页看不到「这两条互斥、绑了这条那条没意义」 | `install-prompt-skills.mjs:230` | 144 |
| **C4** | `写作Skill链路诊断.md` 仍写「实际绑定 15 条」 | 现在 30 条资产 / 44 份 | 文档第 219 行 | 200 |
| **C5** | 全链路用例 ⑥ 仍按数字对齐（1/1/2/0） | 加一个注入点就红，且红得没信息量 | `prompt-skills-full-chain.test.ts:228-231` | 168 |

---

## 2. 需要作者拍板的两个分叉

### 决策 1：`fire-en` 的 `language` 写什么？

| 选项 | 语义 | 后果 | 建议 |
|---|---|---|---|
| `en-US` | 这条线只服务**英文作品** | 中文项目里被「语言不匹配」挡住（正确）；英文项目可用 | **推荐** |
| `bilingual` | 两种语言都能绑 | 中文书里绑上去会**产出英文正文** | ✗ |
| 保持 `zh-CN` | 现状 | 英文项目一份用不了，这条线等于废的 | ✗ |

涉及 **10 份**（8 份在线里 + 2 份拆分父本）。`fire定制脑洞`（`09265c`）没有「纯英文」要求，
单独判定，倾向保持 `zh-CN`。

> 不改结构，只改 frontmatter 的 `language`：主进程的门已经按它判，前端这轮也对齐了。

### 决策 2：`--all` 要不要装父本？

| 选项 | 后果 | 建议 |
|---|---|---|
| 默认跳过父本，`--with-parents` 才装 | `--all` 装 111 份（118 − 7），每份都是「一条分支」的干净版 | **推荐** |
| 保持现状（装 118） | 下拉里多 7 个同名选项，选错就退回拆分前 | ✗ |

用户要的是「13 条带内部模式的资产：任务分支 + 规则分支都拆」。父本正是被拆掉的那个，
装它等于把拆分撤销。

---

## 3. 批次 A：先堵「装错了不报错」

> 目标：让「装到哪、装了什么、装对没有」三件事都能被验证。

### A0（基础）`index.json` 增加 `parents[]` / `loose[]`，并断言三者覆盖全部 118

**Why**：A3 / B1 / B3 都需要知道「哪些是父本、哪些是散件」。现在只有一个扁平的
`assets[]` + `variants[]`，没有分类，所以这三件事各自都在猜。

**What**：`build-skills.mjs` 在写 `index.json` 时补两张表：

```jsonc
"parents": [{ "asset": "沐殇专用克苏鲁细纲", "skillId": "asset-ms-beats-beats-e09bd6",
              "variants": ["…-mode-main", "…-mode-minor"] }],
"loose":   [{ "skillId": "asset-lwl-prose-prose", "name": "lwl-爆款短篇仿写与黄金开篇",
              "author": "lwl", "stage": "drafting", "kind": "guidance" }]
```

**验收标准**
- `lines[].skillIds ∪ parents[].skillId ∪ parents[].variants ∪ loose[].skillId` = 磁盘全部 118 份，无重无漏
- `check-prompt-skills.mts` 新增断言，差集非空即 exit 1
- 重跑 build，`index.json` 除 `generatedAt` 外逐字节稳定

**改动面**：`build-skills.mjs`、`check-prompt-skills.mts`、`index.json`（重生成）；1 个用例。

---

### A1 装盘目标改从 `.migration/receipt.json` 读 generation

**Why**：这是本计划里唯一能造成「装了但应用看不见、且不报错」的问题。`VELA_HOME` 被固定成
`<应用数据根>/generations/<receipt.generation>`，而脚本按目录名字典序取最大。迁移产生新
generation 后，如果新 UUID 字典序更小，脚本会写进旧目录 —— 应用永远读不到。

**What**

```js
function generationsRoot() {
  const root = path.join(appDataRoot(), 'generations')
  const receiptPath = path.join(appDataRoot(), '.migration', 'receipt.json')
  // receipt 是 cutover 的唯一权威；目录存在与否不算。
  if (existsSync(receiptPath)) {
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
    if (receipt?.completed === true && /^[a-f0-9-]{36}$/.test(receipt.generation ?? '')) {
      const skills = path.join(root, receipt.generation, 'skills')
      assertDirectoryExists(path.dirname(skills))          // 目录没了就报错，别静默新建
      return { generation: receipt.generation, skills, source: 'receipt' }
    }
  }
  // 没有 receipt（首次启动前 / 测试环境）才退回「唯一目录」，且多目录时直接报错。
  const dirs = …
  if (dirs.length !== 1) throw new Error('无法确定当前 generation：… 请先启动一次 Pagekin，或设 AI_NOVEL_GENERATION')
  return { generation: dirs[0], skills: …, source: 'single-directory' }
}
```

并把 `source` 打进输出与 `installed.json`，作者一眼看出这次是按 receipt 还是按猜测装的。

**验收标准**
- 造两个 generation 目录、receipt 指向字典序较小的那个 → 脚本写到 receipt 那个，并打印 `source: receipt`
- 删掉 receipt 且有 2 个目录 → 脚本**报错退出**，不写任何文件
- `installed.json` 新增 `generationSource` 字段

**改动面**：`install-prompt-skills.mjs`；新增 `scripts/__tests__/install-target-generation.test.ts`（用临时目录，不碰真实 APPDATA）。

---

### A2 `fire-en` 语言标记（取决于决策 1）

**Why**：8 份「输出纯英文」的 Skill 标着 `zh-CN`，在英文项目里被门挡；在中文项目里又能绑上，
但会产出英文正文 —— 两个方向都是错的。

**What**：`build-skills.mjs` 增加一张显式表，不靠正文正则猜：

```js
// 只服务英文作品：正文要求「输出纯英文」的 fire 英文线。
const TARGET_LANGUAGE = {
  fire定制世界观: 'en-US', fire角色定制: 'en-US', fire定制大纲: 'en-US',
  fire定制细纲: 'en-US', fire定制章纲: 'en-US', fire定制正文: 'en-US',
  // fire定制脑洞：正文【输出要求】明写「所有输出（标题、引爆点、梗概）
  // 必须为地道流畅的英文」——原来误判成「只要求英文标题」，已改。
  fire定制脑洞: 'en-US',
}
```

`front()` 的 `language` 从这张表取，缺省仍是 `zh-CN`。同时在 SKILL.md 开头补一行
`> 写作语言：英文（中文项目里会被语言门挡住，这是有意的）`。

**验收标准**
- 11 份（7 线内 + 2 父本 + 脑洞 1 等）`language: en-US`；`fire定制脑洞` 也在其中
  （它正文要求全英文输出，标 zh-CN 会让它出现在中文书里，产出英文创意）
- 单测：`inspectWritingSkillMarkdown` 读回来 `metadata.language === 'en-US'`
- 端到端：鞋造 `facts.language = 'en-US'` 的来源快照，绑 `fire定制正文` 能过；`'zh-CN'` 时抛 `GENERATION_SKILL_INCOMPATIBLE`
- 前端：英文项目的下拉里出现这条线，中文项目里标「语言不匹配」

**改动面**：`build-skills.mjs`、10 份 SKILL.md、`index.json`；2 个用例。

---

### A3 `--all` 默认跳过父本

**Why**：父本正文是拆分前的原文（两套口径混在一起），装它等于撤销拆分。而 `--all`
现在会把 7 份父本一起装上，且它们的名字和分支几乎一样。

**What**

```js
const parents = new Set((index.parents ?? []).map(p => p.skillId))
if (args.includes('--all')) {
  picks.push(...units.filter(u => args.includes('--with-parents') || !parents.has(u.id)))
}
```

装盘输出里说明：`--all 跳过 7 份拆分父本（用 --with-parents 才装，它们已被两份分支取代）`。

**验收标准**
- `--all --dry` 列出 111 份，不含 7 个父本 id
- `--all --with-parents --dry` 列出 118 份
- `--id <父本>` 仍能单独装（明确点名时不拦）
- 7 个父本在设置页标「已被两份分支取代」（见 B1）

**改动面**：`install-prompt-skills.mjs`；1 个用例。

---

## 4. 批次 B：选择陷阱与可发现性

### B1 下拉里区分父本与分支

**Why**：`沐殇专用克苏鲁细纲` 与 `… · 开书（第 1–10 章）` / `… · 大纲驱动（第 11 章起）`
三个选项并排，名字前缀完全相同。父本没有「本份只执行一条分支」的说明，作者选它不会知道
自己在用两套口径混在一起的版本。

**What**
- `WritingSkillMetadata` 增加 `supersededBy?: readonly string[]`（从 frontmatter `variant_of` 反向推出，或 build 直接写 `superseded_by`）
- 设置页：父本选项后缀「（已拆分，见两项）」并 `disabled`（除非它已绑定 —— 见下）
- 库里父本行显示「已被 N 份分支取代」+ 分支链接

**验收标准**
- 下拉里 7 个父本不可选，旁注「已拆分为 2 份，请选具体分支」
- 已绑父本的项目：选项**保持可选**并在库里报警「当前绑的是拆分前版本，建议改绑具体分支」
  （不能把已绑的弄成不可读，否则工作流直接起不来）

**改动面**：`writing-skills.ts`（类型 + 解析）、`build-skills.mjs`、`SkillSettings.tsx`；2 个浏览器用例。

---

### B2 `advisory` 运行时可见

**Why**：3 份拆书的产出是「4000 字 Markdown 报告」，绑死在 planning 会与 JSON 合同抢话。
装盘时打印过一次，之后就没有任何提示。

**What**
- `WritingSkillMetadata` 增加 `bindRecommendation?: 'advisory'`
- `inspectSkill` 映射 `bind_recommendation`
- 设置页：advisory 的选项后缀「（报告型，建议临时绑定）」；库里红/黄标 + 一句做法
  「跑一次 → 解绑 → 报告粘进知识库」
- 绑定 advisory 时给一次**可关闭的确认**，说明它会和结构化输出抢话

**验收标准**
- 3 份在库里标出，下拉里带后缀
- 绑定弹确认，取消则不写绑定文件
- frontmatter 没写该字段的 Skill 行为不变（不弹、不标）

**改动面**：`writing-skills.ts`、`build-skills.mjs`（已写 frontmatter，只需补解析）、`SkillSettings.tsx`；2 个用例。

---

### B3 散件可发现

**Why**：118 份里 40 份不在任何产品线。作者按文档 `--line xfj-long` 装完，不会知道还有
40 份只能 `--all`。这不是数据丢失，是**可发现性缺陷**——但后果和丢了一样：以为没有。

**What**
- `--list` 分三块：`产品线内` / `拆分父本` / `散件（无产品线）`
- `--lines` 末尾加一行：`另有 40 份散件不属于任何产品线，用 --all / --search / --id 安装`
- `docs/提示词Skill库.md` 补一节「散件清单」，按作者分组（fh / lwl / tm / gg / mty / ok）
- check 已由 A0 保证 `lines ∪ parents ∪ loose = 118`，散件不会悄悄变多

**验收标准**
- `--list` 三块计数相加 = 118
- `--lines` 输出含散件提示
- 文档里的散件数量与 `index.loose.length` 一致（用脚本断言，不手写数字）

**改动面**：`install-prompt-skills.mjs`、`docs/提示词Skill库.md`；1 个用例。

---

### B4 `--verify`：装完自检

**Why**：这次是我手工算 SHA256 才发现「装进去的 12 份与构建产物逐字节一致」。
没有这个命令，作者改完 build 重装后无法确认装对没有。

**What**

```powershell
node scripts/prompt-assets/install-prompt-skills.mjs --verify
```

逐份比较 `<generation>/skills/<id>/SKILL.md` 与 `data/prompt-skills/individual/<id>/SKILL.md`：
- 一致 → 计数
- 内容不同 → 列出 id
- 多出/缺失 → 列出 id
- 输出 `一致 N / 不同 M / 多余 K / 缺失 L`，任一非零 exit 1

**验收标准**
- 装完立即 `--verify` → exit 0，`一致 12`
- 手工改一份装盘文件 → `--verify` 报 `不同 1` 并 exit 1
- 与 A1 联动：`--verify` 用同一个 `generationsRoot()`，不会验错目录

**改动面**：`install-prompt-skills.mjs`；1 个用例。

---

## 5. 批次 C：护栏与文档

### C1 主进程语言门补括号

**Why**：`scope !== 'builtin' && !inspected.compatible || !['bilingual', facts.language].includes(...)`
按 `&&` 优先于 `||` 解析，语义是 `(内置 && 不兼容) || 语言不符`。目前 builtin 全是 bilingual 所以
没炸，但这是**靠数据巧合成立的正确性**。

**What**

```ts
const compatible = scope === 'builtin' || inspected.compatible
if (!compatible || !['bilingual', facts.language].includes(inspected.metadata.language))
  fail('GENERATION_SKILL_INCOMPATIBLE')
```

**验收标准**
- 行为不变（现有 254 个 `generation-source-binding` 用例全过）
- 新增 1 例：内置 Skill 语言不符 → 仍抛 `GENERATION_SKILL_INCOMPATIBLE`（锁住「内置不豁免语言」）

**改动面**：`generation-source-binding.ts`；1 个用例。

---

### C2 check 加三条护栏

**Why**：`check-prompt-skills.mts` 现在只验「能装、账本一致、applies_to 合法」。以下三种
退化不会被发现：

1. **孤儿**：新加一份 SKILL.md 却没登记进任何产品线/父本/散件（A0 已覆盖，这里补 check 侧）
2. **父本与分支并存可绑**：`parents[].variants` 必须都在，且父本必须带 `superseded_by`
3. **`kind` 没显式写**：会走 `normalizedKind` 的正则启发式猜。猜错就是「方法档进了风格槽」

**What**：check 增加

```
每个 SKILL.md 必须有显式 kind: guidance|style
parents[] 的每个 variant 必须存在于磁盘
parents[] 的父本必须带 superseded_by
loose[] 与 parents[] 的 id 不得出现在 lines[].skillIds 里
```

**验收标准**：删掉任意一份的 `kind:` 行 → check exit 1 并指出文件；其余 118 份照常 exit 0。

**改动面**：`check-prompt-skills.mts`；1 个用例。

---

### C3 `slotMutex` 进设置页

**Why**：`fh-short-paid` 的 drafting 两条互斥（1000–1200 字 vs 一万字以上）。
结构上一格只能绑一个，所以**不会同时生效**；但作者看不到「绑了这条，那条就跑不出效果」。

**What**
- 设置页在绑定时，如果同一格的其他候选属于同一 `slotMutex` 组，提示一行互斥说明
- 不需要新界面，只是在选择框下方按当前选择显示 `slotMutex.reason`

**验收标准**：`fh-short-paid` 的 drafting 选「短篇直出」时出现互斥说明；选别的线不出现。

**改动面**：`SkillSettings.tsx` + 需要读 `index.json`（目前运行时完全不读它 —— 这是唯一需要引入的地方，**可选**）。

> 若不想让运行时依赖 `data/prompt-skills/index.json`，这条可以降级为只写文档。**我建议降级**，
> 因为它不影响正确性，只影响「提前知道」。留作可选。

---

### C4 文档对齐

**Why**：`docs/写作Skill链路诊断.md` 第 219 行仍写「实际绑定 15 条」，现在是 30 条资产 / 44 份。
另有注入点数量、测试数等数字散落在多份文档里。

**What**：把所有数字改成**指向 `index.json` / 命令输出**，不手写；或至少在改动时由
`check-prompt-skills.mts` 打印出来，作者粘贴。

**验收标准**：`grep -rn "15 条\|19 份\|14 处" docs/` 无输出（除历史记录段）。

**改动面**：`docs/写作Skill链路诊断.md`、`docs/提示词Skill库.md`。

---

### C5 全链路用例语义化

**Why**：⑥ 现在断言「planning 命中 1 个、drafting 1 个、refinement 2 个」。加一个注入点就红，
而且红的时候只能看出「数字变了」，看不出「哪条规则破了」。

**What**：改成断言**规则**而非数字：

```
每个绑定项：命中集合 === (applies_to 为空 ? 该阶段全部注入点 : 声明的那些)
每个未命中项：必须有 skipped 且 purpose 正确
```

**验收标准**：新增一个注入点到 `INJECTION_POINTS` → 用例仍绿（如果该注入点确实该被全注入）；
把某份的 `applies_to` 改错一个字母 → 用例红且指出哪份、哪个 purpose。

**改动面**：`src/__tests__/prompt-skills-full-chain.test.ts`。

---

## 6. 执行顺序与验证

```
批次 A（P0，静默失效）      A0 → A1 → A2(需决策) → A3
批次 B（P1，选择陷阱）      B1 → B3 → B2 → B4
批次 C（P2，护栏与文档）    C1 → C2 → C5 → C4 →（C3 可选）
```

建议 **3 个提交**，与批次对齐，每个提交自带测试。

### 每个批次都要跑的验证

```powershell
$node='C:\Users\1\.workbuddy\binaries\node\versions\22.22.2-6'

# 类型
& "$node\node.exe" 'node_modules\typescript\bin\tsc' --noEmit

# 提示词链路
& "$node\node.exe" 'node_modules\vitest\vitest.mjs' run `
  src/__tests__/prompt-skills-full-chain.test.ts `
  src/__tests__/prompt-skills-applies-to-end-to-end.test.ts `
  src/services/workflows/commands/__tests__/prompt-skill-real-file-budget.test.ts `
  electron/services/__tests__/writing-skill-binding-version.test.ts `
  electron/services/__tests__/installed-skills-runtime.test.ts

# 产物校验
& "$node\node.exe" --experimental-strip-types --no-warnings 'scripts\prompt-assets\check-prompt-skills.mts'

# 界面（本机 Chrome 绕过被拦的 headless shell）
$env:AI_NOVEL_VITEST_CHROMIUM='C:\Program Files\Google\Chrome\Application\chrome.exe'
& "$node\node.exe" 'node_modules\vitest\vitest.mjs' run --config vitest.browser.config.ts `
  src/components/settings/__tests__/writing-skill-settings.browser.tsx
```

### 批次专属验证

| 批次 | 额外验证 |
|---|---|
| A | 造双 generation 的临时目录跑 `--dry`，确认写到 receipt 那个；`--all --dry` 计数 111 |
| B | 装完 `--verify` exit 0；改一份装盘文件后 `--verify` exit 1 |
| C | 删一份 `kind:` 行 → check exit 1 |

---

## 7. 工作量与风险

| 批次 | 改动文件 | 新增/改动用例 | 风险 |
|---|---|---|---|
| A | 4 | 6 | **中**：A2 会改变 `fire-en` 的可用范围（中文项目里不再可选），需要作者确认 |
| B | 5 | 6 | 低：全部是增量字段与展示，不改注入语义 |
| C | 4 | 3 | 低：C1 是等价改写，C2/C5 只加断言 |

**回滚**：每批单独提交；A2 若改错，`git revert` 该提交即恢复 `zh-CN`，不需要数据迁移。

---

## 8. 明确不做

| 项 | 理由 |
|---|---|
| 把 `WRITING_SKILL_STAGES` 4 → 8 | 要改绑定文件版本与 9 处调用点；`applies_to` 已解决「6 步挤一格」 |
| 给 40 份散件编产品线 | 它们没有原作者的多步流程，硬编是在编造结构 |
| 把父本物理删除 | 用户要求「114 条全部保留」；改成 `--all` 默认跳过 + UI 标注即可 |
| 在运行时读 `data/prompt-skills/index.json` | 那会把构建产物变成运行时依赖；C3 已降级为可选 |
