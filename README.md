# Loupie

A GNOME Shell extension that lets you select a screen region, capture it at
**native (device) resolution**, and inspect it in a companion preview app with
zoom, a pixel grid, rulers, and click-drag measurement.

Unlike a normal screenshot, Loupie captures without compositing the cursor and
preserves the monitor's true pixel density, so a region grabbed on a HiDPI /
fractional-scale display is inspected at its real device pixels — with rulers
that can switch between device pixels and CSS/logical pixels.

> **Status:** verified end to end on GNOME Shell 50 (Wayland) at scale 1, and on
> 46 up to the release before cursor/grab handling was ported to cover both.
> Fractional-scale capture is implemented but only lightly tested; see
> [Limitations](#limitations).

## Features

- **Region select** — a panel button or keybinding opens a modal dim overlay;
  drag out a rectangle to capture, `Esc` (or a zero-area click) to cancel.
- **Native-resolution capture** — the selected region is written to a PNG at
  device resolution via the Shell's own screenshot service. No cursor in frame.
- **Preview app** (`loupe-preview`):
  - Display-only zoom with <kbd>+</kbd>/<kbd>-</kbd>, the percentage button
    (resets to 1:1), `Ctrl`+scroll, and touchpad pinch.
  - Pixel grid and nearest-neighbour rendering at zoom ≥ 8×.
  - X/Y rulers with auto-spaced ticks, scroll-synced, in device **or** CSS pixels.
  - Click-drag **measure mode**: width × height readout in a toast.
  - **Eyedropper**: click a pixel to copy its hex value.
  - Save a copy (no re-encode) and copy the image to the clipboard.
  - **One-key save** into a folder you set (no dialog, path in the toast), with
    Save As… a keystroke away.
  - **Open in…** the app of your choice, remembered per-Loupie without touching
    your system default for PNGs.
  - Keyboard shortcuts throughout — <kbd>Ctrl</kbd>+<kbd>?</kbd> lists them.

## Requirements

- **GNOME Shell 46–50** (Wayland recommended). Verified on 50, and on 46 before
  the cross-version port; 47–49 are untested but use the same capability checks.
  See [Limitations](#limitations).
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
does not reset an extension's own settings on uninstall, so the keybinding,
default unit, save folder, and chosen app linger in dconf. To wipe them too:

```sh
dconf reset -f /org/gnome/shell/extensions/loupie/
```

## Usage

- Click the loupe icon in the top panel, **or** press the keybinding
  (default <kbd>Super</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>).
- Drag out a region. On release, the capture opens in `loupe-preview`.
- In the preview window, use the header controls for zoom, measure mode, the
  eyedropper, the **View** popover (pixel grid / rulers / CSS-vs-device unit),
  **Open in…**, save, and copy.

### Keyboard shortcuts

In the preview window (<kbd>Ctrl</kbd>+<kbd>?</kbd> shows this list):

| Shortcut | Action |
| --- | --- |
| <kbd>Ctrl</kbd>+<kbd>S</kbd> | Save into the save folder, no dialog |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | Save As… (dialog) |
| <kbd>Ctrl</kbd>+<kbd>C</kbd> | Copy the image to the clipboard |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> | Open in the chosen app (asks the first time) |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> | Open with another app… |
| <kbd>Ctrl</kbd>+<kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> | Zoom in / out / reset to 1:1 (also bare <kbd>+</kbd> <kbd>-</kbd> <kbd>0</kbd>) |
| <kbd>M</kbd> / <kbd>P</kbd> | Measure mode / colour picker |
| <kbd>G</kbd> / <kbd>R</kbd> / <kbd>U</kbd> | Pixel grid / rulers / CSS-vs-device unit |
| <kbd>Esc</kbd> | Leave the current mode, or close if none is active |
| <kbd>Ctrl</kbd>+<kbd>W</kbd> | Close |

### Saving and opening elsewhere

Captures live in `$XDG_RUNTIME_DIR` and are deleted when the preview window
closes, so anything you want to keep has to be saved, copied, or opened.

<kbd>Ctrl</kbd>+<kbd>S</kbd> writes straight into `~/Pictures/Loupie` (created on
first save) as `loupe-YYYY-MM-DD-HHMMSS.png`, and toasts the full path with a
**Show** button — no dialog, since the common case is keep-and-move-on and
<kbd>Ctrl</kbd>+<kbd>C</kbd> already covers "I don't want a file". Names are
timestamped and never overwrite; a same-second repeat gets a `-2` suffix.

<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> is Save As… for deliberate
placement. It opens in the save folder if that exists, but **saving elsewhere
does not change the save folder** — that's a preference, changed only in the
prefs window, so one off-to-the-side save can't quietly repoint where
<kbd>Ctrl</kbd>+<kbd>S</kbd> writes.

**Open in…** hands the capture to another app. Because the original is
ephemeral, the image is first written to the save folder and the app is given
*that* copy — so edits in GIMP land somewhere real instead of a directory
that's wiped at logout. The first use asks which app to use and remembers the
answer for Loupie only; your system-wide handler for PNG files is never
touched. Change it from the button's dropdown, or clear it in preferences.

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
- **Save folder** — where <kbd>Ctrl</kbd>+<kbd>S</kbd> writes. Set only here;
  the reset button restores `~/Pictures/Loupie`.
- **Open images in** — the app **Open in…** uses. Set by choosing an app in the
  preview; the clear button makes Loupie ask again.

## Development

`dev.sh` drives the in-repo iteration loop. It symlinks the source into your
extensions directory (no copy/reinstall churn) and runs a throwaway nested
GNOME Shell so you can restart freely without touching your real session.

```sh
./dev.sh install    # symlink source, compile schemas, enable in dconf
                    # (refuses if a packed install is already there — remove it
                    #  first, or keep testing via 'pack')
./dev.sh target     # add the running Shell's major version to metadata.json's
                    # shell-version, if absent — run it first on a GNOME release
                    # Loupie does not claim yet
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
  that does all the viewing. It does not link against the Shell and can be run
  on any PNG from the command line.

The only state they share is GSettings. The extension passes per-capture facts
(path, scale, default unit) on the command line. Two further keys live in the
extension's schema so the prefs window can show and reset them: the helper
*reads* the save folder (written only from prefs) and *writes* the chosen
Open in… app, the one preference it is allowed to set. Because that schema ships inside the
extension rather than being installed system-wide, the helper loads it from the
compiled schema directory next to itself: `schemas/` in a packed install,
`../extension/schemas` in the source tree. If neither is found — a checkout that
was never built — settings fall back to in-memory defaults for the session, so
running the helper by hand always works.

The teardown invariant in `selection.js` matters: every exit path (commit,
cancel, failed grab, extension disable) runs an idempotent `close()` that pops
the modal grab and restores the cursor, so an error can never leave the seat
grabbed and the session locked.

## Limitations

- Single monitor per session: a selection is constrained to the monitor under
  the pointer when it opens. Cross-monitor selection is not yet implemented.
- Fractional-scale capture is implemented but only lightly tested; behaviour is
  validated at scale 1.
- `shell-version` lists `46`–`50`. GNOME Shell refuses to load an extension
  whose running major version is absent from that list, so it has to be
  extended for every GNOME release — there is no wildcard. 46 and 50 have both
  been run; 47–49 have not. Where those releases differ the extension tests for
  the capability rather than the version number, so the intermediate releases
  should sort themselves out wherever a given change actually landed — but that
  is reasoning, not a test result. On a newer release, run `./dev.sh target` to
  add it to the list, then `./dev.sh pack` and re-login to find out what
  actually breaks.
- Cursor and modal-grab handling differ irreconcilably between 46 and 50: 46 has
  `Meta.Cursor` and sets the cursor globally, while mutter 50 removed that enum,
  moved it to `Clutter.CursorType`, and made the cursor a per-actor property.
  `selection.js` detects `Clutter.CursorType` once and branches. Likewise
  `Clutter.Grab.get_seat_state()` is gone on 50, leaving `is_revoked()` as a
  less precise substitute — it cannot detect a grab held over only some devices.
- The **Open in…** app chooser uses `Gtk.AppChooserDialog`, deprecated in GTK
  4.10 and due for removal in GTK 5. It is used deliberately: it is the only
  chooser that reports *which* app was picked, and the portal's replacement
  does not, so it cannot back a remembered choice. Replacing it means building
  a list from `Gio.AppInfo.get_all_for_type()`; only `_choose_app()` changes.

## Licence

GPL-2.0-or-later. See [LICENSE](LICENSE).
