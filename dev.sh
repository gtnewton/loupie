#!/usr/bin/env bash
# dev.sh — install and test the Loupie GNOME Shell extension during development.
#
# On Wayland you cannot reload the Shell with Alt+F2 'r'. The 'nested' command
# launches a throwaway gnome-shell in its own window so you can restart it
# freely without touching your real session.
set -euo pipefail

UUID="loupie@gtnewton.github.io"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$SCRIPT_DIR/extension"
DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"
NESTED_RES="${LOUPE_NESTED_RES:-1600x900}"

log() { printf '\033[1;34m[dev]\033[0m %s\n' "$*"; }
err() { printf '\033[1;31m[dev]\033[0m %s\n' "$*" >&2; }

require() {
    command -v "$1" >/dev/null 2>&1 || { err "missing required command: $1"; exit 1; }
}

usage() {
    cat <<EOF
Usage: ${0##*/} <command>

Commands:
  install     Symlink the source into the extensions dir, compile schemas,
              and enable the extension in your dconf.
  schemas     Recompile the GSettings schema (run after editing the gschema.xml).
  nested      Launch a nested Wayland gnome-shell with the extension loaded.
              Close its window to exit. This is the iteration loop.
  logs        Follow gnome-shell logs, filtered to Loupe output.
  status      Show whether the extension is installed and enabled.
  uninstall   Disable the extension and remove the symlink.

Environment:
  LOUPE_NESTED_RES   Nested window size (default ${NESTED_RES}; honoured by
                     mutter where supported).
EOF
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

    mkdir -p "$(dirname "$DEST")"
    ln -sfn "$SRC" "$DEST"
    log "linked $DEST -> $SRC"

    glib-compile-schemas "$SRC/schemas/"
    log "compiled schemas"

    enable_extension
    log "done. Run '${0##*/} nested' to test."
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
    # Both the extension's console.log('[loupe] ...') and any stack traces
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
}

main() {
    case "${1:-}" in
        install)        cmd_install ;;
        schemas)        cmd_schemas ;;
        nested)         cmd_nested ;;
        logs)           cmd_logs ;;
        status)         cmd_status ;;
        uninstall)      cmd_uninstall ;;
        ""|-h|--help|help) usage ;;
        *) err "unknown command: ${1}"; usage; exit 1 ;;
    esac
}

main "$@"
