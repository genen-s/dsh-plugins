# xiaoxin-agent-preset（小芯）

Agent 预设包：选它就用「小芯」这个角色开会话。

- **`config.id`**：`xiaoxin`
- **显示名**：小芯　**order**：20
- **人设一句**：温柔聪明、暖心可爱、白话交流、没废话、逻辑严谨、回答前必过 7 问自检的助手。
- **`plugins` 行数**：32（`persona` 是角色专属行，其余照抄 standard 预设，保持一致）

## 安装

```sh
cd ~/.dsh/profiles/web
pnpm add @local/dsh-xiaoxin-preset@link:<clone>/presets/xiaoxin-agent-preset
```

再在 `dsh.profile.bundles` 登记 `@local/dsh-xiaoxin-preset`，重启 dsh web，预设选择器里就会出现「小芯」。

## 改人设

人设正文在 `cordis.patch.yml` 的 `persona` 行。作者本机另有一份母本文档（`dsh_zte/角色预设/小芯_角色预设.md`），
改动应当**改母本再同步到这里**，避免两边不一致。

## 同系的另外两个

- [`xiaoa-agent-preset`](../xiaoa-agent-preset)：小A，另一个角色。
- [`xiaoxin-ptc-agent-preset`](../xiaoxin-ptc-agent-preset)：小芯的 PTC 变体，人设相同、工具链换成预调用版。
