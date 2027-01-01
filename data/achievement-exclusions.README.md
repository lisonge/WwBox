# 成就排除配置

网页和桌面端共用 [src/data/achievement-exclusions.json](../src/data/achievement-exclusions.json)。规则应用于公开图鉴和已有账号的展示模型。修改后重新构建相应前端即可，不需要重新采集。

## 规则字段

顶层 `version` 为 `1`，`rules` 为规则数组。[规则读取器](../src/core/catalog/exclusions.ts)会校验字段、条件和 ID 唯一性。

| 字段          | 含义                                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | 被排除的成就 ID，必须是唯一的正整数                                                                                                                 |
| `reason`      | 原因代码。`deprecated` 表示废弃，`duplicate` 表示重复配置，`missingTrigger` 表示缺少触发逻辑，`unavailableWithoutProgress` 表示客户端未显示且无进度 |
| `condition`   | 决定规则何时生效的条件                                                                                                                              |
| `duplicateOf` | 可选的正整数，供图鉴统计关联重复条目对应的成就。排除时机仍由 `condition` 决定                                                                       |

## 条件与示例

- `always` 无条件排除。
- `titleEquals` 还需要 `language` 和 `title`。指定语言的标题完全一致时排除，标题变化后自动恢复。
- `missingProgress` 要求状态为 `unknown`，当前和最大进度均为 `null`，没有已领奖励或正数完成时间，且账号不可见。有任意有效进度、完成或可见证据时恢复。

以下为现有规则的节选。当成就 `201541` 的简体中文标题为“行于未明”时隐藏该条目，并在统计中关联 `200141`。

```json
{
  "id": 201541,
  "reason": "duplicate",
  "duplicateOf": 200141,
  "condition": "titleEquals",
  "language": "zh-Hans",
  "title": "行于未明"
}
```

原因文案来自 `ui.catalogStats.exclusionReasons`。排除会影响展示列表、分类引用和列表奖励统计，保留游戏提供的账号完成数、成就点数、原始图鉴和进度快照。相关测试见 [data.test.ts](../src/features/achievements/lib/data.test.ts)。
