param(
    [string]$Version = "",
    [string]$Notes = ""
)

$ErrorActionPreference = "Continue"
$BotDir = "$env:USERPROFILE\Desktop\FREQBot"
Set-Location $BotDir

Write-Host "`n=== FREQBot GitHub Sync & Release ===" -ForegroundColor Cyan

# Safety Check 1: Ensure bot.env is ignored and NOT tracked by Git
if (Test-Path "$BotDir\bot.env") {
    git check-ignore -q bot.env
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ABORTED: bot.env is NOT ignored by .gitignore! Fix .gitignore before pushing." -ForegroundColor Red
        exit 1
    }
    $tracked = git ls-files bot.env
    if ($tracked) {
        Write-Host "ABORTED: bot.env is currently tracked by Git! Run 'git rm --cached bot.env' first." -ForegroundColor Red
        exit 1
    }
}

# Determine next suggested version from latest tag
$latestTag = (git tag --sort=-v:refname | Select-Object -First 1)
if (-not $latestTag) { $latestTag = "v0.9.9" }
if ($latestTag -match '^v(\d+)\.(\d+)\.(\d+)$') {
    $suggested = "v$($Matches[1]).$($Matches[2]).$([int]$Matches[3] + 1)"
} else {
    $suggested = "v1.0.0"
}

if (-not $Version) {
    $inputVer = Read-Host "Release version [$suggested]"
    if ([string]::IsNullOrWhiteSpace($inputVer)) { $Version = $suggested } else { $Version = $inputVer.Trim() }
}
if ($Version -notmatch '^v') { $Version = "v$Version" }

if (-not $Notes) {
    $Notes = Read-Host "Short release summary (e.g. 'Low-latency playback + listener counts')"
    if ([string]::IsNullOrWhiteSpace($Notes)) { $Notes = "FREQBot $Version release" }
}

# Stage changes and run Safety Check 2 on staged files
git add -A
$stagedEnv = git diff --cached --name-only | Where-Object { $_ -match '(^|/)bot\.env$' -or $_ -match '\.env$' }
if ($stagedEnv) {
    git reset HEAD -- bot.env 2>$null | Out-Null
    Write-Host "ABORTED: Detected an .env file in staged changes ($stagedEnv)." -ForegroundColor Red
    exit 1
}

$status = git status --porcelain
if ($status) {
    git commit -m "$Version - $Notes"
} else {
    Write-Host "No file changes to commit; tagging current HEAD." -ForegroundColor Yellow
}

git tag -a $Version -m "$Version - $Notes"
git push origin HEAD
git push origin $Version

# Build clean release package (strict whitelist - bot.env is physically excluded)
$ReleaseDir = "$BotDir\releases"
$StageDir = "$env:TEMP\FREQBot-stage-$Version"
$ZipPath = "$ReleaseDir\FREQBot-$Version-windows.zip"

New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

$Whitelist = @(
    "freq_bot_widget.pyw",
    "freq_icon.png",
    "freq_icon.ico",
    "requirements.txt",
    "bot.env.example",
    "README.md"
)

foreach ($f in $Whitelist) {
    $src = Join-Path $BotDir $f
    if (Test-Path $src) {
        Copy-Item $src -Destination $StageDir -Force
    }
}

if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -Force
Remove-Item -Recurse -Force $StageDir

# Publish GitHub Release with the zip attached
gh release create $Version $ZipPath --title "FREQBot $Version" --notes $Notes

Write-Host "`nPublished FREQBot $Version with package: $ZipPath" -ForegroundColor Green