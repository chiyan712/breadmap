'use strict';

// BreadMap — breadboard placement.
//   2-pin part  -> straddles the centre gap (pin 1 row e, pin 2 row f, same column)
//   3-pin part  -> inline on the top strip (row d, three adjacent columns)
//   >= 4 pins   -> DIP style, straddles the gap (first half top row e, rest bottom row f, reversed)

const ROWS_TOP = ['a', 'b', 'c', 'd', 'e'];
const ROWS_BOT = ['f', 'g', 'h', 'i', 'j'];
const { comparePins } = require('./netlist');

function pinAt(pin, col, row) {
  return { num: pin.num, name: pin.name, net: pin.net, col: col, row: row, hole: String(col) + row };
}

function overflow(comp) {
  const err = new Error('breadboard is full: ' + comp.ref + ' does not fit in 60 columns');
  err.code = 'ENOSPACE';
  err.ref = comp.ref;
  return err;
}

function placeComponents(components, board) {
  const cols = board.cols;
  const parts = [];
  let cursor = 1;

  for (const comp of components) {
    // always place by pin NUMBER (1,2,…): DIP pin 1 lands top-left, pin 1 of a 2-pin part in row e
    const compPins = comp.pins.slice().sort(comparePins);
    const n = compPins.length;
    if (n === 0) continue;
    let kind;
    const pins = [];
    let width;

    if (n === 2) {
      kind = 'gap2';
      width = 1;
      if (cursor + width - 1 > cols) throw overflow(comp);
      pins.push(pinAt(compPins[0], cursor, 'e'));
      pins.push(pinAt(compPins[1], cursor, 'f'));
      cursor += width + 1;
    } else if (n === 3) {
      kind = 'inline3';
      width = 3;
      if (cursor + width - 1 > cols) throw overflow(comp);
      compPins.forEach(function (p, i) { pins.push(pinAt(p, cursor + i, 'd')); });
      cursor += width + 1;
    } else {
      kind = 'dip';
      const half = Math.ceil(n / 2);
      width = half;
      if (cursor + width - 1 > cols) throw overflow(comp);
      compPins.forEach(function (p, i) {
        if (i < half) pins.push(pinAt(p, cursor + i, 'e'));
        else pins.push(pinAt(p, cursor + (half - 1) - (i - half), 'f'));
      });
      cursor += width + 1;
    }

    // sanity: no two pins of this part may share a node
    const seen = new Set();
    for (const p of pins) {
      const node = board.nodeOf(p.hole);
      if (seen.has(node)) {
        const err = new Error('placement would short ' + comp.ref + ': two pins on node ' + node);
        err.code = 'EPLACE';
        throw err;
      }
      seen.add(node);
    }

    parts.push({
      ref: comp.ref,
      device: comp.device,
      kind: kind,
      colStart: pins.reduce(function (m, p) { return Math.min(m, p.col); }, cols),
      colEnd: pins.reduce(function (m, p) { return Math.max(m, p.col); }, 0),
      pins: pins
    });
  }

  return { parts: parts, cursor: cursor };
}

module.exports = { placeComponents: placeComponents };
