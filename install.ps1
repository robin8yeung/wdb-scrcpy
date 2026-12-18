$ErrorActionPreference = 'Stop'
$version = if ($env:WDB_SCRCPY_VERSION) { $env:WDB_SCRCPY_VERSION -replace '^v','' } else { '0.1.4' }
if ($version -notmatch '^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$') { throw 'Invalid release version' }
if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { throw 'This release supports Windows x64. ARM64 is not packaged.' }
$installRoot = if ($env:WDB_SCRCPY_HOME) { $env:WDB_SCRCPY_HOME } else { Join-Path $env:LOCALAPPDATA 'Programs\wdb-scrcpy' }
$binDirectory = if ($env:WDB_SCRCPY_BIN_DIR) { $env:WDB_SCRCPY_BIN_DIR } else { Join-Path $installRoot 'bin' }
foreach ($directory in @($installRoot,$binDirectory)) {
    if (-not [IO.Path]::IsPathRooted($directory) -or $directory -eq [IO.Path]::GetPathRoot($directory) -or $directory -match '[\r\n]') { throw 'Installation directories must be absolute non-root paths' }
    if (Test-Path -LiteralPath $directory) {
        if ((Get-Item -LiteralPath $directory -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing reparse-point installation directory' }
    }
}
$top = 'wdb-scrcpy-' + $version + '-win32-x64'
$asset = $top + '.zip'
$baseUrl = if ($env:WDB_SCRCPY_RELEASE_BASE_URL) { $env:WDB_SCRCPY_RELEASE_BASE_URL.TrimEnd('/') } else { 'https://github.com/robin8yeung/wdb-scrcpy/releases/download/v' + $version }
$work = Join-Path ([IO.Path]::GetTempPath()) ('wdb-scrcpy-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
function Get-ReleaseAsset([string]$Name,[string]$Destination) {
    if ($env:WDB_SCRCPY_ASSET_DIR) { Copy-Item -LiteralPath (Join-Path $env:WDB_SCRCPY_ASSET_DIR $Name) -Destination $Destination }
    else {
        if (-not $baseUrl.StartsWith('https://')) { throw 'Release downloads require HTTPS' }
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        for ($attempt=1; $attempt -le 3; $attempt++) {
            try { Invoke-WebRequest -UseBasicParsing -Uri ($baseUrl + '/' + $Name) -OutFile $Destination -TimeoutSec 300; return }
            catch {
                if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 404) {
                    throw ('Cannot install v' + $version + ': release asset ' + $Name + ' was not found (HTTP 404). The release may not be published yet, or its assets are incomplete. Check https://github.com/robin8yeung/wdb-scrcpy/releases . Existing installation was preserved.')
                }
                if ($attempt -eq 3) { throw }; Start-Sleep -Seconds (2 * $attempt)
            }
        }
    }
}
function Move-OwnedPayload([string]$Source,[string]$Destination) {
    # Windows scanners can briefly retain the freshly executed decoder/runtime.
    # Retry the same atomic move; preserve the existing version on failure.
    for ($attempt=0; $attempt -lt 16; $attempt++) {
        try { Move-Item -LiteralPath $Source -Destination $Destination -ErrorAction Stop; return }
        catch {
            if ($attempt -eq 15 -or -not (Test-Path -LiteralPath $Source) -or (Test-Path -LiteralPath $Destination)) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
}
try {
    $sums = Join-Path $work 'SHA256SUMS.txt'
    Get-ReleaseAsset 'SHA256SUMS.txt' $sums
    $checksumLines = @(Get-Content -LiteralPath $sums | Where-Object { $_ -match ('^[a-fA-F0-9]{64}\s+' + [regex]::Escape($asset) + '$') })
    if ($checksumLines.Count -ne 1) { throw ('No unique SHA-256 entry for ' + $asset) }
    $expected = ($checksumLines[0] -split '\s+')[0].ToLowerInvariant()
    $archive = Join-Path $work $asset
    Get-ReleaseAsset $asset $archive
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw 'Archive checksum mismatch; existing installation was preserved' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        foreach ($entry in $zip.Entries) {
            $entryName = $entry.FullName.Replace('\','/')
            if (-not $entryName.StartsWith($top + '/') -or $entryName -match '(^|/)\.\.?(/|$)' -or $entryName -match '^[A-Za-z]:' -or (($entry.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000) { throw 'Unsafe release archive entry' }
        }
    } finally { $zip.Dispose() }
    $unpack = Join-Path $work 'unpack'
    Expand-Archive -LiteralPath $archive -DestinationPath $unpack
    $payload = Join-Path $unpack $top
    $versions = Join-Path $installRoot 'versions'
    foreach ($directory in @($versions,$binDirectory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
    $destination = Join-Path $versions $version
    if (Test-Path -LiteralPath $destination) {
        $marker = Join-Path $destination '.archive-sha256'
        if (-not (Test-Path -LiteralPath $marker) -or (Get-Content -LiteralPath $marker -Raw).Trim() -ne $expected) { throw 'Existing version differs; refusing to overwrite it' }
    } else {
        Set-Content -LiteralPath (Join-Path $payload '.archive-sha256') -Value $expected -Encoding ASCII
        Move-OwnedPayload $payload $destination
    }
    # Keep the final version path stable before loading any executable/DLL.
    # The current command is switched only after the checks below succeed.
    $payload = $destination
    $node = Join-Path $payload 'runtime\node.exe'
    $cli = Join-Path $payload 'bin\wdb-scrcpy.js'
    if (-not (Test-Path -LiteralPath $node -PathType Leaf) -or -not (Test-Path -LiteralPath $cli -PathType Leaf)) { throw 'Incomplete release package' }
    if (-not (Test-Path -LiteralPath (Join-Path $payload 'resources\windows-launcher.exe') -PathType Leaf)) { throw 'Windows command launcher is missing' }
    $actualVersion = & $node $cli --version
    if ($LASTEXITCODE -ne 0 -or $actualVersion.Trim() -ne $version) { throw 'Release version mismatch' }
    & $node (Join-Path $payload 'bin\self-check.js')
    if ($LASTEXITCODE -ne 0) { throw 'Native runtime verification failed' }
    $launcher = Join-Path $binDirectory 'wdb-scrcpy.exe'
    $homeMarker = Join-Path $binDirectory '.wdb-scrcpy-home'
    if ((Test-Path -LiteralPath $launcher) -and -not (Test-Path -LiteralPath $homeMarker)) { throw 'Existing command is not managed by this installer' }
    if ($env:WDB_SCRCPY_UPGRADE -eq '1') {
        # The active launcher is waiting on its child process. Its stable
        # current-version dispatch already supports the new payload.
        if (-not (Test-Path -LiteralPath $launcher -PathType Leaf) -or -not (Test-Path -LiteralPath $homeMarker) -or [IO.File]::ReadAllText($homeMarker,[Text.Encoding]::UTF8).Trim() -ne $installRoot) { throw 'Managed upgrade launcher is missing or belongs to a different installation' }
    } else {
        $temporaryLauncher = $launcher + '.tmp'
        Copy-Item -LiteralPath (Join-Path $destination 'resources\windows-launcher.exe') -Destination $temporaryLauncher
        Move-Item -LiteralPath $temporaryLauncher -Destination $launcher -Force
        [IO.File]::WriteAllText($homeMarker,$installRoot,(New-Object Text.UTF8Encoding($false)))
    }
    $existingWdb = @(Get-Command wdb,wdb.exe,wdb.cmd,wdb.ps1 -ErrorAction SilentlyContinue)
    $existingWdbFiles = @('wdb','wdb.exe','wdb.cmd','wdb.ps1' | Where-Object { Test-Path -LiteralPath (Join-Path $binDirectory $_) })
    if ($existingWdb.Count -eq 0 -and $existingWdbFiles.Count -eq 0) {
        Copy-Item -LiteralPath (Join-Path $destination 'resources\windows-launcher.exe') -Destination (Join-Path $binDirectory 'wdb.exe')
    }
    [IO.File]::WriteAllText((Join-Path $installRoot '.command-dir'),$binDirectory,(New-Object Text.UTF8Encoding($false)))
    $current = Join-Path $installRoot 'current'
    [IO.File]::WriteAllText(($current + '.tmp'),$version,(New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath ($current + '.tmp') -Destination $current -Force
    if ($env:WDB_SCRCPY_MODIFY_PATH -ne '0') {
        $userPath = [Environment]::GetEnvironmentVariable('Path','User')
        $parts = @($userPath -split ';' | Where-Object { $_ })
        if ($parts -notcontains $binDirectory) { [Environment]::SetEnvironmentVariable('Path',($parts + $binDirectory -join ';'),'User') }
        if (($env:Path -split ';') -notcontains $binDirectory) { $env:Path = $binDirectory + ';' + $env:Path }
    }
    Write-Output ('Installed wdb-scrcpy ' + $version + ' (Windows x64).')
    Write-Output ('Command: ' + $launcher)
    Write-Output 'Open a new terminal, then run: wdb-scrcpy'
} finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
