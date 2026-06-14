#!/usr/bin/env bash
# uninstall-linux.sh
# web-to-rss — Linux uninstall / cleanup script
# Supports:  Linux PC (x86_64)
#            Raspberry Pi 5 (aarch64)
#
# Usage:  bash uninstall-linux.sh
# ============================================================

set -euo pipefail

# ── Model constants (must match setup-linux.sh) ──────────────
TEXT_MODEL_CLOUD="gpt-oss:120b-cloud"
TEXT_MODEL_PC="gpt-oss:20b"
TEXT_MODEL_RPI="deepseek-r1:1.5b"
VISION_MODEL_PC="qwen2.5vl:7b"
VISION_MODEL_RPI="qwen2.5vl:3b"

# ── Helpers ──────────────────────────────────────────────────
RED='\033[0;31m'; YELLOW='\033[1;33m'; GREEN='\033[0;32m'
CYAN='\033[0;36m'; GRAY='\033[0;37m'; NC='\033[0m'

header() { echo -e "\n${CYAN}==> $*${NC}"; }
ok()     { echo -e "  ${GREEN}[OK]${NC}   $*"; }
warn()   { echo -e "  ${YELLOW}[WARN]${NC} $*"; }
fail()   { echo -e "  ${RED}[FAIL]${NC} $*"; }
skip()   { echo -e "  ${GRAY}[SKIP]${NC} $*"; }

# ── Detect platform ──────────────────────────────────────────
ARCH=$(uname -m)
IS_RPI=0
if [[ "$ARCH" == "aarch64" ]]; then
    IS_RPI=1
fi

# Build model list based on platform
if [[ $IS_RPI -eq 1 ]]; then
    ALL_MODELS=("$TEXT_MODEL_CLOUD" "$TEXT_MODEL_RPI" "$VISION_MODEL_RPI")
    ENV_LABEL="Raspberry Pi 5"
else
    ALL_MODELS=("$TEXT_MODEL_CLOUD" "$TEXT_MODEL_PC" "$VISION_MODEL_PC")
    ENV_LABEL="Linux PC"
fi

# ── Banner ───────────────────────────────────────────────────
echo ""
echo -e "${CYAN}============================================================${NC}"
echo -e "${CYAN}  web-to-rss - Uninstall / Cleanup ($ENV_LABEL)${NC}"
echo -e "${CYAN}============================================================${NC}"
echo ""
echo "  This script will clean up the following:"
echo "    1. Ollama models used by this app (confirm per model)"
echo "    2. Ollama application (confirm)"
if [[ $IS_RPI -eq 1 ]]; then
echo "    3. System Chromium browser (confirm)"
fi
echo "    4. web-to-rss systemd service (confirm)"
echo "    5. Project files: .env, .env.bak, error.log"
echo "    6. App data files and folders: sites.json, app_setting.json, feeds/, hashes/"
echo ""
read -rp "  Continue? (y/N): " start_confirm
if [[ ! "$start_confirm" =~ ^[Yy]$ ]]; then
    echo -e "${YELLOW}  Uninstall cancelled.${NC}"
    exit 0
fi

# ── 1. Remove Ollama models ──────────────────────────────────
header 'Removing Ollama models'

if ! command -v ollama &>/dev/null; then
    warn "Ollama is not installed or not on PATH - skipping model removal."
else
    for model in "${ALL_MODELS[@]}"; do
        read -rp "  Remove model '$model'? (y/N): " confirm
        if [[ "$confirm" =~ ^[Yy]$ ]]; then
            if ollama rm "$model" 2>/dev/null; then
                ok "Removed: $model"
            else
                warn "Could not remove '$model' - it may not be downloaded."
            fi
        else
            skip "Kept: $model"
        fi
    done
fi

# ── 2. Remove Ollama application ─────────────────────────────
header 'Removing Ollama application'

read -rp "  Remove the Ollama application? (y/N): " confirm
if [[ "$confirm" =~ ^[Yy]$ ]]; then
    if ! command -v ollama &>/dev/null; then
        warn "Ollama is not installed or not on PATH."
    else
        # Ollama installs to /usr/local/bin/ollama via the install script
        if [[ -f /usr/local/bin/ollama ]]; then
            sudo rm -f /usr/local/bin/ollama
            ok "Removed: /usr/local/bin/ollama"
        else
            warn "Ollama binary not found at /usr/local/bin/ollama."
            warn "Remove manually if installed elsewhere."
        fi
        # Remove ollama systemd service if present
        if systemctl is-active --quiet ollama 2>/dev/null; then
            sudo systemctl stop ollama
            sudo systemctl disable ollama 2>/dev/null || true
            ok "Stopped and disabled ollama service."
        fi
        if [[ -f /etc/systemd/system/ollama.service ]]; then
            sudo rm -f /etc/systemd/system/ollama.service
            sudo systemctl daemon-reload 2>/dev/null || true
            ok "Removed ollama systemd service."
        fi
    fi
else
    skip "Ollama application kept."
fi

# ── 3. Remove system Chromium (RPi/ARM64 only) ───────────────
if [[ $IS_RPI -eq 1 ]]; then
    header 'Removing system Chromium browser (ARM64)'

    read -rp "  Remove chromium-browser? (y/N): " confirm
    if [[ "$confirm" =~ ^[Yy]$ ]]; then
        REMOVED=0
        for pkg in chromium-browser chromium; do
            if command -v "$pkg" &>/dev/null; then
                sudo apt-get remove -y "$pkg" 2>/dev/null && ok "$pkg removed." && REMOVED=1 && break ||                     warn "Failed to remove $pkg. Try manually: sudo apt-get remove -y $pkg"
            fi
        done
        if [[ $REMOVED -eq 0 ]]; then
            skip "Chromium is not installed."
        fi
    else
        skip "Chromium kept."
    fi
fi

# ── 4. Remove web2rss systemd service ───────────────────────
header 'Removing web-to-rss systemd service'

APP_SERVICE=/etc/systemd/system/web2rss.service

if [[ -f "$APP_SERVICE" ]]; then
    read -rp "  Remove web2rss systemd service? (y/N): " confirm
    if [[ "$confirm" =~ ^[Yy]$ ]]; then
        if systemctl is-active --quiet web2rss 2>/dev/null; then
            sudo systemctl stop web2rss
            ok "web2rss service stopped."
        fi
        sudo systemctl disable web2rss 2>/dev/null || true
        sudo rm -f "$APP_SERVICE"
        sudo systemctl daemon-reload
        ok "web2rss service removed."
    else
        skip "web2rss service kept."
    fi
else
    skip "web2rss service not installed — nothing to remove."
fi

# ── 5. Remove project files ──────────────────────────────────
header 'Removing project files'

for file in .env .env.bak error.log; do
    if [[ -f "$file" ]]; then
        rm -f "$file"
        ok "Removed: $file"
    else
        skip "Not found: $file"
    fi
done

# ── 6. Remove app data files and folders ────────────────────
header 'Removing app data files and folders'

echo ""
echo "  This will permanently delete all app data:"
echo "    - sites.json       : your saved site list"
echo "    - app_setting.json : your saved app settings"
echo "    - feeds/           : all RSS feed data and history"
echo "    - hashes/          : all page hash files and screenshots"
echo ""
echo -e "  ${RED}WARNING: This cannot be undone.${NC}"
echo ""
read -rp "  Delete all app data files and folders? (y/N): " confirm
if [[ "$confirm" =~ ^[Yy]$ ]]; then
    for file in sites.json app_setting.json; do
        if [[ -f "$file" ]]; then
            rm -f "$file"
            ok "Removed: $file"
        else
            skip "Not found: $file"
        fi
    done
    for dir in feeds hashes; do
        if [[ -d "$dir" ]]; then
            rm -rf "$dir"
            ok "Removed folder: $dir/"
        else
            skip "Not found: $dir/"
        fi
    done
else
    skip "App data files and folders kept."
fi

# ── Done ─────────────────────────────────────────────────────
echo -e "\n${GREEN}  Cleanup complete.${NC}\n"
