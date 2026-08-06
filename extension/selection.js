// Loupie — modal region-selection overlay (milestone 2).
//
// Covers one monitor with a dim layer, grabs input via Main.pushModal, and lets
// the user drag out a rectangle. ESC or a zero-area release cancels; a real drag
// commits the region. No capture here — that lands in milestone 3.
//
// The one rule that matters (plan Decisions Log #5): every exit path runs
// close(), which pops the modal grab, restores the cursor, and destroys the
// actor. close() is idempotent and pops the grab *before* anything that can
// throw, so an error in a callback can't leave the seat grabbed and the
// session locked.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// A drag shorter than this many pixels on either axis is treated as a misfire
// (e.g. a stray click), and cancels instead of committing.
const MIN_SELECTION = 8;

// Shell 46 and Shell 50 disagree about cursors, with no overlap: 46 has
// Meta.Cursor and sets it globally via global.display.set_cursor(); mutter 50
// dropped Meta.Cursor entirely, moved the enum to Clutter.CursorType, and made
// the cursor a per-actor property (Clutter.Actor.set_cursor_type) — see
// gnome-shell's own ui/screenshot.js on each release. Detect the capability
// rather than the version number, so the releases in between (47-49) sort
// themselves out wherever the switch actually landed.
const HAS_ACTOR_CURSOR = Clutter.CursorType !== undefined;

export const SelectionOverlay = GObject.registerClass(
class SelectionOverlay extends St.Widget {
    // onCommit(region) and onCancel() are plain callbacks. region is
    // {x, y, width, height} in stage coordinates plus the source monitor's
    // index and geometry_scale — the pieces milestone 3 needs to drive
    // Shell.Screenshot and to label HiDPI geometry in the helper.
    _init(onCommit, onCancel) {
        super._init({reactive: true});

        this._onCommit = onCommit;
        this._onCancel = onCancel;
        this._grab = null;
        this._dragging = false;
        this._origin = null;   // {x, y} in monitor-local coordinates
        this._closed = false;  // guards against double teardown / double callback

        // v1 constrains a session to the monitor under the pointer at open time
        // (plan open item #3 — cross-monitor selection deferred). All visual
        // geometry below is in this monitor's local coordinate space; the
        // committed region is converted back to stage coordinates.
        this._monitor = this._monitorAtPointer();
        // Cover the full stage so the crosshair cursor applies on all monitors.
        // Selection is still constrained to this._monitor; only the reactive
        // surface and cursor treatment extend to the full stage.
        this.set_position(0, 0);
        this.set_size(global.stage.width, global.stage.height);

        // Four dim panels framing the selection give the "hole" effect (the
        // selected region stays at full brightness) without custom clip drawing.
        // They start covering the whole monitor (empty selection).
        this._dim = [];
        for (let i = 0; i < 4; i++) {
            const panel = new St.Widget({style_class: 'loupie-dim'});
            this._dim.push(panel);
            this.add_child(panel);
        }

        this._border = new St.Widget({
            style_class: 'loupie-selection',
            visible: false,
        });
        this.add_child(this._border);

        Main.layoutManager.uiGroup.add_child(this);
        this._updateVisuals(0, 0, 0, 0);
    }

    // Grab input and show the crosshair. Returns false (already torn down) if the
    // seat is held by another grab, so the caller can drop its reference.
    open() {
        this._grab = Main.pushModal(this, {
            actionMode: Shell.ActionMode.SYSTEM_MODAL,
        });
        if (!this._seatFullyGrabbed()) {
            this.close();
            return false;
        }
        this._setCrosshair();
        global.stage.set_key_focus(this);
        return true;
    }

    // pushModal() returns global.stage.grab(actor) on both 46 and 50 — always a
    // Clutter.Grab, never null — so the handle itself says nothing about whether
    // the seat was actually won, and a truthiness test would be dead code.
    //
    // 46 answers precisely: get_seat_state() reports which devices the grab
    // actually holds, and anything short of ALL is a partial grab. mutter 50
    // removed that method, leaving is_revoked() (present on both releases, so it
    // is the common signal) as the closest thing. The two are not equivalent —
    // "revoked" means the grab is not in effect, which does not catch a grab
    // held over only some devices — so prefer the precise check where it exists.
    //
    // Caveat on the 50 path: it is unverified whether is_revoked() is accurate
    // synchronously, this soon after the grab. If revocation is signalled
    // asynchronously this always returns false and the check never fires, which
    // is no worse than not checking, but is not a proven guard either. Testing
    // it means genuinely contending the seat on 50.
    _seatFullyGrabbed() {
        if (typeof this._grab.get_seat_state === 'function')
            return this._grab.get_seat_state() === Clutter.GrabState.ALL;
        if (typeof this._grab.is_revoked === 'function')
            return !this._grab.is_revoked();
        return true;
    }

    _setCrosshair() {
        if (HAS_ACTOR_CURSOR)
            this.set_cursor_type(Clutter.CursorType.CROSSHAIR);
        else
            global.display.set_cursor(Meta.Cursor.CROSSHAIR);
    }

    // Only 46 needs an explicit restore: on 50 the cursor belongs to this actor,
    // so destroy() drops it and there is no global state to undo.
    _restoreCursor() {
        if (!HAS_ACTOR_CURSOR)
            global.display.set_cursor(Meta.Cursor.DEFAULT);
    }

    _monitorAtPointer() {
        const [x, y] = global.get_pointer();
        for (const m of Main.layoutManager.monitors) {
            if (x >= m.x && x < m.x + m.width &&
                y >= m.y && y < m.y + m.height)
                return m;
        }
        return Main.layoutManager.primaryMonitor;
    }

    // --- input ---------------------------------------------------------------

    vfunc_button_press_event(event) {
        if (event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        const [lx, ly] = this._localCoords(event);
        this._dragging = true;
        this._origin = {x: lx, y: ly};
        this._updateVisuals(lx, ly, 0, 0);
        return Clutter.EVENT_STOP;
    }

    vfunc_motion_event(event) {
        if (!this._dragging)
            return Clutter.EVENT_PROPAGATE;
        const [lx, ly] = this._localCoords(event);
        this._updateVisuals(...this._rect(lx, ly));
        return Clutter.EVENT_STOP;
    }

    vfunc_button_release_event(event) {
        if (!this._dragging || event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        this._dragging = false;
        const [lx, ly] = this._localCoords(event);
        const [x, y, w, h] = this._rect(lx, ly);
        if (w < MIN_SELECTION || h < MIN_SELECTION)
            this._cancel();
        else
            this._commit(x, y, w, h);
        return Clutter.EVENT_STOP;
    }

    vfunc_key_press_event(event) {
        if (event.get_key_symbol() === Clutter.KEY_Escape) {
            this._cancel();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    // --- geometry ------------------------------------------------------------

    _localCoords(event) {
        const [sx, sy] = event.get_coords();
        return [sx - this._monitor.x, sy - this._monitor.y];
    }

    // Normalise origin→current into a positive-extent rect (drag in any
    // direction), in monitor-local coordinates.
    _rect(curX, curY) {
        const o = this._origin;
        return [
            Math.min(o.x, curX),
            Math.min(o.y, curY),
            Math.abs(curX - o.x),
            Math.abs(curY - o.y),
        ];
    }

    // Lay out the four dim panels around the selection and the selection border.
    // x/y/w/h are monitor-local; panels are in stage coordinates so the dim
    // covers all monitors, keeping the hole only over the selected region.
    _updateVisuals(x, y, w, h) {
        const sx = x + this._monitor.x;
        const sy = y + this._monitor.y;
        const W = global.stage.width;
        const H = global.stage.height;
        const clamp = (v) => Math.max(0, v);

        this._dim[0].set_position(0, 0);            // top
        this._dim[0].set_size(W, clamp(sy));
        this._dim[1].set_position(0, sy + h);       // bottom
        this._dim[1].set_size(W, clamp(H - (sy + h)));
        this._dim[2].set_position(0, sy);           // left
        this._dim[2].set_size(clamp(sx), clamp(h));
        this._dim[3].set_position(sx + w, sy);      // right
        this._dim[3].set_size(clamp(W - (sx + w)), clamp(h));

        if (w > 0 && h > 0) {
            this._border.set_position(sx, sy);
            this._border.set_size(w, h);
            this._border.show();
        } else {
            this._border.hide();
        }
    }

    // --- exit paths ----------------------------------------------------------

    _commit(x, y, w, h) {
        if (this._closed)
            return;
        const region = {
            x: x + this._monitor.x,
            y: y + this._monitor.y,
            width: w,
            height: h,
            monitorIndex: this._monitor.index,
            scale: this._monitor.geometry_scale,
        };
        this.close();
        this._onCommit(region);
    }

    _cancel() {
        if (this._closed)
            return;
        this.close();
        this._onCancel();
    }

    // Idempotent teardown: release the grab, restore the cursor, destroy actors.
    // Called on commit, cancel, failed open, and extension disable. Fires no
    // callback itself, so disable() can force-close without re-entering them.
    //
    // Order is load-bearing: popModal() first, cursor restore after. The reverse
    // is what wedged this on 50 — the cursor call threw on the dead Meta.Cursor
    // and took popModal down with it, leaving the seat grabbed. Anything added
    // to this teardown later belongs below the popModal for the same reason.
    close() {
        if (this._closed)
            return;
        this._closed = true;
        try {
            if (this._grab) {
                Main.popModal(this._grab);
                this._grab = null;
                this._restoreCursor();
            }
        } finally {
            this.destroy();
        }
    }
});
