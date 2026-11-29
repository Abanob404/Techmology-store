// Version-independent test runner: finds every *.test.js under /tests and runs them with the Node test runner.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? (e.name === 'helpers' ? [] : walk(p)) : (e.name.endsWith('.test.js') ? [p] : []);
  });
}
const files = walk(path.join(__dirname, '..', 'tests')).sort();
const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit', env: process.env });
process.exit(r.status === null ? 1 : r.status);
