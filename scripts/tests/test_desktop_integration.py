"""Offline checks for switching the current user's desktop file manager."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

try:
    import gi
except ImportError:
    raise unittest.SkipTest("requires the desktop's python3-gi")


class DesktopIntegrationTests(unittest.TestCase):
    def setUp(self):
        script = Path(__file__).resolve().parents[1] / "desktop-integration.py"
        spec = importlib.util.spec_from_file_location("desktop", script)
        mod = self.desktop = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        mod.ROOT = root / "manager"
        mod.STATE = mod.ROOT / "enabled"
        mod.PORTALS = mod.ROOT / "portals"
        mod.SYSTEM = root / "system"
        (mod.SYSTEM / "portals").mkdir(parents=True)
        (mod.SYSTEM / "portals/kde.portal").touch()
        mod.MIME = root / "mimeapps.list"
        mod.PREFS = root / "kde-portals.conf"
        mod.UNITS = root / "units"
        mod.SERVICES = root / "services"
        mod.GTK = root / "env.sh"
        mod.DROPIN = mod.UNITS / "drop-in.conf"
        mod.reload_services = Mock()
        mod.service = Mock(return_value="")
        mod.executable_match = Mock(return_value=True)
        mod.APP = "io.filemanager.linux.desktop"
        self.shortcuts = {mod.DOLPHIN: [123, mod.META_E], mod.APP: [456]}
        mod.keys = lambda app: self.shortcuts.get(app, [])
        mod.set_keys = self.shortcuts.__setitem__
        mod.call = lambda *_: next(([app] for app, keys in self.shortcuts.items() if mod.META_E in keys), [])
        self.read_status = mod.status
        mod.status = Mock(return_value={"chooser": True, "folder": True})
        mod.MIME.write_text("[Default Applications]\ninode/directory=previous.desktop;\ntext/plain=editor.desktop;\n")
        mod.PREFS.write_text("[preferred]\ndefault=kde\norg.freedesktop.impl.portal.Settings=kde;gtk;\n")

    def test_gnome_round_trip_uses_the_original_desktop_even_after_logout(self):
        m = self.desktop
        (m.SYSTEM / "portals/gnome.portal").touch()
        m.keys = Mock(side_effect=AssertionError("must not call KDE"))
        m.gnome_shortcut_snapshot = Mock(return_value={"original": None})
        m.apply_gnome_shortcut = Mock()
        prefs = m.PREFS.with_name("gnome-portals.conf")
        base = "[preferred]\ndefault=gnome;gtk;\norg.freedesktop.impl.portal.Secret=gnome-keyring;\n"
        prefs.write_text(base)
        old_mime, old_kde = m.MIME.read_bytes(), m.PREFS.read_bytes()
        with patch.dict(os.environ, XDG_CURRENT_DESKTOP="ubuntu:GNOME"):
            m.enable("/example/fm", "example", "GNOME")
            self.assertEqual(m.setting(prefs.read_text(), "preferred", m.CHOOSER), "filemanager;gnome;gtk;")
            self.assertIn("Secret=gnome-keyring;", prefs.read_text())
            self.assertEqual(m.setting(m.MIME.read_text(), "Default Applications", "inode/directory"), m.APP + ";")
            self.assertIn("FILEMANAGER_PORTAL_DESKTOP=GNOME", (m.UNITS / m.UNIT).read_text())
            self.assertFalse(m.GTK.exists())
            m.apply_gnome_shortcut.assert_called_once_with({"original": None}, True)
        with patch.dict(os.environ, XDG_CURRENT_DESKTOP="KDE"):
            m.disable()
        m.apply_gnome_shortcut.assert_called_with({"original": None}, False)
        self.assertEqual(prefs.read_text(), base)
        self.assertEqual(m.MIME.read_bytes(), old_mime)
        self.assertEqual(m.PREFS.read_bytes(), old_kde)
        self.assertFalse(m.STATE.exists())
        self.assertFalse(any(m.PORTALS.iterdir()))

    def test_status_requires_a_matching_desktop_backend_and_launcher(self):
        m = self.desktop
        m.gnome_shortcut_status = Mock(return_value=(True, False))
        with patch.dict(os.environ, XDG_CURRENT_DESKTOP="ubuntu:GNOME"), \
                patch.object(m.subprocess, "run", return_value=Mock(stdout=m.APP)):
            self.assertFalse(self.read_status("/example/fm")["supported"])
            (m.SYSTEM / "portals/gnome.portal").touch()
            status = self.read_status("/example/fm")
            self.assertEqual(status["desktop"], "GNOME")
            self.assertTrue(status["supported"] and status["shortcut"])
            m.executable_match.return_value = False
            self.assertFalse(self.read_status("/example/fm")["supported"])
        with patch.dict(os.environ, XDG_CURRENT_DESKTOP="XFCE"), \
                patch.object(m.subprocess, "run", return_value=Mock(stdout="")):
            self.assertFalse(self.read_status("/example/fm")["supported"])

    def test_round_trip_and_keep_later_edits(self):
        m = self.desktop
        old = m.MIME.read_text()
        prefs = m.PREFS.read_text()
        m.enable("/example/fm", "example")
        self.assertIn("inode/directory=" + m.APP, m.MIME.read_text())
        self.assertIn("Settings=kde;gtk;", m.PREFS.read_text())
        self.assertEqual((m.PORTALS / m.PREFS.name).resolve(), m.PREFS)
        m.MIME.write_text(m.MIME.read_text().replace("editor.desktop", "other.desktop"))
        m.disable()
        self.assertEqual(m.PREFS.read_text(), prefs)
        self.assertIn("text/plain=other.desktop;", m.MIME.read_text())
        self.assertIn("inode/directory=previous.desktop;", m.MIME.read_text())
        self.assertFalse(m.STATE.exists())
        self.assertFalse(m.DROPIN.exists())
        self.assertFalse(list(m.PORTALS.iterdir()))
        m.MIME.write_text(old)
        m.enable("/example/fm", "example")
        m.disable()
        self.assertEqual(m.MIME.read_text(), old)

    def test_removed_system_backend_does_not_block_reactivation(self):
        m = self.desktop
        backend = m.SYSTEM / "portals/old.portal"
        for legacy in (False, True):
            backend.touch()
            m.enable("/example/fm", "old backend")
            if legacy:
                record = json.loads(m.STATE.read_text())
                record.pop("portals", None)
                m.STATE.write_text(json.dumps(record))
            backend.unlink()
            m.disable()
            self.assertFalse(list(m.PORTALS.iterdir()))
            m.enable("/example/fm", "new backend")
            self.assertEqual((m.ROOT / "filemanager-portal.py").read_text(), "new backend")
            m.disable()

    def test_restore_leaves_new_and_retargeted_links_and_changed_preferences(self):
        m = self.desktop
        m.enable("/example/fm", "backend")
        added = m.SYSTEM / "portals/new.portal"
        added.touch()
        (m.PORTALS / added.name).symlink_to(added)
        changed = m.PORTALS / "kde.portal"
        changed.unlink()
        changed.symlink_to(added)
        m.PREFS.write_text("[preferred]\n" + m.CHOOSER + "=gtk;\n")
        m.disable()
        self.assertEqual(changed.readlink(), added)
        self.assertEqual((m.PORTALS / added.name).readlink(), added)
        self.assertEqual(m.setting(m.PREFS.read_text(), "preferred", m.CHOOSER), "gtk;")

    def test_restore_uses_the_original_launcher_and_keeps_custom_shortcuts(self):
        m = self.desktop
        launcher = m.APP
        m.enable("/example/fm", "backend")
        self.assertEqual(m.keys(launcher), [456, m.META_E])
        self.assertEqual(m.keys(m.DOLPHIN), [123])
        m.APP = "FileManager.desktop"
        m.disable()
        self.assertEqual(m.keys(launcher), [456])
        self.assertEqual(m.keys(m.DOLPHIN), [123, m.META_E])

    def test_restore_does_not_follow_replaced_files(self):
        m = self.desktop
        m.enable("/example/fm", "backend")
        other = m.ROOT / "user-data"
        other.write_bytes(b"\xff")
        for path in (m.GTK, m.MIME):
            path.unlink()
            path.symlink_to(other)
        m.disable()
        self.assertEqual(m.GTK.readlink(), other)
        self.assertEqual(m.MIME.readlink(), other)
        self.assertEqual(other.read_bytes(), b"\xff")
        self.assertFalse(m.STATE.exists())

    def test_concurrent_settings_edit_aborts_switch_and_preserves_the_edit(self):
        m = self.desktop
        original = m.MIME.read_text()
        edited = m.PREFS.read_text() + "new=keep\n"
        write = m.write

        def edit_after_snapshot(path, text):
            write(path, text)
            if path == m.STATE:
                m.PREFS.write_text(edited)

        m.write = edit_after_snapshot
        with self.assertRaisesRegex(RuntimeError, "changed"):
            m.enable("/example/fm", "example")
        self.assertEqual(m.MIME.read_text(), original)
        self.assertEqual(m.PREFS.read_text(), edited)
        self.assertFalse(m.STATE.exists())

    def test_unterminated_section_and_original_line_endings(self):
        m = self.desktop
        original = b"# config\r\n[preferred]"
        m.PREFS.write_bytes(original)
        m.enable("/example/fm", "example")
        self.assertEqual(m.setting(m.PREFS.read_text(), "preferred", m.CHOOSER), "filemanager;kde;")
        m.disable()
        self.assertEqual(m.PREFS.read_bytes(), original)

    def test_failed_start_restores_original_files(self):
        m = self.desktop
        old = m.MIME.read_text()
        m.PREFS.unlink()
        m.reload_services.side_effect = [RuntimeError("failure"), None]
        with self.assertRaisesRegex(RuntimeError, "failure"):
            m.enable("/example/fm", "example")
        self.assertEqual(m.MIME.read_text(), old)
        self.assertFalse(m.PREFS.exists())
        self.assertFalse(m.STATE.exists())
        self.assertFalse(m.GTK.exists())
        self.assertFalse(m.DROPIN.exists())

    def test_existing_symlink_or_service_is_untouched(self):
        m = self.desktop
        m.MIME.unlink()
        m.MIME.symlink_to(m.PREFS)
        with self.assertRaises(RuntimeError):
            m.enable("/example/fm", "example")
        self.assertFalse(m.STATE.exists())
        m.MIME.unlink()
        m.write(m.DROPIN, "user override")
        with self.assertRaises(RuntimeError):
            m.enable("/example/fm", "example")
        self.assertFalse(m.STATE.exists())
        self.assertEqual(m.DROPIN.read_text(), "user override")


if __name__ == "__main__":
    unittest.main()
