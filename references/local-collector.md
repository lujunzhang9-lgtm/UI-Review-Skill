# 本机采集与覆盖检查

本目录的工具依赖 Node.js；从本 Skill 目录调用。Android 真机采集器只读取已打开的目标 App 当前画面；不安装、点击、切换页面、改变网络或上传。采集的截图及布局可能包含个人信息，仅保存在权限受限的新建本机目录，不自动对外发送。

下文的 evidence/ 代表仓库外的私有目录，请将示例中的路径替换为该目录的实际路径。正式任务应将采集输出放在本轮任务的持久证据目录，避免使用系统临时目录。清单只关联原文件并保存哈希，不复制或自动归档截图；移动、删除或修改原文件会导致证据失效。临时目录仅用于明确标记的工具验证。

1. 确认本轮页面、状态、设备及 App 包；用户授权后令目标 App 在解锁手机前台。运行 `node scripts/collector-cli.mjs --help` 查看参数，先用 `discover` 核对本机设备。指定包名、新输出目录、页面、状态和数据来源。ADB 路径、服务端口和设备编号可按需指定。设备序列号仅用于选择设备，不写入采集清单。未能确认解锁和目标 App 前台时工具不截图、不取布局。
2. 读取输出 manifest 和原图，逐项检查成功、失败、锁屏及前后窗口；同一窗口不证明状态稳定。采集的 UI 层级不能保证提供图标资源框、文字行框、色值或真实字重；不能把控件热区、截图中的图形或缩放图数值当图标资源框和开发间距。采集与验收分开，真实接口和模拟结果分开。
3. 用 `node scripts/ledger-cli.mjs --help` 查看逐测点清单命令。初始化后增量登记功能、页面、状态与测点，并用 `link-capture` 将匹配页面、状态、App 和数据来源的采集记录关联；允许保留多次采集和录屏。关联时核查截图哈希，不改变“未检查”；状态和版本关联必须分别按实际证据人工确认，未知时保留缺口。已有结论后复验需另建状态，避免覆盖旧证据。`status` 检查已登记的测点及证据完整性，存在缺口时退出码 2。
4. 通过已授权 Figma MCP 读取节点属性并保留实际响应，再使用 `node scripts/figma-evidence-cli.mjs --help` 查看如何导入本地证据；记录文件、节点、读取时间及真实可得的设计版本。版本不可获取时写未知，不能将会话 ID 或读取时间充作版本。导入器只验证材料格式和哈希，不联网、不获取凭据，也无法认证操作者提供的 JSON 来源。
5. 用户明确要求新建飞书走查表时，按[飞书交付流程](feishu-delivery.md)调用独立的建表、写入和校验工具。已有表用 `node scripts/feishu-readback-cli.mjs --help` 对指定表格和范围执行只读回查。这里的 `--token` 仅指表格文档标识，禁止使用登录令牌或密钥。工具检查返回范围、行列、图片元信息、状态选项及必要字段，遇分页截断或读取时版本变化应继续补读或重试。它不能判断图片内容、圈注、清晰度、其他未读行和视觉结果，仍需按主流程复核；不会修改表格或暴露开发备注。
6. 材料形式齐全不代表来源真实、状态穷尽、数值或视觉判断正确；不可依据程序结果直接宣布通过。对于未登记、未采集、缺设计或缺运行边界、版本无法关联、状态未确认的内容保留缺口；完成后按主流程人工判断、更新飞书并回读。工具不自动判缺陷；iOS 和 H5 按主流程使用适用工具。

使用本地清单时，核对 `evidence/ledger.json` 与任务中的页面、状态、检查类别、截图及构建证据；逐测点记录的 `design.file_key` 需指向本轮设计文件，状态记录须注明 `dataSource`，构建标识对应目标安装包的 SHA，手机上安装的是否为该包仍需人工依据核实。使用 `node scripts/ledger-cli.mjs confirm-inventory` 在实际检查后记录范围、设计和需求来源及本地证据；需求不可访问应标未完成，只有用户明确说明无文档时才能记录无文档。该命令记录人工声明，不会自动确认范围已列全。未建立关联的任务只保留部分结果。目前 iOS 的这一采集契约尚未验证，不得据此标记完整完成。

Android 采集器仅在有限的真机环境及模拟异常路径中验证过。首次使用时应先在目标设备和系统版本上验证。采集器只读取当前页面。

## 连接和混合数据示例

在 Skill 根目录执行。将示例包名和页面换成实际值，输出目录使用仓库外的私有目录。先创建私有父目录 `../evidence`，保留 `capture` 为不存在的新目录。只连接一台已授权 USB 真机时，通常只需下面这些参数。

```sh
node scripts/collector-cli.mjs discover
node scripts/collector-cli.mjs capture --package org.example.app --output ../evidence/capture --page "列表" --state "常态" --data-source mixed --data-note "首张卡片为模拟数据，其余卡片为真实内容"
node scripts/ledger-cli.mjs init ../evidence/ledger.json
node scripts/ledger-cli.mjs add-state ../evidence/ledger.json --id S1 --feature 内容 --page "列表" --state "常态" --package org.example.app --data-source mixed
node scripts/ledger-cli.mjs link-capture ../evidence/ledger.json --state-id S1 --manifest ../evidence/capture/manifest.json
```

若已有清单，跳过初始化并使用新的状态编号。核对采集前后窗口、截图与运行布局是否为同一页面，确认版本和状态后再逐点登记。

- 两个采集命令均接受 `--adb PATH`、`--server-port PORT`、`--serial SERIAL`。显式指定端口只查该端口。macOS/Linux 可读取本机 ADB 进程时优先查已运行的服务，不遍历其他端口。没有进程信息时，使用本机 ADB 环境配置或默认端口。遇到多台设备、未授权或歧义时先解决提示，再采集。
- 页面数据来源包括 `real`、`simulated`、`mixed`、`unknown`。混合页面必须提供 1 至 300 字的单行说明，仅描述样本分组。它随采集记录关联到清单，不能事后改写旧采集。
- 混合页面的每条 `pass` 或 `issue` 记录都须使用 `validation_scope: "visual"`。在原有 `runtime` 对象中增加 `data_source`。上例首卡填 `simulated`、其余单卡填 `real`，跨卡布局和整页共同元素填 `mixed`。需要解释时可加 `data_note`。保留实际测量依据、状态及运行编号等原有字段。
- 不明来源、缺少边界或版本无法核对时登记 `blocked` 并说明原因。独立验证线上服务时另建纯真实状态。使用 `node --test tests/*.test.mjs` 可在不接手机的情况下运行合成用例。

## 每个状态的五轮对账

从 Skill 根目录执行，示例的 `evidence` 换成任务实际目录。每个状态单独命名文件，不能覆盖原图和旧记录。按 [五轮走查](five-pass-review.md) 执行，先用上述命令建清单并关联截图、确认状态。先看完整未标注原图，在 `first.json` 写 `{"top":"顶部观察","body":"主体观察","bottom":"底部和四角观察","findings":["一条具体疑点"]}`，各处写实际所见，无疑点用空数组。之后再看图层与扫描提示。

```sh
node scripts/layer-plan-cli.mjs --design evidence/tree.json --node 1:2
node scripts/visual-diff-cli.mjs --design evidence/design.png --runtime evidence/capture/screen.png > evidence/diff.json
node scripts/ledger-cli.mjs plan-review evidence/ledger.json --state-id S1 --design design.png --tree tree.json --node 1:2 --first first.json --diff diff.json > evidence/map.json
```

- 设计树用展开的本地 Figma 节点、导入器输出或精简树。选择本状态根节点，不要只选一个已知问题。检查 `warnings`，补齐截断子层再生成核对表。关系枚举为同父级相邻或重叠候选，交叠不直接代表装饰层，跨组、运行多出的元素和交互需主动加点。
- 原图扫描支持非交错 8 位 RGB/RGBA PNG。整图差异过密时保留初扫结果，核实状态后给扫描命令加 `--regions evidence/regions.json`，输出到新文件并用它生成核对表。区域示例 `[{"id":"footer","design":[0.5,0.94,0.5,0.05],"runtime":[0.5,0.93,0.5,0.05]}]`，按两张原图各自的左、上、宽、高比例标同一模块及周围留白，按范围覆盖所有可比区域。区域扫描只查所列区域，不可代替全屏目视。示意坐标不用于实测。不要通过裁掉疑点或只留空白部位消除提示。
- `plan-review` 和 `finish-review` 的材料文件名相对清单目录。原图、扫描、设计树、首轮记录按内容绑定，不能用其他状态或旧截图套用；同一输入可重新输出空白模板到新文件。已有记录需要更换依据时另建复验状态。
- 按 `checks` 用 `add-point` 和 `record-point` 逐个登记，用独立编号填写每项 `point`。测点类型与模板一致，间距涉及图标升级为 `icon_spacing`；`design.node` 对应设计节点，关系项在 `design.pair` 按模板 `pair` 顺序填两端 ID。布局间距须有两侧 `boundary.from/to`、可信运行布局或计算样式，图标另附资源框证据。纯外观有无用 `appearance`，双方 `unit:"none"`、`value` 写所见，运行来源可用 `rendered_verified`，不虚构间距。
- 带 `presence` 的外观项逐层填 `matched`（找到对应层）、`missing`（缺失）、`replaced`（错误替换）或 `excluded`（不适用）。已确认的缺失或错误替换关联 `issue` 和问题编号；确实不适用才用 `not_applicable` 加原因。无法判断用 `blocked` 留缺口。未展开等 `warning` 需真实补查测点及 `reason`，不能按无问题忽略。
- 首轮、图像和反查的每条候选都须关联核验测点，确属内容、状态等原因排除时才可单写具体 `reason`。独立反查者只看无标注原图，另存与首轮同结构的 `reverse.json`，确实独立才增加 `"blind":true`。把其 findings 逐条按原顺序填在 map 的 `reverse` 数组，例如 `[{"label":"疑点原文","point":"P17","reason":"列出核对依据"}]`。

```sh
node scripts/ledger-cli.mjs finish-review evidence/ledger.json --state-id S1 --reverse reverse.json --map map.json
node scripts/ledger-cli.mjs status evidence/ledger.json --json
```

对账失败先补查再重试，未完成时保留阶段材料。旧清单可读，缺五轮证据只标部分完成，不追填虚假记录。`status` 有缺口返回 2；0 只说明已登记的检查记录和材料齐备，并不表示没有问题、原图已由独立人员查看或所有状态都已列全。
