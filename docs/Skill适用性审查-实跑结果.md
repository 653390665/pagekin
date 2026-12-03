## 一、整体诊断
数量最多的是 `no-declaration`：47 份未写 `applies_to`，只能按 stage 兜底，而兜底不校验产物合同；其次是 `shape-mismatch` 27 份，尤以 `chapter-blueprint-directory` 的严格 JSON 与章纲/细纲文本冲突为典型。根因是打包按“写作任务”分类，执行按“注入点+合同”分类，两套分类未对齐；`stage` 只说明能力归属，`applies_to` 才决定位置，兜底把二者混同。本判定只看结构位置，不评价提示词内容质量。

## 二、19 个注入点逐个判定
| 注入点 | 所属流程 | 可用？ | 可用的具体 Skill | 不成立的判据（A/B/C） |
|---|---|---|---|---|
| generate-global-config | 设定 | 否 | 无 | A：明确声明 0，36 份全靠兜底 |
| generate-global-config-replacement | 设定 | 否 | 无 | A：清单无声明命中 |
| generate-global-guidance-replacement | 设定 | 否 | 无 | A：清单无声明命中 |
| generate-core-seed | 设定 | 否 | 无 | B：声明命中者输出 3 故事/100 标题/金手指/5 创意/数据表，均非“一两句立意” |
| generate-field | 设定 | 否 | 无 | A：明确声明 0，36 份全靠兜底 |
| generate-field-supporting-characters | 设定 | 是（条件） | 29–34 沐殇信息卡；61–64 fire/小飞鸡角色卡 | A/B/C 成立；条件为对应产品线或英文 |
| character-architecture-manifest | 架构 | 否 | 无 | A：明确声明 0，36 份全靠兜底 |
| character-architecture-details | 架构 | 否 | 无 | B：`lwl-生成角色`只出名字；`lwl-生成新角色`多字段，非 7 个短字段 |
| generate-world-building | 架构 | 是 | 15、65；条件：21、35、66 | A/B/C 成立；21 限二次元变身入替，35 限克苏鲁，66 限英文 |
| generate-plot-architecture | 架构 | 是（通用+条件） | 39、40、41；条件：2、3、4、5、6、7、10、12、28、54、55、56、57 | B 成立为全书/短篇全书/卷纲；条件为对应产品线、题材或语言 |
| plot-outline:chapter | 蓝图 | 是（条件） | 18 | A/B/C 成立；仅当主题限定为“第 N 章”单章事件线；其余整本/多章/卷纲 B 不成立 |
| chapter-blueprint-directory | 蓝图 | 否 | 无 | B：所有声明命中者输出章纲/细纲/章节名，非严格 8 字段 JSON，解析合同冲突 |
| chapter-draft | 正文 | 是（条件） | 67 | A/B/C 成立；条件为短篇仿写；其余 36 份无 A |
| review-chapter | 正文 | 否 | 无 | A：明确声明 0；105/106 未声明 |
| refine-draft | 正文 | 否 | 无 | A：明确声明 0；9 份 refinement 均未声明 |
| refine-from-review | 正文 | 否 | 无 | A：明确声明 0；9 份 refinement 均未声明 |
| import-inference | 导入 | 否 | 无 | A：无声明命中 |
| import-chapter-blueprints | 导入 | 否 | 无 | A：无声明命中 |
| planning-material-character-extraction | 拆书 | 是（条件） | 8、16、36、44 | A 成立；B 条件成立（拆书报告需截取角色部分）；C 无硬上限 |

## 三、115 份的归宿
### alwaysUsed（4 份）
15 世界观生成器、39 天马-大纲生成-基础版、40 天马-大纲生成-三幕式、41 天马-大纲生成-设定强化+节奏。

### conditionallyUsed（33 份）
- 短篇/知乎/同人/卷纲/私有化：2、3、4、5、6、7、10、12、54、67
- 拆书流程角色提取：8、16、36、44
- 单章事件线：18
- 二次元变身入替：21
- 克苏鲁：28、30、31、35
- 宝可梦：29、32、33、34、56
- 英文长篇：55、61、62、66
- 小飞鸡中文长篇：57、63、64、65

### idle（78 份）
| Skill | stage | 闲置原因（6 选 1） | 处置 |
|---|---|---|---|
| 1 风华短篇专属一键破解爆款小说并生成脑洞 | planning | shape-mismatch | 改投 generate-core-seed 以外的脑洞入口，或压缩为种子 |
| 9 风华私有化流程2 | planning | shape-mismatch | 补 applies_to 到脑洞入口；勿绑 core-seed |
| 11 风华根据卷纲生成15章大纲 | planning | shape-mismatch | 改声明到蓝图/细纲入口；勿绑全书大纲 |
| 13 老福特脑洞生成器 | planning | shape-mismatch | 改投老福特脑洞入口；勿绑 core-seed |
| 14 一键融梗换心 | planning | shape-mismatch | 拆出“种子”子任务后再声明 |
| 17 lwl-章节列表生成 | planning | shape-mismatch | 补齐 8 字段 JSON 后才可绑 blueprint-directory |
| 19 lwl-生成角色 | planning | shape-mismatch | 改投角色名生成；勿绑 character-details |
| 20 lwl-生成新角色 | planning | shape-mismatch | 拆成 7 短字段模板后再声明 |
| 22 沐殇专用宝可梦章纲 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 23 沐殇专用克苏鲁章纲 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 24 沐殇专用克苏鲁细纲·开书 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 25 沐殇专用克苏鲁细纲·大纲驱动 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 26 沐殇专用宝可梦细纲·开书 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 27 沐殇专用宝可梦细纲·大纲驱动 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 37 猫头鹰-短篇故事脑洞生成 | planning | shape-mismatch | 改投互动脑洞入口；勿绑 core-seed |
| 38 爆款-番茄风【金手指】 | planning | shape-mismatch | 改投设定字段；勿绑 core-seed |
| 42 天马-通用章节大纲 | planning | shape-mismatch | 扩为 8 字段 JSON；否则退役 |
| 43 天马-脑洞生成-番茄爆款 | planning | shape-mismatch | 压缩为一句立意后才可绑 core-seed |
| 45 【小飞鸡】长篇通用章纲 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 46 fire定制章纲 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 47 fire定制细纲·开书 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 48 fire定制细纲·循环 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 49 沐殇定制章纲 | planning | superseded | 退役，由新沐殇章纲取代 |
| 50 沐殇定制细纲·开书 | planning | superseded | 退役，由新沐殇细纲取代 |
| 51 沐殇定制细纲·大纲驱动 | planning | superseded | 退役，由新沐殇细纲取代 |
| 52 小飞鸡长篇细纲·开书 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 53 小飞鸡长篇细纲·循环 | planning | shape-mismatch | 改为严格 8 字段 JSON 或退役 |
| 58 小飞鸡爆款短篇第一步 | planning | shape-mismatch | 拆出“种子”后才可绑 core-seed |
| 59 fire定制脑洞 | planning | shape-mismatch | 拆出单一种子后才可绑 core-seed |
| 60 小飞鸡五个长篇脑洞 | planning | shape-mismatch | 拆出单一种子后才可绑 core-seed |
| 68 风华超强文风自适应续写 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 69 风华女频过七猫保底 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 70 短篇直出 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 71 风华老福特通用正文 | drafting | no-declaration | 补 applies_to: chapter-draft，并限老福特 |
| 72 风华自用长篇正文 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 73 风华长短篇通用正文 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 74 风华私有化流程4 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 75 章纲自适应续写 | drafting | no-declaration | 改 stage 到蓝图并补 applies_to |
| 76 风华短篇专用一键生成正文 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 77 番茄正文过保底2 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 78 番茄正文过保底 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 79 锅盖第一人称短片写作 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 80 锅盖男频正文直出 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 81 lwl-爆款短篇仿写与黄金开篇 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 82 lwl-爆款续写 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 83 lwl-知乎短文 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 84 lwl-顶级提示0.01 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 85 沐殇专用宝可梦正文 | drafting | no-declaration | 补 applies_to: chapter-draft，限宝可梦 |
| 86 沐殇专用克苏鲁正文 | drafting | no-declaration | 补 applies_to: chapter-draft，限克苏鲁 |
| 87 一次一章-【续写】 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 88 天马-番茄短篇-清澈版 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 89 小飞鸡爆款短篇第三步 | drafting | no-declaration | 补 applies_to: chapter-draft，限知乎盐选 |
| 90 fire定制正文 | drafting | no-declaration | 补 applies_to: chapter-draft，限英文 |
| 91 沐殇定制正文提示词 | drafting | superseded | 退役，由新沐殇正文取代 |
| 92 小飞鸡长篇正文~超强口语化 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 93 小飞鸡长篇正文_配套使用_ | drafting | no-declaration | 补 applies_to: chapter-draft |
| 94 小飞鸡番茄长篇正文通用 | drafting | no-declaration | 补 applies_to: chapter-draft |
| 95 乐乐乐·语体A极速爽文 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 96 乐乐乐·语体B悬疑推理 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 97 乐乐乐·语体C情感虐恋 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 98 乐乐乐·语体D热血玄幻 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 99 乐乐乐·语体E搞笑沙雕 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 100 乐乐乐·语体F权谋宫斗 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 101 去AI味·克制 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 102 平实口语 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 103 番茄连载 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 104 知乎付费短篇 | drafting | no-declaration | 补 applies_to 到正文/润色，作为风格档 |
| 105 风华金牌主编审稿 | review | no-declaration | 补 applies_to: review-chapter |
| 106 风华老福特编辑审稿 | review | no-declaration | 补 applies_to: review-chapter，限老福特 |
| 107 对话情绪拉扯增幅器 | refinement | no-declaration | 补 applies_to: refine-draft/refine-from-review，限对话 |
| 108 风华私有化流程5 | refinement | no-declaration | 补 applies_to: refine-draft |
| 109 一键润色降ai 1.0 | refinement | no-declaration | 补 applies_to: refine-draft/refine-from-review |
| 110 一键润色降ai 2.0 | refinement | no-declaration | 补 applies_to: refine-draft/refine-from-review |
| 111 黄金手术刀 | refinement | no-declaration | 补 applies_to: refine-draft/refine-from-review |
| 112 锅盖润色扩写，去AI味 | refinement | no-declaration | 补 applies_to: refine-draft |
| 113 lwl-网络流行语和热门梗润色 | refinement | no-declaration | 补 applies_to: refine-draft |
| 114 lwl-AI润色指令 | refinement | no-declaration | 补 applies_to: refine-draft/refine-from-review |
| 115 小飞鸡正文去AI高频词+润色 | refinement | no-declaration | 补 applies_to: refine-draft/refine-from-review |

## 四、三处最该先改的
1. **给 drafting 正文/风格档补 `applies_to`**：36 份 drafting 未声明中，25 份正文方法档可直接补到 `chapter-draft`，10 份风格档可补到正文/润色作为风格档，合计约 35 份从 idle 变为可绑定。影响最大。
2. **对齐 `chapter-blueprint-directory` 的严格 JSON 合同**：14 份章纲/细纲/章节列表类声明命中者（17、22–27、42、45–48、52–53）因输出非 8 字段 JSON 被卡在 B；改为 JSON 输出或放宽合同时可释放 14 份。
3. **给 review/refinement 共 11 份补声明**：105–106 补 `review-chapter`，107–115 补 `refine-draft`/`refine-from-review`，可直接让 11 份从 idle 变为可用或条件可用。