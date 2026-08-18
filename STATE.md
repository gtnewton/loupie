---
name: loupie
purpose: GNOME Shell extension that captures a screen region at native device resolution and inspects it in a companion GTK4 preview app.
status: active
priority: 2
vcs: git
next: Re-run the packed build on GNOME Shell 46 to confirm the 46/50 cursor-and-grab port (1661ad3, baac7e9) didn't regress the untested 46 path.
blocked_on: null
horizon: null
updated: 2026-08-17
---

## 2026-08-17

M1–M9 are done and pushed to `main` (github.com/gtnewton/loupie, only branch on origin). M8 (multi-version compat) is essentially complete: `selection.js` was ported to branch on capability (`Meta.Cursor` vs `Clutter.CursorType`) rather than version number, and the packed build has been verified end to end on GNOME Shell 50.1 (`c0ba206`, 2026-08-06). `capture.js` needed no change — the Shell-14 `screenshot_area` signature is stable through mutter 18.

Two things remain open from M8: the 46 path hasn't been re-run since the port (behaviourally low-risk — only change there is popModal-before-cursor-restore ordering — but unverified), and Shell 47–49 are untested (same capability checks, so expected to work, but not confirmed).

Working tree has one untracked file, `loupie.svg` — a hand-drawn magnifying-glass icon at repo root, not yet wired into the extension. Worth noting: a prior commit (`afd4cf1`) deliberately deleted custom SVG icon assets in favour of the Adwaita `zoom-fit-best-symbolic` icon, so this may be a reconsideration in progress rather than settled direction — check with Greg before assuming it should replace the symbolic icon.

Other known follow-ups, none blocking: `Gtk.AppChooserDialog` (used for **Open in…**) is deprecated in GTK 4.10 and will need replacing before GTK 5; stale local-only branches (`m3-native-capture` … `m7-rulers-measure`, `master`) are safe to delete but still sitting in the local checkout; fractional-scale capture is implemented but only validated at scale 1.
