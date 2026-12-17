'use strict';
const repository = 'https://github.com/robin8yeung/wdb';
const commit = '8deb7557006f567d7387847c6c332d20cfbf08a8';
function clientInstall(platform = process.platform) {
  const label = platform === 'win32' ? 'Windows PowerShell' : platform === 'darwin' ? 'macOS Terminal' : 'Terminal';
  return `${label} — install the wdb fork client (Node.js >=22, npm and Git required):\nnpm install --global "git+${repository}.git#${commit}"`;
}
const serverUrl = `https://raw.githubusercontent.com/robin8yeung/wdb/${commit}/release/0.1.2/wdb-server-0.1.2-windows-x64-with-node-no-ffmpeg-setup.exe`;
const serverSha256 = 'e857545a260cc09d605c3c77cf2ac3fc0f5a15bbf67741b76f7af684b154481d';
function serverInstall() {
  return `Windows PowerShell — install the wdb fork server:
& { $wdbSetup=Join-Path $env:TEMP ('wdb-'+[guid]::NewGuid().ToString('N')+'.exe'); try { Invoke-WebRequest -UseBasicParsing '${serverUrl}' -OutFile $wdbSetup; if((Get-FileHash -LiteralPath $wdbSetup -Algorithm SHA256).Hash -ine '${serverSha256}') { throw 'wdb installer checksum mismatch' }; Start-Process -FilePath $wdbSetup -Wait } finally { Remove-Item -LiteralPath $wdbSetup -Force -ErrorAction SilentlyContinue } }`;
}

function missingClient() { return `Local wdb client is missing.\n${clientInstall()}`; }
function connectionHint(error) {
  if (['ECONNREFUSED','ETIMEDOUT','TRANSPORT_TIMEOUT'].includes(error.code)) error.message += `\nThe Windows wdb service may be missing, stopped, or unreachable.\n${serverInstall()}`;
  return error;
}
module.exports = { repository, commit, serverUrl, serverSha256, clientInstall, serverInstall, missingClient, connectionHint };
