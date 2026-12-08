---
name: superagent-call
description: 投单调用本机 dsh-superagent（超智体，127.0.0.1:3082）：健康检查→收件箱投单→跟踪→取回产出。评估员 deepseek-flash×high，worker glm-5.3-flash×max，maxWorkers=1 排队，一工单一会话一工作区。
whenToUse: 用户说「投给超智体/superagent」「让超体干活」「外包一单」时；要把一件有明确完成标准的活交给独立 worker 会话执行并取回 git 产出时；排查 3082 面板/收件箱/outbox 问题时。
---

# superagent-call — 投单调用 ds 超智体（dsh-superagent）

把活投给本机 dsh-superagent 实例（DSH Super-agent 原型，127.0.0.1:3082，systemd unit `dsh-superagent-trial`，随用户自启＋崩溃自动拉起）并取回结果。评估模型 deepseek-flash×high（mode=auto 真裁决），worker glm-5.3-flash×max，maxWorkers=1 排队，一工单一会话一工作区。

## 1. 投单前健康检查（全绿再投）
```
systemctl --user is-active dsh-superagent-trial          # 要 active
curl -s --max-time 5 -o /dev/null -w '%{http_code}\n' \
  -H 'x-orchestrator-request: 1' http://127.0.0.1:3082/orchestrator/api/sources   # 要 200
```
- 一切 API 都必须带 `x-orchestrator-request: 1` 头（防 CSRF，缺了 403）。
- 服务挂了：`systemctl --user restart dsh-superagent-trial`（常驻 unit，重启后自动回来）；面板 token 每次启动会换：`journalctl --user -u dsh-superagent-trial --since '-3 min' --no-pager | grep -o 'token=[A-Za-z0-9._-]*' | tail -1`。

## 2. 投单（唯一合法入口＝local 收件箱）
```
echo '{"id":"<全局唯一id>","from":"alice","title":"<一句话标题>","text":"<需求正文>"}' \
  >> /home/s/.dsh/bot/workspace/.scratch/superagent-demo/inbox/inbox.jsonl
```
硬规则：
- `id` 全局唯一（如 `w-$(date +%m%d)-<短串>`）；重复 id 被跳过，不会重收。
- `from` 必须 `alice`（白名单唯一值），其他值判 not_a_member 不接。
- 一行一个 JSON；**坏行会毒丸**——阻塞其后所有工单，追加前确认引号闭合，写坏立即修那一行。
- `text` 必须自带全部上下文：目标＋完成标准＋明确禁区。worker 是隔离的独立会话，看不到你这边任何对话或文件；工作基座是 `workspaces/first` 的克隆。要换代码基座，找 Chief 同时改 local.repoPath 与 executor.prepare 两处（面板 Settings 或 PUT settings/executor + source:local）。
- 轮询周期 5s；来源侧白名单只认 from=alice。

## 3. 跟踪与取结果
- 回执：`tail -20 /home/s/.dsh/bot/workspace/.scratch/superagent-demo/inbox/outbox.md`（ack＋reply，HTML marker 幂等）。
- 工单与判定：`curl -s -H 'x-orchestrator-request: 1' http://127.0.0.1:3082/orchestrator/api/tickets`（或 decisions，判定理由带 reason.code）。
- 产出＝工单工作区里的 git 提交：`.superagent-state/work/<slug>-<工单id前12位>/`，用 `git -C <目录> log --stat` 查改动。**不会自动合回源工作区**——隔离是故意的，要合回须人工 review 后手动 cherry-pick。
- 收尾：每天 03:30 systemd timer（`dsh-superagent-archive.timer`）把完结工单打包到 `.superagent-state/archive/<工单名>.tar.zst` 后删工作目录；取回 `tar -xf <包> -C 目标目录`。跑着的单永不被归档。

## 4. 红线
- 不直接改 `.superagent-state/` 内任何文件与 sqlite；不绕过收件箱造工单。
- 返工＝开新单新 id，不在旧单上等；单条命令输出 ≤2K token（tail/head 截断）。
- 密钥/敏感信息不写进工单正文（worker 会话与面板均可见）。
