# Dev helper: launches the app and saves a screenshot of one view.
# Local test files need a server first: node scripts/slow-server.js 8123 1500
# Usage (same session): & .\scripts\shot.ps1 -View downloads -Out C:\full\path\shot.png [-Fresh] [-Live] [-Delay 6000]
param([string]$View = 'downloads', [Parameter(Mandatory)][string]$Out, [switch]$Fresh, [switch]$Live, [int]$Delay = 6000, [int]$Wait = 60)
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue  # set when launched from an Electron-based IDE
$root = (Resolve-Path "$PSScriptRoot\..").Path
Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$root*" } | Stop-Process -Force
Start-Sleep -Milliseconds 500
Remove-Item $Out -ErrorAction SilentlyContinue
$env:DOWNMAN_SCREENSHOT = "$Out|$View|$Delay"
$ud = Join-Path $env:TEMP 'dm-ud-shot'
Remove-Item Env:DOWNMAN_SEED -ErrorAction SilentlyContinue
if ($Fresh) {
  Remove-Item $ud -Recurse -Force -ErrorAction SilentlyContinue
  $base = 'http://127.0.0.1:8123'
  $env:DOWNMAN_SEED = "$base/Project.zip,$base/Footage_Final_4K.mov,$base/report.pdf,$base/album.flac"
}
if ($Live) {
  Remove-Item $ud -Recurse -Force -ErrorAction SilentlyContinue
  $env:DOWNMAN_SEED = 'https://proof.ovh.net/files/10Mb.dat,magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337&tr=wss%3A%2F%2Ftracker.webtorrent.dev&ws=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2F'
}
$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
$p = Start-Process -FilePath $exe -ArgumentList @("`"$root`"", "--user-data-dir=`"$ud`"") -WorkingDirectory $root -PassThru
for ($i = 0; $i -lt $Wait -and -not (Test-Path $Out); $i++) { Start-Sleep 1 }
Remove-Item Env:DOWNMAN_SCREENSHOT, Env:DOWNMAN_SEED -ErrorAction SilentlyContinue
"screenshot: $(Test-Path $Out)"
if (Test-Path "$ud\error.log") { '--- error.log'; Get-Content "$ud\error.log" | Select-Object -First 20 }
