param([Parameter(Mandatory=$true)][string]$ConfigPath)
$ErrorActionPreference = 'Stop'
try {
    $config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
    if (-not [Environment]::UserInteractive) { throw 'DESKTOP_UNAVAILABLE: an interactive user session is required' }
    $ffmpeg = $config.ffmpeg
    if (-not $ffmpeg) { $ffmpeg = (Get-Command ffmpeg.exe -ErrorAction Stop).Source }
    if (-not [IO.Path]::IsPathRooted($ffmpeg) -or -not (Test-Path -LiteralPath $ffmpeg -PathType Leaf)) { throw 'FFMPEG_UNAVAILABLE: specify an absolute --remote-ffmpeg path' }
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Web.Extensions
    Add-Type -Path (Join-Path $PSScriptRoot 'DesktopAgent.cs') -ReferencedAssemblies System,System.Core,System.Windows.Forms,System.Drawing,System.Web.Extensions
    [WdbScrcpy.DesktopAgent]::Run([int]$config.port, [string]$config.token, [string]$ffmpeg, [int]$config.monitor, [int]$config.fps, [int]$config.bitrate, [int]$config.maxSize, [bool]$config.noControl, ($ConfigPath + '.ready'))
} finally {
    # Only this session's generated config and uploaded source files.
    Remove-Item -LiteralPath $ConfigPath -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath ($ConfigPath + '.ready') -Force -ErrorAction SilentlyContinue
}
