'use strict';
const repository = 'https://github.com/robin8yeung/wdb';
const commit = '5689e105c403e71cb0bcb86c162f0dd7bc9268f7';
function clientInstall(platform = process.platform) {
  const label = platform === 'win32' ? 'Windows PowerShell' : platform === 'darwin' ? 'macOS Terminal' : 'Terminal';
  return `${label} — install the wdb fork client (Node.js >=22 and npm required):\nnpm install --global ${repository}/releases/download/v0.1.2-network.1/windows-debug-bridge-0.1.2.tgz`;
}
const serverUrl = `${repository}/releases/download/v0.1.2-network.1/wdb-server-0.1.2-windows-x64-with-node-no-ffmpeg-Development-setup.exe`;
const serverSha256 = 'b5945a72933f734b145f6a6ab0f17a4f70aebfc49e0dce77b22975103b1ada7d';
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
