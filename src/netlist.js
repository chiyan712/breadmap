'use strict';

// BreadMap — schematic netlist recovery from .esch2 record streams.
// Resolution rules mirror the official easyeda-eprj3-skill netlist module (MIT):
//   - a wire's LINE segments join their endpoints
//   - a pin connects where its tip lands exactly on a wire endpoint (or is touched by it)
//   - every wire labelled with the same NET name is the same net
//   - power flags / net ports connect at their origin and name the net

const fs = require('fs');
const path = require('path');
const E = require('./eprj3');

const round = E.round;

function key(x, y) {
  return round(x) + ',' + round(y);
}

class UnionFind {
  constructor() { this.parent = new Map(); }
  find(a) {
    if (!this.parent.has(a)) this.parent.set(a, a);
    let r = a;
    while (this.parent.get(r) !== r) r = this.parent.get(r);
    let c = a;
    while (this.parent.get(c) !== r) {
      const n = this.parent.get(c);
      this.parent.set(c, r);
      c = n;
    }
    return r;
  }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function symbolPins(doc) {
  const byId = new Map();
  const pins = [];
  for (const r of doc.records) {
    if (r.type !== 'PIN') continue;
    const b = r.body || {};
    const p = {
      id: r.id,
      partId: b.partId || null,
      x: b.x,
      y: b.y,
      length: b.length === undefined ? 0 : b.length,
      rotation: b.rotation || 0,
      num: '',
      name: '',
      type: ''
    };
    byId.set(r.id, p);
    pins.push(p);
  }
  for (const r of doc.records) {
    if (r.type !== 'ATTR' || !r.body || !r.body.parentId) continue;
    const p = byId.get(r.body.parentId);
    if (!p) continue;
    if (r.body.key === 'Pin Number') p.num = String(r.body.value);
    else if (r.body.key === 'Pin Name') p.name = String(r.body.value);
    else if (r.body.key === 'Pin Type') p.type = String(r.body.value);
  }
  pins.forEach(function (p, i) {
    if (!p.num) p.num = p.name || String(i + 1);
    if (!p.name) p.name = p.num;
  });
  return pins;
}

function sheetNetlist(file) {
  const docs = E.readDocs(file);
  const main = docs.find(function (d) { return d.docType === 'SCH_PAGE'; }) || docs[docs.length - 1] || { records: [] };
  const recs = main.records || [];

  const symByUuid = new Map();
  for (const d of docs) {
    if (d.docType === 'SYMBOL') symByUuid.set(d.uuid, symbolPins(d));
  }

  const components = [];
  const nodes = [];
  for (const r of recs) {
    if (r.type !== 'COMPONENT') continue;
    const b = r.body || {};
    const attrs = recs.filter(function (a) {
      return a.type === 'ATTR' && a.body && a.body.parentId === r.id;
    });
    function attrVal(k) {
      const a = attrs.find(function (x) { return x.body.key === k; });
      return a ? a.body.value : undefined;
    }
    let dn = null;
    if (b.attrs && b.attrs.DeviceName) {
      try { dn = JSON.parse(b.attrs.DeviceName); } catch (e) { dn = null; }
    }
    const ref = attrVal('Designator') || (dn && dn.name) || '?';
    const globalNet = attrVal('Global Net Name');
    const symUuid = attrVal('Symbol');
    const sym = symUuid ? symByUuid.get(symUuid) : null;
    const pins = [];
    if (sym && sym.length) {
      let partPins = sym;
      if (b.partId) {
        const filtered = sym.filter(function (p) { return p.partId === b.partId; });
        if (filtered.length) partPins = filtered;
      }
      for (const pin of partPins) {
        // The PIN record's (x,y) IS the connection point (hotspot).
        // Power flags / zero-length pins connect at the origin.
        const p = pin.length === 0 ? { x: 0, y: 0 } : E.rotate(pin.x, pin.y, b.rotation || 0);
        pins.push({
          num: String(pin.num),
          name: pin.name,
          x: round((b.x || 0) + p.x),
          y: round((b.y || 0) + p.y)
        });
      }
    }
    components.push({
      id: r.id,
      ref: ref,
      x: b.x,
      y: b.y,
      rotation: b.rotation || 0,
      device: dn ? dn.name : null,
      deviceUuid: dn ? dn.uuid : null,
      footprint: attrVal('Footprint') || null,
      value: attrVal('Value') || null,
      power: globalNet || null,
      pins: pins
    });
    if (globalNet) nodes.push({ x: b.x, y: b.y, net: globalNet, ref: ref, pin: null });
  }

  // ---- wires ----
  const uf = new UnionFind();
  const wireIds = new Set(recs.filter(function (r) { return r.type === 'WIRE'; }).map(function (r) { return r.id; }));
  const segments = [];
  for (const r of recs) {
    if (r.type !== 'LINE' || !r.body || !wireIds.has(r.body.lineGroup)) continue;
    const b = r.body;
    const a = key(b.startX, b.startY);
    const c = key(b.endX, b.endY);
    uf.union(a, c);
    segments.push({ a: a, c: c, wire: b.lineGroup, x1: b.startX, y1: b.startY, x2: b.endX, y2: b.endY });
  }
  const wireNets = [];
  for (const r of recs) {
    if (r.type !== 'ATTR' || !r.body || r.body.key !== 'NET' || !r.body.parentId) continue;
    if (!wireIds.has(r.body.parentId)) continue;
    if (!r.body.value) continue;
    wireNets.push({ wire: r.body.parentId, net: String(r.body.value) });
  }
  // net labels sitting on a wire name that wire
  for (const r of recs) {
    if (r.type !== 'ATTR' || !r.body || r.body.key !== '_NETLABEL_' || !r.body.value) continue;
    if (!Number.isFinite(r.body.x) || !Number.isFinite(r.body.y)) continue;
    const pt = { x: r.body.x, y: r.body.y };
    const seg = segments.find(function (s) {
      return pointSegDist(pt, s) < 0.01;
    });
    if (seg) wireNets.push({ wire: seg.wire, net: String(r.body.value) });
  }

  // label semantics: give the same name to every wire carrying it
  const netRoots = new Map();
  for (const wn of wireNets) {
    const segs = segments.filter(function (s) { return s.wire === wn.wire; });
    if (!segs.length) continue;
    const root = uf.find(segs[0].a);
    if (!netRoots.has(wn.net)) netRoots.set(wn.net, []);
    netRoots.get(wn.net).push(root);
  }
  for (const roots of netRoots.values()) {
    for (let i = 1; i < roots.length; i += 1) uf.union(roots[0], roots[i]);
  }

  // ---- pins ----
  const pinNodes = [];
  const unconnected = [];
  const pinsByPoint = new Map();
  for (const comp of components) {
    for (const pin of comp.pins) {
      const k = key(pin.x, pin.y);
      if (!pinsByPoint.has(k)) pinsByPoint.set(k, []);
      pinsByPoint.get(k).push({ comp: comp, pin: pin, k: k });
    }
  }
  for (const group of pinsByPoint.values()) {
    for (let i = 1; i < group.length; i += 1) uf.union(group[0].k, group[i].k);
  }
  for (const comp of components) {
    for (const pin of comp.pins) {
      const k = key(pin.x, pin.y);
      const seg = segments.find(function (s) { return s.a === k || s.c === k; });
      if (seg) {
        uf.union(k, seg.a);
        pinNodes.push({ key: k, comp: comp.ref, pin: pin.num, name: pin.name, x: pin.x, y: pin.y, flag: !!comp.power });
      } else {
        unconnected.push({ ref: comp.ref, num: pin.num, name: pin.name, x: pin.x, y: pin.y });
        pinNodes.push({ key: k, comp: comp.ref, pin: pin.num, name: pin.name, x: pin.x, y: pin.y, flag: !!comp.power, floating: true });
      }
    }
  }
  for (const n of nodes) uf.union(key(n.x, n.y), 'net:' + n.net);

  // ---- name the groups ----
  const rootNet = new Map();
  for (const wn of wireNets) {
    const segs = segments.filter(function (s) { return s.wire === wn.wire; });
    if (!segs.length) continue;
    for (const seg of segs) {
      rootNet.set(uf.find(seg.a), wn.net);
      rootNet.set(uf.find(seg.c), wn.net);
    }
  }
  for (const n of nodes) rootNet.set(uf.find(key(n.x, n.y)), n.net);

  const groups = new Map();
  for (const pn of pinNodes) {
    const root = uf.find(pn.key);
    if (!groups.has(root)) groups.set(root, { name: rootNet.get(root) || null, pins: [], flags: 0 });
    const g = groups.get(root);
    if (pn.flag || pn.comp === '?') g.flags += 1;
    else g.pins.push({ ref: pn.comp, num: pn.pin, name: pn.name, x: pn.x, y: pn.y });
  }
  for (const g of groups.values()) {
    if (!g.name) {
      const named = pinNodes.find(function (p) { return uf.find(p.key) === uf.find(p.key) && rootNet.get(uf.find(p.key)); });
      if (named) g.name = rootNet.get(uf.find(named.key));
    }
  }

  // build nets, merging groups that share a name
  const merged = new Map();
  let autoIdx = 0;
  for (const g of groups.values()) {
    if (!g.pins.length) continue;
    let name = g.name;
    if (!name && g.pins.length > 1) {
      autoIdx += 1;
      name = 'N$' + autoIdx;
    }
    if (!name) continue;
    if (!merged.has(name)) merged.set(name, { name: name, pins: [], flags: 0, auto: name.startsWith('N$') });
    const m = merged.get(name);
    m.pins.push.apply(m.pins, g.pins);
    m.flags += g.flags;
  }

  const namedUnconnected = unconnected.filter(function (u) {
    const root = uf.find(key(u.x, u.y));
    return !rootNet.has(root);
  });

  return {
    components: components,
    nets: Array.from(merged.values()).sort(function (a, b) { return a.name.localeCompare(b.name); }),
    unconnected: namedUnconnected,
    pinCount: pinNodes.length,
    wireCount: segments.length
  };
}

// pin numbers sort numerically (1,2,…,10), non-numeric names after them
function comparePins(a, b) {
  const an = /^\d+$/.test(String(a.num)) ? Number(a.num) : Infinity;
  const bn = /^\d+$/.test(String(b.num)) ? Number(b.num) : Infinity;
  if (an !== bn) return an - bn;
  return String(a.num).localeCompare(String(b.num));
}

function pointSegDist(p, s) {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - s.x1, p.y - s.y1);
  let t = ((p.x - s.x1) * dx + (p.y - s.y1) * dy) / len2;
  if (t < 0) t = 0;
  if (t > 1) t = 1;
  return Math.hypot(p.x - (s.x1 + t * dx), p.y - (s.y1 + t * dy));
}

function loadProject(dirOrFile) {
  const st = fs.statSync(dirOrFile);
  if (st.isDirectory()) {
    const files = fs.readdirSync(dirOrFile).filter(function (f) { return f.toLowerCase().endsWith('.eprj3'); });
    if (!files.length) {
      const err = new Error('no .eprj3 index file in directory: ' + dirOrFile);
      err.code = 'ENOEPRJ3';
      throw err;
    }
    const file = path.join(dirOrFile, files[0]);
    return { dir: dirOrFile, file: file, index: JSON.parse(fs.readFileSync(file, 'utf8')) };
  }
  return { dir: path.dirname(dirOrFile), file: dirOrFile, index: JSON.parse(fs.readFileSync(dirOrFile, 'utf8')) };
}

// Read the whole project (all schematic sheets) and return a flat, placement-ready view.
function projectNetlist(dirOrFile) {
  const proj = loadProject(dirOrFile);
  const index = proj.index || {};
  const profile = index.profile || {};
  const schematics = profile.schematics || {};
  const sheets = profile.sheets || {};

  const sheetList = Object.values(sheets).sort(function (a, b) { return (a.zIndex || 0) - (b.zIndex || 0); });
  const perSheet = [];
  for (const sh of sheetList) {
    const sch = schematics[sh.schematic_uuid];
    if (!sch) continue;
    const file = path.join(proj.dir, 'sch', sch.name, sh.title + '.esch2');
    if (!fs.existsSync(file)) continue;
    const nl = sheetNetlist(file);
    perSheet.push({ schematic: sch.name, sheet: sh.title, file: file, netlist: nl });
  }
  if (!perSheet.length) {
    const err = new Error('no schematic sheets found in project: ' + proj.dir);
    err.code = 'ENOSHEET';
    throw err;
  }

  // components (pins: [{num,name}]) and nets (pin -> net)
  const components = [];
  const netMap = new Map();
  const unconnected = [];
  const duplicates = [];
  for (const s of perSheet) {
    const refCount = new Map();
    for (const c of s.netlist.components) {
      if (c.power || !c.pins || !c.pins.length) continue;
      if (!refCount.has(c.ref)) refCount.set(c.ref, []);
      refCount.get(c.ref).push([c.x, c.y]);
    }
    for (const [ref, at] of refCount) {
      if (at.length > 1) duplicates.push({ ref: ref, schematic: s.schematic, sheet: s.sheet, count: at.length, at: at });
    }
    for (const c of s.netlist.components) {
      if (c.power) continue;            // power flags / net ports are not parts
      if (!c.pins || !c.pins.length) continue; // frame / title block
      if (components.find(function (x) { return x.ref === c.ref; })) continue; // multi-part symbol: merge below
      components.push({
        ref: c.ref,
        device: c.device,
        footprint: c.footprint || null,
        value: c.value || null,
        schematic: s.schematic,
        sheet: s.sheet,
        pins: []
      });
    }
    for (const net of s.netlist.nets) {
      const name = net.auto ? s.schematic + '/' + s.sheet + '/' + net.name : net.name;
      if (!netMap.has(name)) netMap.set(name, { name: name, auto: net.auto, pins: [] });
      const entry = netMap.get(name);
      for (const p of net.pins) {
        entry.pins.push({ ref: p.ref, num: String(p.num), name: p.name });
        const comp = components.find(function (x) { return x.ref === p.ref; });
        if (comp && !comp.pins.find(function (q) { return q.num === p.num; })) {
          comp.pins.push({ num: String(p.num), name: p.name, net: name });
        } else if (comp) {
          const existing = comp.pins.find(function (q) { return q.num === p.num; });
          if (existing && !existing.net) existing.net = name;
        }
      }
    }
    for (const u of s.netlist.unconnected) {
      if (u.ref === '?') continue;
      unconnected.push({ ref: u.ref, num: String(u.num), name: u.name });
    }
  }

  // make sure every component pin exists even when it is unconnected / unnamed
  for (const s of perSheet) {
    for (const c of s.netlist.components) {
      if (c.power || !c.pins.length) continue;
      const comp = components.find(function (x) { return x.ref === c.ref; });
      if (!comp) continue;
      for (const p of c.pins) {
        const num = String(p.num);
        if (!comp.pins.find(function (q) { return q.num === num; })) {
          comp.pins.push({ num: num, name: p.name, net: null });
        }
      }
    }
  }

  for (const comp of components) comp.pins.sort(comparePins);

  return {
    name: index.name || path.basename(proj.dir),
    indexFile: proj.file,
    dir: proj.dir,
    perSheet: perSheet.map(function (s) { return { schematic: s.schematic, sheet: s.sheet, file: s.file }; }),
    components: components,
    nets: Array.from(netMap.values()),
    unconnected: unconnected,
    duplicates: duplicates
  };
}

module.exports = {
  sheetNetlist: sheetNetlist,
  projectNetlist: projectNetlist,
  loadProject: loadProject,
  UnionFind: UnionFind,
  pointSegDist: pointSegDist,
  comparePins: comparePins
};
