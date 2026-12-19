# Launches the unpacked packaged build with a live HTTP file + torrent and saves a screenshot.
param([Parameter(Mandatory)][string]$AppDir, [Parameter(Mandatory)][string]$Out)
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$ud = Join-Path $env:TEMP 'dm-ud-pkg'
Remove-Item $ud, $Out -Recurse -Force -ErrorAction SilentlyContinue
$env:DOWNMAN_SCREENSHOT = "$Out|downloads|20000"
$env:DOWNMAN_SEED = 'https://proof.ovh.net/files/10Mb.dat,magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337&tr=wss%3A%2F%2Ftracker.webtorrent.dev&ws=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2F'
Start-Process -FilePath (Join-Path $AppDir 'DownMan.exe') -ArgumentList "--user-data-dir=`"$ud`""
for ($i = 0; $i -lt 60 -and -not (Test-Path $Out); $i++) { Start-Sleep 1 }
Remove-Item Env:DOWNMAN_SCREENSHOT, Env:DOWNMAN_SEED
"screenshot: $(Test-Path $Out)"
if (Test-Path "$ud\error.log") { Get-Content "$ud\error.log" | Select-Object -First 10 }
