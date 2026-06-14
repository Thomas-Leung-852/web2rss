# setup-windows.ps1
# web-to-rss - Windows 11 setup script
# Run from the project root:  .\setup-windows.ps1
# ============================================================

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ── Model constants (edit here when models change) ──────────
$TEXT_MODEL_CLOUD = 'gpt-oss:120b-cloud'
$TEXT_MODEL_LOCAL = 'gpt-oss:20b'
$VISION_MODEL     = 'qwen2.5vl:7b'

# ── Version requirements ─────────────────────────────────────
$NODE_MIN_MAJOR = 22
$OLLAMA_MIN_VER = [Version]'0.24.0'

# ── Helpers ──────────────────────────────────────────────────
function Write-Header { param($msg)
    Write-Host ''
    Write-Host "==> $msg" -ForegroundColor Cyan
}
function Write-OK   { param($msg) Write-Host "  [OK]   $msg" -ForegroundColor Green  }
function Write-Warn { param($msg) Write-Host "  [WARN] $msg" -ForegroundColor Yellow }
function Write-Fail { param($msg) Write-Host "  [FAIL] $msg" -ForegroundColor Red    }

$abort = $false

# ── Welcome banner ───────────────────────────────────────────
Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  web-to-rss - Setup (Windows 11)'                           -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''
Write-Host '  Before you begin, please make sure you have the following'
Write-Host '  ready:'
Write-Host ''
Write-Host '  1. Node.js v22 or newer and Ollama v0.24.0 or newer must'
Write-Host '     be installed on this machine.'
Write-Host ''
Write-Host '  2. If you plan to use the Cloud AI model, you will need'
Write-Host '     a valid Ollama Cloud API key.'
Write-Host '     To register for one, visit: https://ollama.com'
Write-Host ''
Write-Host '  3. Downloading the AI models may take some time:'          -ForegroundColor Yellow
Write-Host '       - Cloud mode : vision model only (~5 GB),'            -ForegroundColor Yellow
Write-Host '                      approx. 7 minutes at 100 Mbps.'        -ForegroundColor Yellow
Write-Host '       - Local mode : both models (~17 GB total),'           -ForegroundColor Yellow
Write-Host '                      approx. 25 minutes at 100 Mbps.'       -ForegroundColor Yellow
Write-Host ''
Read-Host  '  Press Enter to continue or Ctrl+C to abort'
Write-Host ''

# ── 1. Check Node.js ─────────────────────────────────────────
Write-Header 'Checking Node.js'

try {
    $nodeRaw   = (& node --version 2>&1).Trim()          # e.g. "v22.3.0"
    $nodeMajor = [int]($nodeRaw -replace 'v' -replace '\..*')

    if ($nodeMajor -ge $NODE_MIN_MAJOR) {
        Write-OK "Node.js $nodeRaw (major $nodeMajor >= $NODE_MIN_MAJOR)"
    } else {
        Write-Fail "Node.js $nodeRaw is too old. Required: v$NODE_MIN_MAJOR or newer."
        Write-Warn "Install the latest Node.js v$NODE_MIN_MAJOR LTS from:"
        Write-Warn "  https://nodejs.org/en/download"
        Write-Warn "Or via winget:  winget install OpenJS.NodeJS.LTS"
        $abort = $true
    }
} catch {
    Write-Fail 'Node.js is not installed or not on PATH.'
    Write-Warn "Install Node.js v$NODE_MIN_MAJOR LTS from:"
    Write-Warn "  https://nodejs.org/en/download"
    Write-Warn "Or via winget:  winget install OpenJS.NodeJS.LTS"
    $abort = $true
}

# ── 2. Check Ollama ──────────────────────────────────────────
Write-Header 'Checking Ollama'

try {
    # "ollama version is 0.24.0" → extract last token
    $ollamaRaw    = (& ollama --version 2>&1).Trim()
    $ollamaVerStr = ($ollamaRaw -split '\s+')[-1]         # "0.24.0"
    $ollamaVer    = [Version]$ollamaVerStr

    if ($ollamaVer -ge $OLLAMA_MIN_VER) {
        Write-OK "Ollama $ollamaVerStr (>= $OLLAMA_MIN_VER)"
    } else {
        Write-Fail "Ollama $ollamaVerStr is too old. Required: $OLLAMA_MIN_VER or newer."
        Write-Warn "Download the latest Ollama from:"
        Write-Warn "  https://ollama.com/download"
        $abort = $true
    }
} catch {
    Write-Fail 'Ollama is not installed or not on PATH.'
    Write-Warn "Download Ollama from:  https://ollama.com/download"
    $abort = $true
}

# ── Abort early if prerequisites not met ────────────────────
if ($abort) {
    Write-Host ''
    Write-Host '  Setup cannot continue until the issues above are resolved.' -ForegroundColor Red
    Write-Host '  Please install the missing tools, then re-run this script.'  -ForegroundColor Red
    exit 1
}

# ── 3. Text AI model - Cloud or Local? ───────────────────────
Write-Header 'Text AI model configuration'

Write-Host ''
Write-Host '  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!' -ForegroundColor Red
Write-Host '  !!  WARNING - Cloud AI Model: Cost & Quota Awareness    !!' -ForegroundColor Red
Write-Host '  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!' -ForegroundColor Red
Write-Host ''
Write-Host '  Ollama Cloud uses a subscription plan, NOT per-token billing.'        -ForegroundColor Yellow
Write-Host '  Ollama Cloud offers Free, Pro, and Max subscription tiers.'          -ForegroundColor Yellow
Write-Host '  Review the latest plans and pricing at: https://ollama.com/pricing'  -ForegroundColor Yellow
Write-Host ''
Write-Host '  However, heavy polling can exhaust your quota very quickly:'          -ForegroundColor Yellow
Write-Host '    - 1 site  @ 15-min interval = ~96 AI calls/day'                    -ForegroundColor Yellow
Write-Host '    - 10 sites @ 15-min interval = ~960 AI calls/day'                  -ForegroundColor Yellow
Write-Host ''
Write-Host '  On the Free tier, this may drain your weekly quota within hours.'    -ForegroundColor Yellow
Write-Host '  Consider upgrading your plan, or use a 60+ min poll interval'        -ForegroundColor Yellow
Write-Host '  to reduce cloud usage.'                                               -ForegroundColor Yellow
Write-Host '  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!'         -ForegroundColor Red
Write-Host ''

do {
    $aiChoice = (Read-Host '  Run text AI model via Cloud or Local? (C/L)').Trim().ToUpper()
} while ($aiChoice -notin @('C', 'L'))

if ($aiChoice -eq 'C') {
    do {
        $aiApiKey = (Read-Host '  Enter your Ollama Cloud API key').Trim()
    } while ($aiApiKey -eq '')

    $activeTextModel = $TEXT_MODEL_CLOUD
    $aiBaseUrl       = 'https://ollama.com'
    Write-OK "Cloud mode - model: $activeTextModel"
} else {
    $aiApiKey        = 'ollama'
    $activeTextModel = $TEXT_MODEL_LOCAL
    $aiBaseUrl       = 'http://localhost:11434'
    Write-OK "Local mode - model: $activeTextModel"
}

# ── 4. Server port ───────────────────────────────────────────
Write-Header 'Server port configuration'

$portInput = (Read-Host '  Enter server port number [default: 4000]').Trim()
if ($portInput -eq '' -or -not ($portInput -match '^\d+$')) {
    $serverPort = 4000
} else {
    $serverPort = [int]$portInput
}
Write-OK "Server port set to: $serverPort"

# ── 5. Write .env ────────────────────────────────────────────
Write-Header 'Writing .env'

if (Test-Path '.env') {
    $backup = (Read-Host '  .env already exists. Back it up to .env.bak before overwriting? (y/N)').Trim()
    if ($backup -match '^[Yy]$') {
        Copy-Item '.env' '.env.bak' -Force
        Write-OK '.env backed up to .env.bak'
    }
    Write-Host '  Overwriting .env ...' -ForegroundColor White
}

$envContent = @"
# web-to-rss - Windows 11 environment
# Auto-generated by setup-windows.ps1

PORT=$serverPort

AI_API_KEY=$aiApiKey
AI_MODEL=$activeTextModel
AI_BASE_URL=$aiBaseUrl

AI_VISION_API_KEY=ollama
VISION_MODEL=$VISION_MODEL
AI_VISION_BASE_URL=http://localhost:11434

TZ=Asia/Hong_Kong
"@

$envContent | Out-File -FilePath '.env' -Encoding utf8 -NoNewline
Write-OK '.env written.'

# ── 6. npm install ───────────────────────────────────────────
Write-Header 'Installing npm dependencies'
npm install
if ($LASTEXITCODE -ne 0) {
    Write-Fail 'npm install failed.'
    exit 1
}
Write-OK 'npm install complete.'

# ── 7. Create runtime directories ───────────────────────────
Write-Header 'Creating runtime directories'

foreach ($dir in @('feeds', 'hashes')) {
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir | Out-Null
        Write-OK "Created $dir\"
    } else {
        Write-OK "$dir\ already exists - skipping."
    }
}

# ── 8. Copy sites.json from template if missing ─────────────
Write-Header 'Checking sites.json'

if (Test-Path 'sites.json') {
    Write-OK 'sites.json already exists — skipping.'
} else {
    if (Test-Path 'sites.json.template') {
        Copy-Item 'sites.json.template' 'sites.json'
        Write-OK 'sites.json not found — copied from sites.json.template.'
    } else {
        Write-Warn 'sites.json not found and sites.json.template is missing — skipping.'
    }
}

# ── 8b. Copy app_setting.json from template if missing ──────
Write-Header 'Checking app_setting.json'

if (Test-Path 'app_setting.json') {
    Write-OK 'app_setting.json already exists - skipping.'
} else {
    if (Test-Path 'app_setting.json.template') {
        Copy-Item 'app_setting.json.template' 'app_setting.json'
        Write-OK 'app_setting.json not found - copied from app_setting.json.template.'
    } else {
        Write-Warn 'app_setting.json not found and app_setting.json.template is missing - skipping.'
    }
}

Write-Host ''
Write-Host '  There are two simple sites to demonstrate the site scrape' -ForegroundColor Cyan
Write-Host '  and AI vision model to extract the news urls from page.'   -ForegroundColor Cyan
Write-Host ''

# ── 9. Pull Ollama models ────────────────────────────────────
Write-Header 'Pulling Ollama models'

Write-Host "  Pulling text model   : $activeTextModel" -ForegroundColor White
ollama pull $activeTextModel
if ($LASTEXITCODE -ne 0) { Write-Warn "Failed to pull $activeTextModel - check Ollama is running." }

Write-Host "  Pulling vision model : $VISION_MODEL" -ForegroundColor White
ollama pull $VISION_MODEL
if ($LASTEXITCODE -ne 0) { Write-Warn "Failed to pull $VISION_MODEL - check Ollama is running." }

# ── Done ─────────────────────────────────────────────────────

$localIp = (Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias '*' |
    Where-Object { $_.IPAddress -notmatch '^127\.' -and $_.PrefixOrigin -ne 'WellKnown' } |
    Select-Object -First 1).IPAddress

Write-Host ''
Write-Host "  Setup complete. Start the app with:  npm start"          -ForegroundColor Green
Write-Host "  Access the UI at:    http://localhost:$serverPort/"       -ForegroundColor Green
if ($localIp) {
    Write-Host "  Access from LAN at:  http://${localIp}:$serverPort/" -ForegroundColor Green
}
Write-Host ''
