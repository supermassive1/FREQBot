param(
    [string]$Version = "",
    [string]$Notes = "",
    [switch]$ListArchive
)

$ErrorActionPreference = "Continue"
$BotDir = "$env:USERPROFILE\Desktop\FREQBot"
$ArchiveRoot = "$env:USERPROFILE\Desktop\FREQ-Build-Archive\FREQBot"
$ManifestCsv = "$ArchiveRoot\archive-manifest.csv"
$ManifestMd  = "$ArchiveRoot\BUILD-ARCHIVE.md"
$Utf8NoBom   = New-Object System.Text.UTF8Encoding $false

if ($ListArchive) {
    if (Test-Path $ManifestCsv) {
        Import-Csv $ManifestCsv | Format-Table Version, Date, Commit, SizeKB, Sha256Short, Notes -AutoSize
    } else {
        Write-Host "No archived builds recorded yet in $ArchiveRoot" -ForegroundColor Yellow
    }
    return
}

Set-Location $BotDir
Write-Host "`n=== FREQBot GitHub Sync & Build Archive ===" -ForegroundColor Cyan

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
    $Notes = Read-Host "Short release summary"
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

$CommitShort = (git rev-parse --short HEAD).Trim()

git tag -a $Version -m "$Version - $Notes"
git push origin HEAD
git push origin $Version

# Build clean release package (strict whitelist - bot.env is physically excluded)
$ReleaseDir = "$BotDir\releases"
$StageDir   = "$env:TEMP\FREQBot-stage-$Version"
$ZipName    = "FREQBot-$Version-windows.zip"
$ZipPath    = "$ReleaseDir\$ZipName"
$ArchiveZip = "$ArchiveRoot\$ZipName"

New-Item -ItemType Directory -Force -Path $ReleaseDir  | Out-Null
New-Item -ItemType Directory -Force -Path $ArchiveRoot | Out-Null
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

# Mirror zip to central Build Archive & compute SHA-256
Copy-Item $ZipPath $ArchiveZip -Force
$HashFull  = (Get-FileHash -Path $ArchiveZip -Algorithm SHA256).Hash
$HashShort = $HashFull.Substring(0, 12)
$SizeKB    = [math]::Round((Get-Item $ArchiveZip).Length / 1KB, 1)
$Timestamp = Get-Date -Format "yyyy-MM-dd HH:mm"

# Append to archive-manifest.csv
$entry = [PSCustomObject]@{
    Version     = $Version
    Date        = $Timestamp
    Commit      = $CommitShort
    File        = $ZipName
    SizeKB      = $SizeKB
    Sha256Short = $HashShort
    Sha256      = $HashFull
    Notes       = $Notes
}
$entry | Export-Csv -Path $ManifestCsv -NoTypeInformation -Append

# Append to human-readable BUILD-ARCHIVE.md
if (-not (Test-Path $ManifestMd)) {
    $header = "# FREQBot Build Archive`n`n| Version | Date | Commit | Size (KB) | SHA-256 | Notes |`n| :--- | :--- | :--- | :--- | :--- | :--- |`n"
    [System.IO.File]::WriteAllText($ManifestMd, $header, $Utf8NoBom)
}
$mdRow = "| $Version | $Timestamp | ``$CommitShort`` | $SizeKB | ``$HashShort`` | $Notes |`n"
[System.IO.File]::AppendAllText($ManifestMd, $mdRow, $Utf8NoBom)

# Publish GitHub Release with the zip attached (include SHA-256 in release notes)
$ReleaseNotes = "$Notes`n`n**SHA-256:** ``$HashFull``"
gh release create $Version $ZipPath --title "FREQBot $Version" --notes $ReleaseNotes

Write-Host "`nPublished & archived FREQBot $Version" -ForegroundColor Green
Write-Host "  Local Archive : $ArchiveZip" -ForegroundColor Cyan
Write-Host "  SHA-256       : $HashFull" -ForegroundColor Cyan