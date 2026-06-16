// Loupie — GNOME Shell extension (ESM, GNOME 46+)
//
// A panel button and a keybinding both call _activate(), which opens the modal
// selection overlay (milestone 2). On commit the overlay hands back a region;
// for now we only log/notify it — native capture of that region and the handoff
// to the helper app land in milestone 3.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {SelectionOverlay} from './selection.js';
import {captureRegion} from './capture.js';

const TOGGLE_KEY = 'toggle-loupie';

// A single-action panel indicator. We pass dontCreateMenu=true and override
// vfunc_event so a primary click runs our action instead of toggling a menu.
const LoupieIndicator = GObject.registerClass(
class LoupieIndicator extends PanelMenu.Button {
    _init(onActivate, gicon) {
        super._init(0.0, 'Loupie', true);
        this._onActivate = onActivate;

        // The icon name ends in "-symbolic", so St recolours it to the panel
        // foreground (works on light and dark themes) despite the flat fills.
        this.add_child(new St.Icon({
            gicon,
            style_class: 'system-status-icon',
        }));
    }

    vfunc_event(event) {
        const type = event.type();
        if (type === Clutter.EventType.BUTTON_PRESS ||
            type === Clutter.EventType.TOUCH_BEGIN) {
            this._onActivate();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
});

export default class LoupieExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        const gicon = Gio.icon_new_for_string(
            `${this.path}/icons/loupie-symbolic.svg`);
        this._indicator = new LoupieIndicator(() => this._activate(), gicon);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        Main.wm.addKeybinding(
            TOGGLE_KEY,
            this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._activate());
    }

    disable() {
        // Remove the keybinding before dropping the settings it references.
        Main.wm.removeKeybinding(TOGGLE_KEY);

        // Force-close any in-progress selection so disable never leaves the seat
        // grabbed. close() is idempotent and fires no callback.
        this._overlay?.close();
        this._overlay = null;

        this._indicator?.destroy();
        this._indicator = null;

        this._settings = null;
    }

    _activate() {
        if (this._overlay)
            return; // a selection is already in progress

        this._overlay = new SelectionOverlay(
            (region) => this._onRegionSelected(region),
            () => this._onSelectionCancelled());

        if (!this._overlay.open())
            this._overlay = null; // seat was held; overlay already tore itself down
    }

    _onRegionSelected(region) {
        // The overlay has already torn itself down (actors destroyed, grab
        // popped) before calling back, so its dim layer is out of the scene
        // graph and won't appear in the capture frame (plan §4.7).
        this._overlay = null;
        captureRegion(region)
            .then(({path, area}) => {
                console.log(`[loupie] captured ${area.width}×${area.height} ` +
                    `to ${path}`);
                this._openCapture(path);
            })
            .catch((e) => {
                logError(e, '[loupie] capture failed');
                Main.notifyError('Loupie', `Capture failed: ${e.message}`);
            });
    }

    _openCapture(path) {
        // M3 verification: open the PNG in the system image viewer to eyeball
        // pixels and HiDPI geometry. The GTK4 helper handoff replaces this in M5.
        try {
            const uri = Gio.File.new_for_path(path).get_uri();
            const ctx = global.create_app_launch_context(0, -1);
            Gio.AppInfo.launch_default_for_uri(uri, ctx);
        } catch (e) {
            logError(e, '[loupie] failed to open capture');
        }
    }

    _onSelectionCancelled() {
        this._overlay = null;
        console.log('[loupie] selection cancelled');
    }
}
