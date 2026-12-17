'use strict';

// One command that walks through the whole BreadMap story: parse -> place -> wire
// -> self-check -> HTML -> diagnose (healthy vs broken simulated observation).
// Used for the demo video and as a smoke test: node scripts/demo.js

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const bin = path.join(root, 'bin', 'breadmap.js');
const outDir = path.join(root, 'out', 'demo');
fs.mkdirSync(outDir, { recursive: true });

function run(label, args, expectCode) {
  console.log('\n$ breadmap ' + args.join(' '));
  let code = 0;
  let output = '';
  try {
    output = execFileSync(process.execPath, [bin].concat(args), { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    code = e.status;
    output = String(e.stdout || '');
  }
  process.stdout.write(output);
  if (code !== expectCode) {
    console.error('!! ' + label + ': expected exit ' + expectCode + ', got ' + code);
    process.exitCode = 1;
  }
  return output;
}

const fixtures = ['blink', 'divider', 'rc-lowpass', '555-blink'];
for (const name of fixtures) {
  run(name, ['check', path.join('test', 'fixtures', name)], 0);
  run(name, ['build', path.join('test', 'fixtures', name), '-o', path.join(outDir, name + '.breadboard.html')], 0);
}

run('diagnose healthy', ['diagnose', 'test/fixtures/555-blink', '--observe', 'examples/555-blink.observations.simulated.json'], 0);
run('diagnose broken', ['diagnose', 'test/fixtures/555-blink', '--observe', 'examples/555-blink.observations-broken.simulated.json'], 1);
run('build with diagnosis', ['build', 'test/fixtures/555-blink', '--observe', 'examples/555-blink.observations-broken.simulated.json', '-o', path.join(outDir, '555-blink.diagnosed.html')], 1);
run('board guard', ['check', 'test/fixtures/blink', '--board', '400'], 2);

console.log('\n演示完成：HTML 在 ' + outDir + '（555-blink.diagnosed.html 带红色错误圈）');
