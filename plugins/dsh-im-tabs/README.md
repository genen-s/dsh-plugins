# @local/dsh-im-tabs

在 DSH Web 的**会话输入框下侧**（slot `conversation.composer.dock`）渲染一排按序排列的切换标签：

```
[普通会话] [微信账号 1] [小芯] [小A] [小芯PTC]
```

- 点 IM 标签 → 打开该通道**最近一条会话**（多聊天时取 `updatedAt` 最新者）。
- 点「普通会话」→ 回到最近一次停留的普通会话；首次进入时回退到会话列表里最新的非 IM 会话。
- 当前会话属于哪个通道，对应标签高亮；当前是普通会话则「普通会话」高亮。

## 数据来源（只读）

Host 半读取已装连接器 `@michengai/dsh-im-connect` 的状态目录（默认 `~/.dsh/dsh-im-connect/`）：

| 文件 | 用途 |
|---|---|
| `channels.json` | 通道清单、显示名、平台、启用状态、账号顺序 |
| `sessions.json` | 聊天→会话映射（`history:` 前缀为历史记录，仅作回退与归属判定） |

Host 只**读**这两个文件，从不回写；连接器自身仍是唯一写入方。

可用环境变量 `DSH_IM_TABS_STATE_DIR` 覆盖状态目录，`DSH_HOME` 影响默认基准目录。

## 结构

| 文件 | 作用 |
|---|---|
| `index.js` | Host 半：注册 `GET /api/dsh-im-tabs/snapshot`（精确路径，仅 GET/HEAD，短缓存 1.5 s） |
| `client.js` | Client 半：`window.__ModuleLoader__` 工厂，向 `conversation.composer.dock` 注册 `id: im-tabs` |
| `cordis.patch.yml` | 把插件行插入 profile |
| `locale/zh.json`、`locale/en.json` | 插件管理器的显示名与描述 |
| `icon.svg` | 原创图标 |

跳转走客户端服务 `uiWorkspace.openSession(sessionId)`；普通会话候选取自 `sessions.list` 快照（`SessionListState.ids`），排除 `im:`（旧式）与 `dsh-im-session-`（新式）前缀。

## 安装 / 卸载

```bash
# 安装（绝对路径）
plugin_manager(action: "install_bundle", target: "/home/s/桌面/work_space/rnic_rtl_design/dsh_coder/dsh-im-tabs")
# 卸载
plugin_manager(action: "remove_bundle", target: "@local/dsh-im-tabs")
```

排障：`GET http://127.0.0.1:3080/api/dsh-im-tabs/snapshot` 应返回 JSON（4 个通道及最新会话）；返回 401/404 说明 Host 半未生效。
