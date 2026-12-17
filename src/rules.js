'use strict';

// BreadMap — schematic/placement design rules that run before the plan is trusted:
// duplicate designators, unsupported packages, missing connections and suspicious polarity.

const { partSupport, polarityOf, isGroundNet, isSupplyNet } = require('./support');

function runRules(netlist) {
  const errors = [];
  const warnings = [];

  for (const d of (netlist.duplicates || [])) {
    errors.push({
      code: 'DUP_REF',
      ref: d.ref,
      message: 'designator ' + d.ref + ' appears ' + d.count + ' times on ' + d.schematic + '/' + d.sheet + ' — every part needs a unique designator'
    });
  }

  for (const comp of netlist.components) {
    const s = partSupport(comp);
    if (!s.ok) errors.push({ code: s.code, ref: comp.ref, message: s.message });

    const seenNum = new Set();
    for (const pin of comp.pins) {
      const num = String(pin.num);
      if (seenNum.has(num)) {
        errors.push({ code: 'DUP_PIN', ref: comp.ref, message: comp.ref + ' has more than one pin numbered "' + num + '" on the same symbol ' });
      }
      seenNum.add(num);
    }

    const pol = polarityOf(comp);
    if (pol) {
      const plusNet = pol.plus.net || null;
      const minusNet = pol.minus.net || null;
      if (plusNet && isGroundNet(plusNet)) {
        warnings.push({
          code: 'POLARITY_SUSPECT',
          ref: comp.ref,
          message: comp.ref + ': the positive pin (' + pol.plus.num + '/' + pol.plus.name + ') is on ground net ' + plusNet + ' — check the part is not reversed'
        });
      }
      if (minusNet && isSupplyNet(minusNet)) {
        warnings.push({
          code: 'POLARITY_SUSPECT',
          ref: comp.ref,
          message: comp.ref + ': the negative pin (' + pol.minus.num + '/' + pol.minus.name + ') is on supply net ' + minusNet + ' — check the part is not reversed'
        });
      }
    }
  }

  const unconnectedSeen = new Set();
  for (const u of (netlist.unconnected || [])) {
    const key = u.ref + '.' + u.num;
    if (unconnectedSeen.has(key)) continue;
    unconnectedSeen.add(key);
    warnings.push({
      code: 'UNCONNECTED_PIN',
      ref: u.ref,
      message: u.ref + '.' + u.num + (u.name ? ' (' + u.name + ')' : '') + ' is not connected in the schematic — it will still get a hole on the board and is listed in the build steps'
    });
  }
  for (const comp of netlist.components) {
    for (const pin of comp.pins) {
      if (pin.net) continue;
      const key = comp.ref + '.' + pin.num;
      if (unconnectedSeen.has(key)) continue;
      unconnectedSeen.add(key);
      warnings.push({
        code: 'UNCONNECTED_PIN',
        ref: comp.ref,
        message: comp.ref + '.' + pin.num + (pin.name ? ' (' + pin.name + ')' : '') + ' is not connected in the schematic — it will still get a hole on the board and is listed in the build steps'
      });
    }
  }

  return { errors: errors, warnings: warnings };
}

module.exports = { runRules: runRules };
