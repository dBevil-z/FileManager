#!/usr/bin/python3
"""Single-request CLI for Fileos's local Docker NAS. Never print request data."""

import fcntl
import json
import shutil
import subprocess
import sys
from pathlib import Path

import accounts


STATE = Path("/var/lib/fileos")
PARITY = Path("/srv/parity/snapraid.parity")
LAST_SYNC = STATE / "last-sync"
LAST_SCRUB = STATE / "last-scrub"
SCRUB_FAILED = STATE / "scrub-failed"


def snapraid(action, *options):
    # The demo volumes share a host filesystem. They cannot survive a disk failure.
    try:
        return subprocess.run(
            ["/usr/bin/snapraid", "--test-skip-device", action, *options],
            user="fileos", group="fileos", extra_groups=[], timeout=60,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        ).returncode
    except (OSError, subprocess.TimeoutExpired):
        return 1


def needs_sync():
    result = snapraid("diff")
    if result not in (0, 2):
        # Account revocation must still be available if the array is unavailable.
        return None
    return result == 2 or not LAST_SYNC.exists() or not PARITY.is_file()


def timestamp(path):
    return int(path.stat().st_mtime) if path.exists() else None


def volume(name, role, path):
    usage = shutil.disk_usage(path)
    return dict(name=name, role=role, total=usage.total, available=usage.free)


def execute(request):
    action = request.get("action")
    if action not in ("status", "sync", "scrub", "create", "update", "delete"):
        raise ValueError("INVALID_REQUEST")
    if action == "sync":
        if (PARITY.exists() and PARITY.stat().st_size and
                not (STATE / "raid/snapraid.content").is_file() and
                not PARITY.with_name("snapraid.content").is_file()):
            raise ValueError("SYNC_FAILED")
        if snapraid("sync", "--pre-hash"):
            raise ValueError("SYNC_FAILED")
        LAST_SYNC.touch()
    dirty = needs_sync()
    size = PARITY.stat().st_size if PARITY.is_file() else 0
    if action == "scrub":
        if dirty is None:
            raise ValueError("STATUS_FAILED")
        if dirty or not size:
            raise ValueError("NEEDS_SYNC")
        if snapraid("scrub", "--plan", "full"):
            SCRUB_FAILED.touch()
            raise ValueError("SCRUB_FAILED")
        SCRUB_FAILED.unlink(missing_ok=True)
        LAST_SCRUB.touch()
        dirty = needs_sync()
    return dict(
        volumes=[volume("Fileos", "data", "/srv/fileos"), volume("Parity", "parity", "/srv/parity")],
        array=dict(name="SnapRAID", lastSync=timestamp(LAST_SYNC), lastScrub=timestamp(LAST_SCRUB),
                   needsSync=dirty, parityBytes=size, scrubFailed=SCRUB_FAILED.exists()),
        accounts=accounts.manage(request),
    )


def main():
    raw = sys.stdin.buffer.readline(4097)
    try:
        request = json.loads(raw)
    except (ValueError, RecursionError):
        return {"error": "INVALID_REQUEST"}
    if len(raw) > 4096 or not isinstance(request, dict):
        return {"error": "INVALID_REQUEST"}
    with (STATE / "admin.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"error": "BUSY"}
        return execute(request)


if __name__ == "__main__":
    try:
        response = main()
    except ValueError as exc:
        code = str(exc)
        if code not in ("INVALID_REQUEST", "INVALID_USER", "INVALID_PASSWORD", "USER_LOCKED",
                        "USER_EXISTS", "USER_NOT_FOUND", "NEEDS_SYNC", "SYNC_FAILED",
                        "SCRUB_FAILED", "STATUS_FAILED"):
            code = "ACCOUNT_ERROR"
        response = {"error": code}
    except Exception:
        response = {"error": "ACCOUNT_ERROR"}
    print(json.dumps(response, separators=(",", ":")))
