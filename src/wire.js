'use strict';

// BreadMap — jumper plan.
// For every schematic net, connect all breadboard nodes that carry its pins.
//   - one node       -> nothing to wire (the strip already does it)
//   - hub with room  -> star from the node with the most free holes
//   - otherwise      -> an empty strip column is used as a junction bus

function planWires(placed, netlist, board) {
  const used = new Set();
  for (const part of placed.parts) {
    for (const pin of part.pins) {
      if (used.has(pin.hole)) throw new Error('hole collision at ' + pin.hole);
      used.add(pin.hole);
    }
  }

  const pinNode = new Map(); // "REF.NUM" -> { node, hole }
  for (const part of placed.parts) {
    for (const pin of part.pins) {
      pinNode.set(part.ref + '.' + pin.num, { node: board.nodeOf(pin.hole), hole: pin.hole });
    }
  }

  const wires = [];
  const nets = [];
  let junctionCol = placed.cursor;

  function freeHoles(node) {
    return board.holesOfNode(node).filter(function (h) { return !used.has(h); });
  }
  function take(node) {
    const h = freeHoles(node)[0];
    if (h) used.add(h);
    return h || null;
  }
  function link(a, b, netName) {
    const ha = take(a);
    if (!ha) throw new Error('node ' + a + ' has no free hole for net ' + netName);
    const hb = take(b);
    if (!hb) throw new Error('node ' + b + ' has no free hole for net ' + netName);
    wires.push({ net: netName, from: ha, to: hb });
  }
  function allocJunction() {
    for (let c = junctionCol; c <= board.cols; c += 1) {
      const node = 'T' + c;
      if (freeHoles(node).length === board.holesOfNode(node).length) {
        junctionCol = c + 1;
        return node;
      }
    }
    // last resort: bottom strip columns (only if completely free)
    for (let c = junctionCol; c <= board.cols; c += 1) {
      const node = 'B' + c;
      if (freeHoles(node).length === board.holesOfNode(node).length) {
        junctionCol = c + 1;
        return node;
      }
    }
    throw new Error('no free strip column left for a junction');
  }

  for (const net of netlist.nets) {
    const nodePins = new Map();
    for (const p of net.pins) {
      const loc = pinNode.get(p.ref + '.' + p.num);
      if (!loc) continue;
      if (!nodePins.has(loc.node)) nodePins.set(loc.node, []);
      nodePins.get(loc.node).push(p.ref + '.' + p.num);
    }
    const nodes = Array.from(nodePins.keys());
    const entry = { name: net.name, pins: net.pins, nodes: nodes, wires: [] };
    if (nodes.length > 1) {
      // hub = node with most free holes
      nodes.sort(function (a, b) { return freeHoles(b).length - freeHoles(a).length; });
      const hub = nodes[0];
      const others = nodes.slice(1);
      const before = wires.length;
      if (others.length <= freeHoles(hub).length) {
        for (const o of others) link(hub, o, net.name);
      } else {
        let junction = allocJunction();
        link(junction, hub, net.name);
        let jFree = 4;
        for (const o of others) {
          if (jFree === 0) {
            const next = allocJunction();
            link(junction, next, net.name);
            junction = next;
            jFree = 4;
          }
          link(junction, o, net.name);
          jFree -= 1;
        }
      }
      entry.wires = wires.slice(before);
    }
    nets.push(entry);
  }

  return { wires: wires, nets: nets, used: used };
}

module.exports = { planWires: planWires };
