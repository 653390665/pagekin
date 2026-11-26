# 资产落点

`inventory.md` 记的是**资产本身**（114 条、四轴分类、链路检查）。这份记的是**它们在 Pagekin 里的落点**——
哪些能直接用、接在哪、哪些还没接。改代码后回来看这一页，不用重新推一遍。

## 已接

| 产出 | 条数 | 落点 | 入口 |
|---|---|---|---|
| `chapter` | 28 | `next_chapter_draft` / `first_chapter_draft` | 章节页起草 |
| `story-structure` | 16 | `synopsis` + 剧情树 | 架构页 |
| `outline` | 13 | `chapter_blueprint_chunk` | 大纲页批量生成 |
| `revision` | 9 | `refine_from_review` / `refine_chapter` | 审稿后修稿 |
| `premise` | 7 | `premise` | 架构页 |
| `analysis` | 7 | 无（见下） | — |
| `state-maintenance` | 6 | `update_character_cards` + 累积守卫 | 定稿后自动 |
| `world-rules` | 5 | `world_building` | 架构页 |
| `character` | 5 | 角色名单生成 | 角色页 |
| `book-title` | 5 | `project_core.project_name` | 设定页「书名」+ AI 生成 |
| `book-synopsis` | 2 | `project_core.book_synopsis` | 设定页「作品简介」+ AI 生成 |
| `review` | 2 | 审稿 | 章节页审稿 |
| `chapter-title` | 1 | 蓝图 `title` | 大纲页 |
| `golden-finger` | 1 | `goldenFinger` | 设定页 |
| `method` | 1 | 隔离在 `meta-tool`，不进链路 | — |

## 还没接

| 产出 | 条数 | 为什么没接 |
|---|---|---|
| `volume-outline` | 2 | `blueprints.chapter_number` 是 INTEGER PRIMARY KEY，没有「卷」这一层。要接得先改扁平假设。 |
| `publication` | 2 | 用途没定：是导出成发布文案，还是只做提醒？现在没有发布环节。 |
| `plan` | 2 | 半覆盖。现有章节列表生成与 `blueprints` 重叠，多看一遍判断是否还有增量。 |
| `analysis` | 7 | 拆书。用途未定（喂给谁？），暂不做。 |

## 两条约定

- **书名与简介不是 NovelConfig 字段。** 书名落 `project_name`（走 `project:save`，不改目录），简介落
  `project_core.book_synopsis`（M12 加的列）。两者都不进 `AI_SOURCE_FIELDS`——那一组是写作时读进去的字段。
- **简介是替换，不是扩写。** 其他字段走 `preserveAuthorText`（作者原文保留、AI 补在后面），简介走替换：
  两段简介拼起来不是更长的简介。
