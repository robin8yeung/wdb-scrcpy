'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const readline = require('node:readline');
test('forward supervisor stops its child when the owner pipe ends, including abrupt owner death', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forward-owner-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const fake = path.join(dir, 'forward.js');
  await fs.writeFile(fake, "console.log(process.pid);setInterval(()=>{},1000);process.on('SIGINT',()=>process.exit(0));");
  const host = spawn(process.execPath, [path.resolve(__dirname, '../src/wdb-forward-host.js'), fake], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => host.kill());
  const exited = once(host, 'close');
  const lines = readline.createInterface({ input: host.stdout });
  const pid = Number((await once(lines, 'line'))[0]); assert.ok(pid > 0);
  host.stdin.end(); // Pipe EOF is identical after the owning CLI receives SIGKILL.
  const timer = setTimeout(() => host.kill('SIGKILL'), 6000);
  const [code] = await exited; clearTimeout(timer); lines.close();
  assert.equal(code, 0);
  assert.throws(() => process.kill(pid, 0), error => error.code === 'ESRCH');
});
