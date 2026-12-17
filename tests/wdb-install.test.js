'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {clientInstall,serverInstall,connectionHint}=require('../src/wdb-install');
test('installation guidance identifies the local OS and the actual fork server artifact',()=>{
 assert.match(clientInstall('darwin'),/macOS Terminal/);assert.match(clientInstall('win32'),/Windows PowerShell/);
 for(const command of[clientInstall('darwin'),clientInstall('win32'),serverInstall()]){assert.match(command,/robin8yeung\/wdb/);assert.doesNotMatch(command,/official|guoxiucai/)}
 assert.match(serverInstall(),/Get-FileHash/);assert.match(serverInstall(),/Start-Process/);assert.match(serverInstall(),/Windows PowerShell/);
});
test('connection diagnostics do not mistake expired approval or changed certificates for missing software',()=>{
 for(const code of['PAIRING_REQUIRED','FINGERPRINT_MISMATCH','PAIRING_DENIED']){const e=Object.assign(Error('original'),{code});assert.equal(connectionHint(e).message,'original')}
 const e=Object.assign(Error('refused'),{code:'ECONNREFUSED'});assert.match(connectionHint(e).message,/missing, stopped, or unreachable/);
});
