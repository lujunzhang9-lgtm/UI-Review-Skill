# 飞书交付操作指南

[环境安装与授权](feishu-setup.md) · [English quick start](#english-quick-start)

## 先选交付方式

| 用户要求 | 操作 |
| --- | --- |
| “先给我看”“先别上传” | 只运行 `plan`。不需要飞书账号。 |
| “新建一份飞书表，不要动原表” | 用 `doctor` 检查个人身份和命令，核对清单后用 `create --confirm-new`。一次创建一份独立工作簿。 |
| “检查刚才的交付” | 用同一清单执行 `verify`。只读，逐行比对原交付内容和图片。 |
| “看一下已有表” | 用文末的范围回查。要更新原表时，另用可编辑原表的工具，仅改用户授权的分页和单元格。 |

安装 Skill 不会代替使用者登录。只有明确要求新建时，才能将本轮已核对的文字、设计链接和图片上传至当前飞书账号的云盘根目录。命令不接受旧表地址，不复制旧表，不改变分享权限，不发送通知。先核对组织、账号、云盘默认可见范围和图片隐私。每次插图前会再次核对当前行和截图格。飞书插图与检查分两次请求，创建期间请勿同时编辑新表。

## 1. 从走查结果整理一份私有清单

由 Codex 对照本轮逐测点记录，提取已确认的问题和需要确认的事实。保留每个问题编号，按用户指定的功能分工作表。未指定分法时每个功能一页，待确认项可单列一页。不要把被排除的问题或仅通过的测点重复写成问题。所有材料放在仓库和 Skill 目录之外。

在一个私有目录中保存 `review.json` 与 `cards/`。下列数据仅演示格式。实际执行前要替换示例内容、日期、链接与 PNG。每条记录的 `image` 指向该条已核对的完整对比图。包含用户资料、通知或测试账号的图片须先脱敏。程序不判断图片中的文字、隐私和标注是否正确。

```json
{
  "title": "列表页 UI 走查",
  "platform": "Android",
  "date": "2026-01-01",
  "sheets": [
    {
      "name": "列表",
      "rows": [
        {
          "id": "L01",
          "page": "列表 / 筛选",
          "kind": "issue",
          "problem": "筛选图标框与标题框的间距为 12dp，设计要求为 8。",
          "fix": "将两个布局框的间距调整为 8dp，保留按钮点击区域。",
          "image": "cards/L01.png",
          "design": "https://www.figma.com/design/ExampleFile/Demo?node-id=1-2"
        }
      ]
    },
    {
      "name": "列表 · 待确认",
      "rows": [
        {
          "id": "U01",
          "page": "列表 / 无结果",
          "kind": "pending",
          "facts": "筛选无匹配内容时展示空状态，本轮设计稿未找到该状态。",
          "question": "请确认是否采用应用内通用空状态。",
          "image": "cards/U01.png"
        }
      ]
    }
  ]
}
```

- `platform` 只填 `Android`、`iOS` 或 `H5`。移动端表头标明真机，模拟器证据不得冒充真机。每份清单一个平台，日期为本轮走查日期。
- 每页 1–199 条，页名不重复，编号在整份清单内唯一。超过限制时，先在清单内分成有明确名称的续页。每行一张单元格图片。需要跨行合并、多图组合或自定义模板时，先按授权模板另行排版。
- `issue` 使用 `problem` 和 `fix`，状态为 Dev-未开始修复。`design` 用同样两个字段，状态为 UI-页面还需调整。两者均要求真实 Figma 节点链接，保留 `node-id`，去掉其他查询参数。禁止在清单中传入状态、修复人或备注。
- `pending` 使用 `facts` 和 `question`，修复状态留空。已有设计依据时附真实链接，无对应设计时省略 `design`。缺一侧证据时保留可用全图并标明缺口。没有任何可用图时，先在本地记录并明确告知尚未入表，禁止伪造证据。
- PNG 使用清单目录内的相对路径。支持非交错 8 位 RGB/RGBA，单张不超过 20 MiB、2,000 万个采样点。保留原件。单元格适配预览，下载核对原图。清单只放交付内容，内部原始证据与授权信息不要写进清单。

## 2. 预览和交付

在含有 `SKILL.md` 的目录执行。以下示例假设私有资料位于相邻的 `review-private` 目录，可替换为清单的实际路径。

```sh
node scripts/feishu-delivery-cli.mjs plan --manifest "../review-private/review.json"
node scripts/feishu-delivery-cli.mjs doctor
```

检查预览中的编号、分类、问题、改法及空状态字段，逐张打开待上传图片。仅预览时到此为止。自检只显示版本、用户身份是否可用以及需要核实的权限，不展示账号和凭据。缺权限先看[安装与授权](feishu-setup.md)，不要拿正式表测试。

获得新建授权后执行一次。

```sh
node scripts/feishu-delivery-cli.mjs create --manifest "../review-private/review.json" --confirm-new
```

脚本使用个人身份新建表格，创建分页，写入八列内容和原生彩色下拉，冻结前两列，设置行高列宽，将 PNG 嵌入 C 列。F、G 两列留给开发填写。每批最多 20 条。只向本次创建接口返回的新表写入，不会先清空某张表。回执保存在清单旁的 `review.json.feishu/receipt.json`，包含私有表地址、文档标识和摘要，请与原清单及图片一并保管，勿公开。

## 3. 验证结果并交付链接

`create` 写完自动核验。需要再次验证或回读中断时使用下面的只读命令。

```sh
node scripts/feishu-delivery-cli.mjs verify --manifest "../review-private/review.json"
```

- 核对回执和本地材料摘要、表名、分页、八列表头、颜色、行列尺寸、下拉及每行文字、设计链接、状态与开发字段。校验会下载 C 列每张图，逐行比较尺寸和 SHA-256，随后清理临时副本。回读期间版本变化、数据截断、缺图或文件不一致都会报错。
- 退出码为 0 且交付结果中有 `verified: true`，表示清单范围内的数据和图片校验通过。脚本返回各分页链接、行数、图片数与版本。不会自动把问题标成验收通过。表格后来有人编辑时，差异可能来自正常协作，禁止自动写回原值。
- 用浏览器打开返回的链接，刷新，逐行检查图文是否对应、清晰、没有跨列遮挡，双击有代表性的图片，核查状态颜色。按主流程报告覆盖范围、确认问题、待确认项和未完成步骤。只完成数据校验时，单独说明网页显示尚未检查。

## 4. 中断和原表回查

- 命令失败会停止。操作可能已在云端部分生效。只要已发起创建请求，清单旁目录就作为防重标记。不要删除标记或改名重跑。先查回执和云盘中的同名表，核实实际写入范围。没有回执也可能是创建请求超时。
- 已有回执时优先只读 `verify`。失败时检查登录、权限、图片、网络及其他人是否编辑。对部分写入，保留已有表，由有权限的工具核对后仅补空缺并回读，禁止再次整表写入。确需另建时，先确认用户确实要多一份表。
- 已有表没有这种回执时，使用原来的只读命令。下面各占位符只在本机替换，`--token` 指电子表格文档标识。知识库链接需先定位到实际电子表格，勿使用账号令牌。该命令只检查指定范围的结构和图片元信息，图片内容需另行验证。

```sh
node scripts/feishu-readback-cli.mjs --lark "LARK_CLI_PATH" --token "SPREADSHEET_ID" --sheet-id "SHEET_ID" --range A2:H12
```

## English quick start

[Set up the official CLI](feishu-setup.md#english-quick-start). Ask Codex to prepare the private manifest above from reviewed findings and redacted PNGs. Keep it outside the Skill folder. Use one worksheet per feature. Each issue needs a problem, a fix and a Figma node. Pending items need facts and a question and have no repair status.

Run `plan` for a local preview and `doctor` for a setup check. Only on explicit authorization to create a new workbook, run `create --confirm-new` with the same manifest. This writes the eight columns, links, colored dropdowns and embedded images, then compares the remote rows and downloads each image for SHA-256 verification. Open the returned links to check layout and legibility. Use `verify` for read-only checks with the original manifest, receipt and PNGs. If interrupted, check the receipt and cloud drive before doing anything else. Never bypass the duplicate guard to retry. For existing workbooks use the separate read-only range checker.
