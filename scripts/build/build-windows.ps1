<#
.SYNOPSIS
  Release build for Windows, run on Windows (x64 or Arm; it builds for the
  machine's own architecture).

.DESCRIPTION
  Checks the tools, installs exactly what package-lock.json names (npm ci),
  runs the type check and the unit tests, builds the NSIS installer and the
  portable .exe (the targets electron-builder.yml names) with npm run
  build:win, and prints where they are, with sizes and SHA-256:
    x64    dist\docconversion-<version>-setup.exe, dist\docconversion-<version>-portable.exe
    arm64  dist\docconversion-<version>-arm64-setup.exe, dist\docconversion-<version>-arm64-portable.exe

  Code signing is optional. With CSC_LINK (or WIN_CSC_LINK) and
  CSC_KEY_PASSWORD (or WIN_CSC_KEY_PASSWORD) set to a code-signing
  certificate (.pfx) and its password, electron-builder signs the app and the
  installer. Without them the build is unsigned and SmartScreen warns on first
  run (More info, then Run anyway).

  The same build step (npm run build:win) also makes the installer on Linux,
  where electron-builder needs Wine to finish it (it runs the installer once
  to write the uninstaller); this script is for building it on Windows,
  where no Wine is needed.

.PARAMETER E2E
  Also run the command-line and window checks against the build
  (npm run test:cli, npm run test:ui). test:ui drives the real window and
  overwrites the clipboard.

.PARAMETER SkipChecks
  Skip the type check and unit tests (not for a release).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\build\build-windows.ps1
#>
[CmdletBinding()]
param(
  [switch]$E2E,
  [switch]$SkipChecks
)

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'

function Step([string]$Text) { Write-Host ''; Write-Host "==> $Text" -ForegroundColor Cyan }
function Fail([string]$Text) { Write-Host "build-windows: $Text" -ForegroundColor Red; exit 1 }

# Runs a native command and stops when it fails ($ErrorActionPreference does
# not apply to native commands' exit codes in Windows PowerShell 5.1).
function Invoke-Checked([string]$Exe, [string[]]$Arguments) {
  & $Exe @Arguments
  if ($LASTEXITCODE -ne 0) { Fail "$Exe $($Arguments -join ' ') failed (exit $LASTEXITCODE)" }
}

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $Root

Step 'Checking prerequisites'
if ($env:OS -ne 'Windows_NT') { Fail 'this script runs on Windows; on Linux use npm run build:win or scripts/build/build-linux.sh' }
$Arch = $env:PROCESSOR_ARCHITEW6432
if (-not $Arch) { $Arch = $env:PROCESSOR_ARCHITECTURE }
switch ($Arch) {
  'AMD64' { $BuildArch = 'x64' }
  'ARM64' { $BuildArch = 'arm64' }
  default { Fail "the Windows build is x64 or arm64; this machine is $Arch" }
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed (see package.json engines)' }
# npm.cmd, not npm: the npm.ps1 shim can be blocked by the execution policy.
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { Fail 'npm is not installed' }
$Npm = 'npm.cmd'
Invoke-Checked 'node' @('scripts/build/check-node.mjs')
Write-Host "npm $(& $Npm --version)"
if (-not (Test-Path 'resources\ocr\eng.traineddata.gz')) { Fail 'resources\ocr\eng.traineddata.gz is missing: run node scripts/fetch-ocr-assets.mjs' }
if (Get-Command git -ErrorAction SilentlyContinue) {
  $dirty = & git status --porcelain 2>$null
  if ($dirty) { Write-Host 'note: the working tree has uncommitted changes; they go into this build' }
}
$Version = (& node -p "require('./package.json').version").Trim()
Write-Host "Building Document Converter $Version for Windows $BuildArch"

# prebuild:win names the x64 canvas binding; this makes it the build's own.
$env:DOCCONV_TARGET_ARCH = $BuildArch

# electron-builder.yml's targets and names, plus -arm64 on an arm64 build so
# its files do not take the x64 ones' names.
$BuilderArgs = @("--$BuildArch")
if ($BuildArch -eq 'arm64') {
  $BuilderArgs += @(
    '-c.nsis.artifactName=${name}-${version}-arm64-setup.${ext}',
    '-c.portable.artifactName=${name}-${version}-arm64-portable.${ext}'
  )
}

$HasCert = ($env:CSC_LINK -or $env:WIN_CSC_LINK)
if ($HasCert) {
  Write-Host 'Signing: a certificate is set (CSC_LINK or WIN_CSC_LINK); the app and installer will be signed'
} else {
  Write-Host 'Signing: no CSC_LINK or WIN_CSC_LINK; building UNSIGNED.'
  Write-Host '  SmartScreen warns on first run: More info, then Run anyway.'
  # Keeps electron-builder from looking for a certificate in the store.
  $env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
}

Step 'Installing dependencies (npm ci)'
Invoke-Checked $Npm @('ci')
# Electron 43 has no install script: it downloads its binary the first time
# it is required. Fetch it once here, or the test workers all start the
# download at once and leave a corrupt dist/ (resources.pak "past end").
Invoke-Checked 'node' @('node_modules/electron/install.js')

if (-not $SkipChecks) {
  Step 'Type check'
  Invoke-Checked $Npm @('run', 'typecheck')
  Step 'Unit tests'
  Invoke-Checked $Npm @('test')
}

Step 'Building the installer and portable exe (npm run build:win)'
# build:win runs prebuild:win (the win32-x64 canvas binding; an Arm machine
# already has its own from npm ci), the app build and electron-builder --win,
# which gets the arguments after --.
Invoke-Checked $Npm (@('run', 'build:win', '--') + $BuilderArgs)

Step 'Checking the packaged canvas binding'
# Without its own binding the app still runs, and silently draws no PDF
# pictures (scripts/native-for-target.mjs); nothing else would say so.
$Unpacked = if ($BuildArch -eq 'x64') { 'dist\win-unpacked' } else { "dist\win-$BuildArch-unpacked" }
$Binding = Join-Path $Unpacked "resources\app.asar.unpacked\node_modules\@napi-rs\canvas-win32-$BuildArch-msvc\skia.win32-$BuildArch-msvc.node"
if (-not (Test-Path $Binding)) { Fail "the package has no $BuildArch canvas binding ($Binding)" }
Write-Host "  $Binding"

if ($E2E) {
  Step 'Command-line checks (npm run test:cli)'
  Invoke-Checked $Npm @('run', 'test:cli')
  Step 'Window checks (npm run test:ui)'
  Invoke-Checked $Npm @('run', 'test:ui')
}

Step 'Artifacts'
$Found = @(Get-ChildItem -Path 'dist' -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -like "*-$Version-*setup.exe" -or $_.Name -like "*-$Version-*portable.exe" })
if ($Found.Count -eq 0) { Fail "no installer or portable exe for $Version in dist\" }
foreach ($f in $Found) {
  $mb = '{0:N1} MB' -f ($f.Length / 1MB)
  $sum = (Get-FileHash -Algorithm SHA256 -Path $f.FullName).Hash.ToLowerInvariant()
  Write-Host "  $($f.FullName)  $mb"
  Write-Host "  sha256 $sum"
}
Write-Host "  unpacked app: $(Join-Path $Root $Unpacked)"
if (-not $HasCert) { Write-Host ''; Write-Host 'This build is not code signed; see the Signing note above.' }
