# Runs a script with Electron's bundled Node (same ABI the packaged app uses).
# Usage: & .\scripts\electron-node.ps1 test\live-torrent.js
param([Parameter(Mandatory)][string]$Script)
$root = (Resolve-Path "$PSScriptRoot\..").Path
$env:ELECTRON_RUN_AS_NODE = '1'
$o = "$env:TEMP\dm-en-out.txt"; $e = "$env:TEMP\dm-en-err.txt"
$p = Start-Process "$root\node_modules\electron\dist\electron.exe" -ArgumentList "`"$Script`"" -WorkingDirectory $root -Wait -PassThru -NoNewWindow -RedirectStandardOutput $o -RedirectStandardError $e
Remove-Item Env:ELECTRON_RUN_AS_NODE
Get-Content $o, $e
"exit code: $($p.ExitCode)"
