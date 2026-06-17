// Loupie — extension preferences (GNOME 46+, ESM).
//
// Opened via GNOME Settings → Extensions → Loupie → Settings, or:
//   gnome-extensions prefs loupie@gtnewton.github.io
//
// Two settings are exposed:
//   • The keybinding (display-only — edit via GNOME Settings → Keyboard).
//   • Default pixel unit passed to loupe-preview on launch.

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from
    'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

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
    }
}
