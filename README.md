# UI Review Skill · UI 走查

Compare Figma designs with real screens on Android, iOS and the web. Check visual details, spacing and interactions, then recheck fixes one by one. Keep the report local or deliver it to an authorized Feishu spreadsheet.

用 USB 数据线连接安卓真机，直接对照 Figma 设计稿检查外观、布局和交互。也提供 iOS 和网页走查流程，修复后可按原问题逐条复验。结果可以保存在本地，也可以交付到已授权的飞书表格。

[安装](#安装到-codex) · [USB 连接安卓真机](#用-usb-数据线连接安卓真机) · [飞书安装与授权](references/feishu-setup.md) · [自动建表与核验](references/feishu-delivery.md) · [触发词](#怎么触发) · [使用示例](#常用指令) · [English quick start](#english-quick-start)

## English quick start

1. Choose **Code → Download ZIP** on GitHub and extract the archive. Rename the folder containing `SKILL.md` to `ui-review-skill`.
2. Put that folder in `$CODEX_HOME/skills/` (by default, `~/.codex/skills/`). Keep the subfolders intact. Back up any existing installation outside the skills directory first.
3. Restart Codex and start a new chat. Try the prompt below with a design and test environment you are authorized to use.

> Use $ui-review-skill to compare this Figma design with the running test app. Check the default, selected, empty and long-text states. Report differences and missing evidence in English. Keep all results local.

To invoke it directly, start a message with `$ui-review-skill`. You can also ask “Review this UI against Figma” or “Recheck the reported UI issues.” Specify the design frame, target platform, screen states, and a running test page or redacted screenshots. Name a destination spreadsheet only when you want it updated.

The five passes cover the full screen, missing or extra layers, visual properties, layout measurements and an independent second look. The scripts help collect and cross-check evidence. A reviewer still needs to judge the findings.

The detailed instructions and some command output are in Chinese. Local tools use Node.js. Android capture also requires ADB and a foreground test app on an unlocked device. For Feishu or Lark, [install and authorize the official CLI](references/feishu-setup.md#english-quick-start). Ask “Create a new private review workbook, embed the comparison images and verify the result. Leave existing sheets untouched.” The [delivery command](references/feishu-delivery.md#english-quick-start) previews locally and creates a separate spreadsheet only on explicit request. It downloads each image to check its contents against the source. Existing workbooks have a separate read-only checker. Keep screenshots, design exports, identifiers and credentials out of public repositories and issues.

### What changes when the data changes?

The reviewer checks the full screen, alignment and small details independently before consulting the automated suggestions. A fourth reviewer checks the original images in reverse order. A changed product name can be expected, but a clipped price, a missing badge or a shifted button still needs investigation. The tools keep each candidate and record the evidence for its outcome.

For a fresh review, keep your old evidence and start a new state. The updated workflow requires [four independent observations](references/content-review.md#四份独立目视记录) and a record of applicable interactions. The Android pairing tool uses the local layout XML. It never uploads screenshots. Run `node --test tests/*.test.mjs` to check the tools offline.

### Review a real Android phone over USB

1. Install Node.js and [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools) on the computer running Codex. Install the target build on your test phone.
2. Enable Developer options by tapping **Build number** seven times, then turn on **USB debugging**. Connect the unlocked phone with a **data-capable USB cable** and approve the prompt only for a trusted computer.
3. In the skill directory run `node scripts/collector-cli.mjs discover`. It reports readiness without printing device IDs. On macOS and Linux it can find local ADB processes on non-default ports. Use `--server-port PORT` to select a known local server if discovery is unavailable. When multiple devices are present, confirm the target locally with `--serial SERIAL` or disconnect the others. If you see `unauthorized`, approve the prompt on the phone. If the list is empty, try another data cable or port and check the USB driver.
4. Open the target screen, dismiss notifications and keep the phone unlocked. Use the prompt below. The collector reads only the current Android screen. Navigation needs a person or a separate authorized tool. iOS requires a different setup.

> $ui-review-skill Check the foreground app and build, capture this Android screen and layout over USB, and compare them with my Figma frame. Tell me what differs, how to fix it and what still needs evidence. Keep results local and wait for my “next” before moving on.

### Mixed test data

A screen may contain both real and simulated rows. Use `--data-source mixed --data-note "First row is simulated, remaining rows are real"` for capture and `--data-source mixed` when registering the state. Describe sample groups without personal information. Record each visual check with `runtime.data_source` set to `real`, `simulated` or `mixed`. An unknown source stays unverified. Check live services separately on a fully real screen.

## 安装到 Codex

1. 在 GitHub 选择 **Code → Download ZIP**，解压后将含有 `SKILL.md` 的目录改名为 `ui-review-skill`。
2. 把整个目录放进 `$CODEX_HOME/skills/`。默认位置为用户主目录下的 `.codex/skills/`。如果已有同名版本，先备份到技能目录之外，再决定是否替换。
3. 重启 Codex，打开新对话，输入 `$ui-review-skill`。检查能否看到“UI Review Skill · UI 走查”。

安装后应能直接找到 `ui-review-skill/SKILL.md`。脚本、说明和配置需要保留相对位置。

## 用 USB 数据线连接安卓真机

**在电脑上打开 Codex，在手机上打开待测 App。** 内置采集器通过 USB 读取安卓真机当前页面。安装 Skill 不会自动安装手机应用，也不会自动替你翻遍所有页面。iPhone 不使用这套 ADB 步骤，iOS 和 H5 需要各自的运行与调试工具。

### 1. 准备电脑和手机

- **电脑**需要能运行本地命令的 Codex、Node.js 和 ADB。ADB 是电脑和安卓设备通信的工具，包含在 [Android 官方 Platform-Tools](https://developer.android.com/tools/releases/platform-tools) 中。已有 Android Studio 的用户也可以从 SDK Manager 安装。解压后保留整个工具目录。
- **手机**先安装本轮要验收的测试包，进入测试账号，准备好要看的页面和数据。用一根**支持数据传输**的 USB 线直连电脑。只能充电的线无法采集页面。
- **设计材料**准备好有访问权限的 Figma 画板或导出图、要检查的页面和状态。复验时带上原走查表和目标版本。仅采集当前页无需先提供源码或飞书权限。

### 2. 开启调试并确认连接

1. 手机上进入「设置 → 关于手机」，找到「版本号」（Build number，部分机型在「软件信息」里），连续点按 7 次以启用开发者选项。菜单因品牌而异，参见 [Android 开发者选项](https://developer.android.com/studio/debug/dev-options)。
2. 打开「开发者选项 → USB 调试」，保持手机解锁。看到「允许 USB 调试吗？」时，确认连接的是自己的可信电脑，再在手机上点「允许」。不需要把任何密码、验证码或设备编号发到对话里。
3. 直接把下面这句发给电脑上的 Codex。首次授权弹窗可能在这一步才出现。

> $ui-review-skill 请先检查这台电脑能否使用 Node.js 和 ADB，再确认 USB 连接的安卓真机是否已授权。只告诉我连接状态，不显示设备序列号，先不要截图。

也可以在解压后的 Skill 目录执行下面的命令。它只检查连接，不截屏，不显示设备序列号。

```sh
node scripts/collector-cli.mjs discover
```

看到 `"ready": true` 就可以继续。macOS 和 Linux 能读取本机 ADB 进程时，会检查已启动的本地服务，默认端口没有设备也能找到另一端口的手机。其他环境可使用本机的 ADB 配置，或用 `--server-port 端口号` 指定已知端口。若有多台设备，先确认本次用哪台，再在本机指定 `--serial 设备编号`。不要把编号贴到对话或公开问题中。

手动排查时可在本机执行 `adb devices -l`。如果没有把 ADB 加到环境变量，先在解压后的 `platform-tools` 目录打开终端，macOS 或 Linux 运行 `./adb devices -l`，Windows PowerShell 运行 `.\adb.exe devices -l`。输出中会有设备标识，不要公开整段输出。

| 看到的结果 | 下一步 |
| --- | --- |
| 目标设备后面是 `device` | 连接已获授权。继续核对目标 App、版本与当前页面。 |
| `unauthorized` | 解锁手机，确认电脑可信，允许 USB 调试后再检查。 |
| `offline` 或只有列表标题 | 检查 USB 调试、换数据线或接口、重新插拔。Windows 可能需要厂商 USB 驱动。 |
| 提示找不到 `adb` | 先检查 Platform-Tools 安装位置，再用上面的目录内命令。 |
| 出现多台设备或模拟器 | 先确认目标真机，必要时断开其余测试设备。不要默认选第一台。 |

连接问题可对照 [Android 真机连接指南](https://developer.android.com/studio/run/device) 和 [ADB 文档](https://developer.android.com/tools/adb)。

### 3. 先采一页，再逐个状态检查

在手机上打开目标页面，收起通知，确认屏幕没有私人消息，等加载和动画结束。保持数据线连接、手机亮屏解锁、目标 App 在前台。先在电脑上发送下面的指令。

```text
$ui-review-skill
已用 USB 连接安卓真机，打开了 [测试 App] 的 [页面与状态]。
请先核对前台应用、安装版本和目标设备，再只读采集当前页截图和布局。
对照 [Figma 画板链接]，检查间距、字重、图标和底部操作区。
告诉我哪里有问题、怎么改、哪些还缺证据。只保存在本地。
当前页完成后停下，等我说“下一条”再继续。
```

- 内置采集器只读取当前页。切换页面由你在手机上操作，或由另行授权且可用的操作工具完成。每次切换后重新采集。页面同时含真实和模拟内容时，按下方方法登记。
- 采集器会核对锁屏与前台应用。无法确认时会停止对应采集。布局树有时只提供外层控件，缺少图标资源框或文字行框时，不会用可见轮廓猜间距。
- 需要团队协作时，确认截图已脱敏，再指定飞书表格、工作表和可写范围。结束后拔掉数据线，不再调试时关闭 USB 调试，必要时在手机上撤销电脑授权。

### 4. 同一屏既有真实内容又有测试数据

告诉 Codex 哪些条目是模拟的即可。例如这样描述。

> 第一张卡片是我造的长标题数据，其余卡片来自网站。请按混合数据走查，检查每张卡片的标题与副标题间距，只验证界面。

采集时选择 `mixed` 并简述哪些内容是模拟的。逐项保留来源后，界面差异可以正常登记。真实接口、同步和下载结果要单独在真实数据下验证。无法辨认来源时保留为 `unknown`，不猜测。具体命令见[采集与登记示例](references/local-collector.md#连接和混合数据示例)。

## 怎么触发

**最稳的方式是输入 `$ui-review-skill`，后面跟上本次要检查的页面和要求。** 有多个相似 Skill 时，建议直接点名。也可以用下面的自然语言描述任务，Codex 会根据上下文选择合适的 Skill。

| 你想做什么 | 中文触发示例 | English examples |
| --- | --- | --- |
| 初次检查 | 帮我做 UI 走查 | Review this UI against Figma |
| 核对设计还原度 | 对照设计稿检查页面还原度 | Check design fidelity |
| 查漏 | 帮我补查遗漏的页面和状态 | Check for missed UI states |
| 修复后复查 | 按走查表逐条复验 | Recheck the reported UI issues |
| 整理交付 | 整理 UI 走查结果，更新飞书走查表 | Prepare a Feishu UI review report |

## 第一次怎么用

1. **给设计和范围。** 提供 Figma 页面或画板链接，写明平台、模块和需要检查的状态。如果要验交互规则，再提供需求说明。
2. **给实际页面。** 打开手机里的测试页面，或提供测试网址、已脱敏的截图或录屏。只有截图时可先查外观，精确布局、动态交互和版本验收需要补充对应证据。
3. **说清交付方式。** 可以只看本地问题清单。需要写飞书时，再指定表格、工作表和允许更新的范围。复查时补充原问题清单、目标版本和本轮测试包。如需核查代码，再提供仓库和分支。
4. **检查结果。** 每项应写清页面与状态、哪里错了、怎么改。缺少证据的项目单独列出。看到截图或运行完工具，不代表已经验收通过。

复制下面这段，把方括号换成你的实际资料即可。

```text
$ui-review-skill
请对照 [Figma 画板链接] 检查 [Android / iOS / H5] 的 [页面名称]。
实际页面是 [已打开的测试页面、测试网址或附件]。
重点看 [默认、选中、空状态、加载失败]，检查间距、字重、图标和交互。
先把问题和需要补查的内容列在本地，等我确认后再写飞书。
```

如果没触发，先检查安装目录有没有多套一层文件夹，再重启 Codex、打开新对话并输入 `$ui-review-skill`。不要把登录信息发给助手。

## 常用指令

**首次走查**

> 用 $ui-review-skill 对照我提供的 Figma 页面和 Android 测试包，检查筛选面板的默认、选中、空结果和长文案状态。先列出检查范围，结果只保存在本地。

**逐条复验**

> 用 $ui-review-skill 按原表顺序复验。先核实运行版本，使用源码时重新获取目标分支。一次只打开一个问题对应的页面，我确认后再继续，不自动改表。

## 把走查结果交付到飞书

**第一次使用**，先看[飞书 CLI 安装、登录与授权](references/feishu-setup.md)。每位同事用自己的飞书账号在电脑上授权。只做本地走查可以跳过。

**需要一份新表时**，直接告诉 Codex

> 用 $ui-review-skill 把这轮结果写入新建的飞书测试表，按功能分工作表，待确认项单独放。插入已脱敏的设计稿和真机对比图，回读校验后给我链接。保留原表。

Codex 会整理本轮清单，预检后新建八列表格，填入说明、设计链接、单元格图片和原生彩色状态标签。待确认项的修复状态留空。写完逐行核对，再下载每张图与本地原图比对。最后打开网页检查可读性。

**只想先看看**，可以说“先在本地预览飞书走查表，不要上传”。已有交付回执时，可以说“只复核刚才新建的表，别再建一份”。

**复查原表时**，给出已有表格、分页和允许操作的范围。独立建表命令不接受旧表地址。只读检查可直接使用回查工具。修改原表需通过另行授权的编辑操作保留开发进度、修复人和备注。

[查看清单示例、执行命令及失败处理](references/feishu-delivery.md)

## 每个页面状态怎么查

| 顺序 | 检查内容 | 需要留下的记录 |
| --- | --- | --- |
| 1 | 并排看两张无标注全图，包含底部与四角 | 初看疑点 |
| 2 | 逐层核对组件、装饰、遮罩、分隔线 | 缺失、多余和需要补查的元素 |
| 3 | 按元素核对字重、颜色、尺寸、圆角与交互状态 | 设计依据、运行表现 |
| 4 | 按实际布局边界核对整体位置、局部间距与对齐 | 两端参照边、数值来源、证据缺口 |
| 5 | 由未见旧结论的复审者反向检查原图 | 新疑点及核验结果，或未完成原因 |

例如检查图标与文字的间距，先定位完整图标资源框与文字布局框，再核对两条边。只有截图时可以记录外观疑点，不能把图形轮廓间的空白当成开发设置。程序提示只辅助定位，仍需人工结合设计和运行证据作出判断。

### 内容变了，哪些地方还要查？

商品名称、头像、时间和价格都可能随数据变化。先按当前设计选择检查项，再核对变化有没有影响界面。比如商品名变长后，要检查标题有没有挤掉价格，按钮是否仍然对齐，文字截断是否符合设计。

| 要查什么 | 怎么核对 |
| --- | --- |
| 元素与内容 | 结合设计图层和 Android 实际布局建议配对。重名、缺失或用途不明的元素留给审阅者核实。 |
| 整页对齐 | 沿左右边线检查导航、列表和底栏，再看同排元素的中心。图标按资源框测量，点击区单独核实。 |
| 操作过程 | 只检查当前页面涉及的状态。例如切换标签前后的位置、进度反馈、滚动时底栏是否挡住内容。 |
| 独立复核 | 整屏、对齐和细节分别看无标注原图，最后独立反查。缺少独立记录或证据的项目保留为未测。 |

可以直接这样说

> 用 $ui-review-skill 对照这张 Figma 和安卓真机检查商品列表。商品名称和配图可以变化，重点看长标题、价格格式、角标、首尾边距和底部按钮。每个问题说清哪里错了、怎么改，没测到的单列。

升级后请保留旧清单和原图。新一轮检查另建状态，按[四份独立目视记录](references/content-review.md#四份独立目视记录)准备输入。旧记录缺少的观察需要重新核实。详见[内容核对、模拟数据和案例回归](references/content-review.md)及[布局与操作过程](references/local-collector.md#子元素与操作过程)。

## 环境与工具

规则适用于 Android、iOS 和 H5。内置命令行工具使用 Node.js 内置模块，可先用 Node.js 20 运行下列帮助命令，无需安装 npm 包。各项外部能力按任务准备。

| 能力 | 使用条件 |
| --- | --- |
| Android 当前页采集 | 已授权的 ADB、已解锁的测试设备，目标应用在前台。采集器不操作页面。 |
| 设计证据与图层清单 | 授权读取的 Figma 节点数据。导入工具读取本地文件。 |
| 原图差异提示 | 两张同状态的非交错 8 位 RGB 或 RGBA PNG。 |
| 五轮记录与覆盖检查 | 本地清单和对应的证据文件。 |
| 飞书交付 | [配置官方 lark-cli](references/feishu-setup.md) 后，可新建表格、写入、下载比对图片和回读。已有表可单独只读检查。 |
| iOS 与 H5 | 分别准备适用的运行设备和调试工具，内置 Android 采集器不适用。 |

在本目录运行以下命令可以查看用法，无需连接设备或登录服务。

```sh
node scripts/collector-cli.mjs --help
node scripts/ledger-cli.mjs --help
node scripts/visual-diff-cli.mjs --help
node scripts/content-cli.mjs --help
node scripts/scenario-cli.mjs --help
node scripts/sample-data-cli.mjs --help
node scripts/benchmark-cli.mjs --help
node scripts/feishu-delivery-cli.mjs --help
```

在仓库根目录执行 `node --test tests/*.test.mjs` 可运行离线测试。[案例库](references/benchmark-cases.json)提供 14 类元素的 30 对异常与正常对照判据。真实画面、运行记录和盲测结果需按各自项目另行准备。

## 保护走查资料

- 优先使用测试账号和模拟样本。采集前检查通知、键盘和系统浮层，截图可能包含其他应用的信息。
- 把截图、界面层级、设计响应、设备信息和清单保存在仓库外的私有目录。命令输出也可能包含文件路径和页面信息。不要将这些内容提交到公开仓库或公开讨论。
- 使用已授权的外部工具登录。不要把密码、访问令牌或私钥写进提示词或配置文件。飞书回查的 `--token` 参数指表格文档标识，只在本机使用。
- 交付前检查接收范围、文件内容和链接可见性。只有用户指定了目标或明确要求新建表格时才写入。交付清单和回执放在仓库外。

[主流程与交付格式](SKILL.md) · [五轮检查](references/five-pass-review.md) · [测量与防遗漏清单](references/point-by-point-review.md) · [本机采集和命令说明](references/local-collector.md)
