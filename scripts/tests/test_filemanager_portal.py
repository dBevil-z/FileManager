"""Run the bus case with dbus-run-session -- /usr/bin/python3 scripts/tests/test_filemanager_portal.py."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

try:
    from gi.repository import Gio, GLib
except ImportError:
    raise unittest.SkipTest("requires the desktop's python3-gi")

SCRIPT = Path(__file__).resolve().parents[1] / "filemanager-portal.py"
portal = runpy.run_path(str(SCRIPT))
prepare = portal["picker_request"]
selection = portal["selection"]


class PickerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.file = self.folder / "上传 #100%.txt"
        self.file.touch()

    def test_filters_and_paths_round_trip(self):
        current = ("Documents", [(1, "text/plain")])
        opts = dict(current_folder=os.fsencode(self.folder) + b"\0",
                    filters=[("All", [(0, "*")]), current], current_filter=current)
        request = prepare("OpenFile", "example", "Open", opts)
        self.assertEqual(request["initial"], str(self.folder))
        self.assertEqual(request["filter"], 1)
        results = selection(request, {"paths": [str(self.file)]}, opts)
        self.assertEqual(results["uris"].unpack(), [self.file.as_uri()])
        self.assertEqual(results["current_filter"].unpack(), current)
        self.assertNotIn("writable", results)
        with self.assertRaises(ValueError):
            selection(request, {"paths": [str(self.file)], "filter": -1}, opts)

    def test_mime_wildcards_include_shared_mime_globs_but_return_original_filter(self):
        filters = [("Documents", [(1, "application/*")]), ("Text", [(1, "text/*")])]
        opts = dict(filters=filters, current_filter=filters[1])
        request = prepare("OpenFile", "", "", opts)
        self.assertIn((0, "*.pdf"), request["filters"][0]["patterns"])
        self.assertIn((0, "*.csv"), request["filters"][1]["patterns"])
        self.assertNotIn((0, "*.pdf"), request["filters"][1]["patterns"])
        result = selection(request, {"paths": [str(self.file)]}, opts)
        self.assertEqual(result["current_filter"].unpack(), filters[1])

    def test_rejects_invalid_selections(self):
        request = prepare("OpenFile", "", "", {})
        for paths in [[], ["https://invalid"], [str(self.folder)], ["./file"],
                      ["/tmp/../etc/passwd"], [str(self.file)] * 2, [str(self.folder / "missing")]]:
            with self.subTest(paths=paths), self.assertRaises(ValueError):
                selection(request, {"paths": paths}, {})
        request = prepare("OpenFile", "", "", {"directory": True, "multiple": True})
        parents = [self.folder, self.folder.parent]
        selected = selection(request, {"paths": list(map(str, parents))}, {})
        self.assertEqual(selected["uris"].unpack(), [p.as_uri() for p in parents])

    def test_native_fallback_for_specialized_or_costly_requests(self):
        self.assertIsNone(prepare("SaveFiles", "", "", {}))
        self.assertIsNone(prepare("OpenFile", "", "", {"choices": [("check", "Check", [], "true")]}))
        for patterns in [[(0, "*.txt")] * 513, [(0, "?" * 513)]]:
            self.assertIsNone(prepare("OpenFile", "", "", {"filters": [("Text", patterns)]}))

    def test_delegate_uses_the_selected_desktop_and_only_retries_missing_gnome_support(self):
        req = Mock(registration=1)
        for desktop, method, expected in [("KDE", "OpenFile", "kde"), ("KDE", "SaveFiles", "gtk"),
                                          ("GNOME", "SaveFile", "gnome"), ("GNOME", "SaveFiles", "gnome")]:
            with patch.dict(os.environ, FILEMANAGER_PORTAL_DESKTOP=desktop):
                req.method = method
                portal["Request"].delegate(req)
                self.assertEqual(req.bus.call.call_args.args[0], portal["BACKEND"] + expected)
        req.bus.call_finish.side_effect = Gio.DBusError.new_for_dbus_error(
            "org.freedesktop.DBus.Error.AccessDenied", "Forbidden")
        portal["Request"].delegated(req, req.bus, None)
        req.delegate.assert_not_called()
        req.finish.assert_called_once_with(portal["reply"](2))
        req.bus.call_finish.side_effect = Gio.DBusError.new_for_dbus_error(
            "org.freedesktop.DBus.Error.UnknownMethod", "No SaveFiles")
        portal["Request"].delegated(req, req.bus, None)
        req.delegate.assert_called_once_with("gtk")

    def test_save_never_creates_files_or_accepts_symlinks(self):
        opts = {"current_file": os.fsencode(self.file) + b"\0", "current_name": "other.txt"}
        request = prepare("SaveFile", "", "", opts)
        self.assertEqual(request["initial"], str(self.folder))
        self.assertEqual(request["name"], "other.txt")
        target = self.folder / "other.txt"
        selection(request, {"paths": [str(target)]}, opts)
        self.assertFalse(target.exists())
        with self.assertRaises(ValueError):
            selection(request, {"paths": [str(self.file)]}, opts)
        selection(request, {"paths": [str(self.file)], "overwrite": True}, opts)
        target.symlink_to(self.file)
        with self.assertRaises(ValueError):
            selection(request, {"paths": [str(target)], "overwrite": True}, opts)
        with self.assertRaises(ValueError):
            selection(request, {"paths": [str(self.folder)]}, opts)

    @unittest.skipUnless(__name__ == "__main__" and
                         os.getenv("DBUS_SESSION_BUS_ADDRESS", "").startswith("unix:path=/tmp/"),
                         "run directly inside dbus-run-session")
    def test_private_bus(self):
        bus = Gio.bus_get_sync(Gio.BusType.SESSION)
        backend = portal["BACKEND"] + "filemanager"
        handle = portal["ROOT"] + "/request/1_0/open"
        chooser = (backend, portal["ROOT"], portal["CHOOSER"], "OpenFile")
        params = GLib.Variant("(osssa{sv})", (handle, "org.example", "", "Open", {}))

        def dbus(method, args):
            return bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus",
                                 "org.freedesktop.DBus", method, args, None, 0, 3000).unpack()[0]

        def own(name):
            self.assertEqual(dbus("RequestName", GLib.Variant("(su)", (name, 4))), 1)

        service = subprocess.Popen(["/usr/bin/python3", str(SCRIPT)])
        self.addCleanup(service.wait, 3)
        self.addCleanup(service.terminate)
        for _ in range(100):
            if dbus("NameHasOwner", GLib.Variant("(s)", (backend,))):
                break
            time.sleep(.03)
        with self.assertRaisesRegex(GLib.Error, "AccessDenied"):
            bus.call_sync(*chooser, params, None, 0, 3000)
        own(portal["DESKTOP"])
        gnome = os.getenv("FILEMANAGER_PORTAL_DESKTOP") == "GNOME"
        own(portal["BACKEND"] + ("gnome" if gnome else "kde"))
        own(portal["BACKEND"] + "gtk")
        own(portal["RUNNER"][0])
        mock = Gio.DBusNodeInfo.new_for_xml("""
        <node><interface name="io.filemanager.Actions">
          <method name="Choose"><arg type="s"/><arg type="s"/><arg type="s" direction="out"/></method>
          <method name="CancelChooser"><arg type="s"/></method>
        </interface></node>""")
        calls = []

        def invoke(bus, sender, path, interface, method, args, result):
            calls.append(method)
            if method == "OpenFile":
                result.return_value(portal["reply"](1))
            elif method == "SaveFiles":
                provider = result.get_message().get_destination().split(".")[-1]
                calls.append(provider)
                if provider == "gnome":
                    result.return_dbus_error("org.freedesktop.DBus.Error.UnknownMethod", "No SaveFiles")
                else:
                    result.return_value(portal["reply"](1))
            elif method == "CancelChooser":
                result.return_value(None)
            elif action == "unavailable":
                result.return_dbus_error("org.freedesktop.DBus.Error.UnknownMethod", "No chooser")
            elif action == "close":
                bus.call(backend, handle, portal["REQUEST"], "Close", None, None, 0, 1000, None)
            else:
                answer = json.dumps(dict(action=action, paths=[str(self.file)]))
                result.return_value(GLib.Variant("(s)", (answer,)))

        bus.register_object(portal["ROOT"], portal["INFO"].interfaces[0], invoke)
        bus.register_object(portal["RUNNER"][1], mock.interfaces[0], invoke)
        loop = GLib.MainLoop()
        replies = []

        def finished(bus, result):
            try:
                replies.append(bus.call_finish(result).unpack())
            finally:
                loop.quit()

        for action, status, expected in [("unavailable", 1, ["Choose", "OpenFile"]), ("accept", 0, ["Choose"]),
                                         ("kde", 1, ["Choose", "OpenFile"]), ("cancel", 1, ["Choose"]),
                                         ("close", 1, ["Choose", "CancelChooser"])]:
            calls.clear()
            bus.call(*chooser, params, portal["REPLY"], 0, 3000, None, finished)
            loop.run()
            self.assertEqual(calls, expected)
            self.assertEqual(replies.pop(), (status, {} if status else {"uris": [self.file.as_uri()]}))

        calls.clear()
        bus.call(*chooser[:3], "SaveFiles", params, portal["REPLY"], 0, 3000, None, finished)
        loop.run()
        self.assertEqual(calls, (["SaveFiles", "gnome"] if gnome else []) + ["SaveFiles", "gtk"])
        self.assertEqual(replies.pop(), (1, {}))


if __name__ == "__main__":
    unittest.main()
