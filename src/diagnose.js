'use strict';

// BreadMap Lab — diagnose: merge the observation with the breadboard's own
// internal connectivity, derive the nets again, compare pin by pin with the
// schematic, and propose the smallest set of repair steps that are verified by
// simulation. When a fix cannot be determined, say so instead of guessing.

const { polarityOf } = require('./support');

function makeUnion() {
  const parent = new Map();
  function find(a) {
    if (!parent.has(a)) parent.set(a, a);
    let r = a;
    while (parent.get(r) !== r) r = parent.get(r);
    while (a !== r) { const n = parent.get(a); parent.set(a, r); a = n; }
    return r;
  }
  function union(a, b) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }
  return { find: find, union: union };
}

// connectivity of a state: pins at holes, jumpers, and probes that measured connected
function connectivity(model, norm) {
  const board = model.board;
  const uf = makeUnion();
  const pinNode = new Map();
  for (const p of norm.pins) pinNode.set(p.key, p.hole === null ? null : board.nodeOf(p.hole));
  for (const w of norm.jumpers) uf.union(board.nodeOf(w.from), board.nodeOf(w.to));
  for (const p of norm.probes) if (p.connected) uf.union(board.nodeOf(p.from), board.nodeOf(p.to));
  return { find: uf.find, union: uf.union, pinNode: pinNode };
}

function analyze(model, norm) {
  const board = model.board;
  const conn = connectivity(model, norm);
  const find = conn.find;

  const issues = [];
  let cost = 0;

  const allByRoot = new Map();
  const placed = [];
  for (const p of norm.pins) {
    if (p.hole === null) {
      issues.push({ code: 'UNPLACED', severity: 'error', ref: p.ref, pin: p.num, net: p.net, message: p.ref + '.' + p.num + ' is not plugged into any hole' });
      cost += 1;
      continue;
    }
    const root = find(conn.pinNode.get(p.key));
    const rec = Object.assign({ root: root }, p);
    placed.push(rec);
    if (!allByRoot.has(root)) allByRoot.set(root, []);
    allByRoot.get(root).push(rec);
  }

  // every schematic pin of a net must exist on the board
  const known = new Set(norm.pins.map(function (p) { return p.key; }));
  for (const net of model.netlist.nets) {
    for (const pr of net.pins) {
      const key = pr.ref + '.' + pr.num;
      if (!known.has(key)) {
        issues.push({ code: 'UNPLACED', severity: 'error', ref: pr.ref, pin: pr.num, net: net.name, message: 'pin ' + key + ' of net ' + net.name + ' is not on the breadboard at all' });
        cost += 1;
      }
    }
  }

  // 1) nets split over several derived groups
  for (const net of model.netlist.nets) {
    const own = placed.filter(function (p) { return p.net === net.name; });
    if (!own.length) continue;
    const groups = new Map();
    for (const p of own) {
      if (!groups.has(p.root)) groups.set(p.root, []);
      groups.get(p.root).push(p.key);
    }
    if (groups.size > 1) {
      cost += groups.size - 1;
      const list = Array.from(groups.entries()).map(function (e) {
        const nodes = new Set();
        for (const p of allByRoot.get(e[0])) nodes.add(board.nodeOf(p.hole));
        return { root: e[0], pins: e[1], nodes: Array.from(nodes) };
      });
      issues.push({
        code: 'SPLIT', severity: 'error', net: net.name,
        groups: list,
        message: 'network ' + net.name + ' is split over ' + groups.size + ' groups: ' + list.map(function (g) { return g.pins.join(', '); }).join(' | ')
      });
      for (const g of list) {
        if (g.pins.length === 1 && allByRoot.get(g.root).length === 1) {
          issues.push({
            code: 'UNCONNECTED', severity: 'error', net: net.name, pin: g.pins[0],
            message: net.name + ': ' + g.pins[0] + ' is electrically alone in its group'
          });
        }
      }
    }
  }

  // 2) one derived group carrying more than one schematic net
  for (const [root, pins] of allByRoot) {
    const nets = new Set();
    const floating = [];
    for (const p of pins) {
      if (p.net === null) floating.push(p.key);
      else nets.add(p.net);
    }
    if (nets.size > 1) {
      cost += (nets.size - 1) * 2;
      issues.push({
        code: 'SHORT', severity: 'error', nets: Array.from(nets),
        pins: pins.map(function (p) { return p.key; }),
        message: 'one breadboard group joins different schematic nets: ' + Array.from(nets).join(' + ') + ' [' + pins.map(function (p) { return p.key + '=' + p.hole; }).join(', ') + ']'
      });
    } else if (nets.size === 1 && floating.length) {
      cost += 1;
      issues.push({
        code: 'SHORT', severity: 'error', nets: Array.from(nets),
        pins: pins.map(function (p) { return p.key; }),
        message: 'unconnected schematic pin(s) ' + floating.join(', ') + ' were joined to net ' + Array.from(nets)[0] + ' [' + pins.map(function (p) { return p.key + '=' + p.hole; }).join(', ') + ']'
      });
    } else if (nets.size === 0 && floating.length > 1) {
      cost += 1;
      issues.push({
        code: 'UNCONNECTED_SHORT', severity: 'error', pins: pins.map(function (p) { return p.key; }),
        message: 'unconnected schematic pins were joined on the breadboard: ' + floating.join(', ')
      });
    }
  }

  // 3) a polarised part plugged in the reverse of what the schematic expects
  const byKey = new Map(placed.map(function (p) { return [p.key, p]; }));
  for (const comp of model.netlist.components) {
    const pol = polarityOf(comp);
    if (!pol) continue;
    const pk = comp.ref + '.' + pol.plus.num;
    const mk = comp.ref + '.' + pol.minus.num;
    const plusRec = byKey.get(pk);
    const minusRec = byKey.get(mk);
    if (!plusRec || !minusRec) continue;
    if (!plusRec.net || !minusRec.net || plusRec.root === minusRec.root) continue;
    const netsAround = function (root) {
      const s = new Set();
      for (const p of allByRoot.get(root) || []) {
        if (p.ref === comp.ref) continue;
        if (p.net) s.add(p.net);
      }
      return s;
    };
    const aroundPlus = netsAround(plusRec.root);
    const aroundMinus = netsAround(minusRec.root);
    if (aroundMinus.has(plusRec.net) && aroundPlus.has(minusRec.net)) {
      cost += 2;
      issues.push({
        code: 'REVERSED', severity: 'error', ref: comp.ref,
        plus: { num: pol.plus.num, name: pol.plus.name, net: plusRec.net },
        minus: { num: pol.minus.num, name: pol.minus.name, net: minusRec.net },
        message: comp.ref + ' looks reversed: its positive pin ' + pol.plus.num + ' (' + (pol.plus.name || '') + ') sits on the ' + minusRec.net + ' side, and its negative pin ' + pol.minus.num + ' on the ' + plusRec.net + ' side'
      });
    }
  }

  // 4) probes that measured "not connected" between points our own evidence joins
  for (const probe of norm.probes) {
    if (probe.connected) continue;
    if (find(board.nodeOf(probe.from)) === find(board.nodeOf(probe.to))) {
      cost += 2;
      issues.push({
        code: 'PROBE_CONFLICT', severity: 'error', probe: probe,
        message: 'probe says ' + probe.from + ' and ' + probe.to + ' are NOT connected, but the reported parts/jumpers (or another probe) join them — the list is incomplete or the probe is wrong'
      });
    }
  }

  // 5) parts reported at holes other than the plan (informational unless it breaks something)
  for (const p of norm.pins) {
    if (!p.observed || p.hole === null) continue;
    if (p.hole !== p.planned) {
      issues.push({
        code: 'MISPLACED', severity: 'warning', ref: p.ref, pin: p.num, planned: p.planned, actual: p.hole,
        message: p.ref + '.' + p.num + ' is at ' + p.hole + ' instead of the planned ' + p.planned
      });
    }
  }

  return { issues: issues, cost: cost, ok: !issues.some(function (i) { return i.severity === 'error'; }), placed: placed, conn: conn };
}

function errsOf(issues) { return issues.filter(function (i) { return i.severity === 'error'; }); }

function cloneNorm(norm) {
  return {
    board: norm.board, note: norm.note,
    pins: norm.pins.map(function (p) { return Object.assign({}, p); }),
    jumpers: norm.jumpers.map(function (w) { return Object.assign({}, w); }),
    probes: norm.probes.map(function (p) { return Object.assign({}, p); }),
    jumpersProvided: norm.jumpersProvided
  };
}

function freeHolesByRoot(model, state) {
  const board = model.board;
  const conn = connectivity(model, state);
  const used = new Set();
  for (const p of state.pins) if (p.hole !== null) used.add(p.hole);
  for (const w of state.jumpers) { used.add(w.from); used.add(w.to); }
  const nodesByRoot = new Map();
  const seenNode = new Set();
  function addNode(node, root) {
    if (seenNode.has(node)) return;
    seenNode.add(node);
    if (!nodesByRoot.has(root)) nodesByRoot.set(root, []);
    nodesByRoot.get(root).push(node);
  }
  for (const p of state.pins) if (p.hole !== null) addNode(board.nodeOf(p.hole), conn.find(board.nodeOf(p.hole)));
  for (const w of state.jumpers) {
    addNode(board.nodeOf(w.from), conn.find(board.nodeOf(w.from)));
    addNode(board.nodeOf(w.to), conn.find(board.nodeOf(w.to)));
  }
  const out = new Map();
  for (const [root, nodes] of nodesByRoot) {
    const holes = [];
    for (const node of nodes) {
      for (const h of board.holesOfNode(node)) if (!used.has(h)) holes.push(h);
    }
    out.set(root, holes);
  }
  return out;
}

function candidatesFor(model, state, analysis) {
  const cands = [];
  const errs = errsOf(analysis.issues);

  for (let i = 0; i < state.jumpers.length; i += 1) {
    const w = state.jumpers[i];
    cands.push({ action: 'remove-jumper', index: i, from: w.from, to: w.to, net: w.net });
  }

  const free = freeHolesByRoot(model, state);
  for (const iss of errs) {
    if (iss.code !== 'SPLIT') continue;
    const gs = iss.groups;
    for (let a = 0; a < gs.length; a += 1) {
      for (let b = a + 1; b < gs.length; b += 1) {
        const ha = (free.get(gs[a].root) || [])[0];
        const hb = (free.get(gs[b].root) || [])[0];
        if (ha && hb) {
          cands.push({ action: 'add-jumper', net: iss.net, from: ha, to: hb, between: [gs[a].pins, gs[b].pins] });
        }
      }
    }
  }

  for (const iss of errs) {
    if (iss.code === 'REVERSED') {
      cands.push({ action: 'swap-pins', ref: iss.ref, a: iss.plus.num, b: iss.minus.num, aNet: iss.plus.net, bNet: iss.minus.net });
    }
    if (iss.code === 'UNPLACED' && iss.plannedHidden !== true) {
      const rec = state.pins.find(function (p) { return p.key === (iss.ref + '.' + iss.pin); });
      if (rec && rec.hole === null && rec.planned) {
        cands.push({ action: 'place-pin', ref: iss.ref, pin: iss.pin, hole: rec.planned });
      }
    }
  }

  return cands;
}

function applyCandidate(state, c) {
  const s = cloneNorm(state);
  if (c.action === 'remove-jumper') {
    s.jumpers.splice(c.index, 1);
  } else if (c.action === 'add-jumper') {
    s.jumpers.push({ from: c.from, to: c.to, net: c.net, planned: false });
  } else if (c.action === 'swap-pins') {
    const pa = s.pins.find(function (p) { return p.key === (c.ref + '.' + c.a); });
    const pb = s.pins.find(function (p) { return p.key === (c.ref + '.' + c.b); });
    const h = pa.hole; pa.hole = pb.hole; pb.hole = h;
    pa.observed = true; pb.observed = true;
  } else if (c.action === 'place-pin') {
    const p = s.pins.find(function (x) { return x.key === (c.ref + '.' + c.pin); });
    p.hole = c.hole;
    p.observed = true;
  }
  return s;
}

function describeCandidate(c) {
  if (c.action === 'add-jumper') return '加一根跳线 ' + c.from + ' → ' + c.to + '（网络 ' + c.net + '）';
  if (c.action === 'remove-jumper') return '拔掉跳线 ' + c.from + ' → ' + c.to + (c.net ? '（网络 ' + c.net + '）' : '');
  if (c.action === 'swap-pins') return '把 ' + c.ref + ' 的 ' + c.a + ' 脚和 ' + c.b + ' 脚对调（' + c.a + ' 脚应接 ' + c.aNet + '，' + c.b + ' 脚应接 ' + c.bNet + '）';
  if (c.action === 'place-pin') return '把 ' + c.ref + '.' + c.pin + ' 插回孔位 ' + c.hole;
  return c.action;
}

function diagnose(model, norm) {
  const first = analyze(model, norm);
  let state = cloneNorm(norm);
  let analysis = first;
  const fixes = [];

  for (let step = 0; step < 24; step += 1) {
    const errs = errsOf(analysis.issues);
    if (!errs.length) break;
    // a probe contradiction cannot be repaired by changing the plan: the list
    // or the probe itself is wrong, so stop rather than invent a wiring change
    if (errs.every(function (e) { return e.code === 'PROBE_CONFLICT'; })) break;
    const cands = candidatesFor(model, state, analysis);
    let best = null;
    for (const c of cands) {
      const s2 = applyCandidate(state, c);
      const a2 = analyze(model, s2);
      if (a2.cost >= analysis.cost) continue;
      if (!best || a2.cost < best.analysis.cost) best = { c: c, state: s2, analysis: a2 };
    }
    if (!best) break;
    fixes.push({
      action: best.c.action,
      description: describeCandidate(best.c),
      from: best.c.from, to: best.c.to, net: best.c.net, ref: best.c.ref, pin: best.c.pin,
      errorsBefore: errs.length, errorsAfter: errsOf(best.analysis.issues).length,
      verified: true
    });
    state = best.state;
    analysis = best.analysis;
  }

  const remaining = errsOf(analysis.issues);
  return {
    ok: first.ok,
    issues: first.issues,
    errors: errsOf(first.issues),
    warnings: first.issues.filter(function (i) { return i.severity === 'warning'; }),
    fixes: fixes,
    remaining: remaining,
    stats: {
      pins: first.placed.length,
      jumpers: norm.jumpers.length,
      jumpersObserved: norm.jumpersProvided,
      probes: norm.probes.length
    }
  };
}

module.exports = { diagnose: diagnose, analyze: analyze };
