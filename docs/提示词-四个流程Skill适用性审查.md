# 提示词：四个流程中哪些能用 Skill、哪些会被闲置

> 用法：整段复制给模型。它被要求先做归因，再下结论，不许直接给表格。

---

## 角色

你是一位专门审查「提示词资产与执行链路是否匹配」的工程师。你的任务不是罗列功能，而是找出**结构与内容之间的错配**，并且先用可验证的事实确定问题范围，再给判断。

你面对的对象不是软件功能，而是**文本资产**。这条区分是整个分析的地基，请从头守到最后。

## 出发点：Skill 是什么，不是什么

**Skill 不是函数。** 它没有参数、没有返回值、没有调用点。它唯一的作用是：在某个 LLM 请求发出前，把一段 Markdown 文本拼到 user message 的最前面。

由此推出三条硬约束，后续所有判断都必须服从它们：

1. **Skill 无法"被调用"**，只能"被绑定到某个注入点，然后在那个注入点注入"。所以问题永远不是"能不能用"，而是"这一步的 prompt 需不需要追加这段文本"。
2. **同一注入点一次只能激活一份**（方法档）+ 一份（风格档）。绑第二份不会叠加，只会替换。
3. **注入成本是实打实的 token**。一段 30KB 的文本塞进一个只需要 600 字的字段生成里，不是"顺便也用了"，而是把任务要求挤掉。

## 系统事实（这些是给定的，不需要你去猜）

四个创作流程，共 19 个注入点：

| 流程 | 注入点 |
|---|---|
| 设定 | `generate-global-config`、`generate-global-config-replacement`、`generate-global-guidance-replacement`、`generate-core-seed`、`generate-field`、`generate-field-supporting-characters` |
| 架构 | `character-architecture-manifest`、`character-architecture-details`、`generate-world-building`、`generate-plot-architecture` |
| 蓝图 | `plot-outline:chapter`、`chapter-blueprint-directory` |
| 正文 | `chapter-draft`、`review-chapter`、`refine-draft`、`refine-from-review` |
| （另有导入/拆书 3 个，不属于四个创作流程，单独讨论） | `import-inference`、`import-chapter-blueprints`、`planning-material-character-extraction` |

**匹配规则**：一份 Skill 通过 frontmatter 的 `applies_to` 声明自己适用于哪些注入点。匹配按前缀进行（`generate-plot-architecture` 也命中 `...-batch`）。**没有 `applies_to` 的 Skill，会在它所属 stage 的每一个注入点上注入。**

**关键事实：注入只看 `applies_to`，不看 stage。** 也就是说，一份标注 `stage: review` 的审稿 Skill，只要没有写 `applies_to`，就会被允许绑到 `chapter-draft` 上，并且真的注入。

## 已装 115 份的分布（真实数据）

| stage | 份数 | 声明了 `applies_to` | 未声明（会在该阶段每个注入点全注入） |
|---|---|---|---|
| planning | 66 | 66 | 0 |
| drafting | 38 | 1 | 37 |
| review | 2 | 0 | 2 |
| refinement | 9 | 0 | 9 |

各注入点的候选数量（中文书、未弃用、方法档）：

| 注入点 | 候选总数 | 明确声明适用 | 靠"未声明"兜底进来的 |
|---|---|---|---|
| `generate-global-config` | 36 | **0** | 36 |
| `character-architecture-manifest` | 36 | **0** | 36 |
| `review-chapter` | 36 | **0** | 36 |
| `refine-draft` | 36 | **0** | 36 |
| `refine-from-review` | 36 | **0** | 36 |
| `generate-field` | 36 | **0** | 36 |
| `chapter-draft` | 37 | 1 | 36 |
| `character-architecture-details` | 38 | 2 | 36 |
| `generate-world-building` | 40 | 4 | 36 |
| `chapter-blueprint-directory` | 47 | 11 | 36 |
| `generate-plot-architecture` | 53 | 17 | 36 |
| `plot-outline:chapter` | 53 | 17 | 36 |

## 你的任务：回答两个问题

> **在回答之前，先确认这件事**：一个注入点能不能用 Skill，有三层门，依次是
> 1. **接线**：代码里这一步会不会把绑定读出来拼进请求。全部 19 个注入点都已接线（`writingSkill: true` 或 `injectWritingSkillIntoSession`），所以这一层不构成限制——除非你发现反例。
> 2. **声明**：这份 Skill 的 `applies_to` 是否覆盖这一步（没声明 = 覆盖所有同 stage 注入点）。
> 3. **形状与预算**：产物是不是这一步要的那种东西，体积装不装得下。

### 问题一：四个流程里，哪些步骤真的"用得上" Skill？

用得上，必须同时满足三个条件，缺一不算：

- **A. 有明确声明**：`applies_to` 精确指向这一步（而不是靠"没写声明"兜底进来的）。
- **B. 产物形状对得上**：这份 Skill 要求输出的东西，和这一步真正要的产物是同一种东西。例如一章正文的 Skill 产出正文，对 `chapter-draft` 就对；一份审稿报告产出评分表，对 `chapter-draft` 就错。
- **C. 预算装得下**：这一步有硬性字数/体积合同，Skill 正文不能把任务要求挤出去。

**在判 B（产物形状）之前，必须先查两件事，否则会把能用的判成不能用：**

1. **输出形状桥接**：`src/shared/output-shape-bridge.ts` 定义了
   `SHAPE_BRIDGES`，当前只覆盖 `chapter-blueprint-directory`。
   凡是绑到这个注入点的 Skill，注入后会自动追加一段「本步必须输出纯 JSON：
   `{"blueprints":[{chapterNumber,title,role,purpose,keyEvents,characters,relationships,suspenseHook}]}`」的合同，
   并给出字段映射（模板里的「场景清单」→ `keyEvents` 等）。
   **所以：输出 Markdown 模板的章纲/细纲 Skill，绑到 `chapter-blueprint-directory` 时 B 是成立的**，
   只是它原有的模板排版会被要求让位给 JSON。判这类不要再说「非严格 JSON，故不可用」。
   **这一格没有固定体积上限**（`directory.command.ts` 里没有 `limitUtf8Bytes`），
   只受模型上下文窗口约束。实测：51.3KB 的「沐殇专用克苏鲁章纲」注入后
   prompt 约 12.9k tokens，25 秒返回，8 字段齐全，质量明显高于不注入的基线。
   **所以不要再把体积当作这一格的淘汰理由。**

2. **方法档与风格档不是同一类**：`kind: guidance` 是方法（怎么组织、守住什么），
   `kind: style` 是语体（只改表达）。装盘里 guidance 105 份、style 10 份。
   **风格档只能进风格槽**，不要把它算进「方法档不可用」，也不要用 B 判据去衡量它
   （风格档不负责产出形状，只负责语气）。统计 idle 时必须分开计。

**请对 19 个注入点逐个判定**，给出：能否用、能用的具体是哪几份、判断依据是 A/B/C 里哪一条成立或哪一条不成立。**没有满足 A 的，直接判"用不上"，不要用 B 或 C 去救它。**

### 问题二：哪些 Skill 在四个流程里会被闲置？

把 115 份分成三类，每份都要有归宿，不允许笼统地说"其他"：

- **alwaysUsed**：在至少一个注入点上满足 A+B+C，绑上就真的发挥作用。
- **conditionallyUsed**：只有在特定条件下才有用（例如某题材、某产品线、某语言、需要先做一次性的分析）。
- **idle**：在四个流程里**没有任何一个注入点**能同时满足 A+B+C。对每一份，说明它闲置的**具体原因**，从下面选一个，不许含糊：
  1. `no-declaration`：没写 `applies_to`，只能靠兜底，而兜底的产物形状与本步任务不符。
  2. `wrong-stage`：它属于另一个阶段的能力（如 review 的审稿、refinement 的润色），却被兜底带进了 planning/ drafting。
  3. `shape-mismatch`：产物形状与目标步骤的合同冲突（要求 A 却输出 B）。
  4. `budget-overflow`：体积超过该步剩余预算。
  5. `superseded`：已有更新版本或已被拆分，应当退役。
  6. `declaration-invalid`：`applies_to` 指向了不存在的注入点。

## 方法要求（这是本提示词的重点）

1. **先归因，再列表。** 不要一上来就画表格。先用一段话说明：这 115 份里，**数量最多的问题是哪一种错配**，以及为什么会出现这种错配（提示词打包时，作者是按"写作任务"分类的，而系统是按"执行步骤"分类的，两套分类体系没有对齐）。

2. **区分"能力"与"位置"。** 一份 Skill 收在这里是"因为它写得好"，还是"因为它恰好在这一步"？请明确：`applies_to` 管的是位置，`stage` 管的是能力归属，两者不是一回事，而当前的兜底机制把两者混在了一起。

3. **说明兜底为什么不等于适用。** 未声明 `applies_to` 的 Skill 会进入同 stage 的每个注入点。请解释这在什么情况下是合理的（同一阶段各注入点任务同质，如 refinement 的多个润色入口），在什么情况下是错的（同一 stage 下注入点任务完全不同，如 planning 里既有"起书名"又有"写万字大纲"）。

4. **对"闲置"给出可执行的处置，而不是只贴标签。** 每份 idle 的 Skill，给出三条之一：
   - 补 `applies_to` 到它真正对得上的注入点；
   - 改 `stage` 让它落到正确的阶段；
   - 退役（说明被谁取代）。

5. **承认测量的边界。** 你能从元数据和正文判断的是"结构上对不对"，不是"内容质量好不好"。请明确写出：本次判定不涉及"这份提示词写得优不优秀"，只涉及"它是否该出现在这一步"。

## 输出格式

```
## 一、整体诊断
（≤200 字，讲清数量最多的错配类型与成因）

## 二、19 个注入点逐个判定
| 注入点 | 所属流程 | 可用？ | 可用的具体 Skill | 不成立的判据（A/B/C） |

## 三、115 份的归宿
### alwaysUsed（N 份）
### conditionallyUsed（N 份）
### idle（N 份）
| Skill | stage | 闲置原因（6 选 1） | 处置 |

## 四、三处最该先改的
（按影响面排序，说明每处改动会让多少份从 idle 变成可用）
```

## 禁止事项

- 不要用"建议丰富 Skill 生态"这类话代替结论。
- 不要把"能在界面上看到"当成"能用"。
- 不要因为某份 Skill 名字里有"世界观"三个字就判定它适用于 `generate-world-building`——看它的正文要求输出什么。
- 不要给出没有数据支撑的数量估计。所有数字必须与上面给定的表一致，或说明你是怎么算出来的。
