'use strict';

// BreadMap — .eprj3 record reader.
// Record grammar: {"type":"T","ticket":N,"id":"..."}||{body}|
// Format details verified against the official easyeda-eprj3-skill (MIT) and
// real .eprj3 files produced by the JLCEDA Pro client / official build script.

const fs = require('fs');

function round(v) {
  return Math.round(v * 1000) / 1000;
}

function rotate(x, y, deg) {
  const d = ((deg % 360) + 360) % 360;
  if (d === 0) return { x: x, y: y };
  if (d === 90) return { x: -y, y: x };
  if (d === 180) return { x: -x, y: -y };
  if (d === 270) return { x: y, y: -x };
  const rad = (d * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: x * c - y * s, y: x * s + y * c };
}

function parseRecordLine(line) {
  const sep = line.indexOf('||');
  if (sep < 0) return null;
  const head = JSON.parse(line.slice(0, sep));
  let rest = line.slice(sep + 2);
  const end = rest.lastIndexOf('|');
  if (end >= 0) rest = rest.slice(0, end);
  let body = null;
  if (rest.trim()) body = JSON.parse(rest);
  return { type: head.type, id: head.id, body: body };
}

// Returns every embedded doc (SYMBOL / DEVICE / FOOTPRINT / SCH_PAGE ...) in file order.
function readDocs(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const lines = raw.split(/\r?\n/);
  const docs = [];
  let cur = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    let r;
    try {
      r = parseRecordLine(line);
      if (!r) throw new Error('not a record line (missing || separator)');
    } catch (e) {
      const err = new Error(file + ':' + (i + 1) + ': cannot parse record: ' + e.message);
      err.code = 'EBADRECORD';
      err.file = file;
      err.line = i + 1;
      throw err;
    }
    if (r.type === 'DOCHEAD') {
      cur = { docType: r.body ? r.body.docType : null, uuid: r.body ? r.body.uuid : null, records: [] };
      docs.push(cur);
    } else if (cur) {
      cur.records.push(r);
    }
  }
  return docs;
}

module.exports = { round: round, rotate: rotate, parseRecordLine: parseRecordLine, readDocs: readDocs };
