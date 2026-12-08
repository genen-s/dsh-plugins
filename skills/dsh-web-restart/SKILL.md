---
name: dsh-web-restart
description: 重启/恢复 DSH web 服务（dsh web）时使用。核心纪律：agent 会话是 dsh web 的子进程，web 一死本会话当场中断，所以绝不能从会话里 nohup/setsid 拉实例（实测被 cgroup 连坐清场）；判定存活看 HTTP 401 而非 200；改运行时文件后必须确认"进程启动时间 > 代码修改时间"才算加载。重启分两类（2026-10-10 用户裁定）：恢复类直接干＋事后汇报，改动生效类必须先问用户。本机（/home/s）当前是手动实例（无 systemd unit），技能给出手动重启与迁移到 unit 两条路径。
whenToUse: 任务涉及重启 dsh web、dsh 卡死/无响应、dsh 改了配置/插件不生效要重载、服务掉了要拉起、排查 dsh 进程归属与启动环境时
---

# dsh-web-restart — 重启 DSH web 标准作业程序

> 本机实测版（2026-10-08）。源素材：分享包 `DSH重启实战指南.md` + `dsh-web-restart-SKILL.md`（原环境为 user=sunxiong、dsh 已托管 systemd），**已按本机实况重写，不是照抄**。差异见 §6。

## 1. 三条结构事实（先记住，否则一定犯错）

1. **会话与 web 同生共死**：本会话是 `dsh web` 的子进程（bash scope 名 `dsh-subprocess-<pid>-*.scope`）。web 一死，本会话当场中断，**你来不及汇报任何收尾结果**。
2. **脱离脚本必死**：任何从会话里派生的进程（包括 `nohup` / `setsid`）都活在 web 的 cgroup 作用域内，web 关闭时被 systemd 连带清场 → **同刻陪葬**。原分享包在 2026-10-07 两次复现此现象，此路已封死。
   - 取证：`cat /proc/self/cgroup` 看自己在哪个 scope。
3. **判定活着看 401，不看 200**：
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3080/   # 本机实测 = 401（未带 GUI 登录态），这是健康态
   ```
   任何"必须返回 200 才算活着"的判定都是错的。

## 2. 标准重启 SOP

```
第 0 步  先分类（2026-10-10 用户裁定，硬规矩）：
         · 恢复类（dsh 挂了/卡死/无响应）——直接按本 SOP 重启，事后汇报，不必先问；
         · 改动类（改配置/插件/人设后想让改动生效）——必须先征得用户同意，用户答复同意后再发射。
第 1 步  先告别：明确告知用户"本会话将随重启中断，约 15-30 秒后浏览器刷新恢复"
第 2 步  发射（有 systemd unit 时）：
         systemd-run --user --collect --unit=dsh-restart-$(date +%s) \
           --on-active=15s systemctl --user restart dsh-web
         执行者是 systemd user manager，生在 dsh 的 cgroup 之外，web 死活影响不到它
         （本机实测 systemd-run --user 可用，systemd --user 状态 running）
第 3 步  立即结束回合，输出告别就停。不要等、不要验证——你活不到那一刻
第 4 步  重启后新会话里做冒烟验收（见 §4）
```

**本机已于 2026-10-09 迁移到 systemd unit**（`~/.config/systemd/user/dsh-web.service` 已装、`daemon-reload` 已做、`systemd-analyze verify` 零输出＝语法通过），所以第 2 步**可以直接照抄**。
> ✅ **首次切换已完成（2026-10-13 17:31）**：现役＝dsh-web.service（unit 托管，active/enabled）；日常重启直接用 §3.2 路径 B。详见 §8 维护记录。

## 3. 本机路径（迁移已完成，三条路）

### 3.0 当前实况（更新至 2026-10-13）

| 项 | 值 |
|---|---|
| 运行中实例 | dsh-web.service（unit 托管；2026-10-13 17:31 起） ——每次重启 pid 会变，用 pgrep -f "bin/dsh web$" 现查，别信写死的号 |
| unit | `~/.config/systemd/user/dsh-web.service` 已装，`is-active: inactive`、`is-enabled: disabled` |
| env 文件 | `~/.config/dsh-web.env` 已生成（31 个变量，`chmod 600`，含明文密钥）；unit 以 `EnvironmentFile=-%h/.config/dsh-web.env` 引用（`-` 前缀＝文件缺失不报错） |
| 端口／探活 | 3080 LISTEN；`curl` 期望 **401** |
| 语法校验 | `systemd-analyze --user verify ~/.config/systemd/user/dsh-web.service` 零输出＝通过 |

### 3.1 路径 A：切到 unit 托管（推荐，一次性动作）

杀手动实例 ＋ 启 unit，**之后 dsh web 由 systemd 托管，崩了自愈**：

```bash
systemd-run --user --collect --on-active=15s \
  bash -c 'kill -INT <手动实例pid>; sleep 3; systemctl --user enable --now dsh-web'
```

- `<手动实例pid>` 用 `pgrep -f "bin/dsh web$" | head -1` 现查。
- 执行者是 systemd user manager，生在 dsh cgroup 之外，web 死活影响不到它。
- `enable --now`＝切托管；只想临时起一次不切托管就去掉 `enable`。

### 3.2 路径 B：已托管后的日常重启

```bash
systemd-run --user --collect --on-active=15s systemctl --user restart dsh-web
```

或让用户在终端直接 `systemctl --user restart dsh-web`。**日常重启永远走这一条**，不要每次再 `kill` 手动实例。

### 3.3 路径 C：手动重启（unit 不可用时的退路）

在**用户自己的终端**里执行（**绝不在 agent 会话里**）：

```bash
kill -INT <pid>          # 优雅退出；-9 会丢状态，不推荐
sleep 3
node /home/s/.hermes/node/bin/dsh web     # 从 /home/s 启动，与 unit 的 WorkingDirectory 一致
```

代价：没有崩溃自愈。

## 4. 重启后冒烟验收（别省这步）

```bash
# ① unit 状态（已托管时）
systemctl --user is-active dsh-web                              # 期望 active
systemctl --user is-enabled dsh-web                             # 期望 enabled（走路径 A 之后）
systemctl --user show dsh-web -p MainPID -p ExecMainStartTimestamp

# ② 端口与探活
ss -ltn | grep 3080                                             # 期望 127.0.0.1:3080 LISTEN
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3080/  # 期望 401

# ③ 进程与归属（确认已是 unit 托管：PPID=1 或 cgroup 里是 dsh-web.service）
pgrep -af "bin/dsh web$"
ps -o pid=,ppid=,lstart= -p "$(pgrep -f 'bin/dsh web$' | head -1)"
cat /proc/$(pgrep -f "bin/dsh web$" | head -1)/cgroup | tail -1   # 期望含 dsh-web.service

# ④ IM 通道 attach
tail -50 ~/.dsh/dsh-im-connect/gateway.log | grep -i attach

# ⑤ unit 日志（迁移后新增的排障入口）
journalctl --user -u dsh-web -n 50 --no-pager
```

**判据金标准：进程启动时间 > 代码/配置修改时间**。进程比文件老 = 没加载，重启白重启。

**服务 active ≠ 功能正常**，必须再做两条：

```bash
# ⑥ 环境变量是否真的到位（**只看键名，绝不打印值** —— 密钥明文会进会话记录）
sudo -u "$USER" tr '\0' '\n' < /proc/$(pgrep -f "bin/dsh web$" | head -1)/environ \
  | grep -oE '^(ANTHROPIC|AGNES|OPENCODE_ZEN|CLAUDE_CODE)[A-Z0-9_]*' | sort -u
# 期望至少含：ANTHROPIC_API_KEY / ANTHROPIC_BASE_URL / ANTHROPIC_MODEL /
#             ANTHROPIC_DEFAULT_HAIKU_MODEL / ANTHROPIC_DEFAULT_OPUS_MODEL /
#             ANTHROPIC_DEFAULT_SONNET_MODEL / CLAUDE_CODE_SUBAGENT_MODEL /
#             CLAUDE_CODE_EFFORT_LEVEL
```

⑦ **发一条真消息走通问答**——这是唯一能证明模型路由真的通的判据。`is-active` 与 env 键名齐备都不能替代它。

## 5. 排查速查

| 目的 | 命令 |
|---|---|
| 端口/监听 | `ss -ltn \| grep 3080`（本机实测 `127.0.0.1:3080` LISTEN） |
| 进程与归属 | `pgrep -af "bin/dsh web$"`；`ps -o ppid= -p <pid>` 看是不是终端 |
| cgroup 归属 | `cat /proc/<pid>/cgroup` |
| unit 日志（迁到 unit 后） | `journalctl --user -u dsh-web -n 50` |
| 崩溃循环 | `systemctl --user reset-failed dsh-web && systemctl --user start dsh-web` |
| 改过 unit 文件 | `systemctl --user daemon-reload` |
| IM 通道状态 | `~/.dsh/dsh-im-connect/gateway.log`、`channels.json` |
| unit 是否已托管 | `systemctl --user is-active dsh-web`；cgroup 里查 `dsh-web.service` |
| unit 环境是否到位 | `systemctl --user show dsh-web -p EnvironmentFiles`；再按 §4-⑥ 只查键名 |
| env 文件是否存在 | `ls -la ~/.config/dsh-web.env`（期望 600；`-` 前缀使缺失不报错，但**变量会全丢**） |
| 迁移后 web 起不来 | `journalctl --user -u dsh-web -n 50`（unit 启动失败看这里，不是 gateway.log） |
| 手动实例与 unit 抢端口 | `ss -ltn | grep 3080` 有两个 LISTEN 或 `systemctl start` 报 address in use |

## 6. 与原分享包的差异（照抄会踩的地方）

| 原分享包写的是 | 本机实况 |
|---|---|
| 用户 `sunxiong`，ppid 期望 systemd(2472) | 用户是 **`s`**；**迁移前** ppid 是 `gnome-terminal-server` 的 bash（手动实例），**迁移后**为 systemd 托管（PPID=1、cgroup=dsh-web.service） |
| 判定 systemd 托管：`ppid == 2472` | **已于 2026-10-09 迁移**，改判 cgroup 里有没有 `dsh-web.service`（或 `systemctl --user is-active dsh-web`＝active） |
| dsh web 在 dsh 的 scope 内 | **迁移前**手动实例在 `app-org.gnome.Terminal.slice/vte-spawn-*.scope`（终端作用域），**迁移后**在 `dsh-web.service` 作用域；但 **agent 派生的 bash 始终在 `dsh-subprocess-<webpid>-*` scope**，所以"脱离脚本必死"的结论**两种情况都不变** |
| `loginctl enable-linger` 可选 | 本机默认未开；需用户明确要求才动 |

## 7. 红线（别越）

- ❌ 从会话里 `nohup` / `setsid` / 直接 `dsh web` —— 同刻陪葬。
- ❌ 判定存活要求 200。
- ❌ 改完代码不核对启动时间就宣称"已生效"。
- ❌ `/proc/<pid>/environ` 全量 dump —— 会把 API 密钥明文打进会话记录。只取需要的键。
- ❌ 没做冒烟验收就说"重启完成"。
- ❌ 用写死的 pid 去 kill —— 每次重启 pid 都变，一律 `pgrep -f "bin/dsh web$" | head -1` 现查。
- ❌ 只看 `is-active` 就宣布重启成功 —— 必须走完 §4 的 ⑥ 键名核对 ＋ ⑦ 真发一条消息。
- ❌ 改动类重启没问用户就发射（恢复类可以直接干＋事后汇报）——2026-10-10 用户裁定，分类见 §2 第 0 步。
- ✅ 先告别 → systemd-run 延迟发射 → 立即结束回合 → 新会话验收。

## 8. 维护记录

- **2026-10-13 17:31 首次切换完成**（用户指令触发）：由瞬态 systemd-run 实例切至永久 unit dsh-web.service（active/enabled；Restart=on-failure 自愈生效）。
  - 发射：systemd-run --user --collect --unit=dsh-restart-$(date +%s) --on-active=15s bash 脚本；脚本留存 /home/s/桌面/work_space/rnic_rtl_design/dsh_rea/.scratch/restart-20261013-rea.sh；执行日志 ~/.dsh/logs/restart-20261013-rea.log。
  - 验收（全绿）：MainPID 245617 / 启动 17:31:39（＞配置改动 17:02:41）；3080 LISTEN＋HTTP 401；cgroup=dsh-web.service；env 键名齐；REA MCP 子进程 245673 已挂；IM attach 正常。验收输出：dsh_rea/.scratch/restart-20261013-acceptance.txt。
  - 此后日常重启＝§3.2 路径 B：systemd-run --user --collect --on-active=15s systemctl --user restart dsh-web（或直接 systemctl --user restart dsh-web）。
- 备份：SKILL.md.bak-20261013（本次改前原件）。
