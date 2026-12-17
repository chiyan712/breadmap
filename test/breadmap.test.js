'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const { projectNetlist } = require('../src/netlist');
const { readDocs, parseRecordLine } = require('../src/eprj3');
const { createBoard } = require('../src/breadboard');
const { placeComponents } = require('../src/place');
const { planWires } = require('../src/wire');
const { checkDesign } = require('../src/check');
const { renderHtml } = require('../src/render');
const { runRules } = require('../src/rules');
const { resolveBoard } = require('../src/support');
const { normalizeObservation } = require('../src/observe');
const { diagnose } = require('../src/diagnose');

const fixture = function (name) { return path.join(__dirname, 'fixtures', name); };
const bin = path.join(__dirname, '..', 'bin', 'breadmap.js');

function build(name) {
  const netlist = projectNetlist(fixture(name));
  const board = createBoard(60);
  const placed = placeComponents(netlist.components, board);
  const plan = planWires(placed, netlist, board);
  const check = checkDesign(placed, plan, netlist, board);
  return { netlist: netlist, board: board, placed: placed, plan: plan, check: check };
}

function pinsOf(net) {
  return net.pins.map(function (p) { return p.ref + '.' + p.num; }).sort();
}

test('blink: netlist matches the official easyeda-eprj3-skill result', function () {
  const nl = projectNetlist(fixture('blink'));
  const refs = nl.components.map(function (c) { return c.ref; }).sort();
  assert.deepEqual(refs, ['D1', 'J1', 'R1']);
  const byName = new Map(nl.nets.map(function (n) { return [n.name, n]; }));
  assert.deepEqual(pinsOf(byName.get('CTRL')), ['J1.1', 'R1.1']);
  assert.deepEqual(pinsOf(byName.get('GND')), ['D1.2', 'J1.2']);
  assert.deepEqual(pinsOf(byName.get('LED_A')), ['D1.1', 'R1.2']);
  assert.equal(nl.unconnected.length, 0);
});

test('divider: power flags name their nets', function () {
  const nl = projectNetlist(fixture('divider'));
  const byName = new Map(nl.nets.map(function (n) { return [n.name, n]; }));
  assert.deepEqual(pinsOf(byName.get('VIN')), ['R1.1']);
  assert.deepEqual(pinsOf(byName.get('DIV_MID')), ['R1.2', 'R2.1']);
  assert.deepEqual(pinsOf(byName.get('GND')), ['R2.2']);
});

test('rc-lowpass: shared named net across separate wires merges', function () {
  const nl = projectNetlist(fixture('rc-lowpass'));
  const byName = new Map(nl.nets.map(function (n) { return [n.name, n]; }));
  assert.deepEqual(pinsOf(byName.get('SIG_IN')), ['J1.1', 'R1.1']);
  assert.deepEqual(pinsOf(byName.get('SIG_OUT')), ['C1.1', 'J2.1', 'R1.2']);
  assert.deepEqual(pinsOf(byName.get('GND')), ['C1.2', 'J1.2', 'J2.2']);
});

test('placement: blink parts straddle the gap in fresh columns', function () {
  const m = build('blink');
  const j1 = m.placed.parts.find(function (p) { return p.ref === 'J1'; });
  assert.equal(j1.kind, 'gap2');
  assert.deepEqual(j1.pins.map(function (p) { return p.hole; }), ['1e', '1f']);
  const r1 = m.placed.parts.find(function (p) { return p.ref === 'R1'; });
  assert.deepEqual(r1.pins.map(function (p) { return p.hole; }), ['3e', '3f']);
});

test('placement: a DIP part is split across rows e/f in reverse order', function () {
  const board = createBoard(60);
  const comp = {
    ref: 'U1', device: 'DIP4',
    pins: [
      { num: '1', name: '1', net: 'A' }, { num: '2', name: '2', net: 'B' },
      { num: '3', name: '3', net: 'C' }, { num: '4', name: '4', net: 'D' }
    ]
  };
  const placed = placeComponents([comp], board);
  const p = placed.parts[0];
  assert.equal(p.kind, 'dip');
  assert.deepEqual(p.pins.map(function (x) { return x.hole; }), ['1e', '2e', '2f', '1f']);
});

test('placement: a 3-pin part sits inline on row d', function () {
  const board = createBoard(60);
  const comp = { ref: 'Q1', device: 'TO92', pins: [{ num: '1', name: '1' }, { num: '2', name: '2' }, { num: '3', name: '3' }] };
  const placed = placeComponents([comp], board);
  const p = placed.parts[0];
  assert.equal(p.kind, 'inline3');
  assert.deepEqual(p.pins.map(function (x) { return x.hole; }).length, 3);
});

test('every fixture passes the breadboard self-check', function () {
  for (const name of ['blink', 'divider', 'rc-lowpass', '555-blink']) {
    const m = build(name);
    assert.equal(m.check.ok, true, name + ' failed: ' + JSON.stringify(m.check.errors));
  }
});

test('blink requires three jumpers and matches the schematic nets', function () {
  const m = build('blink');
  assert.equal(m.plan.wires.length, 3);
  const gnd = m.plan.wires.filter(function (w) { return w.net === 'GND'; });
  assert.equal(gnd.length, 1);
});

test('self-check catches a short made by a bad jumper', function () {
  const m = build('blink');
  m.plan.wires.push({ net: '(bad)', from: '1e', to: '1f' });
  const chk = checkDesign(m.placed, m.plan, m.netlist, m.board);
  assert.equal(chk.ok, false);
  assert.ok(chk.errors.some(function (e) { return e.code === 'SHORT'; }), JSON.stringify(chk.errors));
});

test('self-check catches a split net when a jumper is missing', function () {
  const m = build('blink');
  const idx = m.plan.wires.findIndex(function (w) { return w.net === 'GND'; });
  m.plan.wires.splice(idx, 1);
  const chk = checkDesign(m.placed, m.plan, m.netlist, m.board);
  assert.equal(chk.ok, false);
  assert.ok(chk.errors.some(function (e) { return e.code === 'SPLIT' && e.net === 'GND'; }), JSON.stringify(chk.errors));
});

test('placement overflows with ENOSPACE when parts exceed 60 columns', function () {
  const board = createBoard(60);
  const comps = [];
  for (let i = 0; i < 40; i += 1) {
    comps.push({ ref: 'R' + i, device: 'RES', pins: [{ num: '1', net: 'A' }, { num: '2', net: 'B' }] });
  }
  assert.throws(function () { placeComponents(comps, board); }, function (e) { return e.code === 'ENOSPACE'; });
});

test('bad record line in .esch2 raises EBADRECORD with file and line', function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breadmap-bad-'));
  const file = path.join(dir, 'P1.esch2');
  fs.writeFileSync(file, '{"type":"DOCHEAD","ticket":1}||{"docType":"SCH_PAGE","uuid":"x"}|\nNOT-A-RECORD\n', 'utf8');
  assert.throws(function () { readDocs(file); }, function (e) {
    return e.code === 'EBADRECORD' && e.line === 2 && e.message.indexOf(file) >= 0;
  });
});

test('renderer produces a self-contained HTML with SVG, legend and check status', function () {
  const m = build('blink');
  const html = renderHtml(m);
  assert.ok(html.indexOf('<svg id="board"') >= 0);
  assert.ok(html.indexOf('自检通过') >= 0);
  assert.ok(html.indexOf('data-net="GND"') >= 0);
  assert.ok(html.indexOf('li.net') >= 0);
});

test('CLI build writes the HTML file and exits 0', function () {
  const out = path.join(os.tmpdir(), 'breadmap-test-' + process.pid + '.html');
  execFileSync(process.execPath, [bin, 'build', fixture('blink'), '-o', out], { encoding: 'utf8' });
  const html = fs.readFileSync(out, 'utf8');
  assert.ok(html.indexOf('BreadMap') >= 0);
  fs.unlinkSync(out);
});

test('CLI check exits 1 for a missing project path', function () {
  let failed = false;
  try {
    execFileSync(process.execPath, [bin, 'check', path.join(os.tmpdir(), 'no-such-breadmap-project')], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    failed = true;
    assert.notEqual(e.status, 0);
  }
  assert.equal(failed, true);
});

test('parseRecordLine handles the trailing pipe and empty body', function () {
  const r1 = parseRecordLine('{"type":"WIRE","ticket":2,"id":"w1"}||{"x":1}|');
  assert.equal(r1.type, 'WIRE');
  assert.equal(r1.body.x, 1);
  const r2 = parseRecordLine('{"type":"OBJ","ticket":2,"id":"o1"}|||');
  assert.equal(r2.body, null);
});

// ---- 555 fixture & support/rules coverage ---------------------------------

test('555-blink: 8 parts, 22 pins, 7 nets, no unconnected pins', function () {
  const nl = projectNetlist(fixture('555-blink'));
  assert.equal(nl.components.length, 8);
  assert.equal(nl.components.reduce(function (s, c) { return s + c.pins.length; }, 0), 22);
  assert.equal(nl.nets.length, 7);
  assert.equal(nl.unconnected.length, 0);
  assert.equal(nl.duplicates.length, 0);
  const byName = new Map(nl.nets.map(function (n) { return [n.name, n]; }));
  assert.deepEqual(pinsOf(byName.get('VCC')), ['J1.1', 'R1.1', 'U1.4', 'U1.8']);
  assert.deepEqual(pinsOf(byName.get('GND')), ['C1.2', 'C2.2', 'D1.2', 'J1.2', 'U1.1']);
  assert.deepEqual(pinsOf(byName.get('TMR')), ['C1.1', 'R2.2', 'U1.2', 'U1.6']);
  assert.deepEqual(pinsOf(byName.get('DISCH')), ['R1.2', 'R2.1', 'U1.7']);
  assert.deepEqual(pinsOf(byName.get('OUT')), ['R3.1', 'U1.3']);
  assert.deepEqual(pinsOf(byName.get('LED_A')), ['D1.1', 'R3.2']);
  assert.deepEqual(pinsOf(byName.get('CTRL')), ['C2.1', 'U1.5']);
});

test('555-blink: U1 pin numbers come out in natural order 1..8', function () {
  const nl = projectNetlist(fixture('555-blink'));
  const u1 = nl.components.find(function (c) { return c.ref === 'U1'; });
  assert.deepEqual(u1.pins.map(function (p) { return p.num; }), ['1', '2', '3', '4', '5', '6', '7', '8']);
});

test('555-blink: U1 is placed as a DIP with pin 1 top-left and pin 8 bottom-left', function () {
  const m = build('555-blink');
  const u1 = m.placed.parts.find(function (p) { return p.ref === 'U1'; });
  assert.equal(u1.kind, 'dip');
  assert.deepEqual(u1.pins.map(function (p) { return p.hole; }), ['3e', '4e', '5e', '6e', '6f', '5f', '4f', '3f']);
  assert.equal(u1.pins[0].num, '1');
  assert.equal(u1.pins[7].num, '8');
  assert.equal(m.check.warnings.length, 0, JSON.stringify(m.check.warnings));
});

test('resolveBoard: defaults to 830 and rejects other models with EBOARD', function () {
  assert.equal(resolveBoard().id, '830');
  assert.equal(resolveBoard('830').cols, 60);
  assert.throws(function () { resolveBoard('400'); }, function (e) { return e.code === 'EBOARD'; });
});

test('rules: reversed polarity is a warning, correct polarity is silent', function () {
  const bad = runRules({
    components: [{ ref: 'D1', device: 'LED', pins: [{ num: '1', name: 'A', net: 'GND' }, { num: '2', name: 'K', net: 'VCC' }] }],
    nets: [], unconnected: [], duplicates: []
  });
  const pol = bad.warnings.filter(function (w) { return w.code === 'POLARITY_SUSPECT'; });
  assert.equal(pol.length, 2, JSON.stringify(bad.warnings));
  const ok = runRules({
    components: [{ ref: 'D1', device: 'LED', pins: [{ num: '1', name: 'A', net: 'VCC' }, { num: '2', name: 'K', net: 'GND' }] }],
    nets: [], unconnected: [], duplicates: []
  });
  assert.equal(ok.warnings.length, 0);
});

test('rules: duplicate designator is an error', function () {
  const r = runRules({
    components: [],
    nets: [],
    unconnected: [],
    duplicates: [{ ref: 'R1', count: 2, schematic: 'Schematic1', sheet: 'P1' }]
  });
  assert.ok(r.errors.some(function (e) { return e.code === 'DUP_REF' && e.ref === 'R1'; }), JSON.stringify(r.errors));
});

test('rules: an unconnected pin is reported once as a warning', function () {
  const r = runRules({
    components: [{ ref: 'R1', device: 'RES', pins: [{ num: '1', name: '1', net: 'A' }, { num: '2', name: '2', net: null }] }],
    nets: [], duplicates: [],
    unconnected: [{ ref: 'R1', num: '2', name: '2' }]
  });
  const u = r.warnings.filter(function (w) { return w.code === 'UNCONNECTED_PIN'; });
  assert.equal(u.length, 1, JSON.stringify(r.warnings));
  assert.equal(r.errors.length, 0);
});

test('rules: a part the placer cannot honestly place is an error', function () {
  const pins = [1, 2, 3, 4, 5].map(function (n) { return { num: String(n), name: String(n), net: null }; });
  const r = runRules({ components: [{ ref: 'X1', device: '5PIN', pins: pins }], nets: [], unconnected: [], duplicates: [] });
  assert.ok(r.errors.some(function (e) { return e.code === 'UNSUPPORTED_PART' && e.ref === 'X1'; }), JSON.stringify(r.errors));
});

test('self-check catches two pins of one part on the same breadboard node', function () {
  const board = createBoard(60);
  const netlist = {
    name: 't',
    components: [{ ref: 'R9', device: 'RES', pins: [{ num: '1', name: '1', net: 'A' }, { num: '2', name: '2', net: 'A' }] }],
    nets: [{ name: 'A', pins: [{ ref: 'R9', num: '1' }, { ref: 'R9', num: '2' }] }],
    unconnected: [], duplicates: []
  };
  const placed = { parts: [{ ref: 'R9', kind: 'gap2', pins: [
    { num: '1', name: '1', net: 'A', hole: '1e' }, { num: '2', name: '2', net: 'A', hole: '1e' }
  ] }] };
  const chk = checkDesign(placed, { wires: [] }, netlist, board);
  assert.equal(chk.ok, false);
  assert.ok(chk.errors.some(function (e) { return e.code === 'PIN_SHORT'; }), JSON.stringify(chk.errors));
});

test('CLI --board rejects an unknown board with exit code 2', function () {
  let status = null;
  let stderr = '';
  try {
    execFileSync(process.execPath, [bin, 'check', fixture('555-blink'), '--board', '400'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) { status = e.status; stderr = String(e.stderr || ''); }
  assert.equal(status, 2);
  assert.ok(stderr.indexOf('unsupported breadboard') >= 0, stderr);
});

test('CLI check on 555-blink exits 0 and reports PASS', function () {
  const out = execFileSync(process.execPath, [bin, 'check', fixture('555-blink'), '--board', '830'], { encoding: 'utf8' });
  assert.ok(out.indexOf('PASS') >= 0, out);
  assert.ok(out.indexOf('8 · 引脚 22') >= 0, out);
});

// ---- 阶段二：观测与诊断 ----

function obsModel() {
  const m = build('555-blink');
  m.boardModel = '830';
  return m;
}

function copy(x) { return JSON.parse(JSON.stringify(x)); }

function healthyObs(m) {
  return {
    board: '830',
    parts: [],
    jumpers: m.plan.wires.map(function (w) { return { from: w.from, to: w.to }; }),
    probes: [],
    note: 'simulated observation'
  };
}

function diagOf(m, obs) {
  const norm = normalizeObservation(obs, m).norm;
  return { norm: norm, diag: diagnose(m, norm) };
}

test('diagnose: a board wired exactly like the plan is OK', function () {
  const m = obsModel();
  const d = diagOf(m, healthyObs(m)).diag;
  assert.equal(d.ok, true, JSON.stringify(d.errors));
  assert.equal(d.fixes.length, 0);
  assert.equal(d.stats.jumpersObserved, true);
});

test('diagnose: a missing GND jumper is a SPLIT and gets an add-jumper fix', function () {
  const m = obsModel();
  const obs = healthyObs(m);
  obs.jumpers.splice(m.plan.wires.findIndex(function (w) { return w.net === 'GND'; }), 1);
  const d = diagOf(m, obs).diag;
  assert.equal(d.ok, false);
  assert.ok(d.errors.some(function (e) { return e.code === 'SPLIT' && e.net === 'GND'; }), JSON.stringify(d.errors));
  assert.ok(d.errors.some(function (e) { return e.code === 'UNCONNECTED' && e.net === 'GND'; }), JSON.stringify(d.errors));
  assert.ok(d.fixes.some(function (fx) { return fx.action === 'add-jumper'; }), JSON.stringify(d.fixes));
  assert.equal(d.fixes[0].verified, true);
  assert.ok(d.fixes[0].errorsAfter < d.fixes[0].errorsBefore);
  assert.equal(d.remaining.length, 0);
});

test('diagnose: an extra jumper between VCC and GND is a SHORT and gets a remove-jumper fix', function () {
  const m = obsModel();
  const obs = healthyObs(m);
  const vcc = m.plan.wires.find(function (w) { return w.net === 'VCC'; });
  const gnd = m.plan.wires.find(function (w) { return w.net === 'GND'; });
  const vccNet = m.netlist.nets.find(function (n) { return n.name === 'VCC'; });
  const gndNet = m.netlist.nets.find(function (n) { return n.name === 'GND'; });
  const vccPin = vccNet.pins[0];
  const gndPin = gndNet.pins[0];
  const holeOf = function (ref, num) {
    const part = m.placed.parts.find(function (p) { return p.ref === ref; });
    return part.pins.find(function (p) { return String(p.num) === String(num); }).hole;
  };
  obs.jumpers.push({ from: holeOf(vccPin.ref, vccPin.num), to: holeOf(gndPin.ref, gndPin.num) });
  const d = diagOf(m, obs).diag;
  assert.equal(d.ok, false);
  assert.ok(d.errors.some(function (e) { return e.code === 'SHORT'; }), JSON.stringify(d.errors));
  assert.ok(d.fixes.some(function (fx) { return fx.action === 'remove-jumper'; }), JSON.stringify(d.fixes));
  assert.equal(d.remaining.length, 0);
});

test('diagnose: a reversed LED is REVERSED and gets a swap-pins fix', function () {
  const m = obsModel();
  const obs = healthyObs(m);
  const d1 = m.placed.parts.find(function (p) { return p.ref === 'D1'; });
  obs.parts = [{ ref: 'D1', pins: { '1': d1.pins.find(function (p) { return p.num === '2'; }).hole, '2': d1.pins.find(function (p) { return p.num === '1'; }).hole } }];
  const d = diagOf(m, obs).diag;
  assert.equal(d.ok, false);
  assert.ok(d.errors.some(function (e) { return e.code === 'REVERSED' && e.ref === 'D1'; }), JSON.stringify(d.errors));
  const swap = d.fixes.find(function (fx) { return fx.action === 'swap-pins'; });
  assert.ok(swap, JSON.stringify(d.fixes));
  assert.ok(swap.description.indexOf('对调') >= 0, swap.description);
  assert.equal(d.remaining.length, 0);
});

test('diagnose: an unplugged LED is UNPLACED and gets place-pin fixes back to the planned holes', function () {
  const m = obsModel();
  const obs = healthyObs(m);
  obs.parts = [{ ref: 'D1', pins: { '1': null, '2': null } }];
  const d = diagOf(m, obs).diag;
  assert.equal(d.ok, false);
  const unplaced = d.errors.filter(function (e) { return e.code === 'UNPLACED' && e.ref === 'D1'; });
  assert.equal(unplaced.length, 2, JSON.stringify(d.errors));
  const places = d.fixes.filter(function (fx) { return fx.action === 'place-pin'; });
  assert.equal(places.length, 2, JSON.stringify(d.fixes));
  assert.equal(d.remaining.length, 0);
});

test('diagnose: a probe contradiction yields PROBE_CONFLICT and no guessed fixes', function () {
  const m = obsModel();
  const obs = healthyObs(m);
  const w = m.plan.wires.find(function (x) { return x.net === 'VCC'; });
  obs.probes = [{ from: w.from, to: w.to, connected: false }];
  const d = diagOf(m, obs).diag;
  assert.equal(d.ok, false);
  assert.ok(d.errors.some(function (e) { return e.code === 'PROBE_CONFLICT'; }), JSON.stringify(d.errors));
  assert.equal(d.fixes.length, 0, JSON.stringify(d.fixes));
  assert.ok(d.remaining.length > 0);
});

test('diagnose: a moved resistor is MISPLACED and the missing links are proposed', function () {
  const m = obsModel();
  const obs = healthyObs(m);
  obs.parts = [{ ref: 'R3', pins: { '1': '50e', '2': '50f' } }];
  const d = diagOf(m, obs).diag;
  assert.equal(d.ok, false);
  assert.ok(d.issues.some(function (i) { return i.code === 'MISPLACED' && i.ref === 'R3'; }), JSON.stringify(d.issues));
  assert.ok(d.fixes.some(function (fx) { return fx.action === 'add-jumper'; }), JSON.stringify(d.fixes));
  assert.equal(d.remaining.length, 0);
});

test('observe: bad hole / unknown ref / unknown pin / hole conflict / wrong board are rejected with codes', function () {
  const m = obsModel();
  const code = function (obs) {
    try { normalizeObservation(obs, m); return null; } catch (e) { return e.code; }
  };
  const bad = healthyObs(m); bad.jumpers = [{ from: '99z', to: '1a' }];
  assert.equal(code(bad), 'EBADHOLE');
  assert.equal(code({ parts: [{ ref: 'Z9', pins: {} }] }), 'EUNKNOWN_REF');
  assert.equal(code({ parts: [{ ref: 'D1', pins: { '9': '1a' } }] }), 'EUNKNOWN_PIN');
  assert.equal(code({ parts: [{ ref: 'D1', pins: { '1': '1a', '2': '1a' } }] }), 'HOLE_CONFLICT');
  assert.equal(code({ board: '400' }), 'EBOARD');
  assert.equal(code({ parts: [] }), null);
});

test('observe: pins as an array are mapped in natural pin order and jumpers replace the plan', function () {
  const m = obsModel();
  const d1 = m.placed.parts.find(function (p) { return p.ref === 'D1'; });
  const h1 = d1.pins.find(function (p) { return p.num === '1'; }).hole;
  const h2 = d1.pins.find(function (p) { return p.num === '2'; }).hole;
  const norm = normalizeObservation({ parts: [{ ref: 'D1', pins: [h1, h2] }], jumpers: [] }, m).norm;
  assert.equal(norm.jumpers.length, 0);
  assert.equal(norm.jumpersProvided, true);
  const p1 = norm.pins.find(function (p) { return p.key === 'D1.1'; });
  assert.equal(p1.hole, h1);
  assert.equal(p1.observed, true);
});

test('render: a diagnosis paints error halos, a diagnosis card and clickable issue rows', function () {
  const m = obsModel();
  const obs = healthyObs(m);
  const gndIdx = m.plan.wires.findIndex(function (w) { return w.net === 'GND'; });
  obs.jumpers.splice(gndIdx, 1);
  const norm = normalizeObservation(obs, m).norm;
  const diag = diagnose(m, norm);
  const html = renderHtml(m, diag, norm);
  assert.ok(html.indexOf('诊断（观测 vs 原理图）') >= 0);
  assert.ok(html.indexOf('id="diagnosis-halos"') >= 0);
  assert.ok(html.indexOf('class="halo err"') >= 0);
  assert.ok(html.indexOf('class="issue err"') >= 0);
  assert.ok(html.indexOf('建议修复') >= 0);
  assert.ok(html.indexOf('issuefocus') >= 0);
  // a clean plan without diagnosis has no halos
  const clean = renderHtml(m);
  assert.ok(clean.indexOf('diagnosis-halos') < 0);
});

test('CLI build --observe: healthy writes HTML and exits 0, broken exits 1 and records diagnosis', function () {
  const m = obsModel();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breadmap-buildobs-'));
  const okFile = path.join(dir, 'ok.json');
  fs.writeFileSync(okFile, JSON.stringify(healthyObs(m)), 'utf8');
  const okOut = path.join(dir, 'ok.html');
  execFileSync(process.execPath, [bin, 'build', fixture('555-blink'), '--observe', okFile, '-o', okOut], { encoding: 'utf8' });
  const okHtml = fs.readFileSync(okOut, 'utf8');
  assert.ok(okHtml.indexOf('诊断通过') >= 0, 'healthy build should say diagnosis passed');

  const broken = path.join(__dirname, '..', 'examples', '555-blink.observations-broken.simulated.json');
  const badOut = path.join(dir, 'bad.html');
  let status = null;
  try { execFileSync(process.execPath, [bin, 'build', fixture('555-blink'), '--observe', broken, '-o', badOut], { encoding: 'utf8', stdio: 'pipe' }); }
  catch (e) { status = e.status; }
  assert.equal(status, 1);
  const badHtml = fs.readFileSync(badOut, 'utf8');
  assert.ok(badHtml.indexOf('class="halo err"') >= 0);
  assert.ok(badHtml.indexOf('[SPLIT]') >= 0);
});

test('CLI diagnose: healthy observation exits 0, broken exits 1, missing --observe exits 2', function () {
  const m = obsModel();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breadmap-diag-'));
  const okFile = path.join(dir, 'ok.json');
  fs.writeFileSync(okFile, JSON.stringify(healthyObs(m)), 'utf8');
  const outOk = execFileSync(process.execPath, [bin, 'diagnose', fixture('555-blink'), '--observe', okFile], { encoding: 'utf8' });
  assert.ok(outOk.indexOf('诊断: OK') >= 0, outOk);

  const bad = healthyObs(m);
  bad.jumpers = bad.jumpers.filter(function (w) { return w.from !== m.plan.wires.find(function (x) { return x.net === 'GND'; }).from; });
  const badFile = path.join(dir, 'bad.json');
  fs.writeFileSync(badFile, JSON.stringify(bad), 'utf8');
  let status = null;
  let stdout = '';
  try { execFileSync(process.execPath, [bin, 'diagnose', fixture('555-blink'), '--observe', badFile], { encoding: 'utf8' }); }
  catch (e) { status = e.status; stdout = String(e.stdout || ''); }
  assert.equal(status, 1);
  assert.ok(stdout.indexOf('建议修复') >= 0, stdout);

  let noObs = null;
  try { execFileSync(process.execPath, [bin, 'diagnose', fixture('555-blink')], { encoding: 'utf8', stdio: 'pipe' }); }
  catch (e) { noObs = e.status; }
  assert.equal(noObs, 2);

  const brokenJson = path.join(dir, 'broken.json');
  fs.writeFileSync(brokenJson, '{not json', 'utf8');
  let badJson = null;
  try { execFileSync(process.execPath, [bin, 'diagnose', fixture('555-blink'), '--observe', brokenJson], { encoding: 'utf8', stdio: 'pipe' }); }
  catch (e) { badJson = e.status; }
  assert.equal(badJson, 2);
});

