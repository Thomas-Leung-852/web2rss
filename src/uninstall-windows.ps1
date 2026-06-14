# uninstall-windows.ps1
# web-to-rss — Windows 11 uninstall / cleanup script
# Run from the project root:  .\uninstall-windows.ps1
# ============================================================

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ── Model constants (must match setup-windows.ps1) ──────────
$TEXT_MODEL_CLOUD = 'gpt-oss:120b-cloud'
$TEXT_MODEL_LOCAL = 'gpt-oss:20b'
$VISION_MODEL     = 'qwen2.5vl:7b'

# All models used by this app
$ALL_MODELS = @($TEXT_MODEL_CLOUD, $TEXT_MODEL_LOCAL, $VISION_MODEL)

# ── Helpers ──────────────────────────────────────────────────
function Write-Header { param($msg)
    Write-Host ''
    Write-Host "==> $msg" -ForegroundColor Cyan
}
function Write-OK   { param($msg) Write-Host "  [OK]   $msg" -ForegroundColor Green  }
function Write-Warn { param($msg) Write-Host "  [WARN] $msg" -ForegroundColor Yellow }
function Write-Fail { param($msg) Write-Host "  [FAIL] $msg" -ForegroundColor Red    }
function Write-Skip { param($msg) Write-Host "  [SKIP] $msg" -ForegroundColor Gray   }

# ── Banner ───────────────────────────────────────────────────
Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  web-to-rss - Uninstall / Cleanup (Windows 11)'             -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''
Write-Host '  This script will clean up the following:'
Write-Host '    1. Ollama models used by this app (confirm per model)'
Write-Host '    2. Ollama application (confirm)'
Write-Host '    3. Project files: .env, .env.bak, error.log'
Write-Host '    4. App data files and folders: sites.json, app_setting.json, feeds\, hashes\'
Write-Host ''
$startConfirm = (Read-Host '  Continue? (y/N)').Trim()
if ($startConfirm -notmatch '^[Yy]$') {
    Write-Host '  Uninstall cancelled.' -ForegroundColor Yellow
    exit 0
}

# ── 1. Remove Ollama models ──────────────────────────────────
Write-Header 'Removing Ollama models'

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    Write-Warn 'Ollama is not installed or not on PATH - skipping model removal.'
} else {
    foreach ($model in $ALL_MODELS) {
        $confirm = (Read-Host "  Remove model '$model'? (y/N)").Trim()
        if ($confirm -match '^[Yy]$') {
            try {
                ollama rm $model 2>&1 | Out-Null
                if ($LASTEXITCODE -eq 0) {
                    Write-OK "Removed: $model"
                } else {
                    Write-Warn "Could not remove '$model' - it may not be downloaded."
                }
            } catch {
                Write-Warn "Could not remove '$model' - it may not be downloaded."
            }
        } else {
            Write-Skip "Kept: $model"
        }
    }
}

# ── 2. Remove Ollama application ─────────────────────────────
Write-Header 'Removing Ollama application'

$confirm = (Read-Host '  Remove the Ollama application? (y/N)').Trim()
if ($confirm -match '^[Yy]$') {
    if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
        Write-Warn 'Ollama is not installed or not on PATH.'
    } else {
        # Try winget first, fall back to manual uninstall path
        try {
            $winget = Get-Command winget -ErrorAction SilentlyContinue
            if ($winget) {
                winget uninstall --id Ollama.Ollama -e --silent 2>&1 | Out-Null
                if ($LASTEXITCODE -eq 0) {
                    Write-OK 'Ollama removed via winget.'
                } else {
                    throw 'winget uninstall failed'
                }
            } else {
                throw 'winget not available'
            }
        } catch {
            # Fallback: guide user to manual uninstall
            Write-Warn 'Could not remove Ollama automatically.'
            Write-Warn 'Please uninstall Ollama manually via:'
            Write-Warn '  Settings > Apps > Installed Apps > search "Ollama" > Uninstall'
        }
    }
} else {
    Write-Skip 'Ollama application kept.'
}

# ── 3. Remove project files ──────────────────────────────────
Write-Header 'Removing project files'

$projectFiles = @('.env', '.env.bak', 'error.log')
foreach ($file in $projectFiles) {
    if (Test-Path $file) {
        Remove-Item $file -Force
        Write-OK "Removed: $file"
    } else {
        Write-Skip "Not found: $file"
    }
}

# ── 4. Remove app data files and folders ────────────────────
Write-Header 'Removing app data files and folders'

Write-Host ''
Write-Host '  This will permanently delete all app data:'
Write-Host '    - sites.json       : your saved site list'
Write-Host '    - app_setting.json : your saved app settings'
Write-Host '    - feeds\           : all RSS feed data and history'
Write-Host '    - hashes\          : all page hash files and screenshots'
Write-Host ''
Write-Host '  WARNING: This cannot be undone.' -ForegroundColor Red
Write-Host ''
$confirm = (Read-Host '  Delete all app data files and folders? (y/N)').Trim()
if ($confirm -match '^[Yy]$') {
    $dataFiles = @('sites.json', 'app_setting.json')
    foreach ($file in $dataFiles) {
        if (Test-Path $file) {
            Remove-Item $file -Force
            Write-OK "Removed: $file"
        } else {
            Write-Skip "Not found: $file"
        }
    }
    $dataDirs = @('feeds', 'hashes')
    foreach ($dir in $dataDirs) {
        if (Test-Path $dir) {
            Remove-Item $dir -Recurse -Force
            Write-OK "Removed folder: $dir\"
        } else {
            Write-Skip "Not found: $dir\"
        }
    }
} else {
    Write-Skip 'App data files and folders kept.'
}

# ── Done ─────────────────────────────────────────────────────
Write-Host ''
Write-Host '  Cleanup complete.' -ForegroundColor Green
Write-Host ''
