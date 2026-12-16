[CmdletBinding()]
param(
    [ValidateRange(1, 365)][int]$IntervalDays = 7,
    [ValidateRange(0.1, 100000)][double]$MaxGiB = 8,
    [switch]$Force,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Get-RepoRoot {
    $root = $null
    try { $root = (& git rev-parse --show-toplevel 2>$null) }
    catch { $root = $null }
    if ([string]::IsNullOrWhiteSpace($root)) {
        return (Get-Location).Path
    }
    return ([string]$root).Trim()
}

function Get-DirectorySizeBytes {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path -PathType Container)) {
        return [double]0
    }
    $sum = (Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue |
        Measure-Object -Property Length -Sum).Sum
    if ($null -eq $sum) { return [double]0 }
    return [double]$sum
}

function Format-GiB {
    param([double]$Bytes)
    return ("{0:N2} GiB" -f ($Bytes / 1GB))
}

$repoRoot = Get-RepoRoot
$metadataRaw = & cargo metadata --no-deps --format-version 1 2>$null
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace(($metadataRaw -join "`n"))) {
    throw "cargo metadata failed; run this script from the Rust repository root."
}
$metadata = ($metadataRaw -join "`n") | ConvertFrom-Json
$targetDir = [string]$metadata.target_directory
if ([string]::IsNullOrWhiteSpace($targetDir)) {
    throw "Could not resolve Cargo target_directory."
}

$targetSize = Get-DirectorySizeBytes $targetDir
$targetGiB = $targetSize / 1GB
$now = [DateTime]::UtcNow

$gitDir = Join-Path $repoRoot ".git"
if (Test-Path -LiteralPath $gitDir -PathType Container) {
    $statePath = Join-Path $gitDir "cargo-cleanup.last"
} else {
    $statePath = Join-Path $repoRoot ".cargo-cleanup.last"
}

$due = $true
$reason = "no previous cleanup record"

if (Test-Path -LiteralPath $statePath -PathType Leaf) {
    $stampText = (Get-Content -Raw -LiteralPath $statePath).Trim()
    $last = [DateTime]::MinValue
    $parsed = [DateTime]::TryParse(
        $stampText,
        [System.Globalization.CultureInfo]::InvariantCulture,
        [System.Globalization.DateTimeStyles]::AssumeUniversal -bor [System.Globalization.DateTimeStyles]::AdjustToUniversal,
        [ref]$last
    )
    if ($parsed) {
        $ageDays = ($now - $last).TotalDays
        if ($ageDays -ge $IntervalDays) {
            $due = $true
            $reason = ("interval elapsed ({0:N1} days >= {1} days)" -f $ageDays, $IntervalDays)
        } else {
            $due = $false
            $reason = ("interval not elapsed ({0:N1} / {1} days)" -f $ageDays, $IntervalDays)
        }
    } else {
        $due = $true
        $reason = "cleanup state file was unreadable"
    }
}

if ($targetGiB -ge $MaxGiB) {
    $due = $true
    $reason = ("target size {0} is at or above {1:N1} GiB" -f (Format-GiB $targetSize), $MaxGiB)
}

if ($Force) {
    $due = $true
    $reason = "forced cleanup"
}

$nextEligible = $now.AddDays($IntervalDays).ToString("yyyy-MM-dd HH:mm 'UTC'", [System.Globalization.CultureInfo]::InvariantCulture)

if (-not $due) {
    Write-Output ("NOT DUE: {0}; target={1}; target_dir={2}; next_eligible={3}" -f $reason, (Format-GiB $targetSize), $targetDir, $nextEligible)
    exit 0
}

Write-Output ("DUE: {0}; target={1}; target_dir={2}" -f $reason, (Format-GiB $targetSize), $targetDir)
if ($DryRun) {
    Write-Output "DRY RUN: cargo clean was not executed."
    exit 0
}

Push-Location $repoRoot
try {
    & cargo clean
    if ($LASTEXITCODE -ne 0) {
        throw "cargo clean failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

$stateDir = Split-Path -Parent $statePath
if ($stateDir -and -not (Test-Path -LiteralPath $stateDir)) {
    New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
}
$nowText = $now.ToString("o", [System.Globalization.CultureInfo]::InvariantCulture)
Set-Content -LiteralPath $statePath -Value $nowText -Encoding ascii

$afterSize = Get-DirectorySizeBytes $targetDir
$afterNext = [DateTime]::UtcNow.AddDays($IntervalDays).ToString("yyyy-MM-dd HH:mm 'UTC'", [System.Globalization.CultureInfo]::InvariantCulture)
Write-Output ("CLEANED: {0}; target={1} -> {2}; state={3}; next_eligible={4}" -f $reason, (Format-GiB $targetSize), (Format-GiB $afterSize), $statePath, $afterNext)
