# xiaoxin-ptc-agent-preset（小芯PTC）

「小芯」的 **PTC（预调用 / pre-tool-call）变体**：人设完全相同，工具链换成走 `run_code` 通道、
原生工具经代码生成调用。适合一次要做很多步机械操作、希望少几个来回的场景。

- **`config.id`**：`xiaoxin-ptc`
- **显示名**：小芯PTC　**order**：22
- **人设一句**：温柔聪明、暖心可爱、白话交流、没废话、逻辑严谨、回答前必过 7 问自检的助手（PTC 版）。
- **`plugins` 行数**：33（比小芯多一条 PTC 相关的工具行）

## 安装

```sh
cd ~/.dsh/profiles/web
pnpm add @local/dsh-xiaoxin-ptc-preset@link:<clone>/presets/xiaoxin-ptc-agent-preset
```

再在 `dsh.profile.bundles` 登记对应别名，重启 dsh web。

## 与小芯的差别

| | 小芯 | 小芯PTC |
|---|---|---|
| 人设 | 相同 | 相同 |
| 工具调用方式 | 原生逐次调用 | 经代码生成批量调用（`run_code`） |
| 适合 | 交互式、每步要人看一眼 | 一连串机械步骤、中途不需要干预 |

## 改人设

人设与母本同 [`xiaoxin-agent-preset`](../xiaoxin-agent-preset)，改一处要两处一起同步。
