"""Manage only Fileos-created Samba users, inside the NAS container."""

import json
import pwd
import re
import subprocess
from pathlib import Path

from samba.dcerpc import samr
from samba.samba3 import param, passdb


ADMIN = "fileos"
MANAGED = "Fileos NAS"
RO, RW = "fileos:ro", "fileos:rw"
ACCESS = Path("/var/lib/fileos/samba/access.conf")
PENDING = ACCESS.with_suffix(".pending")


def _db():
    param.get_context().load("/etc/samba/smb.conf")
    return passdb.PDB("tdbsam")


def _run(*args):
    return subprocess.run(args, check=True, capture_output=True, timeout=10).stdout


def _unix_uid(user):
    try:
        record = pwd.getpwnam(user)
    except KeyError:
        return None
    if record.pw_uid < 1000 or record.pw_gecos != MANAGED or record.pw_shell != "/usr/sbin/nologin":
        raise ValueError("USER_LOCKED")
    return record.pw_uid


def _add_unix_user(user, uid=None):
    options = ["-u", str(uid)] if uid is not None else []
    _run("useradd", "-M", "-g", "nogroup", "-d", "/nonexistent",
         "-c", MANAGED, "-s", "/usr/sbin/nologin", *options, user)


def _check_user(user):
    if not isinstance(user, str) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,30}", user):
        raise ValueError("INVALID_USER")
    if user == ADMIN:
        raise ValueError("USER_LOCKED")


def list_accounts(restore=False):
    rows = [dict(user=ADMIN, readOnly=False, enabled=True, admin=True)]
    db = _db()
    records = sorted(db.search_users(0), key=lambda row: row["account_name"])
    for record in records:
        mode, _, saved_uid = record["description"].rpartition(":")
        if mode not in (RO, RW):
            continue
        user = record["account_name"]
        _check_user(user)
        # Preserve each Unix ID across image replacements, including Samba's SID cache.
        uid = int(saved_uid)
        if not 1000 <= uid <= 60000:
            raise ValueError("ACCOUNT_ERROR")
        actual = _unix_uid(user)
        if restore and actual is None:
            _add_unix_user(user, uid)
        elif actual != uid:
            raise ValueError("USER_LOCKED")
        rows.append(dict(user=user, sid=str(db.getsampwnam(user).user_sid), readOnly=mode == RO,
                         enabled=not (record["acct_flags"] & samr.ACB_DISABLED), admin=False))
    return rows


def _publish(rows):
    enabled = [row for row in rows if row["enabled"]]
    allowed = " ".join(row["user"] for row in enabled)
    writers = " ".join(row["user"] for row in enabled if not row["readOnly"])
    tmp = ACCESS.with_suffix(".tmp")
    tmp.write_text(f"valid users = {allowed}\nwrite list = {writers}\n")
    tmp.chmod(0o600)
    tmp.replace(ACCESS)


def _disconnect(user):
    # Existing tree connections retain their original access until disconnected.
    sessions = json.loads(_run("smbstatus", "-p", "-j"))["sessions"]
    pids = {str(int(s["server_id"]["pid"])) for s in sessions.values() if s["username"] == user}
    failed = False
    for pid in pids:
        try:
            _run("smbcontrol", pid, "close-share", "Fileos")
        except (OSError, subprocess.SubprocessError):
            failed = True
    if failed:
        raise ValueError("ACCOUNT_ERROR")


def _apply(user, enable=False, startup=False):
    try:
        rows = list_accounts(restore=startup)
        current = next((row for row in rows if row["user"] == user), None)
        if enable:
            current["enabled"] = True
        _publish(rows)
        if not startup:
            _run("smbcontrol", "smbd", "reload-config")
    finally:
        if user and not startup:
            _disconnect(user)
    if user and not current and _unix_uid(user) is not None:
        _run("userdel", user)
    return rows


def _recover(startup=False):
    # Replay interrupted publication before exposing DB state. Never re-enable here.
    if PENDING.exists():
        user = PENDING.read_text()
        _check_user(user)
        _apply(user, startup=startup)
        PENDING.unlink()
    elif startup:
        _publish(list_accounts(restore=True))


def manage(request):
    _recover()
    action = request.get("action")
    if action in ("status", "sync", "scrub"):
        return list_accounts()
    if action not in ("create", "update", "delete"):
        raise ValueError("INVALID_REQUEST")
    user = request.get("user")
    _check_user(user)
    old = next((row for row in list_accounts() if row["user"] == user), None)
    uid = _unix_uid(user)
    if action == "create":
        if old or uid is not None:
            raise ValueError("USER_EXISTS")
    elif not old or request.get("expectedSid", old["sid"]) != old["sid"]:
        raise ValueError("USER_NOT_FOUND")
    password = request.get("password", "")
    if not isinstance(password, str) or ((password or action == "create") and
            (not 8 <= len(password) <= 127 or not password.isprintable())):
        raise ValueError("INVALID_PASSWORD")
    enabled = request.get("enabled", old["enabled"] if old else True)
    readonly = request.get("readOnly", old["readOnly"] if old else True)
    if type(enabled) is not bool or type(readonly) is not bool:
        raise ValueError("INVALID_REQUEST")
    if action == "update" and not password and enabled == old["enabled"] and readonly == old["readOnly"]:
        return list_accounts()

    db = _db()
    created = False
    # fileos-admin holds the inter-process lock. Only the account name is journaled.
    tmp = PENDING.with_suffix(".tmp")
    tmp.write_text(user)
    tmp.replace(PENDING)
    try:
        if action == "create":
            _add_unix_user(user)
            uid = _unix_uid(user)
            db.create_user(user, samr.ACB_NORMAL | samr.ACB_DISABLED)
            created = True
        account = db.getsampwnam(user)
        if action == "delete":
            db.delete_sam_account(account)
        else:
            if password:
                account.plaintext_passwd = password
            account.acct_desc = f"{RO if readonly else RW}:{uid}"
            # Grant login only after the new ACL is active and old sessions are gone.
            account.acct_ctrl = samr.ACB_NORMAL | samr.ACB_DISABLED
            db.update_sam_account(account)
        enable = action != "delete" and enabled
        rows = _apply(user, enable)
        if enable:
            account = db.getsampwnam(user)
            account.acct_ctrl = samr.ACB_NORMAL
            db.update_sam_account(account)
    except Exception:
        if created:
            db.delete_sam_account(db.getsampwnam(user))
        if action == "create" and uid is not None:
            _run("userdel", user)
        raise
    PENDING.unlink()
    return rows


if __name__ == "__main__":
    _recover(startup=True)
