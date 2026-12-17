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

