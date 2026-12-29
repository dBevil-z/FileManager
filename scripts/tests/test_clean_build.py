import fcntl
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.clean_build import clean


class BuildCleanupTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.outputs = ["target/debug/deps/test", "target/debug/filemanager",
                        "target/release/build/example", "dist/assets/app.js", "dist/index.html"]
        self.kept = ["target/release/filemanager", "target/release/bundle/app.deb",
                     "dist/notes", "src/App.tsx", ".superpowers/data", "target/debug/.cargo-lock",
                     "target/release/.cargo-lock"]
        for name in self.outputs + self.kept:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("keep")

    def test_preview_then_clean_and_repeat(self):
        clean(self.root, False)
        self.assertTrue(all((self.root / p).is_file() for p in self.outputs))
        clean(self.root, True)
        clean(self.root, True)
        self.assertFalse(any((self.root / p).exists() for p in self.outputs))
        self.assertTrue(all((self.root / p).read_text() == "keep" for p in self.kept))

    def test_nested_mount_is_not_followed(self):
        mount = f"0 1 8:1 / {self.root}/target/debug/deps/other\\040data rw - ext4 /dev/disk rw"
        with patch.object(Path, "read_text", return_value=mount):
            with self.assertRaisesRegex(SystemExit, "other data"):
                clean(self.root, True)
        self.assertTrue(all((self.root / p).exists() for p in self.outputs))

    def test_guard_before_any_deletion(self):
        with (self.root / "target/release/.cargo-lock").open() as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            with self.assertRaisesRegex(SystemExit, "Cargo"):
                clean(self.root, True)
        (self.root / "target/release/deps").symlink_to(self.root / "src")
        with self.assertRaisesRegex(SystemExit, "redirected"):
            clean(self.root, True)
        self.assertTrue(all((self.root / p).is_file() for p in self.kept + self.outputs))
