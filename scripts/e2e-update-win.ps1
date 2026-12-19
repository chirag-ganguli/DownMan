# End-to-end test of the Windows in-app updater:
#   builds v1.0.0 and v1.0.1 installers, installs v1.0.0 for the current user, serves v1.0.1 from a
#   local stand-in for GitHub Releases, clicks "Update now" in the app, then checks that the installed
#   app became v1.0.1 and restarted. Uninstalls and cleans up afterwards.
# Usage: & .\scripts\e2e-update-win.ps1
$ErrorActionPreference = 'Stop'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$root = (Resolve-Path "$PSScriptRoot\..").Path
$work = Join-Path $env:TEMP 'dm-e2e-update'
$repo = 'e2e/down-man'
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $work | Out-Null
$hadUserData = Test-Path "$env:APPDATA\DownMan"
$installDir = "$env:LOCALAPPDATA\Programs\DownMan"
if (Test-Path "$installDir\DownMan.exe") { throw "DownMan is already installed at $installDir; not touching it." }

Push-Location $root
$pkg = Get-Content package.json -Raw
try {
  '{"repo":"' + $repo + '","channel":"stable","commit":"e2e"}' | Set-Content src\main\build-info.json -NoNewline
  foreach ($v in '1.0.0', '1.0.1') {
    $json = $pkg -replace '"version": "[^"]+"', "`"version`": `"$v`""
    Set-Content package.json $json -NoNewline
    npx electron-builder --win nsis --x64 --publish never "-c.directories.output=$work\build-$v" 2>&1 | Out-Null
    if (-not (Test-Path "$work\build-$v\DownMan-$v-windows-x64-setup.exe")) { throw "build $v failed" }
    "built $v"
  }
} finally {
  Set-Content package.json $pkg -NoNewline
  Remove-Item src\main\build-info.json -ErrorAction SilentlyContinue
  Pop-Location
}

# Local "GitHub": /<repo>/releases/latest/download/update.json and the v1.0.1 setup file.
$setup = "$work\build-1.0.1\DownMan-1.0.1-windows-x64-setup.exe"
$hash = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLower()
$size = (Get-Item $setup).Length
$manifest = @{ schema = 1; version = '1.0.1'; tag = 'v1.0.1'; commit = 'e2e2'; channel = 'stable'; notes = '- End-to-end test release'; page_url = "https://github.com/$repo/releases/tag/v1.0.1"; assets = @{ 'DownMan-1.0.1-windows-x64-setup.exe' = @{ sha256 = $hash; size = $size } } } | ConvertTo-Json -Depth 4
New-Item -ItemType Directory -Force "$work\www\$repo\releases\latest\download", "$work\www\$repo\releases\download\v1.0.1" | Out-Null
Set-Content "$work\www\$repo\releases\latest\download\update.json" $manifest -NoNewline
Copy-Item $setup "$work\www\$repo\releases\download\v1.0.1\"
$port = 8765
$srv = Start-Process node -ArgumentList "-e", "`"const h=require('http'),f=require('fs'),p=require('path');h.createServer((q,r)=>{const x=p.join(process.argv[1],decodeURIComponent(q.url));if(!f.existsSync(x)){r.writeHead(404);return r.end()}r.writeHead(200,{'Content-Length':f.statSync(x).size});f.createReadStream(x).pipe(r)}).listen($port,'127.0.0.1')`"", "`"$work\www`"" -PassThru -WindowStyle Hidden

try {
  & "$work\build-1.0.0\DownMan-1.0.0-windows-x64-setup.exe" /S | Out-Null
  for ($i = 0; $i -lt 60 -and -not (Test-Path "$installDir\DownMan.exe"); $i++) { Start-Sleep 1 }
  $exe = "$installDir\DownMan.exe"
  "installed: " + (Get-Item $exe).VersionInfo.ProductVersion

  $env:DOWNMAN_UPDATE_BASE = "http://127.0.0.1:$port"
  $env:DOWNMAN_TEST_CLICKS = '12000:#updInstall'
  Start-Process $exe -ArgumentList "--user-data-dir=`"$work\ud`""
  Remove-Item Env:DOWNMAN_UPDATE_BASE, Env:DOWNMAN_TEST_CLICKS

  $ok = $false
  for ($i = 0; $i -lt 120; $i++) {
    Start-Sleep 1
    $v = (Get-Item $exe -ErrorAction SilentlyContinue).VersionInfo.ProductVersion
    if ($v -like '1.0.1*') { $ok = $true; break }
  }
  "after update: $v (waited $i s)"
  Start-Sleep 6
  $running = Get-Process DownMan -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }
  "relaunched: $([bool]$running)"
  if (Test-Path "$work\ud\error.log") { '--- error.log'; Get-Content "$work\ud\error.log" | Select-Object -First 10 }
  if ($ok -and $running) { 'E2E UPDATE PASSED' } else { 'E2E UPDATE FAILED' }
} finally {
  Get-Process DownMan -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$installDir*" } | Stop-Process -Force
  Start-Sleep 2
  if (Test-Path "$installDir\Uninstall DownMan.exe") { & "$installDir\Uninstall DownMan.exe" /S | Out-Null; Start-Sleep 5 }
  Stop-Process $srv -Force -ErrorAction SilentlyContinue
  if (-not $hadUserData) { Remove-Item "$env:APPDATA\DownMan" -Recurse -Force -ErrorAction SilentlyContinue }
  if ((Test-Path $installDir) -and -not (Get-ChildItem $installDir -Force)) { Remove-Item $installDir -Force }
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
  "cleanup done; still installed: $(Test-Path "$installDir\DownMan.exe")"
}
