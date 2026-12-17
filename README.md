# BreadMap · 把嘉立创EDA原理图变成能照着接的面包板接线图

> 嘉立创EDA AI 生态热身赛 · 工具生态赛道 · 话题 `#嘉立创EDA AI生态热身赛`
> 零第三方依赖的 Node.js CLI：只读 `.eprj3` 工程，输出 **单文件交互式面包板接线图 + 搭建步骤 + 连通性自检报告**。
>
> 🎬 演示视频（3 分 04 秒，[docs/breadmap-demo.mp4](docs/breadmap-demo.mp4)，由代码逐帧渲染 + 合成旁白）：读工程 → 自动摆放 → 规划跳线 → 反推自检 → 接错排障 → 画进 HTML。

## 1. 场景与痛点

拿到一张原理图（尤其是 AI 生成的 `.eprj3`），要把它接到面包板上时：哪个脚插哪一列、哪个器件跨中间沟、GND 接哪、跳线从哪到哪，全靠人脑对应；接错了也看不出来。网上的面包板图是死图片，改一个引脚就得重画。

BreadMap 一条命令解决三件事：
1. **自动摆放**：把原理图里的器件插到 60 列面包板上（2 脚跨中心沟、3 脚并排、≥4 脚按 DIP 跨沟）；
2. **自动布线**：按原理图网络用跳线把需要连的竖条接起来，并避开已占用的孔；
3. **可信**：把生成的摆放 + 跳线**反过来推导一遍连通性**，逐脚和原理图网表比对，不一致就报错并非 0 退出。这是本项目最重要的设计：**图不是「画出来看着像」，而是被机器验证过和原理图电气等价**。

不做什么：不生成、不修改原理图或 PCB；不做 DRC/ERC、不做仿真、不做 PCB 布局布线；不依赖任何大模型 API（没有 key 也能完整跑通，结果完全确定、可复现）。

## 2. 安装

需要 Node.js ≥ 18（本项目 0 运行时依赖，`npm install` 可跳过）。

```bash
git clone <本仓库地址>
cd breadmap
node --version        # v18+
node bin/breadmap.js --help
```

也可以全局链接：`npm link` 之后直接使用 `breadmap` 命令（下文用 `node bin/breadmap.js` 演示）。

## 3. 运行命令与预期结果

### 3.1 一键出图

```bash
node bin/breadmap.js build test/fixtures/blink -o breadboard.html
```

预期输出（原文）：

```
BreadMap 0.1.0 — blink (1 张原理图页)
  器件 3 · 引脚 6 · 网络 3 · 跳线 3
  自检: PASS — 由面包板连接反推的网表与原理图一致
  已写出: <你的路径>/breadboard.html
```

用浏览器打开生成的 `breadboard.html`：
- 画出 60 列面包板（a–j 行、上下电源轨、列号每 5 列标注），器件框 + 引脚圆点（按所属网络着色）、跳线为曲线；
- **点击网络** 可高亮该网络全部引脚与跳线，其余变淡；
- 下方有「搭建步骤」（插哪个器件、哪只脚插哪一行哪一列、跳线从哪到哪）、网络表、器件引脚表、自检状态。

### 3.2 其他命令

| 命令 | 作用 |
| --- | --- |
| `breadmap build <工程目录 \| .eprj3> [-o out.html] [--board 830] [--observe 观测.json] [--json]` | 解析 → 摆放 → 跳线 → 自检 → 写单文件 HTML（默认 `./breadboard.html`）；给了 `--observe` 会把诊断结果画进 HTML（红色错误圈 + 诊断卡片） |
| `breadmap list <工程目录> [--json]` | 只打印器件、引脚与网络（不写文件），可用于核对 |
| `breadmap check <工程目录> [--json]` | 跑完整流程但不写 HTML，自检通过退 0、否则退 1 |
| `breadmap diagnose <工程目录> --observe <观测.json> [--json]` | 把实际（或模拟）接线观测与原理图逐脚比对，列出问题并给出经模拟验证的修复步骤（见第 5 节） |

选项 `--board <型号>` 目前只接受 `830`（60 列、4 条电源轨的 830 孔面包板，默认值）；传其它值会打印 `unsupported breadboard "..."` 并以退出码 2 拒绝，绝不悄悄按 830 画错图。

退出码：`0` 成功且自检通过；`1` 解析/摆放/自检失败（错误信息指明原因）；`2` 参数用法、面包板型号或观测文件错误。

### 3.3 预期结果（`blink` 的 `list`）

```
器件:
  J1 (CTRL): 1=CTRL 2=GND
  R1 (RES): 1=CTRL 2=LED_A
  D1 (LED): 1=LED_A 2=GND
网络:
  CTRL: J1.1, R1.1
  GND: J1.2, D1.2
  LED_A: R1.2, D1.1
```

摆放：J1 第 1 列（1e/1f）、R1 第 3 列（3e/3f）、D1 第 5 列（5e/5f）；跳线 3 根：CTRL 1a→3a、GND 1g→5a、LED_A 3g→5g。

## 4. 四个可运行测试案例（`test/fixtures/`）

四个夹具都是真实的嘉立创EDA专业版 `.eprj3` 工程（由官方 `easyeda-eprj3-skill` 的 `scripts/build.js` 从 design.json 生成，另用官方 `scripts/netlist.js` 逐脚核对过网络）。

### 案例 1：blink（LED 呼吸灯核心电路）

```bash
node bin/breadmap.js build test/fixtures/blink -o /tmp/blink.html
node bin/breadmap.js check test/fixtures/blink
```

预期：
- `blink (1 张原理图页) / 器件 3 · 引脚 6 · 网络 3 · 跳线 3 / 自检: PASS`
- 网络：CTRL = J1.1 R1.1；GND = J1.2 D1.2；LED_A = R1.2 D1.1（exit 0）

### 案例 2：divider（电阻分压，含 VCC/GND 电源标记）

```bash
node bin/breadmap.js build test/fixtures/divider -o /tmp/divider.html
```

预期：
- `divider (1 张原理图页) / 器件 2 · 引脚 4 · 网络 3 · 跳线 1 / 自检: PASS`
- 网络：VIN = R1.1（单脚网络，不需要跳线）；DIV_MID = R1.2 R2.1；GND = R2.2（exit 0）

### 案例 3：rc-lowpass（RC 低通滤波器，4 器件 / 3 网络）

```bash
node bin/breadmap.js build test/fixtures/rc-lowpass -o /tmp/rc-lowpass.html
```

预期：
- `rc-lowpass (1 张原理图页) / 器件 4 · 引脚 8 · 网络 3 · 跳线 5 / 自检: PASS`
- 网络：SIG_IN = J1.1 R1.1；SIG_OUT = C1.1 J2.1 R1.2；GND = C1.2 J1.2 J2.2（exit 0）

### 案例 4：555-blink（NE555 无稳态呼吸灯，8 器件 / 22 引脚 / 7 网络）

按官方练手题（锂电池 + Type-C 充电的 555 呼吸灯）搭的核心 555 振荡 + LED 部分：J1 电源、U1 NE555（DIP8）、R1/R2/R3、C1/C2、D1。

```bash
node bin/breadmap.js build test/fixtures/555-blink -o /tmp/555.html
node bin/breadmap.js check test/fixtures/555-blink
```

预期：
- `555-blink (1 张原理图页) / 器件 8 · 引脚 22 · 网络 7 · 跳线 15 / 自检: PASS`（exit 0，无提醒）
- 网络：VCC = J1.1 U1.4 U1.8 R1.1；GND = J1.2 U1.1 C1.2 C2.2 D1.2；TMR = U1.2 U1.6 R2.2 C1.1；DISCH = U1.7 R1.2 R2.1；OUT = U1.3 R3.1；LED_A = R3.2 D1.1；CTRL = U1.5 C2.1
- U1 按真实 DIP8 方向摆放：1 脚最左上（3e），4 脚 6e，5 脚 6f，8 脚 3f（从顶上往下看顺时针数）

### 自动化测试（含负例）

```bash
npm test
```

预期：`tests 39 / pass 39 / fail 0`。用例覆盖：四个夹具网表逐脚比对（含 555 的 8 器件/22 脚/7 网）、摆放（2 脚跨沟 / 3 脚并排 / DIP 逆序 + 引脚号自然序）、自检抓「多接一根跳线造成短接(SHORT)」/「少一根跳线造成断网(SPLIT)」/「同一器件两脚落在同一连通孔组(PIN_SHORT)」、面包板放不下(ENOSPACE)、`.esch2` 损坏行报错带文件名与行号(EBADRECORD)、设计规则（极性反接告警 POLARITY_SUSPECT、重复位号 DUP_REF、未接引脚 UNCONNECTED_PIN、不支持的封装 UNSUPPORTED_PART）、面包板型号校验(EBOARD)、HTML 渲染、CLI 正常与失败退出码；阶段二 10 个用例：观测健康/缺跳线/多跳线/反插 LED/未插 LED/探针矛盾不猜/移走电阻、观测 JSON 校验码、数组引脚与 jumpers 替换语义、CLI diagnose 0/1/2 退出码；阶段三 2 个用例：诊断 HTML（红圈/诊断卡片/可点问题条）、`build --observe` 健康退 0 与故障退 1 且写出诊断 HTML。

## 5. 排障闭环：观测 JSON 与 diagnose

照着接线图搭完，实际板子可能接错。`diagnose` 读一份**观测 JSON**（哪些引脚插在哪个孔、实际插了哪些跳线、万用表导通探测结果），把它和 830 面包板内部连通性（同列 a–e / f–j、电源轨）合并，重新推导每个引脚落在哪个网络，再与原理图逐脚比较。

**观测 JSON 格式**（全部字段可省；格式错误会以退出码 2 拒绝，不会瞎猜）：

```json
{
  "board": "830",
  "note": "自由文本备注",
  "parts": [{ "ref": "D1", "pins": { "1": "18e", "2": "18f" } }],
  "jumpers": [{ "from": "1g", "to": "3a" }],
  "probes": [{ "from": "1a", "to": "3a", "connected": true }]
}
```

- `parts`：只写要覆盖的器件引脚孔位，没写的沿用计划摆放；孔位写 `null` 表示没插；`pins` 也可写成按引脚号顺序排列的数组。
- `jumpers`：**一旦给出就整体替换**计划跳线（`[]` 表示一根都没插）；不写则沿用计划跳线。
- `probes`：导通探测；`connected: true` 会合并两端，`connected: false` 而证据显示两端其实连通 → `PROBE_CONFLICT`。
- 校验错误码：`EOBS`（结构不对）、`EBADHOLE`（孔位不存在）、`EUNKNOWN_REF`、`EUNKNOWN_PIN`、`HOLE_CONFLICT`（两脚同孔）、`EBOARD`（板型号不一致）。

**输出的问题码**：`UNPLACED`（没插）、`SPLIT`（同一网络被拆成多组）+ `UNCONNECTED`（单脚孤组）、`SHORT`（不同网络被接在一起）、`UNCONNECTED_SHORT`（未接脚互相连上）、`REVERSED`（极性器件正负脚所在组互换）、`PROBE_CONFLICT`（探测与其它证据矛盾）、`MISPLACED`（插在别处，提醒级）。

**修复建议**：对「拔跳线 / 加跳线（取空孔）/ 对调极性器件两脚 / 把脚插回计划孔位」逐个模拟，每步选问题数下降最多的一个，迭代到无错或无法再降；每一步都报告「问题 X → Y」。当只剩 `PROBE_CONFLICT` 时不改计划，直接说「无法确定，请手工排查」。

**模拟观测示例**（⚠️ 由计划跳线生成，**不是实物测量**）：

```bash
node bin/breadmap.js diagnose test/fixtures/555-blink --observe examples/555-blink.observations.simulated.json
node bin/breadmap.js diagnose test/fixtures/555-blink --observe examples/555-blink.observations-broken.simulated.json
```

第二个文件删掉了 GND 跳线 1g → 3a，预期输出（原文，exit 1）：

```
BreadMap 0.1.0 Lab 诊断 — 555-blink
  计划: 器件 8 · 跳线 15 · 自检 PASS
  观测: 跳线 14（用户提供，替换计划跳线） · 导通探测 0 · 明确给出孔位的引脚 0
  备注: 模拟观测（由计划跳线删掉一根 GND 跳线 1g → 3a，未做实物验证）；运行: ...
  诊断: 发现 2 个问题
    [SPLIT] network GND is split over 2 groups: J1.2, C1.2, C2.2, D1.2 | U1.1
    [UNCONNECTED] GND: U1.1 is electrically alone in its group
  建议修复（每一行都经模拟验证：改动后问题减少）:
    1. 加一根跳线 1g → 3a（网络 GND） — 问题 2 → 0
```

退出码：诊断无错 `0`；有错 `1`；缺 `--observe` / 读不到 / JSON 坏 / 观测字段无效 `2`。

**画进 HTML**：`build ... --observe 观测.json` 会把每个问题涉及的引脚/孔位画上红圈（提醒级为橙圈），并在页面顶部多出一张「诊断（观测 vs 原理图）」卡片：问题列表（点击某条只高亮它牵涉的引脚）+ 经模拟验证的修复步骤 + 剩余问题。示例成品：`examples/555-blink.diagnosed-broken.breadboard.html`（由模拟观测生成，`build` 退出码 1 但 HTML 照常写出）。

**一键演示**（实测全流程冒烟，用于录视频）：

```bash
npm run demo
```

依次跑四个夹具的 `check` + `build`（输出到 `out/demo/`）、555 的健康/故障 `diagnose`、带诊断的 `build`、`--board 400` 拒绝，并核对每个命令的退出码（0/1/2）；不符合时脚本自身以非 0 退出。

## 6. 目标验收表

| 编号 | 目标 | 验收方式 | 状态 |
| --- | --- | --- | --- |
| G1 | 工程解析：读 `.eprj3` 索引 + `.esch2`，得到「器件→引脚→网络」 | 三个夹具的 `list` 输出与官方 `scripts/netlist.js` 逐项一致 | ✅ 已验证 |
| G2 | 自动摆放：2 脚 / 3 脚 / DIP 放合法孔位，冲突时明确报错 | `test/breadmap.test.js` 摆放用例 + ENOSPACE 用例 | ✅ 已验证 |
| G3 | 交互式 HTML/SVG 接线图：列号行号、器件、跳线、点击网络高亮 | `test/fixtures` 三个工程的 `breadboard.html`；`renderHtml` 用例 | ✅ 已验证 |
| G4 | 连通性自检：从摆放+跳线反推网表，逐脚与原理图比对；不一致非 0 退出 | 三个夹具 PASS；SHORT / SPLIT 负例被捕获 | ✅ 已验证 |
| G5 | 搭建步骤清单：插哪、接哪、器件与封装 | HTML「搭建步骤」卡片 + 器件表；`list` 终端输出 | ✅ 已验证 |
| G6 | 可复现：中文 README、验收表、≥3 可运行测试案例、`npm test` 全绿 | 本文件 + `npm test` 39/39 | ✅ 已验证 |
| G8 | 设计规则：极性、重复位号、未接引脚、不支持的封装、面包板型号 | `src/rules.js` `src/support.js` + 对应用例 | ✅ 已验证 |
| G9 | 排障闭环：观测 JSON → 重推网络 → 逐脚比较 → 最少修复步骤；不确定不猜 | `src/observe.js` `src/diagnose.js` + 10 个 diagnose 用例 + `examples/*.simulated.json` | ✅ 已用模拟观测验证（未做实物） |
| G10 | HTML 联动：错误画进接线图（红圈/橙圈），点问题条高亮对应引脚 | render 用例 + `examples/555-blink.diagnosed-broken.breadboard.html` | ✅ 已验证 |
| G7 | 演示视频 3–5 分钟：读工程 → 出图 → 演示接错自检报红 | [docs/breadmap-demo.mp4](docs/breadmap-demo.mp4)（3 分 04 秒，183.7s，1920×1080@30） | ✅ 已完成 |

## 7. 工作原理

1. **读工程**（`src/eprj3.js` + `src/netlist.js`）：`.eprj3` 是索引 JSON，指向 `sch/<原理图>/<图页>.esch2`；`.esch2` 每行是 `{"type":"XXX"}||{...}|` 的记录流（COMPONENT / ATTR / WIRE / LINE / PIN / SYMBOL …）。按官方 `easyeda-eprj3-skill`（MIT）的网络解析规则还原网表：导线端点相连、引脚热点落在导线端点才相连、同名 `NET` 标签合并、电源标记按原点命名网络、跨页按位号合并；电源标记与 0 引脚图框不算器件。
2. **摆放**（`src/breadboard.js` + `src/place.js`）：60 列 × 端子条（a–e 一组、f–j 一组）+ 4 条电源轨。2 脚器件跨中心沟独占 1 列；3 脚器件同一竖条并排 3 列；≥4 脚按 DIP：前半引脚在 e 行、后半在 f 行逆序。每个器件后留 1 列空隙；放不下抛出 `ENOSPACE`。
3. **跳线规划**（`src/wire.js`）：每个网络收集它占用的「节点」（竖条或轨）。单节点不用线；多节点优先星形接法（中心节点孔位够时），不够则占用空竖条当转接点串联。每根线两端都取未占用的孔，绝不踩别的引脚。
4. **自检**（`src/check.js` + `src/rules.js` + `src/support.js`）：把跳线两端变成并查集合并，反推每个引脚所在连通组，再与原理图网络比对：同一网络被拆成多组 → `SPLIT`；不同网络被接在一起 → `SHORT`；原理图未连接的脚在板上被接在一起 → `UNCONNECTED_SHORT`；有脚没被摆上板 → `MISSING`；同一器件两脚落进同一连通孔组 → `PIN_SHORT`。摆之前的规则：引脚名里带 A/K、+/− 等极性名的器件，正极落在 GND 网或负极落在 VCC 类电源网 → `POLARITY_SUSPECT` 提醒；重复位号 `DUP_REF`、不支持的封装 `UNSUPPORTED_PART`、同器件重复引脚号 `DUP_PIN` 是错误；原理图里悬空的脚 → `UNCONNECTED_PIN` 提醒。错误 → `ok:false`、退出码 1；提醒只打印不阻塞。
5. **渲染**（`src/render.js`）：生成单文件 HTML，内联 SVG 与少量 JS，无外部资源，离线可用、可打印；传入诊断结果时在 SVG 上叠加红/橙圈，并输出可点击的问题列表（`body.issuefocus` 联动高亮）。
6. **排障诊断**（`src/observe.js` + `src/diagnose.js`）：读观测 JSON 并校验；引脚孔 → 面包板节点、跳线两端并查集合并、`connected:true` 的探针再合并；按连通组重推网络，逐网比对拆/短/反/未插；贪心模拟修复，只给出确实让问题数下降的步骤。

## 8. 已知限制（诚实说明）

- 面包板只建模 830 孔这一种（60 列，4 条电源轨）；其它型号用 `--board` 传入会直接报 `EBOARD`。只用端子条和跳线，**电源轨已画出但暂未用于布线**（跳线可能绕远）。
- 自动摆放只接受 2 脚 / 3 脚 / 偶数脚 DIP（4–28 脚）；其它引脚数报 `UNSUPPORTED_PART` 拒绝，而不是瞎摆。贴片封装在面包板上需要转接板，本工具不处理。
- 极性检查只看引脚名（A/K、CATHODE、+/−、POS/NEG）；引脚名是 `1`/`2` 的符号无从判断，会被当作无极性——这是明确的盲区，不假装检查过。
- 跳线规划只求「连对、不冲突、避开已占孔」，不优化最短线长；线太多时可能占满列而放不下（会明确报错）。
- 只读取 `.eprj3` 原理图，**不检查电路设计本身对不对**（那是 ERC/仿真的职责）。
- 没有实物硬件的自动采集：`diagnose` 吃的是手填/脚本生成的观测 JSON；仓库里的示例是**由计划跳线模拟生成的观测**，已在 note 与 README 中标注，未做实物验证。
- 修复建议是贪心模拟（每步选问题数下降最多的候选），不保证全局最优；当只剩 `PROBE_CONFLICT`（探针说没通、其它证据说通了）时直接不给修复，避免乱拔跳线。
- 没有调用任何 AI 模型，所有输出由确定性算法产生。

## 9. 项目结构

```
bin/breadmap.js      CLI 入口
src/eprj3.js         .esch2 记录流解析
src/netlist.js       原理图网表还原（.eprj3 → 器件/引脚/网络）
src/breadboard.js    面包板孔位模型与节点
src/place.js         自动摆放
src/wire.js          跳线规划
src/check.js         连通性自检（反向推导）
src/rules.js         设计规则（重复位号 / 不支持的封装 / 极性 / 悬空脚）
src/support.js       硬件支持范围（830 孔面包板、可摆放封装、极性识别）
src/render.js        单文件 HTML/SVG 渲染
src/observe.js       实际接线观测 JSON 校验与规范化
src/diagnose.js      连通性重推、逐脚诊断、模拟修复建议
src/cli.js           build / list / check / diagnose 命令与退出码
scripts/demo.js      npm run demo：全流程冒烟 + 生成 out/demo HTML
test/breadmap.test.js  39 个 node:test 用例
examples/             四个夹具生成的 HTML 接线图样例 + 555 模拟观测 JSON + 带诊断标注的 HTML
.github/workflows/ci.yml  GitHub Actions：Node 18/20/22/24 上 npm test + npm run demo
test/fixtures/{blink,divider,rc-lowpass,555-blink}  四个真实 .eprj3 夹具
docs/breadmap-demo.mp4  演示视频（Canvas 逐帧渲染 + 旁白/配乐合成，非录屏）
```

## 10. 许可与致谢

- 本仓库代码以 **MIT License** 发布（见 `LICENSE`）。
- 网络解析规则参考并移植自官方开源仓库 [easyeda/easyeda-eprj3-skill](https://github.com/easyeda/easyeda-eprj3-skill)（MIT，Copyright (c) 2026 easyeda-eprj3-skill contributors）的 `scripts/lib/netlist.js`，详见 `NOTICE`。
- 测试夹具用该仓库的 `scripts/build.js` 从 design JSON 生成（blink 夹具体积很小，已随仓库提交，可直接复现）。

## 11. 赛事话题

`#嘉立创EDA AI生态热身赛`
