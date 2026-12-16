'use strict';

// BreadMap — 830-point breadboard electrical model.
// Terminal strips: a-e share one node per column, f-j share another.
// Rails: TP/TM (top +,-) and BP/BM (bottom +,-), 60 holes each.

const ROWS_TOP = ['a', 'b', 'c', 'd', 'e'];
const ROWS_BOT = ['f', 'g', 'h', 'i', 'j'];
const RAIL_IDS = ['TP', 'TM', 'BP', 'BM'];

function createBoard(cols) {
  const n = cols || 60;

  // hole id: terminal "12e" (col + row) | rail "TP12"
  function nodeOf(hole) {
    const s = String(hole);
    if (s.length > 2 && /^[A-Z]{2}\d+$/.test(s) && RAIL_IDS.indexOf(s.slice(0, 2)) >= 0) return s.slice(0, 2);
    const m = /^(\d+)([a-j])$/.exec(s);
    if (!m) throw new Error('invalid hole id: ' + s);
    return (ROWS_TOP.indexOf(m[2]) >= 0 ? 'T' : 'B') + Number(m[1]);
  }

  function holesOfNode(node) {
    if (RAIL_IDS.indexOf(node) >= 0) {
      const out = [];
      for (let c = 1; c <= n; c += 1) out.push(node + c);
      return out;
    }
    const m = /^([TB])(\d+)$/.exec(node);
    if (!m) return [];
    const rows = m[1] === 'T' ? ROWS_TOP : ROWS_BOT;
    return rows.map(function (r) { return m[2] + r; });
  }

  return { cols: n, nodeOf: nodeOf, holesOfNode: holesOfNode };
}

module.exports = { createBoard: createBoard, ROWS_TOP: ROWS_TOP, ROWS_BOT: ROWS_BOT, RAIL_IDS: RAIL_IDS };
