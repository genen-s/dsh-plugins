# 技能（skills）

`~/.dsh/skills/` 的自定义技能备份。每个目录是一个技能，入口固定为 `SKILL.md`，前置元数据三段式：

```yaml
---
name: <技能名，与目录名一致>
description: <一句话说明它是什么、解决什么问题>
whenToUse: <什么情况下该加载它——写触发条件，不写"推荐使用">
---
```

`description` 和 `whenToUse` 决定技能何时被选中，写得含糊就等于不会被用到。

## 清单

| 技能 | 文件构成 | 干什么 |
|---|---|---|
| [`crossbot-ops`](./crossbot-ops) | `SKILL.md` + `scripts/crossbot_logtools.py` + `templates/任务书与回执模板.md` | 跨 bot 互派活标准作业：任务书落盘→短确认→回执→核收打标闭环，含会话日志取证与已知坑 |
| [`day-workbench-record`](./day-workbench-record) | `SKILL.md` | 今日工作台的记录规范：任务/执行点/协作记录怎么写才算合格，含正反例与发前自检清单 |
| [`desktop-ydotool`](./desktop-ydotool) | `SKILL.md` | Linux 桌面 GUI 自动化闭环：截图→看图定位→注入鼠标键盘→截图复核，含输入法坑与应用落盘方式 |
| [`diagram`](./diagram) | `SKILL.md` + `scripts/`（`figwidth.py`、`render.sh`、`gen3/`）+ `templates/` | 画图统一入口：按用途选工具、渲染 PNG、按印刷字号判可读性、把图正确嵌进 md/PDF |
| [`drawio-arch`](./drawio-arch) | `SKILL.md` + `lib.py` | 用 draw.io 画硬件/RTL 架构框图与模块层级图，含配色字号连线规范与导出避坑 |
| [`dsh-web-restart`](./dsh-web-restart) | `SKILL.md` + `dsh-web.service` | 重启/恢复 dsh web：会话是 web 子进程，改运行时文件后必须确认启动时间晚于修改时间 |
| [`eda-server-vcs`](./eda-server-vcs) | `SKILL.md` | 远程 EDA 服务器访问与 VCS 仿真三步法，含编译铁律与 UVM case 双注册 |
| [`gitee-workflow`](./gitee-workflow) | `SKILL.md` | 码云登录与连接：公钥登记、连通自检、提交身份、克隆推送与认证排查 |
| [`multiagent-efficiency`](./multiagent-efficiency) | `SKILL.md` + `scripts/`（6 个）+ `templates/` | 多智能体作业 playbook：契约六件套、质量门、审计对账、修复链折叠与发件闸门 |
| [`opencode-pdf`](./opencode-pdf) | `SKILL.md` + `md2pdf.mjs` + `add_outline.py` + `palettes.json` | Markdown 转 opencode 皮肤配色的 PDF，带目录页码、矢量图、宽图横排 |
| [`qq-file-send`](./qq-file-send) | `SKILL.md` + `scripts/qq_send_file.py` | 把本地文件当文件卡片发到 QQ，含官方接口五个必需字段与错误码表 |
| [`restate-gate`](./restate-gate) | `SKILL.md` + `gate_audit.py` | 复述门审计：查「写盘前有没有先复述并等确认」，出违规清单与比例 |
| [`superagent-call`](./superagent-call) | `SKILL.md` | 投单调用本机 dsh-superagent：健康检查→投单→跟踪→取回产出 |
| [`survey-doc`](./survey-doc) | `SKILL.md` + `scripts/`（3 个）+ `templates/section-block.md` | 综述/导论类长文档写法：论证编排、章节顺序、图注引用规则与三个校验脚本 |
| [`tencent-exmail`](./tencent-exmail) | `SKILL.md` + `README.md` + `exmail.py` | 腾讯企业邮收发信：IMAP 收件/检索/读取与 SMTP 发信 |
| [`understand-then-act`](./understand-then-act) | `SKILL.md` | 两道门纪律：先复述理解、再诊断根因、然后才动手，含反例实录 |

## 使用

把目录整体复制到技能根（本项目为 `~/.dsh/skills/`）：

```sh
cp -r skills/* ~/.dsh/skills/
```

目录变更会被监听，不必重启 dsh。要放到别处，用 `@deepseek-ai/dsh-skill-filesystem` 的 `customSkillDirs` 追加搜索根。

## 收录约定

- **一份技能一个目录**，目录名 = `name` 字段。
- **脚本放 `scripts/`，模板放 `templates/`**，别摊在根目录。
- **凭据只写键名**：脚本从 `~/.dsh/.credentials.yaml` 或环境变量取值，仓库里不出现值。
- **本机绝对路径是允许的**：这些是自用操作手册，写死 `/home/s/...` 比抽象成变量更好用；换机器时按实际路径改。
- 备份件（`*.bak-*`）、`__pycache__` 不入库（见仓库根 `.gitignore`）。
