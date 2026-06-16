// Loupie — modal region-selection overlay (milestone 2).
//
// Covers one monitor with a dim layer, grabs input via Main.pushModal, and lets
// the user drag out a rectangle. ESC or a zero-area release cancels; a real drag
// commits the region. No capture here — that lands in milestone 3.
//
// The one rule that matters (plan Decisions Log #5): every exit path runs
// close(), which pops the modal grab, restores the cursor, and destroys the
// actor. close() is idempotent and never throws past the popModal, so an error
// in a callback can't leave the seat grabbed and the session locked.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// A drag shorter than this many pixels on either axis is treated as a misfire
// (e.g. a stray click), and cancels instead of committing.
const MIN_SELECTION = 8;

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
        this.set_position(this._monitor.x, this._monitor.y);
        this.set_size(this._monitor.width, this._monitor.height);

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
        if (this._grab.get_seat_state() !== Clutter.GrabState.ALL) {
            this.close();
            return false;
        }
        global.display.set_cursor(Meta.Cursor.CROSSHAIR);
        global.stage.set_key_focus(this);
        return true;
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
    // x/y/w/h are monitor-local; sizes are clamped non-negative against rounding.
    _updateVisuals(x, y, w, h) {
        const W = this._monitor.width;
        const H = this._monitor.height;
        const clamp = (v) => Math.max(0, v);

        this._dim[0].set_position(0, 0);            // top
        this._dim[0].set_size(W, clamp(y));
        this._dim[1].set_position(0, y + h);        // bottom
        this._dim[1].set_size(W, clamp(H - (y + h)));
        this._dim[2].set_position(0, y);            // left
        this._dim[2].set_size(clamp(x), clamp(h));
        this._dim[3].set_position(x + w, y);        // right
        this._dim[3].set_size(clamp(W - (x + w)), clamp(h));

        if (w > 0 && h > 0) {
            this._border.set_position(x, y);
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
    close() {
        if (this._closed)
            return;
        this._closed = true;
        try {
            if (this._grab) {
                global.display.set_cursor(Meta.Cursor.DEFAULT);
                Main.popModal(this._grab);
                this._grab = null;
            }
        } finally {
            this.destroy();
        }
    }
});
