'use strict';

// BreadMap Lab — observation input.
// An observation is a plain JSON file of what is (or is assumed to be) on the
// physical board. Everything in it is data, nothing is executed.
//
//   board    "830"                                   optional, must match --board
//   parts    [{ ref, pins: { "1": "3e", "2": null } }]   optional; given holes override the plan
//   jumpers  [{ from: "1a", to: "3a" }]                 optional; when present it REPLACES the planned jumpers
//   probes   [{ from: "1a", to: "3a", connected: true }] optional; continuity measurements
//   note     free text                                 optional
//
// A pin hole of null means the pin is not plugged in anywhere.

const { comparePins } = require('./netlist');

function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function isHoleOnBoard(hole, board) {
  const s = String(hole);
  let m = /^(\d+)([a-j])$/.exec(s);
  if (m) { const c = Number(m[1]); return c >= 1 && c <= board.cols; }
  m = /^(TP|TM|BP|BM)(\d+)$/.exec(s);
  if (m) { const c = Number(m[2]); return c >= 1 && c <= board.cols; }
  return false;
}

function checkHole(hole, board, where) {
  if (!isHoleOnBoard(hole, board)) {
    throw fail('EBADHOLE', where + ': "' + String(hole) + '" is not a hole on the ' + board.cols + '-column 830 breadboard (use 12e, 1a or TP5/BM30)');
  }
}

function normalizeObservation(obs, model) {
  const board = model.board;
  if (!obs || typeof obs !== 'object' || Array.isArray(obs)) {
    throw fail('EOBS', 'observation must be a JSON object with parts / jumpers / probes');
  }
  if (obs.board !== undefined && obs.board !== null && String(obs.board) !== String(model.boardModel || '830')) {
    throw fail('EBOARD', 'observation was made on board "' + obs.board + '" but this run uses board "' + (model.boardModel || '830') + '"');
  }

  const pins = [];
  const byKey = new Map();
  for (const part of model.placed.parts) {
    for (const pin of part.pins) {
      const key = part.ref + '.' + pin.num;
      const rec = {
        key: key, ref: part.ref, num: String(pin.num), name: pin.name,
        net: pin.net || null, planned: pin.hole, hole: pin.hole, observed: false
      };
      pins.push(rec);
      byKey.set(key, rec);
    }
  }

  if (obs.parts !== undefined) {
    if (!Array.isArray(obs.parts)) throw fail('EOBS', '"parts" must be an array of { ref, pins }');
    for (const entry of obs.parts) {
      if (!entry || typeof entry !== 'object') throw fail('EOBS', 'each entry of "parts" must be an object { ref, pins }');
      const ref = entry.ref;
      const comp = model.netlist.components.find(function (c) { return c.ref === ref; });
      if (!comp) throw fail('EUNKNOWN_REF', 'observation names part "' + ref + '" which is not in the schematic');
      if (entry.pins === undefined) throw fail('EOBS', 'part ' + ref + ': "pins" is required');
      let mapping;
      if (Array.isArray(entry.pins)) {
        const ordered = comp.pins.slice().sort(comparePins);
        if (entry.pins.length !== ordered.length) {
          throw fail('EOBS', 'part ' + ref + ': "pins" array must have ' + ordered.length + ' entries (one hole per pin, in pin order)');
        }
        mapping = {};
        ordered.forEach(function (p, i) { mapping[String(p.num)] = entry.pins[i]; });
      } else if (entry.pins && typeof entry.pins === 'object') {
        mapping = entry.pins;
      } else {
        throw fail('EOBS', 'part ' + ref + ': "pins" must be an object { "1": "3e" } or an array of holes');
      }
      for (const num of Object.keys(mapping)) {
        const key = ref + '.' + num;
        const rec = byKey.get(key);
        if (!rec) throw fail('EUNKNOWN_PIN', 'observation names pin ' + key + ' which does not exist on ' + ref);
        const hole = mapping[num];
        if (hole === null) { rec.hole = null; rec.observed = true; continue; }
        if (typeof hole !== 'string') throw fail('EOBS', key + ': hole must be a string like "3e" or null');
        checkHole(hole, board, key);
        rec.hole = hole;
        rec.observed = true;
      }
    }
  }

  const usedByPin = new Map();
  for (const p of pins) {
    if (p.hole === null) continue;
    if (usedByPin.has(p.hole)) {
      throw fail('HOLE_CONFLICT', 'two pins share hole ' + p.hole + ': ' + usedByPin.get(p.hole) + ' and ' + p.key + ' — one hole takes one lead');
    }
    usedByPin.set(p.hole, p.key);
  }

  let jumpers;
  if (obs.jumpers === undefined) {
    jumpers = model.plan.wires.map(function (w) { return { from: w.from, to: w.to, net: w.net, planned: true }; });
  } else {
    if (!Array.isArray(obs.jumpers)) throw fail('EOBS', '"jumpers" must be an array of { from, to } (use [] to say there are none)');
    jumpers = [];
    obs.jumpers.forEach(function (w, i) {
      if (!w || typeof w !== 'object') throw fail('EOBS', 'jumpers[' + i + '] must be { from, to }');
      if (typeof w.from !== 'string' || typeof w.to !== 'string') throw fail('EOBS', 'jumpers[' + i + ']: both "from" and "to" must be hole ids');
      checkHole(w.from, board, 'jumpers[' + i + '].from');
      checkHole(w.to, board, 'jumpers[' + i + '].to');
      if (w.from === w.to) throw fail('EOBS', 'jumpers[' + i + ']: a jumper from ' + w.from + ' to itself connects nothing');
      jumpers.push({ from: w.from, to: w.to, net: null, planned: false });
    });
  }

  const probes = [];
  if (obs.probes !== undefined) {
    if (!Array.isArray(obs.probes)) throw fail('EOBS', '"probes" must be an array of { from, to, connected }');
    obs.probes.forEach(function (p, i) {
      if (!p || typeof p !== 'object') throw fail('EOBS', 'probes[' + i + '] must be { from, to, connected }');
      if (typeof p.from !== 'string' || typeof p.to !== 'string') throw fail('EOBS', 'probes[' + i + ']: both "from" and "to" must be hole ids');
      checkHole(p.from, board, 'probes[' + i + '].from');
      checkHole(p.to, board, 'probes[' + i + '].to');
      if (typeof p.connected !== 'boolean') throw fail('EOBS', 'probes[' + i + ']: "connected" must be true or false');
      probes.push({ from: p.from, to: p.to, connected: p.connected });
    });
  }

  const observed = {
    board: String(model.boardModel || '830'),
    note: typeof obs.note === 'string' ? obs.note : '',
    pins: pins,
    jumpers: jumpers,
    probes: probes,
    jumpersProvided: obs.jumpers !== undefined
  };

  const reused = [];
  for (let i = 0; i < jumpers.length; i += 1) {
    const w = jumpers[i];
    for (const end of [w.from, w.to]) {
      if (usedByPin.has(end)) {
        reused.push('jumper ' + w.from + '→' + w.to + ' ends at ' + end + ' which also holds pin ' + usedByPin.get(end));
      }
    }
  }

  return { norm: observed, warnings: reused };
}

module.exports = { normalizeObservation: normalizeObservation, isHoleOnBoard: isHoleOnBoard };
