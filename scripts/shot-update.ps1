# Dev helper: shows the "update available" UI by serving a fake v9.9.9 manifest locally, then screenshots Settings.
param([Parameter(Mandatory)][string]$Out)
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$root = (Resolve-Path "$PSScriptRoot\..").Path
$www = Join-Path $env:TEMP 'dm-upd-www'
$repo = 'preview/down-man'
New-Item -ItemType Directory -Force "$www\$repo\releases\latest\download" | Out-Null
@{ schema = 1; version = '9.9.9'; tag = 'v9.9.9'; commit = 'abc'; notes = "- Faster downloads over several hotspots`n- New update checker`n- Fixes for IPv6 networks"; page_url = ''; assets = @{ 'DownMan-9.9.9-windows-x64-setup.exe' = @{ sha256 = ('a' * 64); size = 98000000 } } } | ConvertTo-Json -Depth 4 | Set-Content "$www\$repo\releases\latest\download\update.json" -NoNewline
$srv = Start-Process node -ArgumentList "-e", "`"const h=require('http'),f=require('fs'),p=require('path');h.createServer((q,r)=>{const x=p.join(process.argv[1],decodeURIComponent(q.url));if(!f.existsSync(x)){r.writeHead(404);return r.end()}r.writeHead(200);f.createReadStream(x).pipe(r)}).listen(8767,'127.0.0.1')`"", "`"$www`"" -PassThru -WindowStyle Hidden
$env:DOWNMAN_UPDATE_REPO = $repo; $env:DOWNMAN_UPDATE_CHANNEL = 'stable'; $env:DOWNMAN_UPDATE_BASE = 'http://127.0.0.1:8767'
$env:DOWNMAN_TEST_CLICKS = '11000:#updNotesBtn'
& "$PSScriptRoot\shot.ps1" -View settings -Out $Out -Delay 12000
Remove-Item Env:DOWNMAN_UPDATE_REPO, Env:DOWNMAN_UPDATE_CHANNEL, Env:DOWNMAN_UPDATE_BASE, Env:DOWNMAN_TEST_CLICKS
Stop-Process $srv -Force -ErrorAction SilentlyContinue
Remove-Item $www -Recurse -Force -ErrorAction SilentlyContinue
