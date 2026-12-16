# 飞书 CLI 安装、登录与授权

[English quick start](#english-quick-start) · [建表、写入与回读](feishu-delivery.md)

只做本地走查可以跳过这一页。需要交付到飞书**电子表格**时，在运行 Codex 的电脑上配置官方工具 `lark-cli`。每位使用者都用自己的账号授权。以下步骤使用个人身份 `--as user`，适用于飞书和国际版 Lark。

## 1. 安装工具

在 macOS 打开「终端」，在 Windows 打开 PowerShell。先逐行运行以下命令。

```sh
node --version
npm --version
lark-cli --version
```

如果前两条找不到命令，安装 [Node.js LTS](https://nodejs.org/zh-cn/download) 后重新打开终端。若已有可用的 `lark-cli`，直接进入第 2 步。只有缺少 CLI 时才需要安装它。

```sh
npm install -g @larksuite/cli
lark-cli --version
lark-cli sheets +workbook-create --help
lark-cli sheets +cells-set-image --help
```

本流程使用 Node.js 20 和 lark-cli 1.0.69 验证过。其他版本应先检查命令是否可用。上面的 npm 命令单独安装官方 CLI，无需另外安装一整套飞书 Skills。若终端能找到命令而 Codex 找不到，重启 Codex，检查启动环境的 PATH 和 `npm prefix -g`。

**Windows 找不到可执行文件时**，在 PowerShell 里查找 npm 安装的原生程序。仅使用确认来自官方安装包的路径。

```powershell
$lark = Join-Path (npm root -g) '@larksuite\cli\bin\lark-cli.exe'
Test-Path $lark
```

若返回 `True`，在本指南的 Node 命令末尾附上 `--lark "$lark"`。例如 `node scripts/feishu-delivery-cli.mjs doctor --lark "$lark"`。不使用脚本包装文件代替原生程序。

## 2. 配置应用

应用决定能申请哪些权限，登录决定以谁的身份操作。先运行 `lark-cli profile list`。看见团队已配置的正确应用就跳到第 3 步。已有其他配置时先核实当前选中的应用，避免重复初始化或切换他人的账号。

**首次配置，在以下方式中选一种。**

- **国内飞书**，组织允许自己创建应用时运行 `lark-cli config init --new --brand feishu`。
- **国际版 Lark**，组织允许自己创建应用时运行 `lark-cli config init --new --brand lark`。
- **团队已有应用**，运行 `lark-cli config init`，选择使用已有应用，在本机交互界面选择品牌并输入管理员提供的应用信息。若组织统一配置，请由管理员完成这一步。

新建应用时，打开终端给出的官方页面，核对组织和应用，按提示完成创建并等待终端返回成功。不要把应用密钥、验证码、设备码、授权链接或完整的登录输出发给 AI、写进仓库或贴进公开工单。

## 3. 登录并按需授权

先在本机运行 `lark-cli auth status --verify`，确认登录的是目标组织的个人账号。若已有有效登录，可先用下面的 `auth check` 核对权限。首次使用或确实缺权限时，按任务选择一条登录命令。

**新建走查表、写入截图并下载原图核验**

```sh
lark-cli auth login --scope "sheets:spreadsheet:create sheets:spreadsheet:read sheets:spreadsheet:write_only drive:file:upload docs:document.media:upload docs:document.media:download"
```

**仅回读已有表格的文字、样式及图片元信息**

```sh
lark-cli auth login --scope "sheets:spreadsheet:read"
```

按终端提示在浏览器里登录或扫码，核对账号、应用和权限，确认后等待终端显示成功。仅回读时，如果还要下载实际图片核对内容，再申请 `docs:document.media:download`。重复登录可能累积授权，改用只读命令不会撤销旧权限。

| 权限 | 用途 |
| --- | --- |
| `sheets:spreadsheet:create` | 新建电子表格 |
| `sheets:spreadsheet:read` | 查询分页、单元格、样式、下拉选项、行列尺寸与版本 |
| `sheets:spreadsheet:write_only` | 创建和重命名分页、写入内容、设置尺寸与下拉选项、冻结列 |
| `drive:file:upload` | CLI 的单元格插图命令声明的上传权限 |
| `docs:document.media:upload` | 将对比图上传为表格中的素材 |
| `docs:document.media:download` | 下载表格中的素材，与本地原图核对 |

这组权限按具体操作列出。部分接口接受等效权限，已有授权能完成操作时无需重复申请。CLI 可能自动追加 `offline_access`，用于续期。无需为走查申请全部业务域、消息发送或全盘管理权限。

如果公司要求审批，请管理员到[飞书开发者后台](https://open.feishu.cn/app)或 [Lark Developer Console](https://open.larksuite.com/app)，打开对应应用的「权限管理」，检查**用户身份权限**，按组织要求发布版本、完成审批并确认你在应用可用范围内。审批生效后再登录授权。个人账号还需能创建表格、编辑目标内容并下载素材，组织的下载限制仍会生效。

## 4. 检查能否交付

在电脑上检查登录和完整交付需要的权限。只读用户把第二条的权限列表换成 `sheets:spreadsheet:read`。

```sh
lark-cli auth status --verify
lark-cli auth check --json --scope "sheets:spreadsheet:create sheets:spreadsheet:read sheets:spreadsheet:write_only drive:file:upload docs:document.media:upload docs:document.media:download"
```

看见 `ok: true` 表示列出的权限已授予。若出现 `missing`，先对照任务和已获授权，再决定是否补充。进入含 `SKILL.md` 的 Skill 目录运行以下自检。

```sh
node scripts/feishu-delivery-cli.mjs doctor
```

自检不建表。实际写入及回读仍受文档访问权限和组织策略限制。准备好已脱敏的对比图后，按[交付流程](feishu-delivery.md)操作，也可以把下面这句话发给 Codex。

> 用 $ui-review-skill 把本轮走查结果写进一份新建的飞书测试表。把确认问题和待确认项分开，写完回读文字、状态和对比图，给我链接。保留所有原表。

## 5. 常见问题与退出

| 现象 | 处理方法 |
| --- | --- |
| 登录过期、扫码超时、只有机器人身份 | 检查账号和品牌，重新执行所需的个人登录命令，使用新生成的授权页面。 |
| 提示缺少权限 | 用 `lark-cli auth scopes` 查看应用侧权限，用 `auth check` 查看本人的授权。仅补齐所需权限。 |
| 能读表，写入或下载图片报 403 | 检查编辑权、组织下载策略和素材权限。若表已创建，保留链接，先回读已写内容，避免重复建表。 |
| 新建表成功，图片上传失败 | 检查本地图片可读性及格式。单次上传上限为 20 MB，超限应先另存符合要求的图片并检查清晰度。 |

需要退出时运行 `lark-cli auth logout`，这会清除当前配置下的本机登录状态。如需撤销服务端授权，在飞书或 Lark 的应用授权管理中处理。不要删除他人的配置。

## English quick start

For local reviews, skip Feishu setup. For spreadsheet delivery, install [Node.js LTS](https://nodejs.org/en/download) and run `npm install -g @larksuite/cli` if needed. Check `lark-cli --version` and `lark-cli profile list`. Reuse the correct profile. On an unconfigured machine, run **one** of the following.

- Lark outside mainland China — `lark-cli config init --new --brand lark`
- Feishu — `lark-cli config init --new --brand feishu`
- Existing organization app — `lark-cli config init` and select the existing app. Enter credentials privately in the local prompt.

Complete browser setup, then authorize your own account. Use the following scopes for creation, formatting, embedded screenshots and image verification.

```sh
lark-cli auth login --scope "sheets:spreadsheet:create sheets:spreadsheet:read sheets:spreadsheet:write_only drive:file:upload docs:document.media:upload docs:document.media:download"
lark-cli auth status --verify
```

For text and image metadata only, request `sheets:spreadsheet:read`. Use `lark-cli auth check --scope "sheets:spreadsheet:read"` to check that scope. Your administrator may need to enable user scopes, publish the app and grant access. File editing and download restrictions still apply. Keep credentials, login links and device codes private.

From the Skill directory run `node scripts/feishu-delivery-cli.mjs doctor`, then follow the [delivery guide](feishu-delivery.md). If a write fails, inspect the created sheet before retrying. Use `lark-cli auth logout` to clear the local session. Revoke server-side access separately in your account settings.

## 官方参考 / Official references

- [官方 CLI 安装与配置](https://github.com/larksuite/cli/blob/main/README.zh.md) · [English README](https://github.com/larksuite/cli) · [登录与授权](https://github.com/larksuite/cli/blob/v1.0.69/skills/lark-shared/SKILL.md)
- [表格命令权限](https://github.com/larksuite/cli/blob/v1.0.69/shortcuts/sheets/lark_sheet_workbook.go) · [单元格插图](https://github.com/larksuite/cli/blob/v1.0.69/shortcuts/sheets/lark_sheet_write_cells.go#L755-L762) · [上传素材](https://open.feishu.cn/document/server-docs/docs/drive-v1/media/upload_all) · [下载素材](https://open.feishu.cn/document/server-docs/docs/drive-v1/media/download)
