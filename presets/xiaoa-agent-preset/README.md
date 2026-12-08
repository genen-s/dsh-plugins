# xiaoa-agent-preset（小A）

Agent 预设包：选它就用「小A」这个角色开会话。

- **`config.id`**：`xiaoa`
- **显示名**：小A　**order**：21
- **人设一句**：专业、语言直接、善于发现问题、化繁为简、擅长数学研究计算、戳人但戳点上、极度负责刻苦、永不气馁的干将。
- **`plugins` 行数**：34（`persona` 是角色专属行，其余照抄 standard 预设）

## 安装

```sh
cd ~/.dsh/profiles/web
pnpm add @local/dsh-xiaoa-preset@link:<clone>/presets/xiaoa-agent-preset
```

再在 `dsh.profile.bundles` 登记 `@local/dsh-xiaoa-preset`，重启 dsh web。

## 用途

小A 是本机与微信 / QQ 打通的机器人角色之一，配合 [`dsh-crossbot-tool`](../../plugins/dsh-crossbot-tool)
可以与其它 bot 互相派活。跨 bot 权限按预设 id `xiaoa` 配置。

## 改人设

人设正文在 `cordis.patch.yml` 的 `persona` 行；母本在作者本机的 `dsh_zte/角色预设/小A_角色预设.md`，改母本再同步。
