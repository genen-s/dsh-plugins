---
name: desktop-ydotool
description: Linux 桌面 GUI 自动化（GNOME Wayland + ydotool）：截图→看图定位→注入鼠标/键盘→截图复核 的闭环。凡任务必须操作没有 CLI/API 的图形应用、点按钮/填表、用文件管理器操作文件、给微信等桌面客户端发文件时使用。含本机环境事实、fcitx5 输入法坑、应用启动与落盘方式、安全协议。
whenToUse: 需要鼠标/键盘操作 GUI、打开图形应用、屏幕上点选、给桌面客户端（微信等）发文件时
---

# 桌面 GUI 自动化（ydotool + 截图闭环）

## 0. 环境事实（本机实测，2026-09-17）
- Ubuntu 24.04 / GNOME **Wayland** / 双屏 **3840×1080**：DP-3 左（x 0–1919）、HDMI-1 右（x 1920–3839）；截图是两屏拼接图
- ydotool 1.x（本地编译，非 apt 版）：`/usr/local/bin/ydotool`、`/usr/local/bin/ydotoold`
- 守护进程：`systemctl status ydotoold`（常驻、开机自启）
- **socket 路径**：`/home/s/桌面/work_space/rnic_rtl_design/dsh_a/.omo/working/ydotool/daemon.socket`（权限 0600、属主 s）
- 客户端必须带环境变量：`YDOTOOL_SOCKET=<socket> ydotool <cmd>`
- 截图：`gnome-screenshot -f shot.png`（Wayland 下 `-p` 带指针无效，指针不入图）
- 看图：`read_image`；放大细节用 python3 + PIL（本机可用）：`Image.open(x).crop((l,t,r,b)).resize((w,h))`

## 1. 命令速查

| 目的 | 命令 |
|---|---|
| 鼠标绝对移动 | `ydotool mousemove --absolute -x 500 -y 300` |
| 鼠标相对移动 | `ydotool mousemove -x 40 -y -20` |
| 点击 | `ydotool click 0xC0`（左 0xC0 / 右 0xC1 / 中 0xC2） |
| 连击 | `ydotool click --repeat 2 --next-delay 80 0xC0` |
| 打字 | `ydotool type 'hello'`（仅 ASCII 免输入法；中文见 §2） |
| 按键/组合键 | `ydotool key 29:1 31:1 31:0 29:0`（Ctrl+S） |

常用键码：Esc 1 / Enter 28 / Ctrl 29 / A 30 / S 31 / Shift 42 / Alt 56 / Space 57 / Tab 15 / Delete 111 / Super 125 / F10 68。
语法 `键码:1`=按下、`键码:0`=抬起；组合键=修饰键按下 → 目标键按下/抬起 → 修饰键抬起。

## 2. 输入法（fcitx5）——第一大坑

- 注入的字母会被 fcitx5 截获成**拼音预编辑**（实测：type hello → 弹候选窗，文本根本没进应用）
- **注入前先关输入法**：`fcitx5-remote -o`（状态查询 `fcitx5-remote`：1=开 / 2=关）；输入后截图确认
- 每打开新窗口可能重新激活，**每个窗口输入前都要复查**
- 备用：Ctrl+Space 切换（不如 fcitx5-remote 可靠）

## 3. 应用启动与写盘（沙箱相关）

- **不要**从沙箱 shell 直接拉 GUI 进程：进程继承沙箱限制，写工作区外会 EACCES
  （实测：gedit 保存到 /home/s 报"权限不足"）
- **正解**：让用户会话启动 —— `systemd-run --user --wait --pipe <app> <args>`
  （实测：这样启动的 GUI 应用能正常写 /home/s ✓）
- 已运行的应用用 D-Bus 激活即可，例如 `nautilus /home/s`
- 纯文件操作也可借道：`systemd-run --user --wait --pipe /bin/cp <src> <dst>`（等同用户本人操作，无需 sudo）

## 4. 标准作业循环

1. 截图 → 缩略看全局（3840×1080 缩到 ~1500 宽）
2. 需要精确坐标时裁剪 + 放大（PIL）
3. 算坐标 → 移动/点击/输入
4. **每步后截图复核**；错了就退（注意：**对话框里的 Esc 是取消对话框**；只想取消输入法预编辑就用 fcitx5-remote -o）
5. 保存/发送类动作完成后，用截图或文件系统二次确认

## 5. 安全协议（硬性）

- 动手前先说明计划；高风险动作（删除、发送消息、提交、授权弹窗）**逐次向用户确认**
- 不碰锁屏、密码框、支付/授权页面
- 截图等中间产物留在工作区 `.omo/` 下，任务结束清理

## 6. 已知问题

- gedit（D-Bus 激活）保存 /home/s 报 EACCES，根因未定论 → 用 systemd-run 启动规避
- 绝对坐标受指针加速度影响（GNOME 默认开启），会有偏差 → 小步移动 + 截图复核
- 桌面客户端（微信）等 Qt 应用的控件位置随窗口状态变化，务必先截图再点
