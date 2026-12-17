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
const { normalizeObservation } = require('./observe');
const { diagnose } = require('./diagnose');
const pkg = require('../package.json');

function usage() {
  return [
    'breadmap ' + pkg.version,
    '把嘉立创EDA专业版 .eprj3 工程转换成面包板接线图，并做连通性自检。',
    '',
    '用法:',
    '  breadmap build <工程目录|.eprj3> [-o out.html] [--board 830] [--observe 观察.json] [--json]',
    '  breadmap list  <工程目录|.eprj3> [--board 830]',
    '  breadmap check <工程目录|.eprj3> [--board 830]',
    '  breadmap diagnose <工程目录|.eprj3> --observe <观察.json> [--board 830] [--json]',
    '',
    '选项:',
    '  -o, --out <file>   输出 HTML 路径 (默认 ./breadboard.html)',
    '  --board <model>    面包板型号，目前只支持 830 孔 (默认 830)',
    '  --observe <file>   实际接线/导通观测 JSON（diagnose 必填，格式见 README 第 5 节）',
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

function loadDiagnosis(file, model) {
  if (!file) return { code: 2, error: '需要 --observe <观察.json>' };
  let raw;
  try { raw = fs.readFileSync(path.resolve(file), 'utf8'); }
  catch (e) { return { code: 2, error: '读不到观测文件: ' + file + ' — ' + e.message }; }
  let obs;
  try { obs = JSON.parse(raw); }
  catch (e) { return { code: 2, error: '观测文件不是合法 JSON (' + file + '): ' + e.message }; }
  let norm;
  try { norm = normalizeObservation(obs, model).norm; }
  catch (e) { return { code: 2, error: '观测文件无效: ' + e.message }; }
  return { code: 0, norm: norm, diag: diagnose(model, norm) };
}

function diagnoseLines(model, diag, norm) {
  const nl = model.netlist;
  const lines = [];
  lines.push('BreadMap ' + pkg.version + ' Lab 诊断 — ' + nl.name);
  lines.push('  计划: 器件 ' + model.placed.parts.length + ' · 跳线 ' + model.plan.wires.length + ' · 自检 ' + (model.check.ok ? 'PASS' : 'FAIL'));
  lines.push('  观测: 跳线 ' + diag.stats.jumpers + (diag.stats.jumpersObserved ? '（用户提供，替换计划跳线）' : '（未提供，沿用计划）') + ' · 导通探测 ' + diag.stats.probes + ' · 明确给出孔位的引脚 ' + norm.pins.filter(function (p) { return p.observed; }).length);
  if (norm.note) lines.push('  备注: ' + norm.note);
  if (diag.ok) {
    lines.push('  诊断: OK — 观测到的连通性与原理图一致');
  } else {
    lines.push('  诊断: 发现 ' + diag.errors.length + ' 个问题');
    for (const e of diag.errors) lines.push('    [' + e.code + '] ' + e.message);
  }
  if (diag.warnings.length) {
    lines.push('  提醒: ' + diag.warnings.length + ' 条');
    for (const w of diag.warnings) lines.push('    [' + w.code + '] ' + w.message);
  }
  if (diag.fixes.length) {
    lines.push('  建议修复（每一行都经模拟验证：改动后问题减少）:');
    diag.fixes.forEach(function (fx, i) {
      lines.push('    ' + (i + 1) + '. ' + fx.description + ' — 问题 ' + fx.errorsBefore + ' → ' + fx.errorsAfter);
    });
  }
  if (diag.remaining.length) {
    lines.push('  模拟后仍有 ' + diag.remaining.length + ' 个问题');
    for (const e of diag.remaining) lines.push('    [' + e.code + '] ' + e.message);
  }
  if (!diag.ok && !diag.fixes.length) {
    lines.push('  没有能确定下来的修复步骤：只能按上面的证据手工排查（BreadMap 不猜）');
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
  if (['build', 'list', 'check', 'diagnose'].indexOf(args[0]) >= 0) { cmd = args.shift(); }

  let project = null;
  let out = null;
  let json = false;
  let boardName = null;
  let observeFile = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-o' || a === '--out') { out = args[i + 1]; i += 1; }
    else if (a === '--board') { boardName = args[i + 1]; i += 1; }
    else if (a === '--observe' || a === '-O') { observeFile = args[i + 1]; i += 1; }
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

  if (cmd === 'diagnose') {
    const loaded = loadDiagnosis(observeFile, model);
    if (loaded.code !== 0) { console.error(loaded.error); return loaded.code; }
    const norm = loaded.norm;
    const diag = loaded.diag;
    if (json) {
      console.log(JSON.stringify({
        ok: diag.ok, issues: diag.issues, errors: diag.errors, warnings: diag.warnings,
        fixes: diag.fixes, remaining: diag.remaining, stats: diag.stats,
        board: model.boardModel, netlist: model.netlist.name
      }, null, 2));
      return diag.ok ? 0 : 1;
    }
    console.log(diagnoseLines(model, diag, norm).join('\n'));
    return diag.ok ? 0 : 1;
  }

  // build
  let loaded = null;
  if (observeFile) {
    loaded = loadDiagnosis(observeFile, model);
    if (loaded.code !== 0) { console.error(loaded.error); return loaded.code; }
  }
  const outFile = out ? path.resolve(out) : path.join(process.cwd(), 'breadboard.html');
  const html = renderHtml(model, loaded ? loaded.diag : null, loaded ? loaded.norm : null);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html, 'utf8');
  if (json) {
    console.log(JSON.stringify({
      ok: model.check.ok && (!loaded || loaded.diag.ok),
      out: outFile,
      netlist: model.netlist,
      placed: model.placed,
      wires: model.plan.wires,
      check: model.check,
      diagnosis: loaded ? { ok: loaded.diag.ok, issues: loaded.diag.issues, fixes: loaded.diag.fixes, remaining: loaded.diag.remaining, stats: loaded.diag.stats } : null
    }, null, 2));
    return model.check.ok && (!loaded || loaded.diag.ok) ? 0 : 1;
  }
  const lines = summaryLines(model);
  if (loaded) {
    lines.push('  诊断（观测 vs 原理图）: ' + (loaded.diag.ok ? 'OK' : loaded.diag.errors.length + ' 个问题'));
    for (const e of loaded.diag.errors) lines.push('    [' + e.code + '] ' + e.message);
    loaded.diag.fixes.forEach(function (fx, i) {
      lines.push('  建议修复 ' + (i + 1) + ': ' + fx.description + ' — 问题 ' + fx.errorsBefore + ' → ' + fx.errorsAfter);
    });
  }
  lines.push('  已写出: ' + outFile);
  console.log(lines.join('\n'));
  return model.check.ok && (!loaded || loaded.diag.ok) ? 0 : 1;
}

module.exports = { run: run, buildModel: buildModel, usage: usage };
