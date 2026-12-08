---
name: eda-server-vcs
description: 远程 EDA 服务器（remote-gateway = 192.168.0.230，即「230 服务器」）访问与 VCS 仿真工作流：ssh/rsync 三步法（同步→编译仿真→取回）、VCS 编译铁律（禁中断/脏产物清理/完成检测）、UVM case 双注册。凡任务涉及在 EDA 服务器上编译仿真、同步文件、取回波形日志、排查 VCS 编译失败，先加载本技能。
whenToUse: 任务涉及 remote-gateway/230 服务器/VCS/仿真/EDA、rsync 同步、simv、compile_full.sh、UVM 测试时
---

# 远程 EDA 服务器访问与 VCS 仿真工作流

> 移植自 opencode `eda-server-vcs` 技能与项目纪律（源锚点见文末）。适配 dsh：长命令用 bash 工具 `timeoutMs`，长任务用 `run_in_background` + `job_output`。

## 1. 服务器与访问路径

| 项 | 值 | 说明 |
|---|---|---|
| 主机别名 | `remote-gateway` | ~/.ssh/config 已配置，直接 `ssh remote-gateway` |
| 实际地址 | **192.168.0.230**（「230 服务器」） | user `sunxiong`，port 22 |
| 跳板链 | `sx0511` 经 `ProxyJump remote-gateway` | 需进内层机器时走此别名 |
| 工具链环境 | `source /home/tools/source.sh` | 服务器上每次编译/仿真前必须 source |
| 服务器项目根 | `~/project/cn200/<项目>/` | 如 `ate_fpga_prj/sim`、`ate_jtag_sel` |
| 就绪自检 | `which vcs && vcs -ID` | 连上后先确认工具链在 PATH |

**铁律：EDA 服务器是仿真唯一环境**——本地不做综合/仿真，本地 ↔ EDA 保持 1:1 镜像。

## 1.5 远程共享知识库（全局约定）

- **`/home/public/knowledge/`** 为 230 服务器上的全局共享知识库根（全组可见，多用户子目录并存）。
- **`/home/public/knowledge/RDMA/`** 为 RDMA 知识库，按类型分目录：`spec/`（协议规范）、`datasheets/`（厂商数据表，PDF+txt 成对）、`drivers/`（驱动包与源码树）、`stacks/`（协议栈/通信库源码树）、`docs/`（整理文档）。
- **维护义务**：研究过程中参考或下载的驱动 / datasheet / 规范等资料，按类型 rsync 归类入对应子目录，并**同步更新 `RDMA/README.md`**（资料清单表 + 更新日志；README 母本在 `dsh/research/AI整理归档/230_knowledge_RDMA_README.md`，改动后 rsync 覆盖远端）。**每次更新（新增/修改/删除）必须在更新日志注明「更新内容」与「更新人」**——人工操作署名人，agent 代操作写明 agent 标识及所属账号；缺任何一项视为未登记。
- **禁入范围**：① **AI 整理的资料**（`research/AI整理归档/` 等）一律留在本地工作区；② **自研产物**（自研驱动包、内部采集表、内部文档等）留在本地/内网。知识库只收**第三方公开一手参考件**（规范、厂商 datasheet、上游开源源码树）。
- **多成员共享**：知识库为共享目录，项目成员用各自账号读取/更新——更新人署实际操作人（agent 代操作署「agent 标识（代 <账号>）」）；dsh 从本地 sunxiong 账号发起，故署「dsh agent（代 sunxiong）」；新增/上传后 `chmod -R a+rwX <路径>` 保持全员可写；管理约定全文档见 `/home/public/knowledge/CONVENTIONS.md`（母本 `dsh/research/AI整理归档/230_knowledge_CONVENTIONS.md`）。
- 知识库内文件是**只读参考镜像**：分析引用以登记项为准，不反向修改；上游更新走「本地更新 → 重新 rsync → 更新日志」。
- 注意：230 的默认 shell **不支持嵌套花括号展开**——远端 mkdir 一律逐路径写全（`mkdir -p /a/b /a/c`），不要用 `{a,b}/{c,d}` 嵌套形式。

## 2. 标准三步工作流（同步 → 运行 → 取回）

```bash
# ① 同步（排除 .git，保持镜像一致）
rsync -avz --exclude='.git' ./ remote-gateway:~/project/cn200/<项目>/

# ② 编译+仿真（一次 ssh 跑完，timeoutMs ≥ 600000）
ssh remote-gateway "cd ~/project/cn200/<项目>/sim && source /home/tools/source.sh && ./run_vcs.sh all"

# ③ 取回结果（波形/日志）
rsync -avz remote-gateway:~/project/cn200/<项目>/sim/{*.log,*.fsdb,*.vcd} ./sim/remote_out/
```

范式脚本参考（opencode 侧已验证的实现）：
- `ate_fpga_prj/sim/run_vcs.sh`：`all`=ROM 生成→编译→仿真；子命令 `rom/compile/sim/clean`
- `cfg2wgl_prj/vivip/scripts/{remote-sync,remote-run,remote-fetch}.sh`：sync/run/fetch 三脚本范式
- UVM 项目运行：`./simv +UVM_TESTNAME=<test> -l simv_<test>.log`

## 3. VCS 编译铁律（2026-08-12 事故教训，必须遵守）

1. **编译约 1-2 分钟，禁止中断**：ssh 命令设 ≥600s 超时一次跑完（dsh bash 设 `timeoutMs: 600000` 以上）；编译期间禁止对同目录发起其他操作。
2. **失败后禁止立即重试**：先看 `sim/compile_full.log` 尾部，区分两类失败：
   - 真实语法/elab 错误 → 修源码再编；
   - **脏产物错误**（`simv.daidir/dsa.sdb corrupted`、`No rule to make target 'archive.0/...'`）→ 清理后单次重编：
     ```bash
     rm -rf simv simv.daidir csrc archive.0 ucli.key novas.rc
     ```
     （源码变更后的常规清理：`rm -rf simv* simc* csrc/ *.daidir AN.DB/ work.lib++*`）
3. **编译进程存活检测**：`ps -eo cmd | grep -E 'vcs|simv'` + 比对 `simv` 时间戳；**勿用 `pgrep -f compile_full.sh`**（会误匹配 nohup 外层 shell）。进程仍存活 → 等待，勿重复启动。
4. **后台编译轮询**：dsh 下用 `run_in_background` + `job_output`（wait 模式）等完成；等价 shell 轮询间隔 ≥10s、上限 20 次（约 3.3 分钟），超时就结束等待、先报告用户，禁止无限 sleep。
5. **跑仿真前先验证编译产物**：`ls -la simv`（应约 1.6MB）；simv 未生成不得运行 simv。

## 4. UVM 测试 case 双注册纪律

新增 UVM case 必须**两处同时**注册，漏一处 = 编译通过但运行报 `+UVM_TESTNAME=xxx not found`（INVTST FATAL）：

1. `sim/run_cases.sh` → `DEFAULT_CASES` 列表加一行；
2. `tb/rq_tb_pkg.sv` → `` `include "tests/xxx_test.sv" ``（类注册，编译必需）。

## 5. dsh 适配要点

- **超时**：bash 工具默认超时可能小于编译+仿真总时长——远程编译一律显式 `timeoutMs ≥ 600000`，或 `run_in_background: true` 后用 `job_output(wait)` 收割。
- **取证锚点**：记录每次编译/仿真时记下服务器路径+日志行号（如 `remote-gateway:~/project/cn200/<项目>/sim/compile_full.log:行号`），与本地取回件路径并列。
- **勿在服务器留脏状态**：会话结束前若启动过 `nohup`/后台编译，要么等完要么报告用户，不许留悬置进程。

## 6. 源锚点（opencode 侧，访问 2026-09-01）

- `~/桌面/oc/ate_fpga_prj/AGENTS.md`（§远程 EDA 工作流、eda-server-vcs skill 引用）
- `~/桌面/oc/100G_prj/AGENTS.md`（VCS 编译中断铁律、UVM 双注册铁律、1:1 镜像约定）
- `~/桌面/oc/ate_fpga_prj/sim/run_vcs.sh`、`~/桌面/oc/cfg2wgl_prj/vivip/scripts/remote-{sync,run,fetch}.sh`
- `~/.ssh/config`（remote-gateway=192.168.0.230 / sx0511 ProxyJump）
- `~/桌面/oc/ate_fpga_prj/docs/eda_toolchain_spec.md`（跨项目工具链规范）
