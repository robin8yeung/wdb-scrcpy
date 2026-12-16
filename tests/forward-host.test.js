'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const readline = require('node:readline');
test('forward supervisor stops its child when the owner pipe ends', async t => {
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
test('an abruptly killed owner cannot leave its official-command child alive', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'command-owner-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const fake = path.join(dir, 'command.js'), ownerFile = path.join(dir, 'owner.js');
  await fs.writeFile(fake, "console.log(process.pid);setInterval(()=>{},1000);");
  const hostFile = path.resolve(__dirname, '../src/wdb-forward-host.js');
  await fs.writeFile(ownerFile, `const {spawn}=require('node:child_process');spawn(process.execPath,[${JSON.stringify(hostFile)},${JSON.stringify(fake)}],{stdio:['pipe','inherit','inherit']});`);
  const owner = spawn(process.execPath, [ownerFile], { stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = readline.createInterface({ input: owner.stdout });
  const pid = Number((await once(lines, 'line'))[0]); assert.ok(pid > 0);
  const exited = once(owner, 'exit'); owner.kill('SIGKILL'); await exited;
  const deadline = Date.now() + 6000;
  let gone = false;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') { gone = true; break; } throw error; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  lines.close(); owner.stdout.destroy(); owner.stderr.destroy();
  if (!gone) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  assert.equal(gone, true, 'command child must exit after owner death');
});
