#!/bin/sh
# Only disposable container storage is used, including the corruption test.
set -eu
cd "$(dirname "$0")"
image=$(docker build -q .)
docker run --rm --network none -i --entrypoint python3 "$image" - <<'PY'
import fcntl
import json
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
from unittest.mock import patch
from samba import NTSTATUSError
from samba.credentials import Credentials
from samba.samba3 import libsmb_samba_internal as libsmb, param

sys.path.insert(0, "/usr/local/bin")
import accounts

secret = Path("/run/secrets/password")
secret.parent.mkdir(exist_ok=True)
secret.write_text(secrets.token_hex(20))
server = subprocess.Popen(["sh", "/usr/local/bin/start.sh"], stdin=subprocess.DEVNULL)
for _ in range(100):
    assert server.poll() is None
    try:
        socket.create_connection(("127.0.0.1", 445), timeout=1).close()
        break
    except OSError:
        time.sleep(0.1)
else:
    raise AssertionError("Samba did not start")

def admin(action, **fields):
    result = subprocess.check_output(
        ["fileos-admin"], input=json.dumps(dict(action=action, **fields)), text=True,
    )
    assert len(result.splitlines()) == 1
    if "password" in fields:
        assert fields["password"] not in result
    return json.loads(result)

assert admin("unknown") == {"error": "INVALID_REQUEST"}
with open("/var/lib/fileos/admin.lock", "a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    assert admin("sync") == {"error": "BUSY"}
initial = admin("status")
assert [v["role"] for v in initial["volumes"]] == ["data", "parity"]
assert admin("delete", user="fileos") == {"error": "USER_LOCKED"}
first = admin("create", user="testnas", password=secrets.token_hex(16))["accounts"][-1]
assert first["readOnly"] and first["sid"].startswith("S-")
assert admin("create", user="testnas", password=secrets.token_hex(16)) == {"error": "USER_EXISTS"}
assert not admin("update", user="testnas", enabled=False, expectedSid=first["sid"])["accounts"][-1]["enabled"]
assert admin("delete", user="testnas")["accounts"] == initial["accounts"]
passwd = secrets.token_hex(16)
second = admin("create", user="testnas", password=passwd, readOnly=False)["accounts"][-1]
assert second["sid"] != first["sid"]
for action in ("update", "delete"):
    assert admin(action, user="testnas", expectedSid=first["sid"]) == {"error": "USER_NOT_FOUND"}

# Simulate a new image with the same state volume and a fresh /etc/passwd.
subprocess.run(["userdel", "testnas"], check=True)
subprocess.run(["python3", "/usr/local/bin/accounts.py"], check=True)
assert admin("status")["accounts"][-1] == second

def connect():
    settings = param.get_context()
    settings.load("/etc/samba/smb.conf")
    creds = Credentials()
    creds.set_workstation("FILEOS-TEST")
    creds.set_username("testnas")
    creds.set_password(passwd)
    creds.set_domain("WORKGROUP")
    return libsmb.Conn("127.0.0.1", "Fileos", lp=settings, creds=creds)

def denied(operation):
    try:
        operation()
    except NTSTATUSError:
        return
    raise AssertionError("Revoked access still worked")

def fail_change(**fields):
    try:
        accounts.manage(dict(user="testnas", **fields))
    except OSError:
        assert accounts.PENDING.is_file()
    else:
        raise AssertionError("A partial change must not report success")

# Inject each failure after saving the account in the real disposable Samba DB.
for method in ("_publish", "_run", "_disconnect"):
    connection = connect()
    assert admin("update", user="testnas", expectedSid=second["sid"])["accounts"][-1] == second
    connection.mkdir("writable")
    connection.rmdir("writable")
    with patch.object(accounts, method, side_effect=OSError("injected failure")):
        fail_change(action="update", readOnly=True)
    assert not accounts.list_accounts()[-1]["enabled"]
    denied(connect)
    if method == "_publish":
        denied(lambda: connection.mkdir("revoked"))
    repaired = admin("status")["accounts"][-1]
    denied(lambda: connection.mkdir("revoked"))
    del connection
    assert not repaired["enabled"] and repaired["readOnly"]
    assert not accounts.PENDING.exists() and "testnas" not in accounts.ACCESS.read_text()
    assert admin("update", user="testnas", enabled=True, readOnly=False)["accounts"][-1] == second
with patch.object(accounts, "_publish", side_effect=OSError("injected failure")):
    fail_change(action="delete")
assert admin("status")["accounts"] == initial["accounts"]
assert accounts._unix_uid("testnas") is None

sample = Path("/srv/fileos/中文.md")
sample.write_text("test")
assert admin("scrub") == {"error": "NEEDS_SYNC"}
synced = admin("sync")["array"]
assert synced["lastSync"] and not synced["needsSync"] and synced["parityBytes"] > 0
assert admin("scrub")["array"]["lastScrub"]
extra = Path("/srv/fileos/extra")
extra.write_text("other")
assert admin("status")["array"]["needsSync"]
assert admin("scrub") == {"error": "NEEDS_SYNC"}
assert not admin("sync")["array"]["needsSync"]
with open("/srv/parity/snapraid.parity", "r+b") as parity:
    byte = parity.read(1)
    parity.seek(0)
    parity.write(bytes([byte[0] ^ 1]))
assert admin("scrub") == {"error": "SCRUB_FAILED"}
assert admin("status")["array"]["scrubFailed"]
with open("/srv/parity/snapraid.parity", "r+b") as parity:
    parity.write(byte)
assert not admin("scrub")["array"]["scrubFailed"]
assert sample.read_text() == "test"
sample.unlink()
extra.unlink()
assert admin("sync") == {"error": "SYNC_FAILED"}
assert Path("/srv/parity/snapraid.parity").stat().st_size > 0
Path("/etc/snapraid.conf").unlink()
assert admin("status")["array"]["needsSync"] is None
assert admin("scrub") == {"error": "STATUS_FAILED"}
assert admin("create", user="reader", password=secrets.token_hex(16))["accounts"][-1]["enabled"]
assert admin("delete", user="reader")["accounts"] == initial["accounts"]
print("NAS admin tests passed")
PY
