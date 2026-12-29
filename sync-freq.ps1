param(
    [string]$ZipPath = "",
    [string]$RepoDir = $(if ($env:FREQ_REPO_DIR) { $env:FREQ_REPO_DIR } else { $PSScriptRoot }),
    [string]$RepoSlug = "supermassive1/FREQ",
    [switch]$SkipLaunch
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath (Join-Path $RepoDir ".git"))) {
    $fallback = Join-Path $env:USERPROFILE "freq-repo"
    if (Test-Path -LiteralPath (Join-Path $fallback ".git")) { $RepoDir = $fallback }
    else { throw "Git repo not found at '$RepoDir'. Pass -RepoDir or set `$env:FREQ_REPO_DIR." }
}

$downloadsDir = Join-Path $env:USERPROFILE "Downloads"
$runDir       = Join-Path $downloadsDir "freq-latest"

# 1. Pick zip (explicit arg from Sync Hub or newest in Downloads)
if ($ZipPath -and (Test-Path -LiteralPath $ZipPath)) {
    $zip = Get-Item -LiteralPath $ZipPath
} else {
    $zip = Get-ChildItem -LiteralPath $downloadsDir -Filter "freq-v*-cloud*.zip" -File |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
}
if (-not $zip) { throw "No freq-v*-cloud*.zip found in $downloadsDir." }

Write-Host "[1/4] Extracting $($zip.Name) ($([math]::Round($zip.Length / 1KB, 1)) KB)..." -ForegroundColor Cyan

# 2. Extract to isolated temp folder and mirror without wiping Cargo.lock
$tmp = Join-Path $env:TEMP ("freq-extract-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
$lockBackup = $null
try {
    Expand-Archive -LiteralPath $zip.FullName -DestinationPath $tmp -Force
    $srcRoot = Join-Path $tmp "freq"
    if (-not (Test-Path -LiteralPath $srcRoot)) { $srcRoot = $tmp }

    $lockPath = Join-Path $RepoDir "src-tauri\Cargo.lock"
    if (Test-Path -LiteralPath $lockPath) {
        $lockBackup = Join-Path $tmp "Cargo.lock.bak"
        Copy-Item -LiteralPath $lockPath -Destination $lockBackup -Force
    }

    foreach ($folder in @("src-tauri", "ui", ".github", "installer")) {
        $src = Join-Path $srcRoot $folder
        $dst = Join-Path $RepoDir $folder
        if (Test-Path -LiteralPath $src) {
            robocopy $src $dst /MIR /NFL /NDL /NJH /NJS /NC /NS | Out-Null
            if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $folder (exit $LASTEXITCODE)" }
        }
    }
    foreach ($file in @("CHANGELOG.md", "README.md")) {
        $sf = Join-Path $srcRoot $file
        if (Test-Path -LiteralPath $sf) {
            Copy-Item -LiteralPath $sf -Destination (Join-Path $RepoDir $file) -Force
        }
    }
    if ($lockBackup) {
        Copy-Item -LiteralPath $lockBackup -Destination $lockPath -Force
    }
} finally {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force }
}

# Parse [package] version safely (stops at next TOML section)
$inPkg = $false
$version = $null
foreach ($line in Get-Content -LiteralPath (Join-Path $RepoDir "src-tauri\Cargo.toml")) {
    if ($line -match '^\[package\]') { $inPkg = $true; continue }
    if ($inPkg -and $line -match '^\[') { break }
    if ($inPkg -and $line -match '^\s*version\s*=\s*"([^"]+)"') { $version = $Matches[1]; break }
}
if (-not $version) { throw "Could not parse [package] version from src-tauri\Cargo.toml" }
$tag = "v$version"
$Host.UI.RawUI.WindowTitle = "FREQ $tag Sync & Build"
Write-Host "[2/4] Synced $tag into $RepoDir" -ForegroundColor Green

$prevRun = (gh run list --repo $RepoSlug --workflow="build-windows.yml" --branch main --limit 1 --json databaseId | ConvertFrom-Json) | Select-Object -First 1
$prevId = if ($prevRun) { $prevRun.databaseId } else { 0 }

# 3. Stage, commit, and push only when diffs exist (LF/CRLF warnings muted)
Push-Location $RepoDir
try {
    git -c core.safecrlf=false add -- src-tauri ui .github installer CHANGELOG.md README.md
    $changes = @(git status --porcelain)
    if ($changes.Count -gt 0) {
        $label = [System.IO.Path]::GetFileNameWithoutExtension($zip.Name)
        Write-Host "[3/4] Committing & pushing $($changes.Count) changed path(s)..." -ForegroundColor Cyan
        git commit -m "Update: $label"
        git push origin main
    } else {
        Write-Host "[3/4] No file diffs. Triggering manual workflow_dispatch..." -ForegroundColor Yellow
        gh workflow run "build-windows.yml" --repo $RepoSlug --ref main
    }
} finally {
    Pop-Location
}

# 4. Watch GitHub Actions run inline in THIS SAME window (no popup monitor)
$run = $null
for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 2
    $cand = (gh run list --repo $RepoSlug --workflow="build-windows.yml" --branch main --limit 1 --json databaseId,status,url | ConvertFrom-Json) | Select-Object -First 1
    if ($cand -and $cand.databaseId -ne $prevId) { $run = $cand; break }
}
if (-not $run) { throw "Could not find GitHub Actions run for $tag." }

Write-Host "[4/4] Watching Run #$($run.databaseId): $($run.url)" -ForegroundColor Cyan
gh run watch $run.databaseId --repo $RepoSlug --exit-status

if ($SkipLaunch) {
    Write-Host "Build succeeded ($tag). Skipping download/launch (-SkipLaunch)." -ForegroundColor Green
    exit 0
}

# Download release binary and verify SHA-256 when SHA256SUMS.txt is published
Get-Process freq -ErrorAction SilentlyContinue | Stop-Process -Force
for ($w = 0; $w -lt 15 -and (Get-Process freq -ErrorAction SilentlyContinue); $w++) { Start-Sleep -Milliseconds 200 }
Start-Sleep -Milliseconds 300
if (Test-Path -LiteralPath $runDir) { Remove-Item -LiteralPath $runDir -Recurse -Force }
New-Item -ItemType Directory -Path $runDir -Force | Out-Null

gh release download $tag --repo $RepoSlug --pattern "freq.exe" --dir $runDir --clobber
$exePath = Join-Path $runDir "freq.exe"
if (-not (Test-Path -LiteralPath $exePath)) { throw "freq.exe missing after download for $tag." }

$sumPath = Join-Path $runDir "SHA256SUMS.txt"
gh release download $tag --repo $RepoSlug --pattern "SHA256SUMS.txt" --dir $runDir --clobber 2>$null
if (Test-Path -LiteralPath $sumPath) {
    $expected = (Get-Content -LiteralPath $sumPath | Where-Object { $_ -match '\bfreq\.exe$' } | Select-Object -First 1) -split '\s+' | Select-Object -First 1
    $actual = (Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if (-not $expected -or $actual -ne $expected.ToLowerInvariant()) {
        throw "SHA-256 mismatch for freq.exe! Expected: $expected | Actual: $actual"
    }
    Write-Host "SHA-256 verified ($actual)." -ForegroundColor Green
} else {
    Write-Host "Note: SHA256SUMS.txt not yet in release $tag; skipping checksum check." -ForegroundColor Yellow
}

Write-Host "Launching freq.exe ($tag)..." -ForegroundColor Green
Get-Process freq -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 300
Start-Process $exePath