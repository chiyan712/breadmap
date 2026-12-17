'use strict';

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

const PALETTE = ['#e4572e', '#17a398', '#7b61ff', '#2e86de', '#f2a541', '#d63384', '#3fa34d', '#8c6d46', '#00a8cc', '#c0392b', '#6c757d', '#b5651d'];

function renderHtml(model, diag, obs) {
  const board = model.board;
  const cols = board.cols;
  const colW = 21;
  const rowH = 17;
  const LEFT = 56;
  const TOP = 34;

  const railTopY = [TOP + 6, TOP + 24];
  const topStart = railTopY[1] + 34;
  const gapH = 46;
  const botStart = topStart + 5 * rowH + gapH;
  const railBotY = [botStart + 5 * rowH + 18, botStart + 5 * rowH + 36];
  const H = railBotY[1] + 42;
  const W = LEFT + cols * colW + 26;

  const yRow = {
    a: topStart, b: topStart + rowH, c: topStart + 2 * rowH, d: topStart + 3 * rowH, e: topStart + 4 * rowH,
    f: botStart, g: botStart + rowH, h: botStart + 2 * rowH, i: botStart + 3 * rowH, j: botStart + 4 * rowH
  };
  const yRail = { TP: railTopY[0], TM: railTopY[1], BP: railBotY[0], BM: railBotY[1] };
  const railColor = { TP: '#c0392b', BP: '#c0392b', TM: '#2e86de', BM: '#2e86de' };

  function xOf(col) { return LEFT + (col - 1) * colW + colW / 2; }

  function holeXY(hole) {
    const s = String(hole);
    const r = /^(TP|TM|BP|BM)(\d+)$/.exec(s);
    if (r) return { x: xOf(Number(r[2])), y: yRail[r[1]] };
    const m = /^(\d+)([a-j])$/.exec(s);
    if (!m) throw new Error('bad hole: ' + s);
    return { x: xOf(Number(m[1])), y: yRow[m[2]] };
  }

  const svg = [];
  svg.push('<svg id="board" viewBox="0 0 ' + W + ' ' + H + '" width="100%" xmlns="http://www.w3.org/2000/svg" aria-label="breadboard wiring map">');
  svg.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" rx="12" fill="#f6f1e7"/>');

  // strips
  svg.push('<rect x="' + (LEFT - 8) + '" y="' + (yRow.a - 10) + '" width="' + (cols * colW + 16) + '" height="' + (5 * rowH + 20) + '" rx="7" fill="#fdfbf6" stroke="#ded5c5" stroke-width="1"/>');
  svg.push('<rect x="' + (LEFT - 8) + '" y="' + (yRow.f - 10) + '" width="' + (cols * colW + 16) + '" height="' + (5 * rowH + 20) + '" rx="7" fill="#fdfbf6" stroke="#ded5c5" stroke-width="1"/>');
  svg.push('<line x1="' + (LEFT - 8) + '" y1="' + ((yRow.e + yRow.f) / 2) + '" x2="' + (LEFT + cols * colW + 8) + '" y2="' + ((yRow.e + yRow.f) / 2) + '" stroke="#e4dbc9" stroke-width="1" stroke-dasharray="3 4"/>');

  // rails
  ['TP', 'TM', 'BP', 'BM'].forEach(function (rail) {
    const y = yRail[rail];
    svg.push('<line x1="' + LEFT + '" y1="' + y + '" x2="' + (LEFT + cols * colW) + '" y2="' + y + '" stroke="' + railColor[rail] + '" stroke-width="1" opacity="0.45"/>');
    const label = (rail === 'TP' || rail === 'BP') ? '+ rail' : '- rail';
    svg.push('<text x="' + (LEFT - 46) + '" y="' + (y + 3) + '" font-size="8" fill="' + railColor[rail] + '">' + label + '</text>');
    for (let c = 1; c <= cols; c += 1) {
      svg.push('<circle cx="' + xOf(c) + '" cy="' + y + '" r="2.6" fill="#fff" stroke="' + railColor[rail] + '" stroke-width="0.9" opacity="0.7"/>');
    }
  });

  // terminal holes
  const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  for (let c = 1; c <= cols; c += 1) {
    for (const r of rows) {
      svg.push('<circle class="hole" cx="' + xOf(c) + '" cy="' + yRow[r] + '" r="2.7" fill="#fff" stroke="#b3a893" stroke-width="0.8"/>');
    }
  }

  // labels
  for (const r of rows.slice(0, 5)) svg.push('<text x="' + (LEFT - 30) + '" y="' + (yRow[r] + 3) + '" font-size="9" fill="#6b6253">' + r + '</text>');
  for (const r of rows.slice(5)) svg.push('<text x="' + (LEFT - 30) + '" y="' + (yRow[r] + 3) + '" font-size="9" fill="#6b6253">' + r + '</text>');
  for (let c = 1; c <= cols; c += 1) {
    if (c === 1 || c % 5 === 0) {
      svg.push('<text x="' + xOf(c) + '" y="' + (yRow.a - 14) + '" font-size="8" text-anchor="middle" fill="#6b6253">' + c + '</text>');
      svg.push('<text x="' + xOf(c) + '" y="' + (yRow.j + 20) + '" font-size="8" text-anchor="middle" fill="#6b6253">' + c + '</text>');
    }
  }

  // colour per net
  const netColor = new Map();
  model.plan.nets.forEach(function (n, i) { netColor.set(n.name, PALETTE[i % PALETTE.length]); });

  // diagnosis highlights: pin key -> issue indexes; hole -> issue indexes
  const issues = (diag && diag.issues) ? diag.issues : [];
  const issueOfPin = new Map();
  const issueOfHole = new Map();
  const severityOf = new Map();
  const pinHole = new Map();
  for (const part of model.placed.parts) {
    for (const pin of part.pins) pinHole.set(part.ref + '.' + pin.num, pin.hole);
  }
  function markIssue(map, key, idx, sev) {
    if (!map.has(key)) map.set(key, []);
    if (map.get(key).indexOf(idx) < 0) map.get(key).push(idx);
    if (sev === 'error' || !severityOf.has(key)) severityOf.set(key, sev);
  }
  issues.forEach(function (issue, idx) {
    const sev = issue.severity === 'error' ? 'error' : 'warning';
    if (issue.pins) for (const key of issue.pins) markIssue(issueOfPin, key, idx, sev);
    if (issue.groups) for (const g of issue.groups) for (const key of g.pins) markIssue(issueOfPin, key, idx, sev);
    if (issue.code === 'UNCONNECTED' && issue.pin) markIssue(issueOfPin, String(issue.pin), idx, sev);
    if (issue.code === 'REVERSED') {
      markIssue(issueOfPin, issue.ref + '.' + issue.plus.num, idx, sev);
      markIssue(issueOfPin, issue.ref + '.' + issue.minus.num, idx, sev);
    }
    if ((issue.code === 'UNPLACED' || issue.code === 'MISPLACED') && issue.ref) {
      markIssue(issueOfPin, issue.ref + '.' + issue.pin, idx, sev);
    }
    if (issue.code === 'PROBE_CONFLICT' && issue.probe) {
      markIssue(issueOfHole, issue.probe.from, idx, sev);
      markIssue(issueOfHole, issue.probe.to, idx, sev);
    }
  });

  // components
  const compLayer = [];
  for (const part of model.placed.parts) {
    const pads = part.pins.map(function (p) { return holeXY(p.hole); });
    const xs = pads.map(function (p) { return p.x; });
    const ys = pads.map(function (p) { return p.y; });
    const minX = Math.min.apply(null, xs);
    const maxX = Math.max.apply(null, xs);
    let bx; let by; let bw; let bh;
    if (part.kind === 'inline3') {
      bw = maxX - minX + 26;
      bx = (minX + maxX) / 2 - bw / 2;
      by = yRow.e + 6;
      bh = 26;
      for (const p of pads) {
        compLayer.push('<line x1="' + p.x + '" y1="' + p.y + '" x2="' + p.x + '" y2="' + by + '" stroke="#1f2937" stroke-width="1.6"/>');
      }
    } else {
      bx = minX - colW / 2 + 2;
      bw = (maxX - minX) + colW - 4;
      by = yRow.e - 12;
      bh = (yRow.f + 12) - by;
    }
    compLayer.push('<rect x="' + bx + '" y="' + by + '" width="' + bw + '" height="' + bh + '" rx="4" fill="#1f2937" opacity="0.92"/>');
    const cy = by + bh / 2;
    compLayer.push('<text x="' + (bx + bw / 2) + '" y="' + (cy + 3) + '" font-size="10" font-weight="700" text-anchor="middle" fill="#f8fafc">' + esc(part.ref) + '</text>');
    if (bh > 30) {
      compLayer.push('<text x="' + (bx + bw / 2) + '" y="' + (cy + 14) + '" font-size="7" text-anchor="middle" fill="#cbd5e1">' + esc(part.device || '') + '</text>');
    }
    // pin numbers + pads
    for (const pin of part.pins) {
      const hp = holeXY(pin.hole);
      const color = pin.net ? netColor.get(pin.net) : '#94a3b8';
      const pinKey = part.ref + '.' + pin.num;
      const fm = issueOfPin.get(pinKey);
      const pinIssues = fm ? ' data-issue="' + fm.join(' ') + '"' : '';
      compLayer.push('<circle class="pin' + (fm ? ' has-issue' : '') + '" data-net="' + esc(pin.net || '') + '" data-pin="' + esc(pinKey) + '"' + pinIssues + ' cx="' + hp.x + '" cy="' + hp.y + '" r="4.3" fill="' + color + '" stroke="#ffffff" stroke-width="1.2"><title>' + esc(part.ref + '.' + pin.num + ' → ' + (pin.net || 'unconnected') + ' @ ' + pin.hole) + '</title></circle>');
      compLayer.push('<text x="' + (hp.x + 5) + '" y="' + (hp.y - 4) + '" font-size="6.5" fill="#1f2937">' + esc(pin.num) + '</text>');
    }
  }
  svg.push('<g id="components">');
  svg.push.apply(svg, compLayer);
  svg.push('</g>');

  // diagnosis halos drawn above pins so they are visible without hovering
  if (issueOfPin.size || issueOfHole.size) {
    const halos = [];
    function haloAt(hole, list, sev) {
      const hp = holeXY(hole);
      halos.push('<circle class="halo ' + (sev === 'error' ? 'err' : 'warn') + '" data-issue="' + list.join(' ') + '" cx="' + hp.x + '" cy="' + hp.y + '" r="7.2" fill="none" stroke="' + (sev === 'error' ? '#dc2626' : '#d97706') + '" stroke-width="1.8" stroke-dasharray="2.5 2"/>');
    }
    for (const [key, list] of issueOfPin) {
      if (pinHole.has(key)) haloAt(pinHole.get(key), list, severityOf.get(key));
    }
    for (const [hole, list] of issueOfHole) haloAt(hole, list, severityOf.get(hole));
    svg.push('<g id="diagnosis-halos">');
    svg.push.apply(svg, halos);
    svg.push('</g>');
  }

  // wires
  const wireLayer = [];
  for (const w of model.plan.wires) {
    const a = holeXY(w.from);
    const b = holeXY(w.to);
    const color = netColor.get(w.net) || '#64748b';
    let cy;
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    if (minY < yRow.f && maxY > yRow.e && !(a.y <= yRow.e && b.y <= yRow.e)) {
      cy = (a.y + b.y) / 2 + (a.y === b.y ? 0 : 0);
    } else if (maxY <= yRow.e) {
      cy = minY - (22 + Math.abs(a.x - b.x) * 0.035);
    } else {
      cy = maxY + (24 + Math.abs(a.x - b.x) * 0.035);
    }
    const mx = (a.x + b.x) / 2;
    const d = 'M ' + a.x.toFixed(1) + ' ' + a.y.toFixed(1) + ' Q ' + mx.toFixed(1) + ' ' + cy.toFixed(1) + ' ' + b.x.toFixed(1) + ' ' + b.y.toFixed(1);
    wireLayer.push('<path class="wire" data-net="' + esc(w.net) + '" d="' + d + '" fill="none" stroke="' + color + '" stroke-width="2.6" stroke-linecap="round" opacity="0.9"><title>' + esc(w.net + ': ' + w.from + ' → ' + w.to) + '</title></path>');
  }
  svg.push('<g id="wires">');
  svg.push.apply(svg, wireLayer);
  svg.push('</g>');
  svg.push('</svg>');

  // legend + tables
  const netRows = [];
  for (const n of model.plan.nets) {
    const color = netColor.get(n.name) || '#64748b';
    const pins = n.pins.map(function (p) { return p.ref + '.' + p.num; }).join(', ');
    const wires = n.wires.length ? n.wires.map(function (w) { return w.from + '→' + w.to; }).join(' ') : '（同一竖条，无需跳线）';
    netRows.push('<li class="net" data-net="' + esc(n.name) + '"><span class="swatch" style="background:' + color + '"></span><b>' + esc(n.name) + '</b> <span class="dim">' + n.pins.length + ' 脚 · ' + n.wires.length + ' 根跳线</span><div class="netdetail">' + esc(pins) + '<br>跳线: ' + esc(wires) + '</div></li>');
  }

  const compRows = model.placed.parts.map(function (part) {
    const pins = part.pins.map(function (p) { return 'pin ' + p.num + ' → ' + p.hole + ' (' + (p.net || '未连接') + ')'; }).join('；');
    const foot = part.footprint ? ' · 封装 ' + part.footprint : '';
    return '<li><b>' + esc(part.ref) + '</b> <span class="dim">' + esc(part.device || '') + foot + ' · ' + esc(part.kind) + '</span><div class="netdetail">' + esc(pins) + '</div></li>';
  });

  const source = new Map();
  for (const c of model.netlist.components) source.set(c.ref, c);
  const steps = [];
  model.placed.parts.forEach(function (part, i) {
    const where = part.pins.map(function (p) { return 'pin ' + p.num + ' → ' + p.hole; }).join('；');
    const c = source.get(part.ref) || {};
    const tag = [part.device, c.footprint].filter(function (x) { return x; }).join(' / ');
    steps.push('<li>插 <b>' + esc(part.ref) + '</b>' + (tag ? ' <span class="dim">(' + esc(tag) + ')</span>' : '') + '：' + esc(where) + '</li>');
  });
  const jumpers = model.plan.wires.map(function (w) {
    return '<li>跳线 <b>' + esc(w.net) + '</b>：' + esc(w.from) + ' → ' + esc(w.to) + '</li>';
  });
  const stepCard = '<div class="card" style="margin-top:12px"><h2>搭建步骤</h2><ol class="steps">' + steps.concat(jumpers).join('') + '</ol>' +
    (model.netlist.unconnected && model.netlist.unconnected.length ? '<p class="dim">原理图里悬空未接的引脚：' + esc(model.netlist.unconnected.map(function (u) { return u.ref + '.' + u.num; }).join(', ')) + '</p>' : '') + '</div>';

  const checkBox = model.check.ok
    ? '<span class="ok">✓ 自检通过</span>（由面包板连接反推的网表与原理图完全一致）'
    : '<span class="bad">✗ 自检失败</span><ul>' + model.check.errors.map(function (e) { return '<li>' + esc(e.message) + '</li>'; }).join('') + '</ul>';
  const warnBox = (model.check.warnings && model.check.warnings.length)
    ? '<div class="card" style="margin-top:12px"><h2>提醒（不阻塞自检）</h2><ul>' + model.check.warnings.map(function (w) { return '<li class="dim">[' + esc(w.code) + '] ' + esc(w.message) + '</li>'; }).join('') + '</ul></div>'
    : '';

  let diagBox = '';
  if (diag) {
    const errs = issues.filter(function (i) { return i.severity === 'error'; });
    const rows = issues.map(function (issue, idx) {
      const cls = issue.severity === 'error' ? 'err' : 'warn';
      return '<li class="issue ' + cls + '" data-issue="' + idx + '"><b>[' + esc(issue.code) + ']</b> ' + esc(issue.message) + '</li>';
    });
    let body = diag.ok
      ? '<p class="ok">✓ 诊断通过 — 观测到的连通性与原理图一致</p>'
      : '<p class="bad">✗ 诊断发现 ' + errs.length + ' 个问题（点击问题条高亮相关引脚/孔位）</p>';
    body += '<p class="dim">观测: 跳线 ' + diag.stats.jumpers + ' 根（' + (diag.stats.jumpersObserved ? '来自观测文件，替换计划跳线' : '未提供，沿用计划跳线') + '） · 导通探测 ' + diag.stats.probes + ' 条' + (obs && obs.note ? ' · 备注: ' + esc(obs.note) : '') + '</p>';
    if (rows.length) body += '<ul class="issues">' + rows.join('') + '</ul>';
    if (diag.fixes.length) {
      body += '<p class="dim">建议修复（每一行都经模拟验证：改动后问题减少）</p><ol class="steps">' + diag.fixes.map(function (fx) {
        return '<li>' + esc(fx.description) + ' <span class="dim">（问题 ' + fx.errorsBefore + ' → ' + fx.errorsAfter + '）</span></li>';
      }).join('') + '</ol>';
    }
    if (diag.remaining.length) {
      body += '<p class="dim">模拟后仍有 ' + diag.remaining.length + ' 个问题：' + esc(diag.remaining.map(function (e) { return '[' + e.code + '] ' + e.message; }).join('；')) + '</p>';
    }
    if (!diag.ok && !diag.fixes.length) body += '<p class="dim">无法确定唯一修复方案，BreadMap 不猜：请按上面的证据手工排查。</p>';
    diagBox = '<div class="card diagbox" style="margin-top:12px"><h2>诊断（观测 vs 原理图）</h2>' + body + '</div>';
  }

  const html = [];
  html.push('<!doctype html>');
  html.push('<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">');
  html.push('<title>BreadMap — ' + esc(model.netlist.name) + '</title>');
  html.push('<style>');
  html.push('body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#efe9dc;color:#1f2937}');
  html.push('header{padding:14px 20px 6px}h1{font-size:18px;margin:0 0 4px}.sub{font-size:12px;color:#6b6253}');
  html.push('main{padding:0 12px 30px}.boardwrap{overflow-x:auto;background:#f6f1e7;border-radius:12px;border:1px solid #ded5c5}');
  html.push('svg#board{display:block;min-width:1100px}');
  html.push('ul{list-style:none;margin:8px 0;padding:0}');
  html.push('li.net{padding:6px 8px;border-radius:6px;cursor:pointer;margin:2px 0;border:1px solid transparent}');
  html.push('li.net:hover{background:#fff8}li.net.selected{border-color:#1f2937;background:#fff}');
  html.push('.swatch{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}');
  html.push('.dim{color:#6b6253;font-size:12px}.netdetail{font-size:11px;color:#4b5563;margin:2px 0 0 18px}');
  html.push('.tables{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:12px}');
  html.push('.card{background:#fbf9f4;border:1px solid #ded5c5;border-radius:10px;padding:10px 12px}.card h2{font-size:13px;margin:0 0 4px}');
  html.push('.ok{color:#15803d;font-weight:700}.bad{color:#b91c1c;font-weight:700}');
  html.push('ol.steps{margin:6px 0 2px 20px;padding:0;font-size:12px;line-height:1.9}');
  html.push('@media print{.boardwrap{overflow:visible}svg#board{min-width:0;width:100%}li.net{cursor:auto}}');
  html.push('body.focus .wire{opacity:0.08}body.focus .wire.active{opacity:1;stroke-width:4}');
  html.push('body.focus .pin{opacity:0.25}body.focus .pin.active{opacity:1}');
  html.push('li.issue{padding:4px 6px;border-radius:5px;cursor:pointer;margin:2px 0;font-size:12px;border:1px solid transparent}');
  html.push('li.issue.err{color:#991b1b}li.issue.warn{color:#92400e}li.issue.selected{border-color:#1f2937;background:#fff}');
  html.push('.halo{pointer-events:none}');
  html.push('body.issuefocus .pin{opacity:.25}body.issuefocus .pin.active{opacity:1}body.issuefocus .wire{opacity:.12}');
  html.push('body.issuefocus .halo{opacity:.15}body.issuefocus .halo.active{opacity:1;stroke-width:3}');
  html.push('</style></head><body>');
  html.push('<header><h1>BreadMap · ' + esc(model.netlist.name) + '</h1>');
  html.push('<div class="sub">嘉立创EDA 工程 → 面包板接线图 · ' + model.placed.parts.length + ' 个器件 · ' + model.plan.wires.length + ' 根跳线 · ' + checkBox + '</div></header>');
  html.push('<main><div class="boardwrap">');
  html.push(svg.join('\n'));
  html.push('</div>');
  html.push(diagBox);
  html.push(stepCard);
  html.push(warnBox);
  html.push('<div class="tables"><div class="card"><h2>网络（点击高亮）</h2><ul>' + netRows.join('') + '</ul></div>');
  html.push('<div class="card"><h2>器件与引脚</h2><ul>' + compRows.join('') + '</ul>');
  html.push('<p class="dim" style="font-size:11px">规则：2 脚器件跨中心沟；3 脚器件并排；≥4 脚器件按 DIP 跨沟摆放。跳线由 BreadMap 自动规划，并已做连通性自检。</p></div></div>');
  html.push('</main>');
  html.push('<script>');
  html.push("document.querySelectorAll('li.net').forEach(function(li){li.addEventListener('click',function(){var net=li.getAttribute('data-net');var svg=document.getElementById('board');var on=li.classList.toggle('selected');document.querySelectorAll('li.net').forEach(function(x){if(x!==li)x.classList.remove('selected');});if(on){document.body.classList.add('focus');svg.querySelectorAll('.wire,.pin').forEach(function(el){el.classList.toggle('active',el.getAttribute('data-net')===net);});}else{document.body.classList.remove('focus');svg.querySelectorAll('.active').forEach(function(el){el.classList.remove('active');});}});});");
  html.push("document.querySelectorAll('li.issue').forEach(function(li){li.addEventListener('click',function(){var id=li.getAttribute('data-issue');var svg=document.getElementById('board');var on=li.classList.toggle('selected');document.querySelectorAll('li.issue').forEach(function(x){if(x!==li)x.classList.remove('selected');});if(on){document.body.classList.add('issuefocus');svg.querySelectorAll('.pin,.halo').forEach(function(el){el.classList.toggle('active',(el.getAttribute('data-issue')||'').split(' ').indexOf(id)>=0);});}else{document.body.classList.remove('issuefocus');svg.querySelectorAll('.active').forEach(function(el){el.classList.remove('active');});}});});");
  html.push('</script>');
  html.push('</body></html>');
  return html.join('\n');
}

module.exports = { renderHtml: renderHtml, esc: esc };
