# BreadMap · 把嘉立创EDA原理图变成能照着接的面包板接线图

> 嘉立创EDA AI 生态热身赛 · 工具生态赛道 · 话题 `#嘉立创EDA AI生态热身赛`
> 零第三方依赖的 Node.js CLI：只读 `.eprj3` 工程，输出 **单文件交互式面包板接线图 + 搭建步骤 + 连通性自检报告**。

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
| `breadmap build <工程目录 \| .eprj3> [-o out.html] [--board 830] [--json]` | 解析 → 摆放 → 跳线 → 自检 → 写单文件 HTML（默认 `./breadboard.html`） |
| `breadmap list <工程目录> [--json]` | 只打印器件、引脚与网络（不写文件），可用于核对 |
| `breadmap check <工程目录> [--json]` | 跑完整流程但不写 HTML，自检通过退 0、否则退 1 |

选项 `--board <型号>` 目前只接受 `830`（60 列、4 条电源轨的 830 孔面包板，默认值）；传其它值会打印 `unsupported breadboard "..."` 并以退出码 2 拒绝，绝不悄悄按 830 画错图。

退出码：`0` 成功且自检通过；`1` 解析/摆放/自检失败（错误信息指明原因）；`2` 参数用法或面包板型号错误。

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

预期：`tests 27 / pass 27 / fail 0`。用例覆盖：四个夹具网表逐脚比对（含 555 的 8 器件/22 脚/7 网）、摆放（2 脚跨沟 / 3 脚并排 / DIP 逆序 + 引脚号自然序）、自检抓「多接一根跳线造成短接(SHORT)」/「少一根跳线造成断网(SPLIT)」/「同一器件两脚落在同一连通孔组(PIN_SHORT)」、面包板放不下(ENOSPACE)、`.esch2` 损坏行报错带文件名与行号(EBADRECORD)、设计规则（极性反接告警 POLARITY_SUSPECT、重复位号 DUP_REF、未接引脚 UNCONNECTED_PIN、不支持的封装 UNSUPPORTED_PART）、面包板型号校验(EBOARD)、HTML 渲染、CLI 正常与失败退出码。

## 5. 目标验收表

| 编号 | 目标 | 验收方式 | 状态 |
| --- | --- | --- | --- |
| G1 | 工程解析：读 `.eprj3` 索引 + `.esch2`，得到「器件→引脚→网络」 | 三个夹具的 `list` 输出与官方 `scripts/netlist.js` 逐项一致 | ✅ 已验证 |
| G2 | 自动摆放：2 脚 / 3 脚 / DIP 放合法孔位，冲突时明确报错 | `test/breadmap.test.js` 摆放用例 + ENOSPACE 用例 | ✅ 已验证 |
| G3 | 交互式 HTML/SVG 接线图：列号行号、器件、跳线、点击网络高亮 | `test/fixtures` 三个工程的 `breadboard.html`；`renderHtml` 用例 | ✅ 已验证 |
| G4 | 连通性自检：从摆放+跳线反推网表，逐脚与原理图比对；不一致非 0 退出 | 三个夹具 PASS；SHORT / SPLIT 负例被捕获 | ✅ 已验证 |
| G5 | 搭建步骤清单：插哪、接哪、器件与封装 | HTML「搭建步骤」卡片 + 器件表；`list` 终端输出 | ✅ 已验证 |
| G6 | 可复现：中文 README、验收表、≥3 可运行测试案例、`npm test` 全绿 | 本文件 + `npm test` 27/27 | ✅ 已验证 |
| G8 | 设计规则：极性、重复位号、未接引脚、不支持的封装、面包板型号 | `src/rules.js` `src/support.js` + 对应用例 | ✅ 已验证 |
| G7 | 演示视频 3–5 分钟：读工程 → 出图 → 演示接错自检报红 | 提交时附视频链接 | ⏳ 待录 |

## 6. 工作原理

1. **读工程**（`src/eprj3.js` + `src/netlist.js`）：`.eprj3` 是索引 JSON，指向 `sch/<原理图>/<图页>.esch2`；`.esch2` 每行是 `{"type":"XXX"}||{...}|` 的记录流（COMPONENT / ATTR / WIRE / LINE / PIN / SYMBOL …）。按官方 `easyeda-eprj3-skill`（MIT）的网络解析规则还原网表：导线端点相连、引脚热点落在导线端点才相连、同名 `NET` 标签合并、电源标记按原点命名网络、跨页按位号合并；电源标记与 0 引脚图框不算器件。
2. **摆放**（`src/breadboard.js` + `src/place.js`）：60 列 × 端子条（a–e 一组、f–j 一组）+ 4 条电源轨。2 脚器件跨中心沟独占 1 列；3 脚器件同一竖条并排 3 列；≥4 脚按 DIP：前半引脚在 e 行、后半在 f 行逆序。每个器件后留 1 列空隙；放不下抛出 `ENOSPACE`。
3. **跳线规划**（`src/wire.js`）：每个网络收集它占用的「节点」（竖条或轨）。单节点不用线；多节点优先星形接法（中心节点孔位够时），不够则占用空竖条当转接点串联。每根线两端都取未占用的孔，绝不踩别的引脚。
4. **自检**（`src/check.js` + `src/rules.js` + `src/support.js`）：把跳线两端变成并查集合并，反推每个引脚所在连通组，再与原理图网络比对：同一网络被拆成多组 → `SPLIT`；不同网络被接在一起 → `SHORT`；原理图未连接的脚在板上被接在一起 → `UNCONNECTED_SHORT`；有脚没被摆上板 → `MISSING`；同一器件两脚落进同一连通孔组 → `PIN_SHORT`。摆之前的规则：引脚名里带 A/K、+/− 等极性名的器件，正极落在 GND 网或负极落在 VCC 类电源网 → `POLARITY_SUSPECT` 提醒；重复位号 `DUP_REF`、不支持的封装 `UNSUPPORTED_PART`、同器件重复引脚号 `DUP_PIN` 是错误；原理图里悬空的脚 → `UNCONNECTED_PIN` 提醒。错误 → `ok:false`、退出码 1；提醒只打印不阻塞。
5. **渲染**（`src/render.js`）：生成单文件 HTML，内联 SVG 与少量 JS，无外部资源，离线可用、可打印。

## 7. 已知限制（诚实说明）

- 面包板只建模 830 孔这一种（60 列，4 条电源轨）；其它型号用 `--board` 传入会直接报 `EBOARD`。只用端子条和跳线，**电源轨已画出但暂未用于布线**（跳线可能绕远）。
- 自动摆放只接受 2 脚 / 3 脚 / 偶数脚 DIP（4–28 脚）；其它引脚数报 `UNSUPPORTED_PART` 拒绝，而不是瞎摆。贴片封装在面包板上需要转接板，本工具不处理。
- 极性检查只看引脚名（A/K、CATHODE、+/−、POS/NEG）；引脚名是 `1`/`2` 的符号无从判断，会被当作无极性——这是明确的盲区，不假装检查过。
- 跳线规划只求「连对、不冲突、避开已占孔」，不优化最短线长；线太多时可能占满列而放不下（会明确报错）。
- 只读取 `.eprj3` 原理图，**不检查电路设计本身对不对**（那是 ERC/仿真的职责）。
- 没有调用任何 AI 模型，所有输出由确定性算法产生。

## 8. 项目结构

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
src/cli.js           build / list / check 命令与退出码
test/breadmap.test.js  27 个 node:test 用例
examples/             四个夹具生成的 HTML 接线图样例（可直接浏览器打开）
test/fixtures/{blink,divider,rc-lowpass,555-blink}  四个真实 .eprj3 夹具
```

## 9. 许可与致谢

- 本仓库代码以 **MIT License** 发布（见 `LICENSE`）。
- 网络解析规则参考并移植自官方开源仓库 [easyeda/easyeda-eprj3-skill](https://github.com/easyeda/easyeda-eprj3-skill)（MIT，Copyright (c) 2026 easyeda-eprj3-skill contributors）的 `scripts/lib/netlist.js`，详见 `NOTICE`。
- 测试夹具用该仓库的 `scripts/build.js` 从 design JSON 生成（blink 夹具体积很小，已随仓库提交，可直接复现）。

## 10. 赛事话题

`#嘉立创EDA AI生态热身赛`
