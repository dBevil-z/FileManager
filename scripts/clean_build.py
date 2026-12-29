"""Preview or remove regenerable FileManager build outputs in this checkout."""
import argparse
from contextlib import ExitStack
import fcntl
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def clean(root, apply):
    # is_mount() misses same-device bind mounts nested inside build trees.
    for line in Path("/proc/self/mountinfo").read_text(errors="surrogateescape").splitlines():
        mount = Path(re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), line.split()[4]))
        if any(mount.is_relative_to(root / folder) for folder in ("target", "dist")):
            raise SystemExit(f"Refusing a mounted build tree: {mount}")
    outputs = [root / "dist" / name for name in ("index.html", "assets")]
    with ExitStack() as locks:
        for profile in ("debug", "release"):
            folder = root / "target" / profile
            if folder.resolve() != folder:
                raise SystemExit(f"Refusing a redirected Cargo directory: {folder}")
            lock = folder / ".cargo-lock"
            if not lock.is_file() or lock.is_symlink():
                continue
            if apply:
                handle = locks.enter_context(lock.open("rb"))
                try:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    raise SystemExit(f"Cargo is building in {folder}. Try again later.")
            outputs.extend(folder / name for name in (
                "deps", "build", "incremental", ".fingerprint", "examples",
                "libfilemanager_desktop.a", "libfilemanager_desktop.so",
                "libfilemanager_desktop.rlib", "libfilemanager_core.rlib",
            ))
            if profile == "debug":
                outputs.extend([folder / "dev-server", folder / "filemanager"])

        for path in outputs:
            if path.resolve() != path:
                raise SystemExit(f"Refusing a redirected output: {path}")
        paths = [path for path in outputs if path.exists()]
        if not paths:
            print("No build outputs to clean.")
            return
        subprocess.run(["du", "-sch", "--", *paths], check=True)
        if not apply:
            print("Preview only. Pass --apply to remove the listed outputs.")
            return
        for path in paths:
            if path.is_dir():
                shutil.rmtree(path)
            else:
                path.unlink()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="delete the listed outputs")
    clean(ROOT, parser.parse_args().apply)
