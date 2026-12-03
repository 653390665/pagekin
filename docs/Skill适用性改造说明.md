# Skill 适用性改造：从「装了 115 份」到「每份都有归宿」

## 一、问题的真实形状

先说结论：**115 份里，只有 4 份随时能用，37 份有条件可用，74 份闲置。**

闲置不是「内容不好」，是三层门里卡在了前两层：

| 门 | 含义 | 原来的状态 |
|---|---|---|
| ① 接线 | 这一步的代码会不会读绑定 | **19 个注入点全部已接线**，这不是瓶颈 |
| ② 声明 | `applies_to` 是否覆盖这一步 | **36 份完全没写**，靠 stage 兜底 |
| ③ 形状 | 产物是不是这一步要的东西 | 18 份形状不符，5 份超预算 |

第一层最容易误判。查过源码：

- task 级（`writingSkill: true`）：`generate-global-config`、`-replacement`、`guidance-replacement`、`core-seed`、`manifest`、`world-building`、`plot-architecture`（含 `-resume`/`-batch`）、`review-chapter`、`refine-draft`、`refine-from-review`、`import-inference`、`generate-field`
- session 级（`injectWritingSkillIntoSession`）：`character-architecture-details`、`chapter-blueprint-directory`、`chapter-draft`、`import-chapter-blueprints`、`planning-material-character-extraction`
- `plot-outline:chapter` 走 `plot-outline:chapter:<n>:<normal|compact>`，由大纲续写路径注入

**所以「这一步根本不读 Skill」不是任何一份闲置的原因。** 别把这个当借口。

## 二、兜底为什么有害（实测）

`injectWritingSkillIntoTask` 只看 `applies_to`，**不看 `stage`**。

一份 `stage: refinement` 的润色 Skill，只要没写 `applies_to`，就能被绑到
`generate-world-building` 上，并且真的拼进那个 prompt。

实测（同一输入 / 温度 0.2 / deepseek-v4.1-flash）：

| 组 | 注入 | 输出长度 | 结果 |
|---|---|---|---|
| A | 不注入 | 856 字 | 四小节齐全，符合该步合同 |
| B | 声明了 core-seed 的脑洞 Skill | 843 字 | 结构守住，**但没有证据比 A 更好** |
| C | **未声明**的正文 Skill（5.6KB） | 643 字 | 明显更短，且试图接管「第一章怎么写」 |

C 组就是兜底的危害：它把「生成故事前提」这一步，带向了「写正文」。

**B 组的结论要诚实**：声明了适用 ≠ 一定更好。那份脑洞 Skill 声称适用
`generate-core-seed`，实测输出和基线质量相当。所以「补声明」解决的是
**位置正确性**，不解决 **内容价值**。

## 三、这次做了什么

### 1. 补 36 份 `applies_to`（让它们只在自己的那一步生效）

```
25 份正文类   → chapter-draft
 2 份审稿类   → review-chapter
 9 份润色类   → refine-draft / refine-from-review
```

注意这不是「让它们能用」——它们本来就在自己的阶段能用。
这是**把它们限制在正确的那一步**，不再溢出到别的注入点。

### 2. 退役 13 份（产物形状与所有注入点都不匹配）

| 类 | 份数 | 理由（来自正文「输出要求」原文） |
|---|---|---|
| 脑洞类 | 10 | 要求「一次产 3/5/100 个」或「词条+详细脑洞」；而 core-seed 要的是 300–500 字四小节 |
| 角色类 | 2 | 输出 `characters[]` JSON 数组（只起名 / 带 type），不是逐角色 7 短字段 |
| 系统卡 | 1 | 13 节系统档案（价格表/规则/树），不是人物人设 |

退役的实现：`retired: true` + `retired_reason`，界面默认不列，
作者展开「全部」时能看到具体原因。仍留在库里，想手动用一次可以绑。

### 3. 让账本与文件保持一致

`index.appliesTo` 原来会把退役项也记进去，导致
「账本说它在某几步生效」和「文件里没有这条声明」互相矛盾。
现在已经同步：退役的不进账本，账本与文件 98 = 98。

## 四、剩下的 69 份怎么办（按投入产出排序）

### 第一优先：`generate-core-seed`（1 个注入点，10 份候选全部形状不符）

这一步要的是**300–500 字、四小节**（Logline / 核心冲突 / 差异化卖点 / 三阶段）。
库里 10 份脑洞 Skill 要的是「一次产 N 个」。结构上就不兼容。

**真正的改造**不是改声明，是**改写这一步的模板**：
把 `premise` 模板改成「先产 5 个候选，让作者选，再把选中的扩成四小节」。
那样这 10 份就用得上了。但这会改变产品交互（多了选择步骤），需要你定。

### 第二优先：5 份超预算的章纲（有桥接，只差体积）

```
沐殇克苏鲁章纲        53.0KB
克苏鲁细纲（开书）     44.4KB
克苏鲁细纲（大纲驱动）  43.1KB
宝可梦细纲（开书）     34.1KB
宝可梦细纲（大纲驱动）  31.1KB
```

`chapter-blueprint-directory` 有输出桥接，形状不是问题，**体积是**。

可行的改造：**注入时只取「方法论段」，丢掉「输出模板段」**。
净注入量能降到 8–10KB，5 份全部可用。但这是**内容裁剪**，
需要逐份确认哪些段落是方法论、哪些是模板——不能机械切。

### 第三优先：`generate-global-config` / `character-architecture-manifest`（0 份候选）

这两个格子**库里一份都没有**，不是漏声明。想让它们能用，
只能**新写 2 份**：

- 全局设定推断：把作者零散的设定归一成 9 个字段
- 角色清单：只出 `name` + 一行描述（~20KB 预算）

### 不建议做的

- **给 `generate-field` 那 6 个字段各写一份 Skill**：它们已经有硬字数合同
  （写作要求 4–8 条≤600 字、世界观要「每项能制造冲突」），再叠一层 Skill 只会抢话。
- **把角色的 13 栏档案塞进 `character-architecture-details`**：那步只有 7 个短字段，
  档案应该进自由文本字段（已由 `dossier_field` 指向 `supportingCharacters`）。

## 五、一句话总结

> 接线全通，问题在声明和形状。声明已补齐（36 份），形状不符的已退役（13 份）。
> 剩下 69 份的出路只有三条：改写那一步的模板、裁剪超长 Skill 的注入段、或新写。
> **每一份都需要内容判断，没有「自动全都能用」的捷径。**
