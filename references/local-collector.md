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

从 Skill 根目录执行，示例的 `evidence` 换成任务实际目录。每个状态单独命名文件，不能覆盖原图和旧记录。按 [五轮走查](five-pass-review.md) 执行，先用上述命令建清单并关联截图、确认状态。按 [四份独立目视记录](content-review.md#四份独立目视记录) 先完成整屏、边线和细节观察，汇入 `first.json`，再看图层与扫描。

```sh
node scripts/layer-plan-cli.mjs --design evidence/tree.json --node 1:2
node scripts/visual-diff-cli.mjs --design evidence/design.png --runtime evidence/capture/screen.png > evidence/diff.json
node scripts/ledger-cli.mjs plan-review evidence/ledger.json --state-id S1 --design design.png --tree tree.json --node 1:2 --first first.json --diff diff.json > evidence/map.json
```

- 设计树用展开的本地 Figma 节点、导入器输出或精简树。选择本状态根节点，不要只选一个已知问题。检查 `warnings`，补齐截断子层再生成核对表。除同级相邻和重叠关系外，按[跨区对齐检查](#跨区对齐检查)核对左右边线、整组边距和同排中心线。运行多出的元素、未列出的关系和交互需主动加点。
- 原图扫描支持非交错 8 位 RGB/RGBA PNG。整图差异过密时保留初扫结果，核实状态后给扫描命令加 `--regions evidence/regions.json`，输出到新文件并用它生成核对表。区域示例 `[{"id":"footer","design":[0.5,0.94,0.5,0.05],"runtime":[0.5,0.93,0.5,0.05]}]`，按两张原图各自的左、上、宽、高比例标同一模块及周围留白，按范围覆盖所有可比区域。区域扫描只查所列区域，不可代替全屏目视。示意坐标不用于实测。不要通过裁掉疑点或只留空白部位消除提示。
- 按[子元素与操作过程](#子元素与操作过程)填写清点结果与场景证据。
- `plan-review` 和 `finish-review` 的材料文件名相对清单目录。原图、扫描、设计树、首轮记录按内容绑定，不能用其他状态或旧截图套用；同一输入可重新输出空白模板到新文件。已有记录需要更换依据时另建复验状态。
- 按 `checks` 用 `add-point` 和 `record-point` 逐个登记，用独立编号填写每项 `point`。测点类型与模板一致，间距涉及图标升级为 `icon_spacing`；`design.node` 对应设计节点，关系项在 `design.pair` 按模板 `pair` 顺序填两端 ID。布局间距须有两侧 `boundary.from/to`、可信运行布局或计算样式，图标另附资源框证据。纯外观有无用 `appearance`，双方 `unit:"none"`、`value` 写所见，运行来源可用 `rendered_verified`，不虚构间距。
- 带 `presence` 的外观项逐层填 `matched`（找到对应层）、`missing`（缺失）、`replaced`（错误替换）或 `excluded`（不适用）。已确认的缺失或错误替换关联 `issue` 和问题编号；确实不适用才用 `not_applicable` 加原因。无法判断用 `blocked` 留缺口。未展开等 `warning` 需真实补查测点及 `reason`，不能按无问题忽略。
- `plan-review` 自动对照本次 Android 布局，必要时添加 `--bindings bindings.json`。按 [配对与候选结案](content-review.md) 填 `matchBasis` 以及每项候选的 `classification`、`point`、`reason`。内容类另填具体图层、数据和样式依据。不能仅凭一句理由排除。独立反查存为 `reverse.json`，按原序写入 map 的 `reverse`，例如 `[{"label":"疑点原文","classification":"issue","point":"P17","reason":"逐项核对的具体依据"}]`。没有适用的自动对齐项时省略下方 --layout 参数。

```sh
node scripts/ledger-cli.mjs finish-review evidence/ledger.json --state-id S1 --reverse reverse.json --map map.json --layout layout.json
node scripts/ledger-cli.mjs status evidence/ledger.json --json
```

对账失败先补查再重试，未完成时保留阶段材料。旧清单可读，缺五轮证据只标部分完成，不追填虚假记录。`status` 有缺口返回 2；0 只说明已登记的检查记录和材料齐备，并不表示没有问题、原图已由独立人员查看或所有状态都已列全。

## 跨区对齐检查

先在两张无标注全图沿左右边线从顶部扫到底部，逐个核对实际模块及交界。左右边线、同排水平中心线、整组相对页边的留白分别记录。对齐的对象由设计约束决定。遇到视觉偏移先写入 `findings`，即使拿不到图标内部布局也保留这条观察。

1. **选择一个状态。** 设计树优先使用 Figma 的 `absoluteBoundingBox`。精简树在根节点注明 `coordinateSpace`，取 `absolute` 表示所有框共用画布坐标，取 `parent` 表示每层相对父容器定位。多页面请指定 `--node`。根容器与图层保留 x、y、width、height。坐标含义不明、变换或子树不完整时补查原始图层。勿混用不同模块的局部坐标。
2. **生成配对表。** 下列命令使用同一份设计树。仅在新路径生成模板，先检查 `guides` 和 `warnings`。有意缩进、滚动、布局镜像、基线对齐及不同状态不能一概要求共线。识别出的图标候选要核实，必要时在私有工作副本的正确设计节点用 `boundaryKind` 标明完整图标框 `icon_resource_frame`、文字框 `text_frame` 或一般布局框 `layout_frame`。保留原件，勿给资源内部路径套用图标框。

```sh
node scripts/layer-plan-cli.mjs --design evidence/tree.json --node 1:2 --layout-template > evidence/layout.json
# 核实并填入真实运行框后再预览
node scripts/layer-plan-cli.mjs --design evidence/tree.json --node 1:2 --layout evidence/layout.json
```

3. **填实际边界。** 每个节点 ID 只填一次。模板不复制设计尺寸。根与所有成员使用同一运行坐标系和同一单位。填本次 `state_id`、`run_id`，`source` 只用 `runtime_layout` 或 `computed_style`，`unit` 取 `dp`、`pt` 或 `csspx`。填 `sourceEvidence` 指向原始布局文件。完整图标另填 `resourceEvidence` 指向能证明资源框的文件。只有点击区、截图笔画或布局推测时保留缺口。证据路径相对清单目录。当前采集层级与清单按内容核对，JSON 原件若含采集或状态编号则须一致。无法自动绑定时在 `bindingReason` 记录如何确认同次、同状态。只有已核实适配规则时才填 `unitsPerDesignUnit` 和 `scaleReason`，禁止按截图宽度推算。

以下为虚构的精简输入，仅演示一个标题栏图标和下方按钮。两者在设计稿的左边距均为 16。实际使用时应保留模板中的全部相关成员。

```json
{
  "rootId":"1:2", "state_id":"S1", "run_id":"capture-example",
  "source":"runtime_layout", "unit":"dp", "sourceEvidence":"bounds.json",
  "unitsPerDesignUnit":1, "scaleReason":"示例项目的固定边距按 1 比 1 适配",
  "boxes":[
    {"id":"1:2","kind":"layout_frame","x":0,"y":80,"width":360,"height":600},
    {"id":"1:3","kind":"icon_resource_frame","x":10,"y":96,"width":24,"height":24,"resourceEvidence":"icon-frame.json"},
    {"id":"1:4","kind":"layout_frame","x":16,"y":592,"width":328,"height":48}
  ]
}
```

4. **核对提示。** `alignmentPreview` 按成员列出设计与运行位置。左右线分别从所属根的左、右边算起。同行中心取相对根顶的中心高度，核对同行成员之间的高低差。设计线候选的搜索范围为边线 0.5、同行中心 1。运行位置差异超过 0.5 个运行单位会提示复核，已提供适配依据时先扣除设计自带的差值。这些只用于筛选。最终以设计约束和实测为准。单独核查整组边距，不能只看组内是否齐平。
5. **对账。** 每条适用的 `A/` 检查项用独立的 `alignment` 测点。按 `guide.members` 顺序，`design.node` 填根 ID，`design.guide` 填 `guide.id`，`design.evidence` 填同一设计树文件名，`design.unit` 填 `px`，`design.value` 填每个成员的 position 数组。运行侧用同次采集的编号、来源、单位，`runtime.evidence` 填配对文件名，`runtime.value` 填预览各成员的 runtime 数组。示例按图标、按钮顺序分别为 `[16,16]` 和 `[10,16]`。有偏移仍判符合时，在核对表的 `reason` 写独立依据。不适用时在测点和核对表都说明具体设计原因。缺真实边界、适配依据或独立反查时保留未完成。另记已证实的外观问题。
6. **收尾。** 有适用对齐项时在 `finish-review` 加 `--layout layout.json`。结束时重算全部候选并绑定原始证据，`status` 再次核对。无候选时仍须目视检查。旧记录缺少新观察字段时保留原件，另建复验状态，不追填结论。

## 子元素与操作过程

完成整屏、对齐、细节三份独立观察后，用本状态展开的设计树预览 `elementPlan`。以下命令从本 Skill 根目录运行，文件路径换成本次任务的实际位置。

```sh
node scripts/content-cli.mjs --tree evidence/tree.json
```

- 逐项看 `elements`，结合设计、需求和实图核对元素用途、内容变化与固定样式。在 `unclassified` 中逐个确认未识别的节点，核对自绘层和运行端独有元素。若有已核实的角色映射，预览加 `--roles evidence/roles.json`，正式 `plan-review` 加 `--roles roles.json`，后者相对清单目录。两次用相同设计范围与映射，必要时都加 `--node` 选择对应根节点。仅凭名称、分类或没有命中都不能判定通过。
- `roles.json` 是按节点登记的数组，例如 `[{"node":"1:8","element":"price","basis":"该文本对应商品卡片的折后价，已核对本状态设计和字段定义"}]`。只补充用途未识别、类型相符的节点。不能覆盖已有分类或蒙版，无法确认时保留人工核查项。
- 可将预览保存为 `page-plan.json`，用 `node scripts/sample-data-cli.mjs --template --plan page-plan.json` 生成本页配置。也可根据 `sampleFields` 手动选择需要补充的样本。例如表单页可用 `node scripts/sample-data-cli.mjs --template --fields form,button,text` 预览输入、按钮和文案数据。根据实际限制调整参数，再用 `--config` 生成隔离输入。数据要通过当前 App 渲染并重新采集，不能把模板算作实测。
- 在 `scenarios.scope.basis` 写明本页适用的交互及依据。例如“设计和实机均只提供账号、密码和提交按钮，校验与提交分别见 P3、P4”。无专项时保留空的 `scope.candidates`，其他操作仍用实际步骤登记独立测点。空白、“未命中”或“未核实”均不能结案。
- 对照 `scope.candidates` 逐项核实。图层未识别但确实适用时，可按需取模板。例如上传页使用 `node scripts/scenario-cli.mjs --template --include progress`。复制所需段到已有 `scenarios` 下，把对应键补入候选列表。要查看全部模板可用 `--include tabs,footer,progress`。保留原表的状态、采集编号和已填项目。旧表若有三个完整专项且无 `scope`，仍按旧格式逐项核验。

`plan-review` 在核对表保留 `inventory` 和 `scenarios`。先独立列设计与实图所见，再按同一页面、区域、状态给对应元素起相同的唯一 ID。文字、图标和背景分开。同名的不同实例加行号或位置。用原图复核自绘图形，运行树未列出时勿直接报缺失。

1. **双向清点。** 保留生成的 `state_id` 和 `run_id`。例如设计的 `expected` 为 `["field.label","field.input","field.clear"]`，实际的 `observed` 为 `["field.label","field.input"]`，工具会提示缺少 `field.clear`。未核实项列入 `unverified`。每个差异在 `inventory.resolutions` 数组单列 `{"id":"field.clear","point":"P8"}`，关联本次独立的 `appearance` 问题测点，写清 `issue_id` 和原因。核实为合理差异才可改用 `{"id":"field.clear","reason":"具体设计或状态依据"}`。两侧都空时须写明 `inventory.reason`。
2. **按实际范围选场景。** `hints` 仅标记候选图层，须主动补查未识别的控件。每个适用场景用独立的 `interaction` 测点填 `point`，在 `basis` 指明设计、行为依据和参照页面，`sourceEvidence` 指向本次真实运行布局或任务进度原件。无此功能或明确不在本轮范围时，保留候选键，在该组只填具体 `skipReason`，可保留 `hints`，例如 `{"skipReason":"设计仅有两个固定页签，不能增减或横滚，切换结果见 P5"}`。缺样本或没测到要保留缺口。
3. **关联画面。** 依模板顺序填 `samples`，每步写 `file` 和严格递增的 `atMs`（相对操作开始的毫秒数，使用同一录屏时为播放位置）。每步取不同的非交错 8 位 RGB/RGBA PNG，或同一 MP4/MOV 的不同时间点。主截图已登记，其他图和原始数据用 `other`，录屏用 `video`。核对表内文件相对清单目录，每份不超过 32 MiB。真实与模拟数据分开登记。核实录屏时间、布局来源与操作是否一致，原始文件若有采集、状态或构建编号，必须对应本轮。
4. **统一测量依据。** 对分组和底栏填运行单位 `unit`（`dp`、`pt` 或 `csspx`），每设计单位对应的运行单位数 `unitsPerDesignUnit` 及依据 `scaleReason`。只用真实布局边界，禁止按截图宽度倒推。设计值随当前节点填写。工具用 0.5 个运行单位筛选数值差异和临界宽度，最终判断遵循本轮设计要求。

下列模板分别用于数量可变且可横滚的选项组、与滚动内容共存的固定操作区和可核实完成比例的任务。只有当前设计或明确需求规定进度环时才检查环形变化。设计只要求等待动画时，说明依据并核查出现、持续、退出与异常恢复。只读数值按内容格式及样式检查。

| 适用场景 | 采集顺序和字段 |
| --- | --- |
| 横向分组 `tabs` | `few → fit → overflow → second → middle → last → return → many`。少量、恰好一屏、刚超出和大量分开取样。记录组数 `count`、视口宽 `viewport`、含边距的内容宽 `content`。从溢出到回首使用同一组数据和视口，至少四组以区分第二项、中间项和末项。记录实际选中序号 `selected`（从 1 开始）、内容是否匹配 `contentMatches`、实际与参照滚动量 `offset` 和 `expectedOffset`。要求与参照页面一致时保留同条件操作证据。按阅读方向统一坐标，首项 `edge` 填 [容器起边, 首标签框起边]，末项填 [末标签框止边, 容器止边]。后值减前值分别与设计的 `firstGap` 和 `lastGap` 比较。 |
| 固定操作区 `footer` | `short → long → scroll → end`。记录列表可视底边 `listBottom`、操作区顶边 `barTop`、按钮背景上下边 `buttonTop` 与 `buttonBottom`、安全内容区底边 `safeBottom`。用按钮顶边减操作区顶边对照设计 `topGap`。短列表和滚到底时另填末行底边 `lastBottom` 及是否完整可操作 `usable`。 |
| 动态进度 `progress` | `start → middle → nearEnd → complete`。原页面跟踪同一 `task`，记录实际完成百分比 `percent`，包含两个递增的非零中间时刻和 100% 完成。按稿填写 `progress.indicator`，例如 `upload.bar`、`sync.percent` 或 `download.ring`。分帧填写 `expected` 和 `observed`，两个中间时刻的设计清单都要列出该 ID。起始或结束时两侧确实均为空则写 `emptyReason`。核对两帧显示和真实进度后填 `nearEnd` 的 `indicatorChange`。可填 `advanced`（同步推进）、`static`（不动）、`missing`（缺失）、`indeterminate`（仅等待动画）或 `mismatch`（与进度不符）。无法判断时保留未完成。 |

以下以可横滚选项组为例，实际执行时换成本轮适用的场景、文件、编号与数据来源。

```sh
node scripts/ledger-cli.mjs attach-evidence evidence/ledger.json --state-id S1 --kind video --file evidence/tabs.mp4 --data-source simulated --note "分组从点击至回首的操作录屏"
node scripts/ledger-cli.mjs attach-evidence evidence/ledger.json --state-id S1 --kind other --file evidence/tabs.json --data-source simulated --note "同次分组容器边界与滚动记录"
node scripts/scenario-cli.mjs --map evidence/map.json
```

`--template` 可单独预览空模板。用 `--map` 查看缺失、多出、测量结果 `readings`、提示 `signals` 和缺口 `gaps`。按提示的 `key` 找到对应场景，在该组 `resolutions` 对象用提示 ID 逐项关联问题，例如 `{"middle.missing.upload.bar":{"point":"P9"}}`。已核实排除时只填具体 `reason`。预览不校验证据真实性或给出验收结论。正式执行 `finish-review` 和 `status` 时再检查测点、文件登记与内容哈希。仍须逐帧核对原件，程序不会自行操作手机、识别所有图形或证明视频内容。旧材料保留原样，缺少新检查记录时另建复验状态。
