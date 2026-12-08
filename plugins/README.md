# 插件（plugins）

`~/.dsh/profiles/web` 里挂载的自定义插件。每个都是标准 dsh bundle，目录结构一致：

```
<插件名>/
  package.json        # 含 dsh.bundle.patch 指向本地 cordis.patch.yml；有浏览器半边的还有 dsh.client
  cordis.patch.yml    # 一行 insert，把插件挂进 dsh 的加载树（id 必须全局唯一）
  index.js            # 宿主半边：注册工具 / 服务 / webServer 路由
  client.js           # 浏览器半边（可选）：注入到某个 UI slot
  locale/{zh,en}.json # 界面文案（可选）
  icon.svg            # 插件图标（可选）
```

`id` 在 `cordis.patch.yml` 里必须全局唯一；同一插件若用两个包名各登记一次，dsh 核心会以
`duplicate loader entry id: <id>` 拒绝启动。

## 清单

| 插件 | 包名 | id | 构成 | 干什么 |
|---|---|---|---|---|
| [`day-workbench`](./day-workbench) | `@local/day-workbench` | `day-workbench` | 宿主 + 浏览器半边 + `tools/export_plan.py` + `docs/DETAIL.md` | 今日工作台：把一天工作组织成「任务→执行点」两级结构并全程跟踪，面板实时更新 |
| [`dsh-crossbot-tool`](./dsh-crossbot-tool) | `@local/dsh-crossbot-tool` | `crossbot-tool` | 宿主半边 + `selftest.mjs` | 跨 bot 工具：`crossbot_channels` / `crossbot_send` / `crossbot_read` |
| [`dsh-im-tabs`](./dsh-im-tabs) | `@local/dsh-im-tabs` | `dsh-im-tabs` | 宿主 + 浏览器半边 | IM 通道切换条，渲染在会话输入框下侧（slot `conversation.composer.dock`） |
| [`agent-monitor`](./agent-monitor) | `dsh-plugin-agent-monitor` | `agent-monitor` | 宿主 + 浏览器半边 + 快照测试 | 悬浮监控卡：在跑的会话及其子代理的名字、任务、模型、推理深度、状态 |
| [`quick-notes`](./quick-notes) | `dsh-plugin-quick-notes` | `quick-notes` | 宿主 + 浏览器半边 | 速记悬浮面板：时间戳条目、时钟、定时提醒、按日/周/月/年分组 |

`day-workbench` 和 `dsh-im-tabs` 依赖 `@deepseek-ai/dsh-client-ui-conversation` 的 slot；
`dsh-crossbot-tool` 只给宿主侧注册工具，没有界面。

## 安装

本地包 `link:` 方式（路径改成你的 clone 位置）：

```sh
cd ~/.dsh/profiles/web
pnpm add @local/day-workbench@link:/path/to/dsh-plugins/plugins/day-workbench
pnpm add @local/dsh-crossbot-tool@link:/path/to/dsh-plugins/plugins/dsh-crossbot-tool
pnpm add @local/dsh-im-tabs@link:/path/to/dsh-plugins/plugins/dsh-im-tabs
pnpm add @local/agent-monitor@link:/path/to/dsh-plugins/plugins/agent-monitor
pnpm add @local/quick-notes@link:/path/to/dsh-plugins/plugins/quick-notes
```

然后在 `~/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles` 数组里加上对应别名（一次性，重复加会撞 id）。
改完 bundles 需要重启 dsh web 生效。

> **不要同时** 用 `link:` 别名和 `node_modules/` 软链 + 包名两种方式挂同一个插件。两个名字指向同一份代码，
> dsh 0.1.5 起会拒绝重复的 loader 条目。

## 维护

- 改插件：直接改本目录，`link:` 安装的 profile 立刻用到新代码；浏览器半边需要重新构建才会更新。
- 只在 `lib/` 里有构建产物的插件（`agent-monitor`、`quick-notes`）目前不含源码，改行为要直接改 `lib/`。
- 加新插件：照上面结构建目录，`id` 取一个仓库内不重复的值，再在仓库根 README 的表格里补一行。
