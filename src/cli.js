'use strict';

const fs = require('fs');
const path = require('path');
const { projectNetlist } = require('./netlist');
const { createBoard } = require('./breadboard');
const { placeComponents } = require('./place');
const { planWires } = require('./wire');
const { checkDesign } = require('./check');
const { resolveBoard } = require('./support');
const { renderHtml } = require('./render');
const pkg = require('../package.json');

function usage() {
  return [
    'breadmap ' + pkg.version,
    '把嘉立创EDA专业版 .eprj3 工程转换成面包板接线图，并做连通性自检。',
    '',
    '用法:',
    '  breadmap build <工程目录|.eprj3> [-o out.html] [--board 830] [--json]',
    '  breadmap list  <工程目录|.eprj3> [--board 830]',
    '  breadmap check <工程目录|.eprj3> [--board 830]',
    '',
    '选项:',
    '  -o, --out <file>   输出 HTML 路径 (默认 ./breadboard.html)',
    '  --board <model>    面包板型号，目前只支持 830 孔 (默认 830)',
    '  --json             把完整结果按 JSON 打印到标准输出',
    '  -v, --version      版本号',
    '  -h, --help         帮助'
  ].join('\n');
}

function buildModel(project, options) {
  const opts = options || {};
  const def = resolveBoard(opts.board);
  const netlist = projectNetlist(project);
  const board = createBoard(def.cols);
  const placed = placeComponents(netlist.components, board);
  const plan = planWires(placed, netlist, board);
  const check = checkDesign(placed, plan, netlist, board);
  return { boardModel: def.id, netlist: netlist, board: board, placed: placed, plan: plan, check: check };
}

function summaryLines(model) {
  const nl = model.netlist;
  const lines = [];
  lines.push('BreadMap ' + pkg.version + ' — ' + nl.name + ' (' + nl.perSheet.length + ' 张原理图页)');
  lines.push('  器件 ' + model.placed.parts.length + ' · 引脚 ' + model.check.stats.pins + ' · 网络 ' + model.plan.nets.length + ' · 跳线 ' + model.plan.wires.length);
  if (model.check.ok) {
    lines.push('  自检: PASS — 由面包板连接反推的网表与原理图一致');
  } else {
    lines.push('  自检: FAIL — ' + model.check.errors.length + ' 个问题');
    for (const e of model.check.errors) lines.push('    [' + e.code + '] ' + e.message);
  }
  const warnings = model.check.warnings || [];
  if (warnings.length) {
    lines.push('  提醒: ' + warnings.length + ' 条');
    for (const w of warnings) lines.push('    [' + w.code + '] ' + w.message);
  }
  return lines;
}

function listLines(model) {
  const lines = [];
  lines.push('器件:');
  for (const c of model.netlist.components) {
    lines.push('  ' + c.ref + ' (' + (c.device || '?') + '): ' + c.pins.map(function (p) { return p.num + '=' + (p.net || '未连接'); }).join(' '));
  }
  lines.push('网络:');
  for (const n of model.netlist.nets) {
    lines.push('  ' + n.name + ': ' + n.pins.map(function (p) { return p.ref + '.' + p.num; }).join(', '));
  }
  return lines;
}

function run(argv) {
  const args = argv.slice();
  if (!args.length) { console.log(usage()); return 0; }
  let cmd = 'build';
  if (args[0] === '-h' || args[0] === '--help') { console.log(usage()); return 0; }
  if (args[0] === '-v' || args[0] === '--version') { console.log(pkg.version); return 0; }
  if (['build', 'list', 'check'].indexOf(args[0]) >= 0) { cmd = args.shift(); }

  let project = null;
  let out = null;
  let json = false;
  let boardName = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-o' || a === '--out') { out = args[i + 1]; i += 1; }
    else if (a === '--board') { boardName = args[i + 1]; i += 1; }
    else if (a === '--json') json = true;
    else if (a === '-h' || a === '--help') { console.log(usage()); return 0; }
    else if (!a.startsWith('-')) project = a;
    else { console.error('未知参数: ' + a); return 2; }
  }
  if (!project) { console.error('缺少工程路径。\n\n' + usage()); return 2; }

  let model;
  try {
    model = buildModel(project, { board: boardName });
  } catch (e) {
    console.error('BreadMap 出错: ' + e.message);
    if (process.env.BREADMAP_DEBUG) console.error(e.stack);
    return e.code === 'EBOARD' ? 2 : 1;
  }

  if (cmd === 'list') {
    if (json) { console.log(JSON.stringify({ netlist: model.netlist, placed: model.placed, wires: model.plan.wires, check: model.check }, null, 2)); return 0; }
    console.log(listLines(model).join('\n'));
    return 0;
  }

  if (cmd === 'check') {
    if (json) { console.log(JSON.stringify({ ok: model.check.ok, errors: model.check.errors, warnings: model.check.warnings, stats: model.check.stats }, null, 2)); return model.check.ok ? 0 : 1; }
    const lines = summaryLines(model);
    console.log(lines.join('\n'));
    return model.check.ok ? 0 : 1;
  }

  // build
  const outFile = out ? path.resolve(out) : path.join(process.cwd(), 'breadboard.html');
  const html = renderHtml(model);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html, 'utf8');
  if (json) {
    console.log(JSON.stringify({
      ok: model.check.ok,
      out: outFile,
      netlist: model.netlist,
      placed: model.placed,
      wires: model.plan.wires,
      check: model.check
    }, null, 2));
    return model.check.ok ? 0 : 1;
  }
  const lines = summaryLines(model);
  lines.push('  已写出: ' + outFile);
  console.log(lines.join('\n'));
  return model.check.ok ? 0 : 1;
}

module.exports = { run: run, buildModel: buildModel, usage: usage };
