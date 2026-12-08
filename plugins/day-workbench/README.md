# day-workbench（今日工作台）

把一天的工作组织成「任务 → 执行点」两级结构，全程跟踪并实时反映到 Web 面板上。
跨会话、跨工作区共享：多个会话可以并行推进不同任务，当天没做完的次日自动接进新一天的计划。

## 构成

| 文件 | 作用 |
|---|---|
| `index.js` | 宿主半边：注册 `day_workbench` 工具（23 个动作：`start` / `set_goal` / `add_task` / `add_point` / `status` / `log` / `ask` / `review` / `summarize` 等）与 `day_workbench_store` 存储服务 |
| `client.js` | 浏览器半边：面板 UI，挂在 `conversation.composer.dock` slot |
| `cordis.patch.yml` | 插入行，`id: day-workbench`，包名 `@local/day-workbench` |
| `tools/export_plan.py` | 把某天的计划导出成文件 |
| `docs/DETAIL.md` | 功能细节说明 |
| `locale/{zh,en}.json` | 界面文案 |

## 一天的结构

- **主线（track）**：多主线并行时给任务分组。
- **任务**：标题、为什么做（why）、描述（做什么/背景/做到什么程度）、状态（todo/doing/review/done/blocked/dropped）、优先级、预估。
- **执行点**：任务下的可执行步骤，每点写「做什么（text）／达成什么（achieves）／做到什么算完成（doneWhen）／可行性（feasibility）」。
- **协作记录**：节点式批注（可多级追问），带 `owner` 区分「自己看」与「交给 agent 处理」。
- **总结**：收工写入跨天存储，次日 `start` 时带出。

## 安装

见仓库根 README 的「插件」一节。要点：`pnpm add @local/day-workbench@link:<clone>/plugins/day-workbench`，
在 `dsh.profile.bundles` 登记 `@local/day-workbench`，重启 dsh web。

## 依赖

- 宿主侧：无第三方依赖，用 dsh 的 storage 服务落盘。
- 浏览器侧：依赖 `@deepseek-ai/dsh-client-ui-conversation` 提供的 `conversation.composer.dock` slot。

## 状态

本机在用版本 1.0.0。数据落在 dsh 的 storages 里，升级本插件不影响已有计划数据。
