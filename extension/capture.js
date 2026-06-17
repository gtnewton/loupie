// Loupie — native-resolution region capture (milestone 3).
//
// Captures a stage-coordinate region to a PNG in $XDG_RUNTIME_DIR via
// Shell.Screenshot. The GNOME 46 signature, pinned against the installed
// Shell-14 typelib, is:
//
//   screenshot_area(x, y, width, height, stream, callback) -> void
//   screenshot_area_finish(result) -> [ok: bool, area: Meta.Rectangle]
//
// Two things the signature settles:
//   * It writes PNG bytes to a Gio.OutputStream, not to a path — so we open a
//     file stream ourselves and close it when finish resolves.
//   * There is NO include_cursor argument (unlike screenshot()/
//     screenshot_window()). Area capture never composites the pointer, which is
//     exactly the "cursor compositing off" the plan calls for (Decisions Log #3).
//
// Coordinates are passed in stage/logical space (what SelectionOverlay produces
// and what the Shell's own screenshot service uses). On a fractional-scale
// monitor the written PNG is at device resolution while the returned rectangle
// is logical; only validated at scale 1 so far.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

// Capture {x, y, width, height} (stage coords) to a temp PNG. Resolves with
// {path, area} where area is the Meta.Rectangle the Shell actually captured.
// Rejects on a failed grab or stream error; the caller surfaces it. The stream
// is always closed (finally), so a failure can't leak the file handle.
export async function captureRegion({x, y, width, height}) {
    const path = GLib.build_filenamev([
        GLib.get_user_runtime_dir(),
        `loupie-${timestamp()}.png`,
    ]);
    const file = Gio.File.new_for_path(path);
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);

    const shooter = new Shell.Screenshot();
    try {
        const area = await new Promise((resolve, reject) => {
            shooter.screenshot_area(
                Math.round(x), Math.round(y),
                Math.round(width), Math.round(height),
                stream,
                (obj, res) => {
                    try {
                        const [ok, rect] = shooter.screenshot_area_finish(res);
                        if (!ok)
                            throw new Error('screenshot_area reported failure');
                        resolve(rect);
                    } catch (e) {
                        reject(e);
                    }
                });
        });
        return {path, area};
    } catch (e) {
        // Don't leave a partial/empty PNG behind on a failed grab.
        try {
            file.delete(null);
        } catch {
            // Best effort — the runtime dir is cleared on logout anyway.
        }
        throw e;
    } finally {
        stream.close(null);
    }
}

// Filesystem-safe ISO 8601-ish local timestamp: YYYY-MM-DD-HHMMSS (24-hour).
function timestamp() {
    return GLib.DateTime.new_now_local().format('%Y-%m-%d-%H%M%S');
}
