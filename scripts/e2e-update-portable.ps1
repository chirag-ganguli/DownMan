# End-to-end test of the portable Windows updater: runs a v1.0.0 portable exe, serves v1.0.1 from a
# local stand-in for GitHub Releases, clicks "Update now", and checks that the exe file was replaced
# by v1.0.1 and started again. Cleans up afterwards.
$ErrorActionPreference = 'Stop'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$root = (Resolve-Path "$PSScriptRoot\..").Path
$work = Join-Path $env:TEMP 'dm-e2e-portable'
$repo = 'e2e/down-man'
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $work, "$work\app" | Out-Null
$hadUserData = Test-Path "$env:APPDATA\DownMan"

Push-Location $root
$pkg = Get-Content package.json -Raw
try {
  '{"repo":"' + $repo + '","channel":"stable","commit":"e2e"}' | Set-Content src\main\build-info.json -NoNewline
  foreach ($v in '1.0.0', '1.0.1') {
    Set-Content package.json ($pkg -replace '"version": "[^"]+"', "`"version`": `"$v`"") -NoNewline
    npx electron-builder --win portable --x64 --publish never "-c.directories.output=$work\build-$v" 2>&1 | Out-Null
    if (-not (Test-Path "$work\build-$v\DownMan-$v-windows-x64-portable.exe")) { throw "build $v failed" }
    "built $v"
  }
} finally {
  Set-Content package.json $pkg -NoNewline
  Remove-Item src\main\build-info.json -ErrorAction SilentlyContinue
  Pop-Location
}

$new = "$work\build-1.0.1\DownMan-1.0.1-windows-x64-portable.exe"
$hash = (Get-FileHash $new -Algorithm SHA256).Hash.ToLower()
$manifest = @{ schema = 1; version = '1.0.1'; tag = 'v1.0.1'; commit = 'e2e2'; channel = 'stable'; notes = ''; page_url = ''; assets = @{ 'DownMan-1.0.1-windows-x64-portable.exe' = @{ sha256 = $hash; size = (Get-Item $new).Length } } } | ConvertTo-Json -Depth 4
New-Item -ItemType Directory -Force "$work\www\$repo\releases\latest\download", "$work\www\$repo\releases\download\v1.0.1" | Out-Null
Set-Content "$work\www\$repo\releases\latest\download\update.json" $manifest -NoNewline
Copy-Item $new "$work\www\$repo\releases\download\v1.0.1\"
$port = 8766
$srv = Start-Process node -ArgumentList "-e", "`"const h=require('http'),f=require('fs'),p=require('path');h.createServer((q,r)=>{const x=p.join(process.argv[1],decodeURIComponent(q.url));if(!f.existsSync(x)){r.writeHead(404);return r.end()}r.writeHead(200,{'Content-Length':f.statSync(x).size});f.createReadStream(x).pipe(r)}).listen($port,'127.0.0.1')`"", "`"$work\www`"" -PassThru -WindowStyle Hidden

$exe = "$work\app\DownMan.exe"
Copy-Item "$work\build-1.0.0\DownMan-1.0.0-windows-x64-portable.exe" $exe
try {
  "before: " + (Get-Item $exe).VersionInfo.ProductVersion
  $env:DOWNMAN_UPDATE_BASE = "http://127.0.0.1:$port"
  $env:DOWNMAN_TEST_CLICKS = '15000:#updInstall'
  $env:DOWNMAN_UPDATE_LOG = "$env:TEMP\dm-e2e-update-log.txt"; Remove-Item $env:DOWNMAN_UPDATE_LOG -ErrorAction SilentlyContinue
  Start-Process $exe -ArgumentList "--user-data-dir=`"$work\ud`""
  Remove-Item Env:DOWNMAN_UPDATE_BASE, Env:DOWNMAN_TEST_CLICKS, Env:DOWNMAN_UPDATE_LOG
  $ok = $false
  for ($i = 0; $i -lt 120; $i++) {
    Start-Sleep 1
    $v = (Get-Item $exe -ErrorAction SilentlyContinue).VersionInfo.ProductVersion
    if ($v -like '1.0.1*') { $ok = $true; break }
  }
  "after update: $v (waited $i s)"
  Start-Sleep 10
  $running = @(Get-CimInstance Win32_Process -Filter "Name='DownMan.exe'" | Where-Object { $_.ExecutablePath -eq $exe }).Count -gt 0
  "relaunched from the same file: $running"
  "old copy left: $(Test-Path "$exe.old")"
  if (Test-Path "$work\ud\error.log") { '--- error.log'; Get-Content "$work\ud\error.log" | Select-Object -First 10 }
  '--- update log'; Get-Content "$env:TEMP\dm-e2e-update-log.txt" -ErrorAction SilentlyContinue | ForEach-Object { $_.Substring(0, [Math]::Min(260, $_.Length)) }
  if ($ok -and $running) { 'E2E PORTABLE UPDATE PASSED' } else { 'E2E PORTABLE UPDATE FAILED' }
} finally {
  Get-CimInstance Win32_Process -Filter "Name='DownMan.exe'" | Where-Object { $_.ExecutablePath -like "$work*" -or $_.ExecutablePath -like "$env:TEMP*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Stop-Process $srv -Force -ErrorAction SilentlyContinue
  Start-Sleep 3
  if (-not $hadUserData) { Remove-Item "$env:APPDATA\DownMan" -Recurse -Force -ErrorAction SilentlyContinue }
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
  "cleanup done"
}
