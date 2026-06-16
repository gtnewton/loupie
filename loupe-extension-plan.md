# Build Plan — Loupie (temporary magnifier / loupe) for GNOME Shell on Wayland

**Status:** milestone 1 (skeleton) built — see Decisions Log and §11
**Target:** GNOME Shell 46–50 (Wayland), with 48/49/50 as primary test targets
**Date:** 2026-06-15

---

## Decisions Log (2026-06-15)

Settled after review. These supersede the exploratory framing below where they
conflict — read them first.

1. **Live loupe cut from v1.** No on-desktop magnification. Old Option A/B and
   §2's recommendation are moot. The deliverable is **select region → native
   capture → inspect in the helper**. The live loupe returns only as a later
   spike, and only with a worked clone/scale/clip coordinate example first (the
   geometry in §4.6 was undersold — `set_scale` scales the clone about its pivot;
   it does not by itself give a magnified window onto region R at lens position P).
2. **In-shell region selection** (chosen over freeze-the-monitor-and-select-in-
   helper). The user drags a rectangle on the live desktop via the modal overlay
   (§4.5), then that region is captured. Trade-off accepted: you select at 1× and
   only see magnified detail in the helper, not while composing the crop.
3. **Capture is now the load-bearing surface.** With the loupe gone, everything
   rides on `Shell.Screenshot` area capture. Pin its exact signature against the
   **GNOME 46** source before writing §4.7. Capture with **cursor compositing off**.
4. **Save = file copy, not re-encode.** The temp PNG already holds the exact
   native pixels, so the helper's "Save as" is `Gio.File.copy` (§5). PNG re-encode
   is lossless but wasteful and rewrites compression/metadata. Clipboard still
   loads an in-memory `Gdk.Texture`.
5. **One teardown.** A single `try/finally` around the whole select→capture→launch
   session pops the modal grab, restores the cursor, and destroys overlay actors
   on every exit path including exceptions — not three separate cleanups.
6. **§0 citation verified.** The D-Bus magnifier removal is real: gnome-shell
   MR !1523 / issue #3452, Florian Müllner, GNOME 40 cycle — gone for years, well
   below the 46 floor. The interface was already broken (its object was GC'd)
   before removal, and the maintainer's stated rationale is that an extension
   serves specialised behaviour better than a D-Bus consumer — i.e. the maintainer
   endorses this architecture.
7. **EGO honesty.** The institutional uuid implies a local install; the "reviewers
   will question your internals" argument was EGO-conditional. The maintainability
   case against `Main.magnifier` stands on its own, but is moot now the loupe is cut.

Resolved from §10: #1 (loupe — cut), #2 (placement — moot), and the
in-shell-vs-helper selection fork (in-shell). Still open: #3 multi-monitor (single
monitor for v1), #4 capture timing, #5 helper discovery, #6 default unit
(logical/CSS).

---

## 0. Read this first — a correction that changes the design

Two of the APIs named in the brief are not what they were:

1. **`js/ui/magnifierDBus.js` no longer exists.** GNOME Shell removed the
   `org.gnome.Magnifier` / `org.gnome.Magnifier.ZoomRegion` D-Bus surface in the
   "magnifier: Stop exposing D-Bus interface" change (gnome-shell MR 1523, issue
   #3452). On 46–50 there is **no D-Bus magnifier** to talk to. The only thing
   that survives is the in-process magnifier in `js/ui/magnifier.js`, reachable
   from inside the Shell as `Main.magnifier`. So any magnifier orchestration must
   be in-process GJS, not a D-Bus client. The `setActive` / `createZoomRegion` /
   `setRoi` / `setMagFactor` / `shiftContentsTo` vocabulary from the old wiki
   still describes the JS objects, but you reach them through `Main.magnifier`
   and its `ZoomRegion` instances, not over the bus.

2. **The a11y magnifier is a system feature, not a loupe engine.** It is
   mouse-tracking, full-screen-or-lens, and its state is a persistent user
   preference (`org.gnome.desktop.a11y.applications screen-magnifier-enabled`,
   `org.gnome.desktop.a11y.magnifier mag-factor/mouse-tracking/screen-position/
   lens-mode/...`). Driving it programmatically to get a "select a rectangle,
   freeze it, capture it" workflow means fighting its design: you would be
   toggling the user's real accessibility state, inheriting its mouse-follow
   behaviour, and writing to settings that persist after your extension exits.

The deeper consequence is the central design decision below.

---

## 1. The central design decision: zoom and capture are two different jobs

The brief bundles two goals that are best served by **different mechanisms**:

- **Live loupe experience** — "a true desktop zoom, similar to the accessibility
  magnifier, not a resized screenshot." This wants GPU-scaled *live* compositor
  content.
- **Captured artifact** — "click to freeze/capture … opens in a preview window …
  save as PNG … pixel grid overlay at high zoom." This wants a crisp image file.

If you capture by screenshotting the *magnified* view, you get exactly the
"resized screenshot" you were trying to avoid (it is upscaled pixels), **and** you
risk compositor recursion/feedback because you are screenshotting the Shell's own
zoomed output. The clean architecture is:

> **Live view is zoomed; the captured file is native-resolution.**
> The loupe handles the interactive experience. The capture is a
> `Shell.Screenshot.screenshot_area()` of the *source* region at native pixel
> resolution. The preview app does the scaling and pixel grid for display only.

This gives a crisp PNG (you are saving real pixels, then letting the viewer zoom
them), eliminates the recursion risk entirely (you never capture zoomed output),
and makes "freeze" trivial — freezing is just "take the native screenshot now and
tear down the live loupe." It also means the pixel-grid overlay is honest: it
sits over real pixels, not over interpolated ones.

Keep this separation and most of the hard problems in the brief dissolve.

---

## 2. Three options for the live loupe — and a recommendation

| Option | Mechanism | Pros | Cons |
|---|---|---|---|
| **A. Drive `Main.magnifier`** | In-process: `setActive`, a `ZoomRegion` with custom ROI/viewport, `setMagFactor` | Literally GNOME's compositor zoom; least new rendering code | Hijacks the user's real a11y magnifier state; mouse-tracking fights a fixed selected region; "freeze" is awkward; `magnifier.js` internals are unstable across versions; must save/restore user settings carefully |
| **B. Extension-owned loupe actor** | A `Clutter.Clone` of the stage (or a clipped region) with a scale transform, inside a `St` overlay | Full control; true GPU-scaled live content; no a11y side effects; "freeze" = stop updating / capture; self-contained | You implement the zoom actor yourself; must manage clipping and damage; clone-of-stage must exclude your own overlay to avoid feedback |
| **C. No live zoom; screenshot-then-zoom-in-helper** | Capture native region immediately, all zoom happens in the GTK4 app | Simplest extension; zero recursion risk | No live loupe on the desktop — fails the "true desktop zoom" goal |

**Recommendation: Option B for the live loupe, plus the native-resolution capture
from §1.** B is the most maintainable and the most "native-feeling" while staying
self-contained, and it does not touch the user's accessibility configuration. A
`Clutter.Clone` with a `scale_x/scale_y` and a clip region is exactly the
compositor-zoom primitive the brief is reaching for, minus the system-feature
baggage. The one rule that matters: **the clone must not include your own
selection/loupe overlay**, or you get visual feedback. Park the overlay in a
layer the clone's source actor does not contain (e.g. clone `global.window_group`
or a stage snapshot taken before the overlay is parented), or set the overlay
actors to be excluded from the cloned subtree.

Keep Option A documented as a fallback/comparison in the repo, because some users
will specifically want "the real magnifier," and because a small Option-A spike is
the fastest way to A/B the visual result.

---

## 3. Component architecture

Two processes, deliberately:

```
┌─────────────────────────────────────────────┐
│ gnome-shell (compositor process)             │
│                                              │
│  Extension (GJS, ESM)                        │
│   ├─ panel button  ─┐                        │
│   ├─ keybinding    ─┤→ activate()            │
│   ├─ SelectionOverlay (St/Clutter modal)     │
│   ├─ LoupeActor (Clutter.Clone + scale)      │  ← live zoom (Option B)
│   ├─ Shell.Screenshot.screenshot_area()      │  ← native-res capture
│   └─ Gio.Subprocess → launch helper          │
└───────────────────────┬──────────────────────┘
                        │ temp PNG path on argv
                        ▼
┌─────────────────────────────────────────────┐
│ loupe-preview (separate process)             │
│  Python + GTK4 + libadwaita                  │
│   ├─ GtkPicture preview (display-scaled)     │
│   ├─ zoom control + pixel-grid overlay       │
│   ├─ Save as PNG (Gio/GdkPixbuf)             │
│   └─ Copy to clipboard (Gdk.Clipboard)       │
└─────────────────────────────────────────────┘
```

Why two processes:

- **Wayland correctness.** An extension runs *inside* the compositor, so it can
  read pixels directly via `Shell.Screenshot` with no portal and no permission
  prompt. That is the only clean way to capture on Wayland. The GTK4 app, by
  contrast, is a normal sandboxed Wayland client and could **not** capture the
  screen itself without the screenshot portal — so capture stays in the
  extension, and only finished pixels cross the boundary.
- **Stability and language fit.** GTK4/libadwaita preview UI in Python is far
  nicer to write and maintain than St widgets, and it matches your existing
  GTK4/libadwaita Python tooling (mdviewer, ttyga). The Shell extension stays
  minimal: select, zoom, capture, hand off.

---

## 4. Extension internals (GJS, ESM)

### 4.1 `metadata.json`
- `uuid`: e.g. `loupie@hcmc.uvic.ca` (reverse-DNS, must match the install dir name).
- `shell-version`: `["46", "47", "48", "49", "50"]`. Note GNOME uses **major-only**
  matching since 40, so these are the only entries you need.
- `name`, `description`, `url`.
- `settings-schema`: `org.gnome.shell.extensions.loupie`.
- `gettext-domain` if you localise.
- No `session-modes` needed unless you want it on the lock screen (you do not).

### 4.2 `extension.js` (ESM, GNOME 45+)
- Default-export a class extending `Extension` from
  `resource:///org/gnome/shell/extensions/extension.js`.
- `enable()`: create the panel button, register the keybinding, instantiate a
  `LoupeController`. `disable()`: tear all of it down — remove the keybinding,
  destroy the indicator, destroy any live overlay/loupe actors, null references.
  Clean teardown is what EGO review checks hardest.
- Imports are now `import Clutter from 'gi://Clutter'`,
  `import * as Main from 'resource:///org/gnome/shell/ui/main.js'`, etc. The old
  `imports.gi.*` / `imports.ui.*` style is gone in 45+ and 46 tightened several
  patterns further (see §9).

### 4.3 Keyboard shortcut registration
- Ship a GSettings key of type `as` (e.g. `toggle-loupie`) in the extension schema.
- Register with `Main.wm.addKeybinding('toggle-loupie', settings,
  Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
  handler)` in `enable()`; `Main.wm.removeKeybinding('toggle-loupie')` in
  `disable()`.
- Do **not** write to `org.gnome.desktop.wm.keybindings` or the media-keys
  schema; keep the binding in your own schema so it is self-contained and removed
  on disable.

### 4.4 Panel button
- A `PanelMenu.Button` (or a plain `St.Button` indicator) added via
  `Main.panel.addToStatusArea(uuid, indicator)`. A single click starts selection
  mode; a small menu can expose default zoom factor and "open settings."

### 4.5 Selection overlay actor
- One full-screen `St.Widget` (or `Clutter.Actor`) covering
  `Main.layoutManager.uiGroup`, sized to the monitor(s). On multi-monitor, decide
  early: simplest correct behaviour is to constrain a session to the monitor where
  the drag starts, and store that monitor's geometry/scale.
- Grab input with `Main.pushModal(actor)` so ESC and pointer events come to you
  and nothing else reacts. Release with `Main.popModal(grab)` on every exit path.
- Visuals: a dim layer (semi-transparent fill) plus a "hole" for the current
  selection rectangle. Two clean ways to render the hole: four border rectangles
  around the selection, or a single actor with a clip. Crosshair cursor: set the
  cursor via the cursor tracker / `global.display.set_cursor(Meta.Cursor.CROSSHAIR)`
  while modal, restore on exit.
- Drag handling: `button-press` records the origin, `motion` updates the rect,
  `button-release` finalises. `key-press` for `Escape` cancels. Keep all geometry
  in **physical pixels** but remember the monitor `scale_factor` for HiDPI — the
  screenshot API and `Main.magnifier` think in different coordinate spaces, so pin
  down which is which on your target version before wiring capture.

### 4.6 Loupe orchestration (Option B)
- On selection commit, create a `LoupeActor`: a `Clutter.Clone` whose source is a
  stage/window-group actor that **excludes your overlay**, with
  `set_scale(factor, factor)` and a clip set to the selected region, positioned
  over (or beside) the selection.
- Zoom level: keep a `factor` in extension state, clamp to a sane range
  (e.g. 1.0–16.0). Mousewheel: handle `scroll` events on the modal actor;
  scroll up/down adjusts `factor` and re-applies `set_scale`. This is feasible and
  cheap because you are only changing a transform on an existing clone.
- The clone tracks live content automatically (it is a clone), so the loupe is a
  true live desktop zoom, not a still. "Freeze" does not freeze the clone — it
  triggers capture (§4.7) and tears the clone down.
- **If you instead use Option A**: snapshot the current values of
  `screen-magnifier-enabled`, `mag-factor`, `mouse-tracking`, `screen-position`,
  `lens-mode` first; set your own; **restore all of them** on every exit path,
  including crashes (wrap in try/finally). Treat this as the riskier path.

### 4.7 Capture
- On freeze/click-to-capture, call `Shell.Screenshot`'s area capture for the
  **selected source region at native resolution** (not the zoomed actor). In
  modern Shell this is the `Shell.Screenshot` GObject with an async
  `screenshot_area(x, y, width, height, callback)` style call; the exact
  signature and how it returns content (stream vs. in-memory texture vs. file)
  **has drifted across 42→50, so confirm against the source of your lowest target
  version** (`js/ui/screenshot.js` and the `Shell.Screenshot` GIR) before
  committing. Whatever the form, the deliverable is a PNG written to a temp path.
- Write to `GLib.get_user_runtime_dir()` (i.e. `$XDG_RUNTIME_DIR`), filename like
  `loupe-<timestamp>.png`. This is tmpfs, user-private, and auto-cleaned on logout
  — the right place for a short-lived handoff file.
- Hide your own overlay/loupe actors *before* the capture frame so they do not
  appear in the screenshot (or capture from a source that excludes them).

### 4.8 `stylesheet.css`
- Styles the dim layer opacity, the selection border (colour, width), the
  crosshair-adjacent affordances, and any on-screen zoom-factor readout. Use class
  selectors (English class names per your CSS convention; Canadian spelling stays
  in comments and user-facing strings). Keep it tiny — the heavy visuals are
  actor geometry, not CSS.

### 4.9 Launching the helper (IPC)
- `Gio.Subprocess` with argv `['loupe-preview', '<png-path>']`. No D-Bus, no
  socket — a one-shot file-plus-argv handoff is the simplest robust contract and
  matches the "lightweight" goal.
- The PNG path is the entire IPC payload. The helper owns everything downstream
  (display zoom, grid, save, clipboard). The extension's job ends at launch.
- **Pass the source scale factor and the captured region's logical size as extra
  argv.** This is now load-bearing, not optional: the helper needs the monitor
  scale factor to offer logical/CSS-pixel rulers and measurements (§5), and the
  logical size to label "actual size" correctly on HiDPI. Without it the helper
  can only show device pixels.

---

## 5. Helper app — `loupe-preview` (Python, GTK4 + libadwaita)

- **Entry point**: an `Adw.Application`; main window is an `Adw.ApplicationWindow`
  with an `Adw.HeaderBar`. Take the PNG path from `argv`.
- **Preview**: load the PNG into a `Gdk.Texture` / `GdkPixbuf.Pixbuf`; show in a
  `GtkPicture` inside a `GtkScrolledWindow`. A zoom control (slider or +/- in the
  header) scales the *display* only — the underlying pixels are the native
  capture, so zooming in shows real detail until you exceed 1:1, then nearest-
  neighbour scaling shows honest blocky pixels.
- **Pixel grid overlay**: a `GtkDrawingArea` or a `GtkOverlay` on top of the
  picture that draws 1px gridlines **only when display scale ≥ a threshold**
  (e.g. ≥ 8×, where individual source pixels are large enough to host a grid).
  Use nearest-neighbour scaling for the image at that point so pixels and grid
  align. Toggle in the header.
- **Ruler overlay (x/y axes)**: thin strips along the top edge (x) and left edge
  (y), drawn with Cairo in a `GtkDrawingArea` (or two), like the rulers in GIMP or
  Inkscape. Origin at the top-left corner of the image. Ticks count **source
  pixels**, so they stay accurate at any display zoom — as the preview zooms in,
  the tick spacing widens to match, and at high zoom the ticks line up with the
  pixel-grid overlay. Auto-choose a tick interval (1 / 5 / 10 / 50 / 100 source
  px) based on display scale so labels never crowd. The rulers share one
  coordinate source with the grid and the measure tool below, so all three always
  agree. Toggle in the header.
- **Measure mode** (small, high-value add): a toggle that lets the user
  click-and-drag a box over the preview and reports its **width × height** (and
  optionally start/end coordinates) in a label or `Adw.Toast`. This answers "how
  big is this component, at a glance" more directly than reading ticks off two
  edges. Reuse the same source-pixel coordinate space as the rulers.
- **Pixel-unit choice (device vs. logical/CSS)**: rulers and the measure readout
  can count either *device pixels* (the literal captured pixels — exact, but on a
  fractional-scale monitor they will not match the numbers in a stylesheet) or
  *logical/CSS pixels* (device pixels ÷ the monitor scale factor — matches what
  you would write in CSS). Offer both with a header toggle. Since you are
  measuring web components, default to **logical/CSS pixels**. This requires the
  source scale factor in the handoff (see §4.9), so the helper can do the
  division; without it, fall back to device pixels and label them as such.
- **Save as PNG**: `Gtk.FileDialog` (the modern async chooser; `FileChooserNative`
  is deprecated in GTK4.10+), default filename `loupe-YYYY-MM-DD-HHMMSS.png`
  (ISO 8601, 24-hour), write with `GdkPixbuf.savev` or
  `texture.save_to_png_bytes`. You already have the native pixels, so this is a
  copy, not a re-render.
- **Copy to clipboard**: `self.get_clipboard().set(texture)` via
  `Gdk.Display.get_clipboard()`. On Wayland this works because the helper is a
  normal client and you are the active window doing a user-initiated copy.
- **libadwaita niceties**: `Adw.ToastOverlay` for "Saved" / "Copied"
  confirmations; `Adw.AboutDialog` if you want one. Keep it a single window.

---

## 6. Wayland correctness checklist

- **Capture lives in the compositor.** The extension captures via `Shell.Screenshot`
  in-process; the GTK4 client never tries to grab the screen. This is the single
  most important Wayland rule here.
- **No X11 assumptions.** No `Gdk.Screen` pixel grabbing, no `xdotool`/`scrot`/
  `import`, no root-window reads, no `XGetImage`. None of these work on Wayland and
  all are explicitly out of scope.
- **Input grab via `pushModal`.** Do not poke at raw devices; the modal grab is the
  Wayland-correct way to own ESC and the drag.
- **Coordinates and HiDPI.** Logical vs. physical pixels differ under fractional
  scaling. Decide your coordinate space per call site and convert deliberately;
  this is the most likely source of "off by a scale factor" bugs.
- **Multi-monitor.** Constrain a session to one monitor initially; mixed scale
  factors across monitors are a known footgun — defer cross-monitor selection.

---

## 7. Performance and recursion avoidance

- **Never screenshot zoomed output.** Capture is always the native source region
  (§1). This removes the only real recursion vector.
- **Clone, don't redraw.** A `Clutter.Clone` with a transform is GPU-cheap; do not
  rebuild actors per frame. Mousewheel zoom just mutates `scale` on the existing
  clone.
- **Exclude self from the clone source.** If the cloned subtree contains your
  loupe/overlay, you get visual feedback and a redraw storm. Clone a source actor
  that does not include your overlay.
- **One modal, always released.** Leaking a `pushModal` grab locks the session.
  Every exit path (commit, cancel, error) must `popModal`.
- **Tear down on capture.** Once the PNG is written and the helper launched, fully
  destroy overlay + loupe actors so there is zero residual compositor cost.

---

## 8. Install, dev workflow, debugging

### 8.1 Install (development)
- Extension: copy/symlink the source into
  `~/.local/share/gnome-shell/extensions/<uuid>/`. Compile the schema with
  `glib-compile-schemas schemas/` inside the extension dir.
- Enable with `gnome-extensions enable <uuid>`.
- Helper: install `loupe-preview` somewhere on `PATH` (or hardcode an absolute
  path during development and make it configurable later). Ship a `.desktop` file
  if you want it to be a first-class app; for the handoff it only needs to be
  executable and findable by the extension's `Gio.Subprocess` call.
- On Wayland you **cannot** reload the Shell with Alt+F2 `r` (X11-only). Use a
  **nested session** for iteration: `dbus-run-session -- gnome-shell --nested
  --wayland` (or a Wayland-nested compositor target), so you can restart the Shell
  freely without logging out. Otherwise: log out and back in.

### 8.2 Packaging for distribution
- `gnome-extensions pack` produces the zip EGO expects. If you submit to
  extensions.gnome.org, review will flag: incomplete `disable()` teardown, writing
  outside your own settings, and any use of unstable internals — `Main.magnifier`
  internals (Option A) are exactly the kind of thing reviewers question, another
  reason to prefer Option B.

### 8.3 Debugging
- **Shell logs**: `journalctl -f -o cat /usr/bin/gnome-shell` (or
  `journalctl --user -f` for user-bus pieces). `log()` / `console.log()` in the
  extension lands here.
- **Looking Glass**: Alt+F2 → `lg`. Use it to poke live objects:
  inspect `Main.magnifier`, list your actors, check whether your modal grab is
  active, evaluate `Main.layoutManager.uiGroup` children, and confirm teardown
  actually removed everything. The "Extensions" tab shows load errors with
  stack traces.
- **Helper app**: it is a normal process — run it straight from a terminal with a
  test PNG path to iterate on the UI without involving the Shell at all. This
  decoupling is a real productivity win and is the main payoff of the two-process
  split.
- **GExtension errors on enable** show in `journalctl` and in Looking Glass's
  Extensions tab; a syntax/import error usually means the ESM/46 migration bit
  you (see §9).

---

## 9. GNOME version compatibility (46–50)

- **GNOME 45** was the hard ESM break: extensions switched to `import` / default-
  exported `Extension` class, `init()` removed in favour of the class lifecycle.
  Your floor is 46, so you are past this, but any old snippet you copy from the
  web predating 45 will not run as-is.
- **GNOME 46** introduced further breaking changes (see gjs.guide's
  "upgrading/gnome-shell-46" notes) — several call sites and patterns changed.
  Build against 46 first and treat it as the strictest target.
- **GNOME 48 / 49 / 50**: 48 reached end-of-life with 48.10 on 2026-03-24; 49 is in
  maintenance; **50 is current stable**. Test on 50 and 48 as your span endpoints;
  if both pass, 47/49 almost certainly do.
- **`Shell.Screenshot` drift**: the screenshot internals moved around between
  42 and now. Confirm the exact capture call against the source of your lowest
  target (read `js/ui/screenshot.js` for that tag) rather than trusting any
  single online example.
- **`Main.magnifier` is unstable surface**: it is not a documented extension API.
  If you use Option A at all, pin the behaviour per version and re-test on each
  Shell bump; expect it to be the first thing that breaks.

---

## 10. Open decisions before building

1. **~~Option A vs. B for the live loupe.~~ Decided: Option B** (extension-owned
   `Clutter.Clone` + scale). Settled.
2. **Loupe placement.** Does the zoomed view appear *over* the selection (lens) or
   in a fixed corner/panel? Lens-over-selection is more loupe-like; fixed panel is
   easier to keep out of the capture.
3. **Multi-monitor scope for v1.** Recommend: single monitor (the one the drag
   starts on). Revisit later.
4. **Capture timing.** Capture the instant the user clicks to freeze, or give a
   brief "hold to compose, release to capture" gesture? Affects how the overlay is
   hidden before the screenshot frame.
5. **Helper discovery.** Hardcoded path for dev vs. `.desktop`/`PATH` for release —
   decide the release story early so the `Gio.Subprocess` argv is stable.
6. **Default ruler/measure unit.** Device pixels vs. logical/CSS pixels (§5). Both
   are offered via a toggle; recommendation is to **default to logical/CSS pixels**
   since the use case is measuring web components. Confirm this matches how you
   read sizes day to day.

---

## 11. Suggested build order (milestones)

1. **Skeleton extension** — enable/disable cleanly, panel button, keybinding that
   `console.log`s + notifies. Verify teardown in Looking Glass.
   ✅ **done (2026-06-15)** — `extension/`.
2. **Selection overlay**: modal grab via `pushModal`, dim + selection rectangle,
   crosshair, ESC to cancel, commit on release. No zoom.
   ✅ **done (2026-06-16)** — `extension/selection.js` (`SelectionOverlay`).
3. **Native capture**: on commit, `Shell.Screenshot` the selected region (cursor
   compositing **off**) to a temp PNG in `$XDG_RUNTIME_DIR`; open it with the
   system image viewer to confirm pixels and HiDPI geometry. Wrap the whole
   select→capture session in one `try/finally` teardown (Decisions Log #5).
4. **Helper app**: standalone GTK4/libadwaita window that takes a PNG path, shows
   it, zooms (display only), saves (`Gio.File.copy`), copies (in-memory texture).
   Built and iterated entirely outside the Shell.
   ✅ **done (2026-06-16)** — `helper/loupe-preview`.
5. **Wire handoff**: extension launches the helper with the temp path, **plus the
   source scale factor and logical region size** on argv.
   ✅ **done (2026-06-16)** — `extension.js` `_launchHelper()`/`_resolveHelper()`.
6. **Pixel grid** in the helper at high display zoom.
   ✅ **done (2026-06-16)** — Cairo DrawingArea with FILTER_NEAREST ≥ 8×, grid toggle.
7. **Rulers + measure mode** in the helper: x/y rulers in source-pixel ticks, a
   device-vs-logical-pixel toggle (default logical/CSS), and the click-drag
   width × height measure readout. All three share one coordinate source with the
   grid.
   ✅ **done (2026-06-16)** — rulers as separate widgets in Gtk.Grid, measure via
   GestureDrag, view options in a popover. ZOOM_STEP 5%.
8. **Compatibility pass**: test on GNOME 48 and 50; pin the `Shell.Screenshot`
   signature against the 46 source; fix the 46-strictest issues; finalise
   `metadata.json` `shell-version`.
9. **Polish**: settings (grid threshold, default pixel unit, keybinding), toasts,
   packaging.

*Cut: the live loupe (former milestone 6). See Decisions Log #1.*

---

## 12. One-paragraph summary

Build a minimal GJS (ESM) extension for GNOME 46–50 that, on a keybinding or panel
click, opens a modal selection overlay; renders a live loupe by cloning and
GPU-scaling the live stage region (not by driving the now-D-Bus-less,
side-effect-heavy a11y magnifier); and on freeze captures the **native-resolution**
source region via the in-process `Shell.Screenshot` to a temp PNG in
`$XDG_RUNTIME_DIR`. It then launches a separate Python GTK4/libadwaita
`loupe-preview` app with that path on argv, which handles display zoom, an honest
pixel-grid overlay, save-as-PNG, and copy-to-clipboard. Keeping zoom (live,
compositor) and capture (native, screenshot) as separate jobs is what makes the
result a true desktop zoom *and* a crisp file, with no compositor recursion and no
disturbance to the user's accessibility settings.
