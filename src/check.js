'use strict';

// BreadMap — reverse-check: derive connectivity from the breadboard plan and
// compare it with the schematic netlist. Any split or short is an error.

const { runRules } = require('./rules');

function checkDesign(placed, plan, netlist, board) {
  const errors = [];
  const ruleResult = runRules(netlist);
  const warnings = ruleResult.warnings.slice();
  Array.prototype.push.apply(errors, ruleResult.errors);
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

  for (const w of plan.wires) union(board.nodeOf(w.from), board.nodeOf(w.to));

  const pinInfo = []; // { key, node, net }
  for (const part of placed.parts) {
    for (const pin of part.pins) {
      pinInfo.push({ key: part.ref + '.' + pin.num, node: board.nodeOf(pin.hole), net: pin.net || null, ref: part.ref, num: pin.num });
    }
  }

  // 0) two pins of one part must never land in the same connected group
  for (const part of placed.parts) {
    const byNode = new Map();
    for (const pin of part.pins) {
      const node = board.nodeOf(pin.hole);
      if (!byNode.has(node)) byNode.set(node, []);
      byNode.get(node).push(pin);
    }
    for (const [node, group] of byNode) {
      if (group.length < 2) continue;
      errors.push({
        code: 'PIN_SHORT',
        ref: part.ref,
        message: part.ref + ' has pins ' + group.map(function (p) { return p.num + '@' + p.hole; }).join(' and ') + ' on the same breadboard node ' + node
      });
    }
  }

  // 1) expected nets must sit in a single derived group
  const netGroups = new Map(); // net -> Set(root)
  for (const p of pinInfo) {
    if (!p.net) continue;
    if (!netGroups.has(p.net)) netGroups.set(p.net, new Map());
    const byRoot = netGroups.get(p.net);
    const root = find(p.node);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(p.key);
  }
  for (const [net, byRoot] of netGroups) {
    if (byRoot.size > 1) {
      const groups = Array.from(byRoot.values()).map(function (g) { return g.join(', '); });
      errors.push({
        code: 'SPLIT',
        net: net,
        message: 'net ' + net + ' is split over ' + byRoot.size + ' breadboard groups: ' + groups.join(' | ')
      });
    }
  }

  // 2) each derived group must belong to at most one schematic net (and no netted+floating mix)
  const groupNets = new Map(); // root -> Map(netKey -> [pins])
  for (const p of pinInfo) {
    const root = find(p.node);
    if (!groupNets.has(root)) groupNets.set(root, new Map());
    const m = groupNets.get(root);
    const nk = p.net === null ? '(unconnected)' : p.net;
    if (!m.has(nk)) m.set(nk, []);
    m.get(nk).push(p.key);
  }
  for (const [root, m] of groupNets) {
    if (m.size > 1) {
      const parts = Array.from(m.entries()).map(function (e) { return e[0] + ' [' + e[1].join(', ') + ']'; });
      errors.push({
        code: 'SHORT',
        message: 'breadboard group ' + root + ' joins different schematic nets: ' + parts.join(' + ')
      });
    } else {
      const only = Array.from(m.keys())[0];
      const pins = Array.from(m.values())[0];
      if (only === '(unconnected)' && pins.length > 1) {
        errors.push({
          code: 'UNCONNECTED_SHORT',
          message: 'unconnected schematic pins were joined on the breadboard: ' + pins.join(', ')
        });
      }
    }
  }

  // 3) every expected net's pins must exist on the board
  const placedKeys = new Set(pinInfo.map(function (p) { return p.key; }));
  for (const net of netlist.nets) {
    for (const p of net.pins) {
      const k = p.ref + '.' + p.num;
      if (!placedKeys.has(k)) {
        errors.push({ code: 'MISSING', net: net.name, message: 'pin ' + k + ' of net ' + net.name + ' is not placed on the breadboard' });
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors: errors,
    warnings: warnings,
    stats: {
      parts: placed.parts.length,
      pins: pinInfo.length,
      nets: netlist.nets.filter(function (n) { return n.pins.length > 0; }).length,
      wires: plan.wires.length
    }
  };
}

module.exports = { checkDesign: checkDesign };
