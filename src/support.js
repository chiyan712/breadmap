'use strict';

// BreadMap — supported hardware scope.
// One breadboard model only: the common 830 tie-point board
// (60 columns x 10 rows, 5 holes per terminal strip, 4 separate power rails).

const BOARDS = {
  '830': { id: '830', cols: 60, tiePoints: 830, rails: ['TP', 'TM', 'BP', 'BM'], stripHoles: 5 }
};

function resolveBoard(name) {
  const key = name === undefined || name === null || name === '' ? '830' : String(name);
  if (!BOARDS[key]) {
    const err = new Error('unsupported breadboard "' + key + '": BreadMap only models the 830-point board (60 columns, 4 rails)');
    err.code = 'EBOARD';
    throw err;
  }
  return BOARDS[key];
}

// What the placer can build honestly: 2-pin straddle, 3-pin inline, even-pin DIP.
function partSupport(comp) {
  const n = comp.pins.length;
  if (n === 2) return { ok: true, kind: 'gap2' };
  if (n === 3) return { ok: true, kind: 'inline3' };
  if (n >= 4 && n <= 28 && n % 2 === 0) return { ok: true, kind: 'dip' };
  let why = n + ' pins';
  if (n === 1) why = 'only 1 pin (a test point or a single-pin symbol)';
  else if (n > 28) why = n + ' pins, wider than a 28-pin DIP on a 60-column board';
  else if (n % 2 === 1) why = n + ' pins, an odd pin count that is not a DIP';
  return {
    ok: false,
    code: 'UNSUPPORTED_PART',
    message: comp.ref + ' (' + (comp.device || '?') + '): ' + why + ' — BreadMap only places 2-pin, 3-pin and even-pin DIP packages, refusing instead of guessing a layout'
  };
}

const PLUS = /^(A|ANODE|\+|POS|V\+)$/i;
const MINUS = /^(K|CATHODE|-|NEG|V-)$/i;

// Polarity is read from pin names only (A/K, +/-, ANODE/CATHODE, POS/NEG).
// Symbols that carry no such names are treated as non-polarised.
function polarityOf(comp) {
  const plus = [];
  const minus = [];
  for (const p of comp.pins) {
    const name = String(p.name === undefined || p.name === null ? '' : p.name).trim();
    if (PLUS.test(name)) plus.push(p);
    if (MINUS.test(name)) minus.push(p);
  }
  if (plus.length === 1 && minus.length === 1 && plus[0] !== minus[0]) {
    return { plus: plus[0], minus: minus[0] };
  }
  return null;
}

function isGroundNet(name) {
  return !!name && /(^|[^A-Z])(GND|VSS|VEE)([^A-Z]|$)|^0V$/i.test(String(name));
}

function isSupplyNet(name) {
  return !!name && /(^|[^A-Z])(VCC|VDD|VIN|VBAT|VPP)([^A-Z]|$)|^(V?\+?3V3|V?\+?5V|\+\d+V?)$/i.test(String(name));
}

module.exports = {
  BOARDS: BOARDS,
  resolveBoard: resolveBoard,
  partSupport: partSupport,
  polarityOf: polarityOf,
  isGroundNet: isGroundNet,
  isSupplyNet: isSupplyNet
};
