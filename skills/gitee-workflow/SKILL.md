---
name: gitee-workflow
description: 码云（Gitee）登录与连接方法：SSH 密钥生成与公钥登记（含仓库部署公钥）、ssh -T 连通自检、git 提交身份配置、SSH 方式克隆与推送、HTTPS+私人令牌备选、Permission denied (publickey) 等连接故障排查。凡任务需要连接/登录码云（Gitee）、配置公钥、克隆或推送 Gitee 仓库、排查认证失败，先加载本技能。
whenToUse: 任务涉及连接码云/Gitee、SSH 公钥登记、ssh -T git@gitee.com、Permission denied (publickey)、Gitee 仓库克隆/推送认证时
---

# 码云（Gitee）登录与连接方法

## 1. 用 SSH 连接（推荐：配一次，长期免密）

### 1.1 检查/生成密钥（在发起操作的机器上执行）

```bash
ls ~/.ssh/*.pub 2>/dev/null            # 已有公钥就直接复用，不必重新生成
ssh-keygen -t ed25519 -C "<你的邮箱>"   # 没有则生成；一路回车即可（口令可留空）
cat ~/.ssh/id_ed25519.pub              # 复制输出的整段公钥
```

### 1.2 把公钥登记到码云

- **账号级（推荐）**：登录 gitee.com → 右上角头像 → 设置 → SSH 公钥 → 添加公钥 → 粘贴整段公钥 → 确定（标题随意）。
- **仓库级（部署公钥）**：仓库页 → 管理 → 部署公钥 → 添加；**必须勾选“启用推送权限”**，否则只能拉不能推，且仅对该仓库有效。
- 关键：公钥加到**哪个账号**，连接就是以那个账号的身份——必须是**对该仓库有权限的账号**（私有库需先被加为仓库成员）。

### 1.3 验证连通

```bash
ssh -T git@gitee.com     # 首次连接会问 host fingerprint，输 yes
# 成功：Hi <用户名>(@<登录名>)! You've successfully authenticated, but GITEE.COM does not provide shell access.
# 失败：git@gitee.com: Permission denied (publickey). → 见 §3 排查
```

### 1.4 配置 git 提交身份（提交前必须）

```bash
git config --global user.name "<Gitee 用户名>"
git config --global user.email "<Gitee 绑定邮箱>"   # 需与码云账号绑定邮箱一致，否则可能推不上
```

### 1.5 用 SSH 地址操作仓库

```bash
git clone git@gitee.com:<用户名>/<仓库名>.git
git remote -v                                                    # 查看当前地址
git remote set-url origin git@gitee.com:<用户名>/<仓库名>.git      # 已存在的仓库改走 SSH
git push -u origin <分支名>                                       # 首次推送新分支
```

## 2. 用 HTTPS + 私人令牌连接（不用 SSH 时的备选）

- 生成令牌：码云 → 头像 → 设置 → 私人令牌 → 生成新令牌（按需勾选 projects 等权限），**只显示一次**，及时保存。
- 克隆/推送：`git clone https://gitee.com/<用户名>/<仓库名>.git`；提示输入时，用户名填码云用户名，密码填**私人令牌**（不是登录密码）。
- 令牌也可用于 API（建仓、发 Pull Request 等 SSH 做不到的操作）。

## 3. 连接故障排查

| 现象 | 处理 |
|---|---|
| `Permission denied (publickey)` | ① `ssh -T git@gitee.com` 看认证结果；② 确认公钥加到了**正确账号**；③ 部署公钥是否勾了“启用推送权限”；④ `ssh -vT git@gitee.com` 查实际使用的私钥，多把密钥时用 `ssh -i ~/.ssh/<key> -T git@gitee.com` 指定 |
| 首次连接停在指纹确认 | 输 `yes`；确认 `~/.ssh/known_hosts` 可写 |
| 推送提示邮箱不匹配 | 按 §1.4 改成码云绑定邮箱 |
| HTTPS 反复要密码 / 认证失败 | 改用私人令牌代替密码（§2），或改走 SSH |
| 私有库报 `Auth error: 404 not found` | 地址错误或当前账号无权限（无权限也返回 404），不是密码错误 |

## 4. 安全纪律

1. **私钥、账号密码、私人令牌不外发**：不给 agent、不写入仓库、不贴到聊天里；给别人开权限＝让对方把**自己的**公钥加到其账号（或在本仓库加对方的部署公钥）。
2. 令牌按最小权限发放、用完即吊销。
3. 公钥（`*.pub`）可公开；私钥（`~/.ssh/id_*`，无 `.pub`）永不外传。
