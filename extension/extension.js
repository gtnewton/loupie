// Loupie — GNOME Shell extension (ESM, GNOME 46+)
//
// A panel button and a keybinding both call _activate(), which opens the modal
// selection overlay (milestone 2). On commit the overlay hands back a region;
// for now we only log/notify it — native capture of that region and the handoff
// to the helper app land in milestone 3.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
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

        this._cancelPreviewWatcher();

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
                this._launchHelper(path, region);
            })
            .catch((e) => {
                logError(e, '[loupie] capture failed');
                Main.notifyError('Loupie', `Capture failed: ${e.message}`);
            });
    }

    // Hand the capture to loupe-preview. Argv carries the PNG (device-resolution
    // pixels) and the source scale factor — the latter is load-bearing for the
    // helper's logical/CSS-pixel rulers (M7, plan §4.9). Launched through the
    // shell's app launch context so the window lands on the shell's own display;
    // a bare Gio.Subprocess would inherit the host display and, in a nested dev
    // session, open on the real desktop instead.
    _launchHelper(path, region) {
        try {
            // Settings may be gone if the extension was disabled mid-capture.
            const unit = this._settings?.get_string('default-unit') ?? 'logical';
            // --delete-on-close: this PNG is a throwaway capture in the runtime
            // dir; the helper unlinks it when its window closes so it does not
            // linger for the rest of the session.
            const cmd =
                `${GLib.shell_quote(this._resolveHelper())} ` +
                `${GLib.shell_quote(path)} ` +
                `--scale ${region.scale} ` +
                `--default-unit ${unit} ` +
                `--delete-on-close`;
            const appInfo = Gio.AppInfo.create_from_commandline(
                cmd, 'Loupie Preview', Gio.AppInfoCreateFlags.NONE);
            appInfo.launch([], global.create_app_launch_context(0, -1));
            this._waitForPreviewWindow(region);
        } catch (e) {
            logError(e, '[loupie] failed to launch helper');
            Main.notifyError('Loupie', `Couldn't open the preview: ${e.message}`);
        }
    }

    // Center the preview on the capture monitor by intercepting window-created.
    // GTK4/Wayland apps can't self-position; we do it compositor-side via
    // Meta.Window.move_frame(), which is safe to call before first-frame.
    _waitForPreviewWindow(region) {
        this._cancelPreviewWatcher();

        const monitor = Main.layoutManager.monitors[region.monitorIndex];
        if (!monitor)
            return;

        const winW = 900, winH = 700;
        const tx = monitor.x + Math.max(0, Math.round((monitor.width  - winW) / 2));
        const ty = monitor.y + Math.max(0, Math.round((monitor.height - winH) / 2));

        this._previewWatcherId = global.display.connect(
            'window-created', (_display, window) => {
                if (window.get_gtk_application_id() !==
                        'io.github.gtnewton.LoupePreview')
                    return;
                this._cancelPreviewWatcher();
                window.move_frame(false, tx, ty);
            });

        this._previewWatcherTimeout = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, 5000, () => {
                this._cancelPreviewWatcher();
                return GLib.SOURCE_REMOVE;
            });
    }

    _cancelPreviewWatcher() {
        if (this._previewWatcherId) {
            global.display.disconnect(this._previewWatcherId);
            this._previewWatcherId = null;
        }
        if (this._previewWatcherTimeout) {
            GLib.source_remove(this._previewWatcherTimeout);
            this._previewWatcherTimeout = null;
        }
    }

    // Locate loupe-preview. Three locations in priority order:
    //   1. Dev install: extension dir is a symlink into the repo → helper/loupe-preview
    //   2. Release install: loupe-preview packed alongside extension.js in this.path
    //   3. Last resort: PATH lookup
    _resolveHelper() {
        try {
            const extDir = Gio.File.new_for_path(this.path);
            const info = extDir.query_info(
                'standard::symlink-target',
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            const target = info.get_symlink_target();
            if (target) {
                const helper = Gio.File.new_for_path(target)
                    .get_parent().get_child('helper').get_child('loupe-preview');
                if (helper.query_exists(null))
                    return helper.get_path();
            }
            // Packed release: helper lands in the same directory as extension.js
            const packed = extDir.get_child('loupe-preview');
            if (packed.query_exists(null))
                return packed.get_path();
        } catch {
            // Path resolution failed — fall through.
        }
        return 'loupe-preview';
    }

    _onSelectionCancelled() {
        this._overlay = null;
        console.log('[loupie] selection cancelled');
    }
}
