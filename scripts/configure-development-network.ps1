param(
    [Parameter(Mandatory=$true)][string]$RemoteAddress,
    [string]$Program = 'C:\Program Files\wdb\runtime\node.exe',
    [ValidateRange(1,65535)][int]$Port = 18766,
    [switch]$Apply,
    [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$ip = $null
if (-not [Net.IPAddress]::TryParse($RemoteAddress, [ref]$ip) -or $ip.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork) {
    throw 'RemoteAddress must be one literal IPv4 address, not a subnet or Any.'
}
if ($Apply -and $Remove) { throw 'Choose Apply or Remove, not both.' }
if (-not [IO.Path]::IsPathRooted($Program) -or $Program.Contains('"')) { throw 'Program must be an absolute executable path.' }
$name = 'wdb-scrcpy development Mac ' + $ip.ToString()
$arguments = @('advfirewall','firewall','add','rule',('name='+$name),'dir=in','action=allow','enable=yes','profile=any','protocol=TCP',('localport='+$Port),('remoteip='+$ip.ToString()),('program='+$Program))
if ($Remove) { $arguments = @('advfirewall','firewall','delete','rule',('name='+$name),('program='+$Program),('protocol=TCP'),('localport='+$Port),('remoteip='+$ip.ToString())) }
Write-Output ('Rule: ' + $name)
Write-Output ('Program: ' + $Program)
Write-Output ('Allowed source: ' + $ip.ToString() + '; TCP port: ' + $Port)
Write-Output 'This is a persistent Windows firewall rule. Existing WDB rules are preserved.'
Write-Output ('netsh.exe ' + (($arguments | ForEach-Object { '"' + $_ + '"' }) -join ' '))
if (-not ($Apply -or $Remove)) { Write-Output 'Preview only. No firewall changes were made.'; return }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run in a Windows administrator PowerShell after approving the OS UAC prompt.' }
if (-not $Remove -and -not (Test-Path -LiteralPath $Program -PathType Leaf)) { throw 'The configured WDB executable does not exist.' }
& netsh.exe @arguments
if ($LASTEXITCODE -ne 0) { throw ('netsh failed with exit code '+$LASTEXITCODE) }
