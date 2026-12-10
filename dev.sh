#!/usr/bin/env bash
# dev.sh — develop, test, and package the Loupie GNOME Shell extension.
#
# On Wayland you cannot reload the Shell with Alt+F2 'r', so the 'nested' command
# runs a throwaway gnome-shell in its own window that you can restart freely
# without touching your real session. Any real (re)install — the dev symlink or a
# packed zip — only takes effect on next login.
set -euo pipefail

UUID="loupie@gtnewton.github.io"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$SCRIPT_DIR/extension"
HELPER="$SCRIPT_DIR/helper"
DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"
ZIP="$SCRIPT_DIR/${UUID}.shell-extension.zip"
# The helper installs these two itself on launch (see install_desktop_integration
# in helper/loupe-preview); uninstall removes exactly these and nothing else.
APP_ID="io.github.gtnewton.LoupePreview"
APP_ICON="${APP_ID}.svg"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
APP_FILES=(
    "$DATA_HOME/applications/${APP_ID}.desktop"
    "$DATA_HOME/icons/hicolor/scalable/apps/${APP_ICON}"
)
NESTED_RES="${LOUPE_NESTED_RES:-1600x900}"

log()  { printf '\033[1;34m[loupie]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[loupie]\033[0m WARNING: %s\n' "$*" >&2; }
err()  { printf '\033[1;31m[loupie]\033[0m %s\n' "$*" >&2; }

require() {
    command -v "$1" >/dev/null 2>&1 || { err "missing required command: $1"; exit 1; }
}

usage() {
    cat <<EOF
Usage: ${0##*/} <command>

Development:
  install     Symlink the source into the extensions dir, compile schemas,
              and enable the extension in your dconf.
  target      Add the running gnome-shell's major version to metadata.json's
              shell-version list, if absent. Run this before 'install' or
              'pack' when testing on a release Loupie does not claim yet —
              the Shell will not load an extension whose version is missing.
              Idempotent; revert with 'git checkout extension/metadata.json'.
  schemas     Recompile the GSettings schema (run after editing the gschema.xml).
  nested      Launch a nested Wayland gnome-shell with the extension loaded.
              Close its window to exit. This is the iteration loop.
  logs        Follow gnome-shell logs, filtered to Loupie output.
  status      Show whether the extension is installed and enabled.
  uninstall   Disable the extension and remove the symlink.

Packaging:
  pack        Build the distributable ${UUID}.shell-extension.zip,
              then optionally install it as a clean (non-symlink) copy.

Environment:
  LOUPE_NESTED_RES   Nested window size (default ${NESTED_RES}; honoured by
                     mutter where supported).
EOF
}

# The running gnome-shell's major version, e.g. '50'. Since GNOME 45 that single
# number is what metadata.json's shell-version must match; the minor is ignored.
# Fails if gnome-shell is not on PATH (packaging from a non-GNOME box).
shell_major() {
    command -v gnome-shell >/dev/null 2>&1 || return 1
    local v
    v="$(gnome-shell --version 2>/dev/null | awk '{print $NF}' | cut -d. -f1)"
    [ -n "$v" ] || return 1
    printf '%s\n' "$v"
}

# Succeeds if metadata.json's shell-version list contains $1. Parsed as JSON
# rather than grepped so a bare '46' elsewhere in the file can't fake a match.
claims_version() {
    python3 - "$SRC/metadata.json" "$1" <<'PY'
import json, sys
with open(sys.argv[1]) as f:
    data = json.load(f)
sys.exit(0 if sys.argv[2] in data.get('shell-version', []) else 1)
PY
}

# The Shell refuses to load an extension whose running version is absent from
# shell-version, and says so only as an 'out of date' marker in the extensions
# app — no log line, nothing in the journal. Say it here instead, where the
# install actually happens.
warn_if_unclaimed() {
    command -v python3 >/dev/null 2>&1 || return 0
    local major
    major="$(shell_major)" || return 0
    if ! claims_version "$major"; then
        warn "metadata.json does not list shell-version ${major}; this Shell will"
        warn "refuse to load Loupie. Run '${0##*/} target' first."
    fi
}

# Enable by writing the uuid into dconf directly. 'gnome-extensions enable'
# talks to the running Shell over D-Bus, which only knows extensions it scanned
# at startup — so it rejects a freshly symlinked one. Writing the GSettings key
# works regardless; the nested session (or next login) reads it at startup.
enable_extension() {
    require gsettings
    gsettings set org.gnome.shell disable-user-extensions false
    if command -v python3 >/dev/null 2>&1; then
        python3 - "$UUID" <<'PY'
import sys
from gi.repository import Gio
uuid = sys.argv[1]
s = Gio.Settings.new('org.gnome.shell')
exts = list(s.get_strv('enabled-extensions'))
if uuid not in exts:
    exts.append(uuid)
    s.set_strv('enabled-extensions', exts)
PY
    else
        # Fallback: also try the D-Bus route in case the Shell already knows it.
        gnome-extensions enable "$UUID" 2>/dev/null || true
    fi
    log "enabled $UUID in dconf"
}

cmd_install() {
    require glib-compile-schemas
    require gnome-extensions
    [ -d "$SRC" ] || { err "source dir not found: $SRC"; exit 1; }

    # A real directory at $DEST is a packed install (from 'pack', or from the
    # extensions website). 'ln -sfn' would not replace it — it would silently
    # create the link *inside* it, leaving the packed copy in charge while
    # looking like the symlink succeeded. Refuse and let the user choose.
    if [ ! -L "$DEST" ] && [ -e "$DEST" ]; then
        err "$DEST already exists and is not a symlink (a packed install)."
        err "Remove it first to switch to the dev symlink:"
        err "    rm -rf ${DEST@Q}"
        err "Or keep testing the packed path with '${0##*/} pack'."
        exit 1
    fi

    mkdir -p "$(dirname "$DEST")"
    ln -sfn "$SRC" "$DEST"
    log "linked $DEST -> $SRC"

    glib-compile-schemas "$SRC/schemas/"
    log "compiled schemas"

    enable_extension
    warn_if_unclaimed
    log "done. Run '${0##*/} nested' to test."
}

# Widen metadata.json to cover the Shell we are running on. This edits a tracked
# file on purpose: shell-version is a claim of support, so the change should show
# up in 'git diff' and be committed (once verified) or reverted (once it isn't) —
# not hidden in a build step.
cmd_target() {
    require python3
    local major
    major="$(shell_major)" \
        || { err "could not determine the gnome-shell version (not on PATH?)"; exit 1; }

    local result
    result="$(python3 - "$SRC/metadata.json" "$major" <<'PY'
import json, re, sys
from pathlib import Path

path, major = Path(sys.argv[1]), sys.argv[2]
data = json.loads(path.read_text())
versions = data.get('shell-version', [])
if major in versions:
    print('unchanged', ' '.join(versions))
    raise SystemExit
versions.append(major)
versions.sort(key=lambda v: [int(part) for part in v.split('.')])
data['shell-version'] = versions

# json.dumps would explode shell-version over one line per version. Collapse it
# back so the only diff is the version added, not the whole file's shape.
text = json.dumps(data, indent=2, ensure_ascii=False)
text = re.sub(r'"shell-version": \[[^]]*\]',
              '"shell-version": ' + json.dumps(versions), text)
path.write_text(text + '\n')
print('added', ' '.join(versions))
PY
)"

    local state="${result%% *}" list="${result#* }"
    if [ "$state" = "added" ]; then
        log "added shell-version ${major}; now [${list}]"
        warn "That is a support claim, not a test result. Verify with 'pack',"
        warn "a re-login, and '${0##*/} logs' before committing it."
    else
        log "shell-version ${major} already listed; now [${list}]"
    fi
}

cmd_schemas() {
    require glib-compile-schemas
    glib-compile-schemas "$SRC/schemas/"
    log "recompiled schemas"
}

cmd_nested() {
    require gnome-shell
    require dbus-run-session
    [ -e "$DEST" ] || { err "not installed — run '${0##*/} install' first"; exit 1; }

    log "launching nested gnome-shell at ${NESTED_RES}; close its window to exit"
    # dbus-run-session gives the nested Shell its own session bus so it does not
    # disturb your real one. MUTTER_DEBUG_DUMMY_MODE_SPECS sizes the window where
    # the running mutter honours it.
    MUTTER_DEBUG_DUMMY_MODE_SPECS="$NESTED_RES" \
        dbus-run-session -- gnome-shell --nested --wayland
}

cmd_logs() {
    require journalctl
    log "following gnome-shell logs, filtered to 'loupe' (Ctrl-C to stop)"
    # Both the extension's console.log('[loupie] ...') and any stack traces
    # mentioning the uuid show up here.
    journalctl -f -o cat /usr/bin/gnome-shell | grep --line-buffered -i loupe || true
}

cmd_status() {
    if [ -L "$DEST" ]; then
        log "symlink: $DEST -> $(readlink "$DEST")"
    elif [ -e "$DEST" ]; then
        log "installed (not a symlink): $DEST"
    else
        log "not installed"
    fi
    gnome-extensions info "$UUID" 2>/dev/null \
        || log "not registered with gnome-extensions yet (start a session that sees it)"
}

cmd_uninstall() {
    gnome-extensions disable "$UUID" 2>/dev/null || true
    if [ -L "$DEST" ]; then
        rm -f "$DEST"
        log "removed symlink $DEST"
    elif [ -e "$DEST" ]; then
        err "refusing to remove $DEST — not a symlink, so this script did not create it"
        exit 1
    else
        log "nothing to remove"
    fi
    local f
    for f in "${APP_FILES[@]}"; do
        if [ -f "$f" ]; then
            rm -f "$f"
            log "removed $f"
        fi
    done
    # Drop the removed icon from an existing cache, as the helper added it.
    local theme="$DATA_HOME/icons/hicolor"
    if [ -f "$theme/icon-theme.cache" ] && command -v gtk-update-icon-cache >/dev/null 2>&1; then
        gtk-update-icon-cache --quiet --force --ignore-theme-index "$theme" \
            && log "rebuilt $theme/icon-theme.cache"
    fi
}

# Build the distributable zip in the canonical GNOME layout (extension sources at
# the root, the helper binary alongside them), then optionally install it as a
# real directory — decoupled from the repo, unlike the 'install' symlink.
cmd_pack() {
    require glib-compile-schemas
    require zip

    glib-compile-schemas "$SRC/schemas/"
    log "compiled GSettings schema"

    rm -f "$ZIP"
    # Zip from inside SRC so paths are relative to the zip root.
    ( cd "$SRC" && zip -r "$ZIP" \
        metadata.json \
        extension.js \
        selection.js \
        capture.js \
        prefs.js \
        stylesheet.css \
        schemas/ )
    # Helper binary goes at the zip root (not under helper/).
    zip -j "$ZIP" "$HELPER/loupe-preview" "$HELPER/$APP_ICON"
    log "wrote $ZIP ($(du -h "$ZIP" | cut -f1))"

    printf '\n'
    warn_if_unclaimed
    local ans
    if [ -e "$DEST" ] || [ -L "$DEST" ]; then
        read -r -p "Re-install ${UUID} (replacing existing)? [y/N] " ans
    else
        read -r -p "Install ${UUID}? [y/N] " ans
    fi

    case "$ans" in
        [Yy]*)
            # gnome-extensions install refuses to overwrite a symlink (left by
            # 'install'). Remove it first so the install creates a real directory.
            if [ -L "$DEST" ]; then
                warn "removing dev symlink at $DEST"
                rm -f "$DEST"
            fi
            if command -v gnome-extensions >/dev/null 2>&1; then
                gnome-extensions install --force "$ZIP"
                log "installed via gnome-extensions"
            else
                require unzip
                mkdir -p "$DEST"
                unzip -o "$ZIP" -d "$DEST"
                log "extracted to $DEST"
            fi
            printf '\n'
            warn "Under Wayland, GNOME Shell cannot reload extensions without"
            warn "restarting the session. Log out and back in for the new version."
            log "done."
            ;;
        *)
            printf '\n'
            log "Skipped installation. Zip is at: $ZIP"
            ;;
    esac
}

main() {
    case "${1:-}" in
        install)        cmd_install ;;
        target)         cmd_target ;;
        schemas)        cmd_schemas ;;
        nested)         cmd_nested ;;
        logs)           cmd_logs ;;
        status)         cmd_status ;;
        uninstall)      cmd_uninstall ;;
        pack)           cmd_pack ;;
        ""|-h|--help|help) usage ;;
        *) err "unknown command: ${1}"; usage; exit 1 ;;
    esac
}

main "$@"
