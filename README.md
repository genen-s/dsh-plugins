# dsh-plugins

本机 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）的自定义扩展集中仓：
**技能（skills）**、**插件（plugins）**、**Agent 预设（presets）** 三块，全部为本机自用、经过实际使用的版本。

- 装法见 [安装](#安装)；每类的收录规则见对应目录的 `README.md`（[`skills/README.md`](./skills/README.md)、[`plugins/README.md`](./plugins/README.md)、[`presets/README.md`](./presets/README.md)）。
- 仓库**不含**任何密钥、令牌、私钥或账号凭据。技能里引用的凭据一律只留键名，值放在本机 `~/.dsh/.credentials.yaml`。
- 备份件（`*.bak-*`）、缓存（`__pycache__`）、依赖目录（`node_modules`）由 `.gitignore` 排除，不入库。

---

## 目录结构

```
dsh-plugins/
├── skills/          # ~/.dsh/skills 下的自定义技能，一个目录一个技能
├── plugins/         # web profile 里挂载的自定义插件（标准 dsh bundle）
├── presets/         # Agent 预设包（@deepseek-ai/dsh-agent-preset 行）
└── README.md
```

## 技能（skills）

16 个，均有 `SKILL.md` 且带 `name` / `description` / `whenToUse` 三段式前置元数据。按用途分四类：

**出图与文档**

| 技能 | 干什么 |
|---|---|
| [`diagram`](./skills/diagram) | 画图统一入口：按用途选工具（Graphviz 画流程/数据流/时序、draw.io 画硬件框图、gen3 画可反复重排的同源框图、archify 画网页可交互图），渲染 PNG，按印刷字号判断可读性，最后把图嵌进 md/PDF |
| [`drawio-arch`](./skills/drawio-arch) | 用 draw.io 画硬件/RTL 架构框图与模块层级图：例化模块画方框、非模块逻辑用纯文本、父子关系用嵌套框，含配色字号连线规范与导出避坑 |
| [`opencode-pdf`](./skills/opencode-pdf) | Markdown 转 DSH opencode 皮肤配色的 PDF：白底/深色两档、目录页码、mermaid 转矢量图、宽图自动横排、表格按列数自适应 |
| [`survey-doc`](./skills/survey-doc) | 综述/导论类长文档的写法：材料怎么变成论证、章节顺序为什么这样排、图注与引用编号规则，附三个可复跑的校验脚本 |

**多智能体与作业纪律**

| 技能 | 干什么 |
|---|---|
| [`multiagent-efficiency`](./skills/multiagent-efficiency) | AgentTeams／子代理派活 playbook：十条规范、质量门、坑清单、审计对账机、检索台阶、修复链折叠与发件闸门；配套脚本在 `scripts/` |
| [`understand-then-act`](./skills/understand-then-act) | 两道门纪律：先复述理解、再诊断根因、然后才动手；含复现门禁与止损线 |
| [`restate-gate`](./skills/restate-gate) | 复述门审计：读会话日志逐条查「写盘前有没有先复述并等确认」，输出违规清单与比例 |
| [`day-workbench-record`](./skills/day-workbench-record) | 今日工作台的记录规范：任务、执行点、协作记录怎么写才算合格，含正反例与自检清单 |

**本机环境与运维**

| 技能 | 干什么 |
|---|---|
| [`dsh-web-restart`](./skills/dsh-web-restart) | 重启/恢复 dsh web：会话是 web 的子进程，web 一死会话即断，所以不能从会话里拉实例；含手动与 systemd unit 两条路径 |
| [`superagent-call`](./skills/superagent-call) | 投单调用本机 dsh-superagent：健康检查→收件箱投单→跟踪→取回产出 |
| [`eda-server-vcs`](./skills/eda-server-vcs) | 远程 EDA 服务器访问与 VCS 仿真三步法：同步→编译仿真→取回；含编译铁律与 UVM case 双注册 |
| [`desktop-ydotool`](./skills/desktop-ydotool) | Linux 桌面 GUI 自动化闭环：截图→看图定位→注入鼠标键盘→截图复核；含输入法坑与安全协议 |
| [`gitee-workflow`](./skills/gitee-workflow) | 码云登录与连接：SSH 公钥登记、连通自检、提交身份、克隆推送，以及 publickey 报错排查 |

**通信与邮件**

| 技能 | 干什么 |
|---|---|
| [`crossbot-ops`](./skills/crossbot-ops) | 跨 bot 互派活标准作业：任务书落盘→短确认→回执→核收打标，含物理会话日志取证脚本与已知坑 |
| [`qq-file-send`](./skills/qq-file-send) | 把本地文件当文件卡片发到 QQ：官方接口 upload_prepare→分片 PUT→part_finish→files→messages，含错误码表 |
| [`tencent-exmail`](./skills/tencent-exmail) | 腾讯企业邮收发信：`exmail.py` 做 IMAP 收件/检索/读取与 SMTP 发信（probe/status/list/read/send/mark） |

## 插件（plugins）

5 个，均为标准 dsh bundle：`package.json`（含 `dsh.bundle` / `dsh.client` 元数据）+ 一份 `cordis.patch.yml` 插入行 + 宿主半边（`index.js`）+ 浏览器半边（`client.js`）。

| 插件 | 干什么 |
|---|---|
| [`day-workbench`](./plugins/day-workbench) | 今日工作台：把一天工作组织成「任务→执行点」两级结构并全程跟踪，面板实时更新，跨会话跨工作区共享 |
| [`dsh-crossbot-tool`](./plugins/dsh-crossbot-tool) | 跨 bot 工具：`crossbot_channels` / `crossbot_send` / `crossbot_read`，给本机其它 IM bot 派活并核收 |
| [`dsh-im-tabs`](./plugins/dsh-im-tabs) | IM 通道切换条：在会话输入框下侧按序排列普通会话与各 IM 通道，点击切换 |
| [`agent-monitor`](./plugins/agent-monitor) | 悬浮监控卡：正在跑的会话及其子代理（名字、任务、模型、推理深度、状态），2 秒刷新 |
| [`quick-notes`](./plugins/quick-notes) | 速记悬浮面板：带时间戳的条目、时钟、定时提醒，按日/周/月/年分组 |

## Agent 预设（presets）

4 个，每个是一行 `@deepseek-ai/dsh-agent-preset` 插入配置，装好后出现在 Web 端的预设选择器里。

| 预设 | 干什么 |
|---|---|
| [`xiaoxin-agent-preset`](./presets/xiaoxin-agent-preset) | 机器人「小芯」：温柔聪明、白话交流、回答前过自检 |
| [`xiaoa-agent-preset`](./presets/xiaoa-agent-preset) | 机器人「小A」：专业直接、擅长数学研究与推理 |
| [`xiaoxin-ptc-agent-preset`](./presets/xiaoxin-ptc-agent-preset) | 「小芯」的工具预调用变体：人设同小芯，工具链换成 PTC 版 |
| [`dsh-expert-mode-preset`](./presets/dsh-expert-mode-preset) | 专家模式 v0.9.2 的 DSH 移植版：协调者 + 17 个专家子代理 |

## 安装

### 技能

技能是纯文件，复制到 dsh 的技能根目录即可（本项目路径下技能根为 `~/.dsh/skills/`，一个技能一个目录）：

```sh
git clone https://github.com/genen-s/dsh-plugins.git
cp -r dsh-plugins/skills/* ~/.dsh/skills/
```

技能目录变更会被 dsh 监听，无需重启；`SKILL.md` 前置元数据的 `name` / `description` / `whenToUse` 决定它何时被选中。
若要放进别的根，可用 `@deepseek-ai/dsh-skill-filesystem` 的 `customSkillDirs` 追加搜索路径。

### 插件

本机用的是本地包 `link:` 安装（路径按你的 clone 位置调整）：

```sh
cd ~/.dsh/profiles/web
pnpm add @local/day-workbench@link:/path/to/dsh-plugins/plugins/day-workbench
pnpm add @local/dsh-crossbot-tool@link:/path/to/dsh-plugins/plugins/dsh-crossbot-tool
pnpm add @local/dsh-im-tabs@link:/path/to/dsh-plugins/plugins/dsh-im-tabs
pnpm add @local/agent-monitor@link:/path/to/dsh-plugins/plugins/agent-monitor
pnpm add @local/quick-notes@link:/path/to/dsh-plugins/plugins/quick-notes
```

再在 `~/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles` 里登记对应的 `@local/*` 别名（一次性）。

> **别再把它 symlink 进 `node_modules/` 并按包名重登记一遍。** 同一插件两个名字会被 dsh 核心判为重复 loader 条目而在启动时报
> `duplicate loader entry id: <id>`（0.1.5 起不再静默去重）。`pnpm add link:` 生成的 `node_modules/@local/*` 软链已够用。

### 预设

```sh
cd ~/.dsh/profiles/web
pnpm add @local/dsh-xiaoxin-preset@link:/path/to/dsh-plugins/presets/xiaoxin-agent-preset
# 其余同形；装完同样登记到 dsh.profile.bundles，并在 cordis.patch.yml 里启用
```

## 收录与维护约定

1. **只收自己写的、或自己改到能用的**；从市场装的第三方包不复制进来（它们由 `package.json` 的版本号管理）。
2. **凭据只留键名**。任何脚本从 `~/.dsh/.credentials.yaml` 或环境变量取值，源码里不出现值。
3. **本机路径不追求可移植**。部分技能写死了本机绝对路径（`/home/s/...`）——这些是给自己用的操作手册，换机器需按实际情况改。
4. **改内容直接改本仓**，再同步回本机使用位置；别两边各改一份。

## License

MIT - see [LICENSE](./LICENSE).
