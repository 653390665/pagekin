> **这份是历史快照**，记录的是当时（改造前）的实测结论，不要当现状读。
>
> 其中两条已经被后续改动推翻：
> - `generate-core-seed` 现在有 4 份中文脑洞 Skill 可用（另 1 份英文专用）。
>   当时判定「10 份形状不对」的理由是「产多个候选 ≠ 单份种子」，
>   但 `premise` 模板本来就是两步式（先 5 个方向再择一），那条理由不成立。
> - 退役数量从 13 降到 8，退役件也已经在注入侧 fail-closed。
>
> 现状请看 `Skill适用性改造说明.md` 与 `data/prompt-skills/build-report.txt`。

## 一、整体诊断
数量最多的错配是**未声明 `applies_to` 的兜底注入**：64 份 idle 中 36 份属 `no-declaration`，集中在正文/审稿/润色。其次是 `shape-mismatch` 18 份，集中在 planning 的脑洞、拆书、角色生成。成因是两套分类没对齐：作者按“写作任务”打包，系统按“执行步骤”注入；`stage` 被当成位置，`applies_to` 才是位置。兜底把“能力归属”误当“可注入范围”。

## 二、19 个注入点逐个判定
| 注入点 | 所属流程 | 可用？ | 可用的具体 Skill | 不成立的判据（A/B/C） |
|---|---|---|---|---|
| `generate-global-config` | 设定 | 否 | 无 | A：明确声明 0，全靠兜底 |
| `generate-global-config-replacement` | 设定 | 否 | 无 | A：无 `applies_to` |
| `generate-global-guidance-replacement` | 设定 | 否 | 无 | A：无 `applies_to` |
| `generate-core-seed` | 设定 | 否 | 无；10 份声明均输出多脑洞/报告/金手指/100 标题，非“一两句话种子” | B：产物形状不对 |
| `generate-field` | 设定 | 否 | 无 | A：无明确声明 |
| `generate-field-supporting-characters` | 设定 | 是 | 中文 7：沐殇宝可梦配角、克苏鲁配角、克苏鲁主角团、宝可梦信息卡、宝可梦主角信息卡、小飞鸡角色卡主角/重要配角、小飞鸡角色卡次要配角；fire 2 份仅英文书条件可用 | A+B+C 成立；产品线专用为条件可用 |
| `character-architecture-manifest` | 架构 | 否 | 无 | A：明确声明 0 |
| `character-architecture-details` | 架构 | 否 | 无；lwl-生成角色只起名，lwl-生成新角色输出大 JSON，非 7 个短字段 | A 有，B 不成立 |
| `generate-world-building` | 架构 | 是 | 风华世界观生成器、lwl-世界观生成、小飞鸡长篇超宏大世界观、沐殇克苏鲁世界观 | A+B+C 成立；lwl/沐殇为题材条件 |
| `generate-plot-architecture` | 架构 | 是 | 17 份：风华短篇专用大纲、私有化流程3、老福特耽美/乙女/爽文/观影、风华长篇大纲测试、根据卷纲生成15章、生成卷纲、lwl-事件生成、沐殇克苏鲁大纲、天马基础/三幕/设定强化、小飞鸡爆款短篇第二步、沐殇定制大纲、小飞鸡长篇通用大纲万字版 | A+B+C 成立；多数为产品线条件 |
| `plot-outline:chapter` | 蓝图 | 是 | lwl-事件生成 | A+B+C 成立；其余 16 份多为全书/多章大纲，B 不成立 |
| `chapter-blueprint-directory` | 蓝图 | 是 | lwl-章节列表生成、天马-通用章节大纲、小飞鸡长篇通用章纲、小飞鸡长篇细纲开书、小飞鸡长篇细纲循环、沐殇专用宝可梦章纲 | A+B+C 成立；53/44.4/43.1/34.1/31.1KB 五份 C 不成立 |
| `chapter-draft` | 正文 | 否 | 无；唯一声明“短篇拆文仿写”含拆解+多章仿写，非单章正文 | A 有，B 不成立；其余 36 份无 A |
| `review-chapter` | 正文 | 否 | 无 | A：明确声明 0，2 份审稿也靠兜底 |
| `refine-draft` | 正文 | 否 | 无 | A：明确声明 0，9 份润色也靠兜底 |
| `refine-from-review` | 正文 | 否 | 无 | A：明确声明 0 |
| `import-inference` | 导入 | 否 | 无 | A：无 `applies_to` |
| `import-chapter-blueprints` | 导入 | 否 | 无 | A：无 `applies_to` |
| `planning-material-character-extraction` | 拆书 | 否 | 无；4 份拆书均输出整书分析报告，非“提取角色” | A 有，B 不成立 |

## 三、115 份的归宿
### alwaysUsed（14 份）
风华世界观生成器、lwl-章节列表生成、lwl-事件生成、天马-大纲生成-基础版、天马-大纲生成-三幕式、天马-大纲生成-设定强化+节奏、天马-通用章节大纲、小飞鸡长篇通用章纲、小飞鸡长篇细纲开书、小飞鸡长篇细纲循环、小飞鸡长篇通用大纲万字版、小飞鸡角色卡主角/重要配角、小飞鸡角色卡次要配角、小飞鸡长篇超宏大世界观。

### conditionallyUsed（37 份）
planning 27 份：风华短篇专用大纲、私有化流程3、老福特耽美/乙女/爽文/观影、风华长篇大纲测试、根据卷纲生成15章、生成卷纲、lwl-世界观生成、沐殇宝可梦章纲、沐殇克苏鲁大纲、fire定制章纲/细纲开书/细纲循环/大纲、小飞鸡爆款短篇第二步、沐殇定制大纲、fire角色定制主角/次要、fire定制世界观、沐殇宝可梦配角/克苏鲁配角/克苏鲁主角团/宝可梦信息卡/宝可梦主角信息卡、沐殇克苏鲁世界观。  
style 10 份：乐乐乐 A–F、去AI味·克制、平实口语、番茄连载、知乎付费短篇（只进风格槽，按语体条件选择）。

### idle（64 份）
| Skill | stage | 闲置原因（6 选 1） | 处置 |
|---|---|---|---|
| 风华短篇专属一键破解 | planning | shape-mismatch | 退役或改造成单句种子模板 |
| 私有化流程1 | planning | shape-mismatch | 拆出“角色提取”字段，否则退役 |
| 私有化流程2 | planning | shape-mismatch | 退役或改造成单句种子模板 |
| 老福特脑洞生成器 | planning | shape-mismatch | 退役或改造成单句种子模板 |
| 一键融梗换心 | planning | shape-mismatch | 退役或拆出种子字段 |
| 锅盖拆书《灵光版》 | planning | shape-mismatch | 拆出角色提取后保留，否则退役 |
| lwl-生成角色 | planning | shape-mismatch | 退役；仅起名不满足 7 字段 |
| lwl-生成新角色 | planning | shape-mismatch | 补 `applies_to: generate-field-supporting-characters` 或退役 |
| 沐殇克苏鲁章纲 | planning | budget-overflow | 压缩到预算内或退役 |
| 沐殇克苏鲁细纲开书 | planning | budget-overflow | 压缩或退役 |
| 沐殇克苏鲁细纲大纲驱动 | planning | budget-overflow | 压缩或退役 |
| 沐殇宝可梦细纲开书 | planning | budget-overflow | 压缩或退役 |
| 沐殇宝可梦细纲大纲驱动 | planning | budget-overflow | 压缩或退役 |
| 猫头鹰短篇拆书 | planning | shape-mismatch | 拆出角色提取后保留，否则退役 |
| 猫头鹰短篇故事脑洞 | planning | shape-mismatch | 退役或改造为种子模板 |
| 爆款-番茄风金手指 | planning | shape-mismatch | 退役或改为种子模板 |
| 天马脑洞生成番茄爆款 | planning | shape-mismatch | 退役或改造为种子模板 |
| 小飞鸡长篇拆书器 | planning | shape-mismatch | 拆出角色提取后保留，否则退役 |
| 沐殇定制章纲 | planning | superseded | 退役（被 `asset-ms-beats-beats-5bf860` 取代） |
| 沐殇定制细纲开书 | planning | superseded | 退役（被 `asset-ms-beats-beats` 取代） |
| 沐殇定制细纲大纲驱动 | planning | superseded | 退役（被 `asset-ms-beats-beats` 取代） |
| 小飞鸡爆款短篇第一步 | planning | shape-mismatch | 退役或改造为种子模板 |
| fire定制脑洞 | planning | shape-mismatch | 退役或改造为种子模板 |
| 小飞鸡五个长篇脑洞 | planning | shape-mismatch | 退役或改造为种子模板 |
| 沐殇宝可梦系统信息卡 | planning | shape-mismatch | 退役；系统卡不是人物人设 |
| 短篇拆文仿写 | drafting | shape-mismatch | 改 `applies_to` 到蓝图/拆书并拆分，否则退役 |
| 超强文风自适应续写 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 女频过七猫保底 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 短篇直出 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 老福特通用正文 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 自用长篇正文 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 长短篇通用正文 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 私有化流程4 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 章纲自适应续写 | drafting | wrong-stage | 改 stage 到 planning，补 `applies_to: chapter-blueprint-directory` |
| 短篇专用正文 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 番茄正文过保底2 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 番茄正文过保底 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 锅盖第一人称短片写作 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 锅盖男频正文直出 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| lwl-爆款短篇仿写与黄金开篇 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| lwl-爆款续写 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| lwl-知乎短文 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| lwl-顶级提示0.01 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 沐殇宝可梦正文 | drafting | no-declaration | 补 `applies_to: chapter-draft`（产品线条件） |
| 沐殇克苏鲁正文 | drafting | no-declaration | 补 `applies_to: chapter-draft`（产品线条件） |
| 一次一章-续写 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 天马番茄短篇清澈版 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 小飞鸡爆款短篇第三步 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| fire定制正文 | drafting | no-declaration | 补 `applies_to: chapter-draft`（英文书条件） |
| 沐殇定制正文提示词 | drafting | superseded | 退役（被 `asset-ms-prose-prose` 取代） |
| 小飞鸡长篇口语化推进 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 小飞鸡长篇正文配套 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 小飞鸡番茄长篇正文通用 | drafting | no-declaration | 补 `applies_to: chapter-draft` |
| 金牌主编审稿 | review | no-declaration | 补 `applies_to: review-chapter` |
| 老福特编辑审稿 | review | no-declaration | 补 `applies_to: review-chapter`（老福特条件） |
| 对话情绪拉扯增幅器 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |
| 私有化流程5 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |
| 一键润色降ai 1.0 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |
| 一键润色降ai 2.0 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |
| 黄金手术刀 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |
| 锅盖润色扩写去AI味 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |
| lwl-网络流行语润色 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |
| lwl-AI润色指令 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |
| 小飞鸡正文去AI高频词+润色 | refinement | no-declaration | 补 `applies_to: refine-draft, refine-from-review` |

## 四、三处最该先改的
1. **先补 `applies_to` 给未声明的方法档**：25 份正文补 `chapter-draft`、2 份审稿补 `review-chapter`、9 份润色补 `refine-draft/refine-from-review`。影响面 36 份，是最大的一处，能让 36 份从 idle 进入可用判定。  
2. **再处理 planning 的形状错配**：17 份 shape-mismatch 中，4 份拆书可拆出角色提取、2 份 lwl 角色可补到自由文本角色注入点、1 份系统信息卡退役；至少 6 份可转可用，其余退役。  
3. **最后处理章纲预算与退役**：5 份 `chapter-blueprint-directory` 超预算 Skill 压缩后可转可用；4 份 `superseded` 直接退役。前者最多释放 5 份，后者不增可用但清掉重复资产。  

本次只判“结构与位置是否匹配”，不判“提示词写得好不好”。