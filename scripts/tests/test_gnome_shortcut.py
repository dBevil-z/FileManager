"""Exercise GNOME keybindings without accessing the desktop's settings backend."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock

try:
    from gi.repository import Gio
except ImportError:
    raise unittest.SkipTest("requires the desktop's python3-gi")


class GnomeShortcutTests(unittest.TestCase):
    def setUp(self):
        script = Path(__file__).resolve().parents[1] / "desktop-integration.py"
        spec = importlib.util.spec_from_file_location("desktop", script)
        mod = self.desktop = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "test.gschema.xml").write_text(f"""<schemalist>
              <schema id="{mod.MEDIA_KEYS}" path="/media/">
                <key name="home" type="as"><default>['XF86Explorer']</default></key>
                <key name="custom-keybindings" type="as"><default>['/custom/']</default></key>
              </schema>
              <schema id="{mod.MEDIA_KEYS}.custom-keybinding">
                <key name="binding" type="s"><default>''</default></key>
              </schema>
              <schema id="org.gnome.desktop.wm.keybindings" path="/wm/">
                <key name="close" type="as"><default>[]</default></key>
              </schema>
            </schemalist>""")
            subprocess.run(["glib-compile-schemas", "--strict", folder], check=True)
            source = Gio.SettingsSchemaSource.new_from_directory(folder, None, False)
        backend = Gio.memory_settings_backend_new()
        mod.Gio = Mock()
        mod.Gio.SettingsSchemaSource.get_default.return_value = source
        mod.Gio.Settings.new_full.side_effect = lambda schema, _, path: Gio.Settings.new_full(schema, backend, path)
        self.media = Gio.Settings.new_full(source.lookup(mod.MEDIA_KEYS, True), backend, None)
        self.custom = Gio.Settings.new_full(source.lookup(mod.MEDIA_KEYS + ".custom-keybinding", True), backend, "/custom/")
        self.wm = Gio.Settings.new_full(source.lookup("org.gnome.desktop.wm.keybindings", True), backend, None)

    def test_default_round_trip_and_existing_home_binding(self):
        m = self.desktop
        snapshot = json.loads(json.dumps(m.gnome_shortcut_snapshot()))
        m.apply_gnome_shortcut(snapshot, True)
        self.assertEqual(self.media.get_strv("home"), ["XF86Explorer", "<Super>e"])
        self.assertEqual(m.gnome_shortcut_status(), (True, False))
        self.assertIsNone(m.gnome_shortcut_snapshot())
        m.apply_gnome_shortcut(snapshot, False)
        self.assertIsNone(self.media.get_user_value("home"))

    def test_preserves_other_shortcuts_and_later_edits(self):
        m = self.desktop
        self.media.set_strv("home", ["<Alt>f"])
        snapshot = m.gnome_shortcut_snapshot()
        m.apply_gnome_shortcut(snapshot, True)
        self.assertEqual(self.media.get_strv("home"), ["<Alt>f", "<Super>e"])
        self.media.set_strv("home", ["<Alt>f", "<Super>e", "<Ctrl>g"])
        m.apply_gnome_shortcut(snapshot, False)
        self.assertEqual(self.media.get_strv("home"), ["<Alt>f", "<Ctrl>g"])

    def test_explicitly_disabled_home_and_subsequent_reassignment(self):
        m = self.desktop
        self.media.set_strv("home", [])
        snapshot = m.gnome_shortcut_snapshot()
        m.apply_gnome_shortcut(snapshot, True)
        m.apply_gnome_shortcut(snapshot, False)
        self.assertEqual(self.media.get_user_value("home").unpack(), [])
        m.apply_gnome_shortcut(snapshot, True)
        self.media.set_strv("home", ["<Alt>h"])
        self.custom.set_string("binding", "<Super>e")
        m.apply_gnome_shortcut(snapshot, False)
        self.assertEqual(self.media.get_strv("home"), ["<Alt>h"])
        self.assertEqual(self.custom.get_string("binding"), "<Super>e")

    def test_conflicts_before_and_during_enable(self):
        m = self.desktop
        snapshot = m.gnome_shortcut_snapshot()
        self.custom.set_string("binding", "<Super>E")
        self.assertEqual(m.gnome_shortcut_status(), (False, True))
        self.assertIsNone(m.gnome_shortcut_snapshot())
        m.apply_gnome_shortcut(snapshot, True)
        self.assertIsNone(self.media.get_user_value("home"))
        self.custom.set_string("binding", "<Super><Shift>e")
        self.assertIsNotNone(m.gnome_shortcut_snapshot())
        self.wm.set_strv("close", ["<Mod4>e"])
        self.assertEqual(m.gnome_shortcut_status(), (False, True))
        self.assertIsNone(m.gnome_shortcut_snapshot())

    def test_missing_schema_does_not_block_other_integration(self):
        m = self.desktop
        m.Gio.SettingsSchemaSource.get_default.return_value = None
        self.assertEqual(m.gnome_shortcut_status(), (False, False))
        self.assertIsNone(m.gnome_shortcut_snapshot())
        m.apply_gnome_shortcut(None, False)
