// Loupie — extension preferences (GNOME 46+, ESM).
//
// Opened via GNOME Settings → Extensions → Loupie → Settings, or:
//   gnome-extensions prefs loupie@gtnewton.github.io
//
// Settings exposed here:
//   • The keybinding (display-only — edit via GNOME Settings → Keyboard).
//   • Default pixel unit passed to loupe-preview on launch.
//   • Save folder and Open in… app, both written by the helper as the user
//     works; this window is where they can be inspected and reset.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from
    'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// Mirrors Config.save_dir() in the helper: an empty key means Pictures/Loupie.
function defaultSaveDir() {
    const pictures = GLib.get_user_special_dir(
        GLib.UserDirectory.DIRECTORY_PICTURES) ??
        GLib.build_filenamev([GLib.get_home_dir(), 'Pictures']);
    return GLib.build_filenamev([pictures, 'Loupie']);
}

// Paths read better relative to $HOME, and it keeps the username out of a
// screenshot of this window.
function prettyPath(path) {
    const home = GLib.get_home_dir();
    return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}

export default class LoupiePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        // -- Keybinding (display only) ----------------------------------------
        const kbGroup = new Adw.PreferencesGroup({title: 'Keyboard shortcut'});
        page.add(kbGroup);

        const binding = settings.get_strv('toggle-loupie')[0] ?? '';
        const shortcutLabel = new Gtk.ShortcutLabel({
            accelerator: binding,
            disabled_text: 'Unset',
            valign: Gtk.Align.CENTER,
        });

        const kbRow = new Adw.ActionRow({
            title: 'Activate Loupie',
            subtitle: 'Change via GNOME Settings → Keyboard → View and Customise Shortcuts',
        });
        kbRow.add_suffix(shortcutLabel);
        kbGroup.add(kbRow);

        // -- Defaults ---------------------------------------------------------
        const defaultsGroup = new Adw.PreferencesGroup({title: 'Defaults'});
        page.add(defaultsGroup);

        const unitRow = new Adw.SwitchRow({
            title: 'CSS / logical pixels',
            subtitle: 'Rulers and measure readout default to CSS pixels; '
                + 'turn off for raw device pixels',
            active: settings.get_string('default-unit') !== 'device',
        });
        unitRow.connect('notify::active', () => {
            settings.set_string('default-unit',
                unitRow.active ? 'logical' : 'device');
        });
        defaultsGroup.add(unitRow);

        // -- Images -----------------------------------------------------------
        // The save folder is only ever set here — no save action rewrites it,
        // so a one-off Save As… elsewhere cannot repoint where Ctrl+S writes.
        // The app is set by choosing one in the helper; it is surfaced here so
        // that choice is discoverable and, more importantly, undoable.
        const imagesGroup = new Adw.PreferencesGroup({
            title: 'Images',
            description: 'Where captures are saved, and what opens them',
        });
        page.add(imagesGroup);

        const folderRow = new Adw.ActionRow({title: 'Save folder'});
        folderRow.set_subtitle_lines(2);
        const syncFolder = () => {
            const configured = settings.get_string('save-directory');
            folderRow.subtitle = configured
                ? prettyPath(configured)
                : `${prettyPath(defaultSaveDir())} (default)`;
        };
        syncFolder();

        const chooseFolder = new Gtk.Button({
            icon_name: 'folder-open-symbolic',
            tooltip_text: 'Choose folder…',
            valign: Gtk.Align.CENTER,
        });
        chooseFolder.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({title: 'Choose a save folder'});
            const current = settings.get_string('save-directory') || defaultSaveDir();
            if (GLib.file_test(current, GLib.FileTest.IS_DIR))
                dialog.set_initial_folder(Gio.File.new_for_path(current));
            dialog.select_folder(window, null, (obj, res) => {
                let folder;
                try {
                    folder = obj.select_folder_finish(res);
                } catch {
                    return;  // dismissed
                }
                settings.set_string('save-directory', folder.get_path());
            });
        });
        folderRow.add_suffix(chooseFolder);

        const resetFolder = new Gtk.Button({
            icon_name: 'edit-clear-symbolic',
            tooltip_text: 'Reset to the default folder',
            valign: Gtk.Align.CENTER,
        });
        resetFolder.add_css_class('flat');
        resetFolder.connect('clicked', () => settings.reset('save-directory'));
        folderRow.add_suffix(resetFolder);
        imagesGroup.add(folderRow);

        const appRow = new Adw.ActionRow({
            title: 'Open images in',
            subtitle: 'Loupie-only — your system default for PNG files is unchanged',
        });
        const appLabel = new Gtk.Label({valign: Gtk.Align.CENTER});
        appLabel.add_css_class('dim-label');
        const forgetApp = new Gtk.Button({
            icon_name: 'edit-clear-symbolic',
            tooltip_text: 'Forget the chosen app and ask next time',
            valign: Gtk.Align.CENTER,
        });
        forgetApp.add_css_class('flat');
        forgetApp.connect('clicked', () => settings.reset('open-with-app'));

        const syncApp = () => {
            const id = settings.get_string('open-with-app');
            const info = id ? Gio.DesktopAppInfo.new(id) : null;
            appLabel.label = info ? info.get_display_name() : 'Ask each time';
            forgetApp.sensitive = id !== '';
        };
        syncApp();
        appRow.add_suffix(appLabel);
        appRow.add_suffix(forgetApp);
        imagesGroup.add(appRow);

        // The helper writes these while this window may be open; follow along.
        const folderId = settings.connect('changed::save-directory', syncFolder);
        const appId = settings.connect('changed::open-with-app', syncApp);
        window.connect('close-request', () => {
            settings.disconnect(folderId);
            settings.disconnect(appId);
            return false;
        });
    }
}
