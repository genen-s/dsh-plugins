# Agent 预设（presets）

每个目录是一个预设包，内容是**一行** `@deepseek-ai/dsh-agent-preset` 插入配置：装好后出现在 Web 端的预设选择器里，
选中即按这份 `plugins` 清单组装会话（persona、工具集、压缩策略、计划模式等）。

```
<预设目录>/
  package.json        # 含 dsh.bundle.patch
  cordis.patch.yml    # - insert: [ { id: preset-xxx, name: '@deepseek-ai/dsh-agent-preset', config: {...} } ]
  agent.cordis.yml    # 仅 expert-mode：预设内部再引用一份 agent 配置
```

`config` 里几个关键字段：

| 字段 | 含义 |
|---|---|
| `id` | 预设标识，必须全局唯一 |
| `name` / `description` | 选择器里显示的名字与说明 |
| `order` | 在选择器里的排序，数字小的靠前 |
| `plugins` | 这个预设要装哪些插件行；persona 是本角色专属，其余照抄 standard 预设保持一致 |

## 清单

| 预设目录 | `config.id` | 显示名 | `order` | `plugins` 行数 | 说明 |
|---|---|---|---|---|---|
| [`xiaoxin-agent-preset`](./xiaoxin-agent-preset) | `xiaoxin` | 小芯 | 20 | 32 | 温柔聪明、暖心可爱、白话交流、回答前必过 7 问自检 |
| [`xiaoa-agent-preset`](./xiaoa-agent-preset) | `xiaoa` | 小A | 21 | 34 | 专业直接、善于发现问题、擅长数学研究计算、极度负责 |
| [`xiaoxin-ptc-agent-preset`](./xiaoxin-ptc-agent-preset) | `xiaoxin-ptc` | 小芯PTC | 22 | 33 | 小芯的工具预调用（PTC）变体：人设同小芯，工具链换成预调用版 |
| [`dsh-expert-mode-preset`](./dsh-expert-mode-preset) | `expert-mode` | 专家模式 v0.9.2 | 5 | 47 | 协调者 + 17 个专家子代理的移植版（源：[Asher-2000/dsh-expert-mode](https://github.com/Asher-2000/dsh-expert-mode) v0.9.2），已按 DSH 0.2 的 schema 改过 |

三个角色预设的 `plugins` 列表与 standard 预设逐条对齐，只把 `persona` 换成各角色专属那一行——这样上游新增插件行时，
同步只需重抄一遍清单，人设改动则只动 `persona`。

## 安装

```sh
cd ~/.dsh/profiles/web
pnpm add @local/dsh-xiaoxin-preset@link:/path/to/dsh-plugins/presets/xiaoxin-agent-preset
pnpm add @local/dsh-xiaoa-preset@link:/path/to/dsh-plugins/presets/xiaoa-agent-preset
pnpm add @local/dsh-xiaoxin-ptc-preset@link:/path/to/dsh-plugins/presets/xiaoxin-ptc-agent-preset
pnpm add @local/dsh-expert-mode-preset@link:/path/to/dsh-plugins/presets/dsh-expert-mode-preset
```

再到 `~/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles` 登记 `@local/dsh-*-preset` 别名，重启 dsh web 生效。
预设依赖的 `@deepseek-ai/dsh-agent-preset` 由 dsh 本体提供，不必单独装。

## 维护

- **改人设改母本再同步**：角色人设的源文件在作者本机的 `dsh_zte/角色预设/` 下，这里放的是同步后的可执行版本。
  改完记得两边一致，别只改一处。
- **改 `plugins` 清单要先对齐 standard**：清单是照抄 standard 预设得来的，上游加行时跟着抄，不要自己加减。
- `dsh-expert-mode-preset` 的 `agent.cordis.yml` 里方法论文档路径指向安装后的包目录，换机器要检查一遍。
