# Loupie

A GNOME Shell extension that lets you select a screen region, capture it at
**native (device) resolution**, and inspect it in a companion preview app with
zoom, a pixel grid, rulers, and click-drag measurement.

Unlike a normal screenshot, Loupie captures without compositing the cursor and
preserves the monitor's true pixel density, so a region grabbed on a HiDPI /
fractional-scale display is inspected at its real device pixels — with rulers
that can switch between device pixels and CSS/logical pixels.

> **Status:** verified on GNOME Shell 46 (Wayland) at scale 1. Fractional-scale
> capture is implemented but only lightly tested; see [Limitations](#limitations).

## Features

- **Region select** — a panel button or keybinding opens a modal dim overlay;
  drag out a rectangle to capture, `Esc` (or a zero-area click) to cancel.
- **Native-resolution capture** — the selected region is written to a PNG at
  device resolution via the Shell's own screenshot service. No cursor in frame.
- **Preview app** (`loupe-preview`):
  - Display-only zoom with `+`/`-`, the percentage button (resets to 1:1), and
    `Ctrl`+scroll.
  - Pixel grid and nearest-neighbour rendering at zoom ≥ 8×.
  - X/Y rulers with auto-spaced ticks, scroll-synced, in device **or** CSS pixels.
  - Click-drag **measure mode**: width × height readout in a toast.
  - Save a copy (no re-encode) and copy the image to the clipboard.

## Requirements

- **GNOME Shell 46** (Wayland recommended).
- The preview helper is a Python 3 / GTK 4 app. You need:
  - Python 3.10+
  - PyGObject with GTK 4, libadwaita, and GDK 4 introspection data
  - pycairo

On Debian/Ubuntu:

```sh
sudo apt install python3-gi python3-gi-cairo gir1.2-gtk-4.0 gir1.2-adw-1
```

On Fedora:

```sh
sudo dnf install python3-gobject gtk4 libadwaita
```

## Install

Build a distributable zip and (optionally) install it with the bundled script:

```sh
./dev.sh pack
```

This compiles the GSettings schema, bundles the extension and the
`loupe-preview` helper into `loupie@gtnewton.github.io.shell-extension.zip`, and offers
to install it via `gnome-extensions install`.

> **Wayland note:** GNOME Shell cannot reload extensions without restarting the
> session. After installing, **log out and back in** for the new version to load.

## Uninstall

```sh
gnome-extensions uninstall loupie@gtnewton.github.io
```

This removes the extension's files (JS, helper, and its bundled schema). GNOME
does not reset an extension's own settings on uninstall, so if you changed the
keybinding or default unit those values linger in dconf. To wipe them too:

```sh
dconf reset -f /org/gnome/shell/extensions/loupie/
```

## Usage

- Click the loupe icon in the top panel, **or** press the keybinding
  (default <kbd>Super</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>).
- Drag out a region. On release, the capture opens in `loupe-preview`.
- In the preview window, use the header controls for zoom, measure mode, the
  **View** popover (pixel grid / rulers / CSS-vs-device unit), save, and copy.

### Preferences

Open via *GNOME Settings → Extensions → Loupie → Settings*, or:

```sh
gnome-extensions prefs loupie@gtnewton.github.io
```

- **Keyboard shortcut** — shown for reference; change it via
  *GNOME Settings → Keyboard → View and Customise Shortcuts*.
- **Default pixel unit** — whether the helper's rulers and measure readout start
  in CSS/logical pixels or raw device pixels. Toggleable per-session from the
  preview's View popover.

## Development

`dev.sh` drives the in-repo iteration loop. It symlinks the source into your
extensions directory (no copy/reinstall churn) and runs a throwaway nested
GNOME Shell so you can restart freely without touching your real session.

```sh
./dev.sh install    # symlink source, compile schemas, enable in dconf
./dev.sh nested     # launch a nested gnome-shell with the extension loaded
./dev.sh logs       # follow gnome-shell logs, filtered to Loupie output
./dev.sh status     # show install/enable state
./dev.sh schemas    # recompile the GSettings schema after editing gschema.xml
./dev.sh uninstall  # disable and remove the symlink
./dev.sh pack       # build the distributable zip, optionally install it
```

## Architecture

Two cooperating pieces:

- **The extension** (`extension/`) — a panel indicator and keybinding open a
  modal `SelectionOverlay` (`selection.js`). On commit, `capture.js` writes the
  region to a PNG in `$XDG_RUNTIME_DIR` via `Shell.Screenshot`, then
  `extension.js` launches the helper, passing the source scale factor so the
  helper can label logical vs device pixels.
- **The helper** (`helper/loupe-preview`) — a standalone GTK 4 / libadwaita app
  that does all the viewing. It has no dependency on the Shell and can be run on
  any PNG from the command line.

The teardown invariant in `selection.js` matters: every exit path (commit,
cancel, failed grab, extension disable) runs an idempotent `close()` that pops
the modal grab and restores the cursor, so an error can never leave the seat
grabbed and the session locked.

## Limitations

- Single monitor per session: a selection is constrained to the monitor under
  the pointer when it opens. Cross-monitor selection is not yet implemented.
- Fractional-scale capture is implemented but only lightly tested; behaviour is
  validated at scale 1.
- `shell-version` is set to `46` only — the capture path is pinned to the
  GNOME 46 `Shell.Screenshot` signature and has not been tested on later
  releases. Broaden it once verified.

## Licence

GPL-2.0-or-later. See [LICENSE](LICENSE).
