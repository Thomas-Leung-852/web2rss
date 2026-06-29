#!/usr/bin/env bash
# setup-linux.sh
# web-to-rss — Linux setup script
# Supports:  Linux PC (x86_64, >=16 GB RAM)
#            Raspberry Pi 5 (aarch64, 4 GB RAM)
#
# Usage:  bash setup-linux.sh [-L] [-R]
#          -L  Force Linux PC mode (for testing on RPi hardware)
#          -R  Force RPi mode and bypass RAM check (for testing on RPi 5 4 GB)
# ============================================================

set -euo pipefail

# ── Parse arguments ──────────────────────────────────────────
FORCE_LINUX_PC=0
BYPASS_RAM_CHECK=0
for arg in "$@"; do
    case "$arg" in
        -L|--linux) FORCE_LINUX_PC=1 ;;
        -R|--rpi)   BYPASS_RAM_CHECK=1 ;;
        *) echo "Unknown argument: $arg"; echo "Usage: bash setup-linux.sh [-L] [-R]"; exit 1 ;;
    esac
done

# ── Model constants (edit here when models change) ──────────
TEXT_MODEL_CLOUD="gpt-oss:120b-cloud"
TEXT_MODEL_PC="gpt-oss:20b"
TEXT_MODEL_RPI="deepseek-r1:1.5b"
VISION_MODEL_PC="qwen2.5vl:7b"
VISION_MODEL_RPI="qwen2.5vl:3b"

# ── Version requirements ─────────────────────────────────────
NODE_MIN_MAJOR=22
OLLAMA_MIN_VER="0.24.0"

# ── Helpers ──────────────────────────────────────────────────
RED='\033[0;31m'; YELLOW='\033[1;33m'; GREEN='\033[0;32m'
CYAN='\033[0;36m'; NC='\033[0m'

header() { echo -e "\n${CYAN}==> $*${NC}"; }
ok()     { echo -e "  ${GREEN}[OK]${NC}   $*"; }
warn()   { echo -e "  ${YELLOW}[WARN]${NC} $*"; }
fail()   { echo -e "  ${RED}[FAIL]${NC} $*"; }

ABORT=0

# ── Version comparison helper ────────────────────────────────
# ver_gte A B → returns 0 (true) if A >= B  (both x.y.z)
# Converts each x.y.z to a single integer (x*1000000 + y*1000 + z)
ver_gte() {
    local a b
    a=$(echo "$1" | awk -F. '{ printf "%d%03d%03d", $1, $2, $3 }')
    b=$(echo "$2" | awk -F. '{ printf "%d%03d%03d", $1, $2, $3 }')
    [ "$a" -ge "$b" ]
}

# ── 1. Detect platform ───────────────────────────────────────
header 'Detecting platform'

ARCH=$(uname -m)   # x86_64 | aarch64
IS_RPI=0

if [[ $FORCE_LINUX_PC -eq 1 ]]; then
    ok "Linux PC mode forced via -L flag (actual arch: $ARCH)"
elif [[ "$ARCH" == "aarch64" ]]; then
    if grep -qi 'raspberry pi' /proc/cpuinfo 2>/dev/null; then
        IS_RPI=1
        ok "Raspberry Pi 5 detected (aarch64)"
    else
        IS_RPI=1
        ok "ARM64 device detected — treating as Raspberry Pi profile"
    fi
else
    ok "Linux PC detected (x86_64)"
fi

if [[ $IS_RPI -eq 1 ]]; then
    TEXT_MODEL_LOCAL="$TEXT_MODEL_RPI"
    VISION_MODEL="$VISION_MODEL_RPI"
    ENV_LABEL="Raspberry Pi 5 (4 GB)"
else
    TEXT_MODEL_LOCAL="$TEXT_MODEL_PC"
    VISION_MODEL="$VISION_MODEL_PC"
    ENV_LABEL="Linux PC"
fi

echo "  Vision model : $VISION_MODEL"

# ── RPi vision RAM gate ──────────────────────────────────────
if [[ $IS_RPI -eq 1 && $BYPASS_RAM_CHECK -eq 1 ]]; then
    warn "RAM check bypassed via -R flag — installing on RPi regardless of available RAM."
    warn "Vision mode may fail with out-of-memory errors on devices with less than 12 GB RAM."
elif [[ $IS_RPI -eq 1 ]]; then
    TOTAL_RAM_KB=$(grep MemTotal /proc/meminfo | awk '{print $2}')
    TOTAL_RAM_GB=$(echo "$TOTAL_RAM_KB" | awk '{printf "%.1f", $1/1024/1024}')
    RAM_THRESHOLD_GB=12

    if awk "BEGIN { exit !($TOTAL_RAM_GB < $RAM_THRESHOLD_GB) }"; then
        echo ""
        echo -e "${RED}  ╔══════════════════════════════════════════════════════════╗${NC}"
        echo -e "${RED}  ║           INSUFFICIENT RAM — SETUP ABORTED               ║${NC}"
        echo -e "${RED}  ╠══════════════════════════════════════════════════════════╣${NC}"
        echo -e "${RED}  ║                                                          ║${NC}"
        echo -e "${RED}  ║  Vision mode requires at least ${RAM_THRESHOLD_GB} GB of RAM.             ║${NC}"
        echo -e "${RED}  ║  This device has only ${TOTAL_RAM_GB} GB.                           ║${NC}"
        echo -e "${RED}  ║                                                          ║${NC}"
        echo -e "${RED}  ║  Running a vision AI model on a Raspberry Pi with       ║${NC}"
        echo -e "${RED}  ║  less than ${RAM_THRESHOLD_GB} GB RAM will result in:                   ║${NC}"
        echo -e "${RED}  ║    • 500 out-of-memory errors from Ollama                ║${NC}"
        echo -e "${RED}  ║    • 5+ minutes per image (unusable in practice)         ║${NC}"
        echo -e "${RED}  ║                                                          ║${NC}"
        echo -e "${RED}  ║  Please use a device with at least ${RAM_THRESHOLD_GB} GB RAM, or       ║${NC}"
        echo -e "${RED}  ║  disable vision mode and use text extraction only.       ║${NC}"
        echo -e "${RED}  ║                                                          ║${NC}"
        echo -e "${RED}  ╚══════════════════════════════════════════════════════════╝${NC}"
        echo ""
        exit 1
    else
        ok "RAM check passed — ${TOTAL_RAM_GB} GB detected (>= ${RAM_THRESHOLD_GB} GB required)"
    fi
fi

# Set download estimate based on platform and mode hint
if [[ $IS_RPI -eq 1 ]]; then
    DOWNLOAD_HINT_CLOUD="vision model only (~2 GB), approx. 3 minutes at 100 Mbps."
    DOWNLOAD_HINT_LOCAL="both models (~3 GB total), approx. 5 minutes at 100 Mbps."
else
    DOWNLOAD_HINT_CLOUD="vision model only (~5 GB), approx. 7 minutes at 100 Mbps."
    DOWNLOAD_HINT_LOCAL="both models (~17 GB total), approx. 25 minutes at 100 Mbps."
fi

# ── Welcome banner ───────────────────────────────────────────
echo -e "\n${CYAN}============================================================${NC}"
echo -e "${CYAN}  web-to-rss — Setup ($ENV_LABEL)${NC}"
echo -e "${CYAN}============================================================${NC}"
echo ""
echo "  Before you begin, please make sure you have the following"
echo "  ready:"
echo ""
echo "  1. Node.js v$NODE_MIN_MAJOR or newer and Ollama v$OLLAMA_MIN_VER or newer must"
echo "     be installed on this machine."
echo ""
echo "  2. If you plan to use the Cloud AI model, you will need"
echo "     a valid Ollama Cloud API key."
echo "     To register for one, visit: https://ollama.com"
echo ""
echo -e "  3. Downloading the AI models may take some time:"
echo -e "     ${YELLOW}   - Cloud mode : $DOWNLOAD_HINT_CLOUD${NC}"
echo -e "     ${YELLOW}   - Local mode : $DOWNLOAD_HINT_LOCAL${NC}"
echo ""
read -rp "  Press Enter to continue or Ctrl+C to abort..." _dummy
echo ""

# ── 2. Check Node.js ─────────────────────────────────────────
header 'Checking Node.js'

if command -v node &>/dev/null; then
    NODE_RAW=$(node --version)                      # e.g. "v22.3.0"
    NODE_MAJOR=$(echo "$NODE_RAW" | sed 's/v//; s/\..*//')

    if (( NODE_MAJOR >= NODE_MIN_MAJOR )); then
        ok "Node.js $NODE_RAW (major $NODE_MAJOR >= $NODE_MIN_MAJOR)"
    else
        fail "Node.js $NODE_RAW is too old. Required: v$NODE_MIN_MAJOR or newer."
        warn "Install Node.js v$NODE_MIN_MAJOR via NodeSource:"
        warn "  curl -fsSL https://deb.nodesource.com/setup_${NODE_MIN_MAJOR}.x | sudo -E bash -"
        warn "  sudo apt-get install -y nodejs"
        ABORT=1
    fi
else
    fail "Node.js is not installed."
    warn "Install Node.js v$NODE_MIN_MAJOR via NodeSource:"
    warn "  curl -fsSL https://deb.nodesource.com/setup_${NODE_MIN_MAJOR}.x | sudo -E bash -"
    warn "  sudo apt-get install -y nodejs"
    ABORT=1
fi

# ── 3. Check Ollama ──────────────────────────────────────────
header 'Checking Ollama'

if command -v ollama &>/dev/null; then
    # Output may contain warning lines, e.g.:
    #   "Warning: could not connect to a running Ollama instance"
    #   "Warning: client version is 0.24.0"
    # grep for the line containing a version number (x.y.z) and extract it
    OLLAMA_RAW=$(ollama --version 2>&1 | tr -d '\r')
    OLLAMA_VER=$(echo "$OLLAMA_RAW" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | tail -1)

    if ver_gte "$OLLAMA_VER" "$OLLAMA_MIN_VER"; then
        ok "Ollama $OLLAMA_VER (>= $OLLAMA_MIN_VER)"
    else
        fail "Ollama $OLLAMA_VER is too old. Required: $OLLAMA_MIN_VER or newer."
        warn "Update Ollama with:"
        warn "  curl -fsSL https://ollama.com/install.sh | sh"
        ABORT=1
    fi
else
    fail "Ollama is not installed."
    warn "Install Ollama with:"
    warn "  curl -fsSL https://ollama.com/install.sh | sh"
    ABORT=1
fi

# ── Abort early if prerequisites not met ────────────────────
if [[ $ABORT -eq 1 ]]; then
    echo -e "\n${RED}  Setup cannot continue until the issues above are resolved.${NC}"
    echo -e "${RED}  Please install the missing tools, then re-run this script.${NC}\n"
    exit 1
fi

# ── 4. Text AI model — Cloud or Local? ───────────────────────
header 'Text AI model configuration'

echo ""
echo -e "${RED}  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!${NC}"
echo -e "${RED}  !!  WARNING — Cloud AI Model: Cost & Quota Awareness    !!${NC}"
echo -e "${RED}  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!${NC}"
echo ""
echo -e "${YELLOW}  Ollama Cloud uses a subscription plan, NOT per-token billing.${NC}"
echo -e "${YELLOW}  Ollama Cloud offers Free, Pro, and Max subscription tiers.${NC}"
echo -e "${YELLOW}  Review the latest plans and pricing at: https://ollama.com/pricing${NC}"
echo ""
echo -e "${YELLOW}  However, heavy polling can exhaust your quota very quickly:${NC}"
echo -e "${YELLOW}    - 1 site  @ 15-min interval = ~96 AI calls/day${NC}"
echo -e "${YELLOW}    - 10 sites @ 15-min interval = ~960 AI calls/day${NC}"
echo ""
echo -e "${YELLOW}  On the Free tier, this may drain your weekly quota within hours.${NC}"
echo -e "${YELLOW}  Consider upgrading your plan, or use a 60+ min poll interval${NC}"
echo -e "${YELLOW}  to reduce cloud usage.${NC}"
echo -e "${RED}  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!${NC}"
echo ""

while true; do
    read -rp "  Run text AI model via Cloud or Local? (C/L): " ai_choice
    ai_choice=$(echo "$ai_choice" | tr '[:lower:]' '[:upper:]' | tr -d '[:space:]')
    [[ "$ai_choice" == "C" || "$ai_choice" == "L" ]] && break
    warn "Please enter C for Cloud or L for Local."
done

if [[ "$ai_choice" == "C" ]]; then
    while true; do
        read -rp "  Enter your Ollama Cloud API key: " ai_api_key
        ai_api_key=$(echo "$ai_api_key" | tr -d '[:space:]')
        [[ -n "$ai_api_key" ]] && break
        warn "API key cannot be empty."
    done
    ACTIVE_TEXT_MODEL="$TEXT_MODEL_CLOUD"
    AI_BASE_URL="https://ollama.com"
    ok "Cloud mode — model: $ACTIVE_TEXT_MODEL"
else
    ai_api_key="ollama"
    ACTIVE_TEXT_MODEL="$TEXT_MODEL_LOCAL"
    AI_BASE_URL="http://localhost:11434"
    ok "Local mode — model: $ACTIVE_TEXT_MODEL"
fi

# ── 5. Server port ───────────────────────────────────────────
header 'Server port configuration'

read -rp "  Enter server port number [default: 4000]: " port_input
port_input=$(echo "$port_input" | tr -d '[:space:]')
if [[ -z "$port_input" || ! "$port_input" =~ ^[0-9]+$ ]]; then
    SERVER_PORT=4000
else
    SERVER_PORT=$port_input
fi
ok "Server port set to: $SERVER_PORT"

# Allow port through ufw firewall if available
if command -v ufw &>/dev/null; then
    sudo ufw allow "$SERVER_PORT"
    ok "ufw: allowed port $SERVER_PORT"
else
    warn "ufw not found. If you have a firewall, allow port $SERVER_PORT manually:"
    warn "  sudo ufw allow $SERVER_PORT"
fi

# ── 6. Write .env ────────────────────────────────────────────
header 'Writing .env'

if [[ -f .env ]]; then
    read -rp "  .env already exists. Back it up to .env.bak before overwriting? (y/N): " backup
    if [[ "$backup" =~ ^[Yy]$ ]]; then
        cp .env .env.bak
        ok '.env backed up to .env.bak'
    fi
    echo "  Overwriting .env ..."
fi

cat > .env <<EOF
# web-to-rss — $ENV_LABEL environment
# Auto-generated by setup-linux.sh

PORT=$SERVER_PORT

AI_API_KEY=$ai_api_key
AI_MODEL=$ACTIVE_TEXT_MODEL
AI_BASE_URL=$AI_BASE_URL

AI_VISION_API_KEY=ollama
VISION_MODEL=$VISION_MODEL
AI_VISION_BASE_URL=http://localhost:11434

TZ=Asia/Hong_Kong
EOF

# ARM64/RPi requires --no-sandbox because the kernel lacks user namespaces.
# Append this flag only on ARM64; leave it unset on x86_64 for stronger
# Chromium renderer isolation.
if [[ $IS_RPI -eq 1 ]]; then
    echo "" >> .env
    echo "# Puppeteer sandbox — required on ARM64 (RPi kernel lacks user namespaces)" >> .env
    echo "PUPPETEER_NO_SANDBOX=true" >> .env
    ok "PUPPETEER_NO_SANDBOX=true appended to .env (ARM64)"
fi

ok '.env written.'

# ── 7. Install system Chromium (RPi/ARM64 only) ──────────────
if [[ $IS_RPI -eq 1 ]]; then
    header 'System Chromium (ARM64)'
    echo ""
    echo "  Puppeteer's bundled Chrome is x86_64 only and cannot run on ARM64."
    echo "  Vision mode and JS browser mode require a system Chromium browser."
    echo ""
    read -rp "  May we check if chromium-browser is installed, and install it via apt-get if missing? (y/N): " chromium_confirm
    if [[ "$chromium_confirm" =~ ^[Yy]$ ]]; then
        # Detect whichever Chromium binary is already present
        CHROMIUM_BIN=""
        for bin in chromium-browser chromium chromium-bsu; do
            if command -v "$bin" &>/dev/null; then
                CHROMIUM_BIN="$bin"
                break
            fi
        done

        if [[ -n "$CHROMIUM_BIN" ]]; then
            ok "$CHROMIUM_BIN already installed — $($CHROMIUM_BIN --version 2>/dev/null | head -1)"
        else
            warn "Chromium not found. Trying to install..."
            # Try package names in order: chromium-browser (older Debian/RPi),
            # then chromium (newer Ubuntu/Debian)
            INSTALLED=0
            for pkg in chromium-browser chromium; do
                echo "  Trying: sudo apt-get install -y $pkg"
                if sudo apt-get install -y "$pkg" 2>/dev/null; then
                    if command -v "$pkg" &>/dev/null || command -v chromium-browser &>/dev/null || command -v chromium &>/dev/null; then
                        ok "$pkg installed successfully."
                        INSTALLED=1
                        break
                    fi
                fi
            done
            if [[ $INSTALLED -eq 0 ]]; then
                fail "Failed to install Chromium via apt-get."
                warn "Try manually:"
                warn "  sudo apt-get install -y chromium          # Ubuntu/Debian"
                warn "  sudo apt-get install -y chromium-browser  # older Raspberry Pi OS"
                warn "Vision mode and JS browser mode will not work without it."
            fi
        fi

        # Install CJK fonts so Chromium renders Chinese/Japanese/Korean correctly.
        # Without this, CJK characters appear as tofu boxes (□□□) in screenshots.
        echo "  Installing CJK fonts (fonts-noto-cjk) for Chinese/Japanese/Korean rendering..."
        if sudo apt-get install -y fonts-noto-cjk 2>/dev/null; then
            ok "CJK fonts installed — Chinese/Japanese/Korean will render correctly in screenshots."
        else
            warn "Failed to install fonts-noto-cjk."
            warn "Chinese characters may appear as boxes in vision mode screenshots."
            warn "Install manually:  sudo apt-get install -y fonts-noto-cjk"
        fi
    else
        warn "Skipping Chromium check."
        warn "Vision mode and JS browser mode will not work without it."
        warn "Install manually when ready:"
        warn "  sudo apt-get install -y chromium          # Ubuntu/Debian"
        warn "  sudo apt-get install -y chromium-browser  # older Raspberry Pi OS"
    fi
fi

# ── 8. Ollama systemd service (RPi/ARM64 only) ───────────────
if [[ $IS_RPI -eq 1 ]]; then
    header 'Ollama systemd service (ARM64)'

    OLLAMA_SERVICE=/etc/systemd/system/ollama.service

    if [[ -f "$OLLAMA_SERVICE" ]]; then
        ok "ollama.service already exists - skipping creation."
    else
        warn "ollama.service not found. Creating it now..."

        # Locate the ollama binary
        OLLAMA_LOC=$(which ollama)
        ok "Ollama binary found at: $OLLAMA_LOC"

        sudo tee "$OLLAMA_SERVICE" > /dev/null <<EOF2
[Unit]
Description=Ollama Service
After=network-online.target

[Service]
ExecStart=$OLLAMA_LOC serve
User=root
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF2
        ok "ollama.service written to $OLLAMA_SERVICE"

        echo "  Waiting 15 seconds before enabling service..."
        sleep 15

        sudo systemctl daemon-reload
        sudo systemctl enable --now ollama
        ok "ollama.service enabled and started."
    fi

    echo "  Verifying Ollama is running (ollama list)..."
    ollama list && ok "Ollama is responding." \
                || warn "ollama list failed — Ollama may still be starting. Try again in a few seconds."
fi

# ── 9. npm install ───────────────────────────────────────────
header 'Installing npm dependencies'
npm install
ok 'npm install complete.'

# ── 10. Create runtime directories ──────────────────────────
header 'Creating runtime directories'

for dir in feeds hashes; do
    if [[ ! -d "$dir" ]]; then
        mkdir "$dir"
        chmod 700 "$dir"
        ok "Created $dir/ (permissions: 700 — owner only)"
    else
        ok "$dir/ already exists — skipping."
    fi
done

# ── 11. Copy sites.json from template if missing ────────────
header 'Checking sites.json'

if [[ -f sites.json ]]; then
    ok "sites.json already exists — skipping."
else
    if [[ -f sites.json.template ]]; then
        cp sites.json.template sites.json
        ok "sites.json not found — copied from sites.json.template."
    else
        warn "sites.json not found and sites.json.template is missing — skipping."
    fi
fi

# ── 11b. Copy app_setting.json from template if missing ─────
header 'Checking app_setting.json'

if [[ -f app_setting.json ]]; then
    ok "app_setting.json already exists — skipping."
else
    if [[ -f app_setting.json.template ]]; then
        cp app_setting.json.template app_setting.json
        ok "app_setting.json not found — copied from app_setting.json.template."
    else
        warn "app_setting.json not found and app_setting.json.template is missing — skipping."
    fi
fi

echo ""
echo -e "${CYAN}  There are two simple sites to demonstrate the site scrape${NC}"
echo -e "${CYAN}  and AI vision model to extract the news urls from page.${NC}"
echo ""

# ── 12. Pull Ollama models ───────────────────────────────────
header "Pulling Ollama models for $ENV_LABEL"  # step 12

# Ensure Ollama is running before pulling models
if ! curl -sf http://localhost:11434 > /dev/null 2>&1; then
    warn "Ollama server is not running. Attempting to start it..."
    ollama serve > /dev/null 2>&1 &
    OLLAMA_PID=$!
    echo "  Waiting for Ollama to start..."
    for i in $(seq 1 15); do
        sleep 2
        if curl -sf http://localhost:11434 > /dev/null 2>&1; then
            ok "Ollama server started (PID $OLLAMA_PID)."
            break
        fi
        echo "  Still waiting... ($((i*2))s)"
    done
    if ! curl -sf http://localhost:11434 > /dev/null 2>&1; then
        fail "Ollama server did not start within 30 seconds."
        warn "Start it manually in another terminal with:  ollama serve"
        warn "Then re-run this script to pull the models."
        exit 1
    fi
else
    ok "Ollama server is already running."
fi

echo "  Pulling text model   : $ACTIVE_TEXT_MODEL"
ollama pull "$ACTIVE_TEXT_MODEL" || warn "Failed to pull $ACTIVE_TEXT_MODEL — check Ollama is running."

echo "  Pulling vision model : $VISION_MODEL"
ollama pull "$VISION_MODEL" || warn "Failed to pull $VISION_MODEL — check Ollama is running."

# ── 13. web-to-rss systemd service ─────────────────────────
header 'web-to-rss systemd service'

APP_SERVICE=/etc/systemd/system/web2rss.service
NODE_BIN=$(which node)
APP_DIR=$(pwd)
APP_USER=$(whoami)

echo ""
echo "  This step creates a systemd service so web-to-rss:"
echo "    * starts automatically on boot"
echo "    * restarts automatically if it crashes"
echo "    * runs as user: $APP_USER"
echo "    * working directory: $APP_DIR"
echo ""
read -rp "  Set up web-to-rss as a systemd service? (y/N): " service_confirm

if [[ "$service_confirm" =~ ^[Yy]$ ]]; then
    sudo tee "$APP_SERVICE" > /dev/null <<EOF3
[Unit]
Description=web-to-rss Service
After=network-online.target ollama.service
Wants=ollama.service

[Service]
ExecStart=$NODE_BIN $APP_DIR/server.js
WorkingDirectory=$APP_DIR
User=$APP_USER
Restart=always
RestartSec=5
EnvironmentFile=$APP_DIR/.env

[Install]
WantedBy=multi-user.target
EOF3

    ok "web2rss.service written to $APP_SERVICE"

    sudo systemctl daemon-reload
    sudo systemctl enable --now web2rss
    ok "web2rss.service enabled and started."

    echo ""
    echo "  Useful service commands:"
    echo "    sudo systemctl status web2rss       -- check status"
    echo "    sudo systemctl restart web2rss      -- restart"
    echo "    sudo systemctl stop web2rss         -- stop"
    echo "    journalctl -u web2rss -f            -- live logs"
else
    warn "Skipping systemd service setup."
    warn "Start manually with:  npm start"
    warn "To set up the service later, re-run this script."
fi

# ── Done ─────────────────────────────────────────────────────
LOCAL_IP=$(hostname -I 2>/dev/null | awk '{print $1}')

echo -e "\n${GREEN}  Setup complete!${NC}"
if [[ "$service_confirm" =~ ^[Yy]$ ]]; then
    echo -e "${GREEN}  web-to-rss is running as a service and will auto-start on boot.${NC}"
else
    echo -e "${GREEN}  Start the app with:  npm start${NC}"
fi
echo -e "${GREEN}  Access the UI at:    http://localhost:$SERVER_PORT/${NC}"
if [[ -n "$LOCAL_IP" ]]; then
    echo -e "${GREEN}  Access from LAN at:  http://$LOCAL_IP:$SERVER_PORT/${NC}"
fi
echo ""
