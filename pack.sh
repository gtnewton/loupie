#!/usr/bin/env bash
# pack.sh — bundle the Loupie GNOME Shell extension and optionally (re)install it.
#
# Wayland note: GNOME Shell cannot be restarted without logging out. Any
# (re)install does not take effect until the next login.
set -euo pipefail

UUID="loupie@gtnewton.github.io"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$SCRIPT_DIR/extension"
HELPER="$SCRIPT_DIR/helper"
ZIP="$SCRIPT_DIR/${UUID}.shell-extension.zip"
DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"

log()  { printf '\033[1;32m[pack]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[pack]\033[0m WARNING: %s\n' "$*" >&2; }
err()  { printf '\033[1;31m[pack]\033[0m %s\n' "$*" >&2; }

require() {
    command -v "$1" >/dev/null 2>&1 || { err "missing required command: $1"; exit 1; }
}

# ── 1. Compile GSettings schema ───────────────────────────────────────────────

require glib-compile-schemas
glib-compile-schemas "$SRC/schemas/"
log "compiled GSettings schema"

# ── 2. Build zip ──────────────────────────────────────────────────────────────

rm -f "$ZIP"

# Extension sources — zip from inside SRC so paths are relative to zip root.
( cd "$SRC" && zip -r "$ZIP" \
    metadata.json \
    extension.js \
    selection.js \
    capture.js \
    prefs.js \
    stylesheet.css \
    icons/ \
    schemas/ )

# Helper binary goes at zip root (not under helper/).
zip -j "$ZIP" "$HELPER/loupe-preview"

SIZE=$(du -h "$ZIP" | cut -f1)
log "wrote $ZIP ($SIZE)"

# ── 3. Offer to install ───────────────────────────────────────────────────────

printf '\n'
if [ -e "$DEST" ] || [ -L "$DEST" ]; then
    read -r -p "Re-install ${UUID} (replacing existing)? [y/N] " ans
else
    read -r -p "Install ${UUID}? [y/N] " ans
fi

case "$ans" in
    [Yy]*)
        # gnome-extensions install refuses to overwrite a symlink (created by
        # dev.sh install). Remove it first so the install creates a real directory.
        if [ -L "$DEST" ]; then
            warn "removing dev symlink at $DEST"
            rm -f "$DEST"
        fi

        if command -v gnome-extensions >/dev/null 2>&1; then
            gnome-extensions install --force "$ZIP"
            log "installed via gnome-extensions"
        else
            mkdir -p "$DEST"
            unzip -o "$ZIP" -d "$DEST"
            log "extracted to $DEST"
        fi

        printf '\n'
        warn "Under Wayland, GNOME Shell cannot reload extensions without"
        warn "restarting the session. Log out and log back in for the new"
        warn "version to take effect."
        printf '\n'
        log "done."
        ;;
    *)
        printf '\n'
        log "Skipped installation. Zip is at:"
        log "  $ZIP"
        ;;
esac
