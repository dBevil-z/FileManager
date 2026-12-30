#!/usr/bin/python3
"""User-only KDE integration. The rollback record precedes any desktop changes."""
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from gi.repository import Gio, GLib

CONFIG = Path(GLib.get_user_config_dir())
DATA = Path(GLib.get_user_data_dir())
ROOT = CONFIG / "filemanager/desktop-integration"
STATE = ROOT / "enabled"
PORTALS = ROOT / "portals"
SYSTEM = Path("/usr/share/xdg-desktop-portal")
UNITS = CONFIG / "systemd/user"
SERVICES = DATA / "dbus-1/services"
MIME = CONFIG / "mimeapps.list"
PREFS = CONFIG / "xdg-desktop-portal/kde-portals.conf"
DROPIN = UNITS / "xdg-desktop-portal.service.d/60-filemanager.conf"
GTK = CONFIG / "plasma-workspace/env/filemanager-portal.sh"
PROVIDER = "org.freedesktop.impl.portal.desktop.filemanager"
FILE_MANAGER = "org.freedesktop.FileManager1"
CHOOSER = "org.freedesktop.impl.portal.FileChooser"
PORTAL = "xdg-desktop-portal.service"
UNIT = "filemanager-portal.service"
APP = "io.filemanager.linux.desktop" if (DATA / "applications/io.filemanager.linux.desktop").exists() else "FileManager.desktop"
DOLPHIN = "org.kde.dolphin.desktop"
META_E = 0x10000045
DESKTOP = "org.freedesktop.portal.Desktop"
KGLOBAL = ("org.kde.kglobalaccel", "/kglobalaccel", "org.kde.KGlobalAccel")
DBUS = ("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus")


def call(dest, method, signature="()", *args):
    reply = Gio.bus_get_sync(Gio.BusType.SESSION).call_sync(
        *dest, method, GLib.Variant(signature, args), None, Gio.DBusCallFlags.NONE, 5000)
    return reply.unpack()[0] if reply.n_children() else None


def service(*args):
    out = subprocess.run(["/usr/bin/systemctl", "--user", *args], text=True,
                         capture_output=True, timeout=35)
    if out.returncode:
        raise RuntimeError(out.stderr.strip() or "systemctl " + " ".join(args))
    return out.stdout.strip()


def read(path):
    if path.is_file():
        with path.open(newline="") as stream:
            return stream.read()


def write(path, text):
    if path.is_symlink():
        raise RuntimeError(f"Not replacing a symlink: {path}")
    if text is None:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as tmp:
        try:
            tmp.write(text)
            tmp.flush()
            if path.exists():
                os.fchmod(tmp.fileno(), path.stat().st_mode & 0o777)
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def setting(text, section, key, value=...):
    """Read or change one entry, preserving unrelated lines and comments."""
    lines = (text or "").splitlines(keepends=True)
    start = next((i for i, s in enumerate(lines) if s.strip() == f"[{section}]"), None)
    if start is None:
        if value is ... or value is None:
            return None if value is ... else text
        return (text or "") + f"\n[{section}]\n{key}={value}\n"
    end = start + 1
    while end < len(lines) and not lines[end].strip().startswith("["):
        if lines[end].partition("=")[0].strip() == key:
            if value is ...:
                return lines[end].partition("=")[2].strip()
            lines[end] = "" if value is None else f"{key}={value}\n"
            return "".join(lines)
        end += 1
    if value is ...:
        return None
    if value is not None:
        if not lines[start].endswith("\n"):
            lines[start] += "\n"
        lines.insert(start + 1, f"{key}={value}\n")
    return "".join(lines)


def folder_config(text):
    existing = setting(text, "Added Associations", "inode/directory") or ""
    others = [v for v in existing.split(";") if v and v != APP]
    text = setting(text, "Added Associations", "inode/directory", ";".join([APP, *others, ""]))
    return setting(text, "Default Applications", "inode/directory", APP + ";")


def keys(app):
    return call(KGLOBAL, "shortcut", "(as)", [app, "_launch", "", ""])


def set_keys(app, values):
    label = "Dolphin" if app == DOLPHIN else "FileManager"
    action = [app, "_launch", label, label]
    call(KGLOBAL, "doRegister", "(as)", action)
    # SetPresent | NoAutoloading: apply the change to the running KDE session.
    call(KGLOBAL, "setShortcut", "(asaiu)", action, values, 6)
    if list(filter(None, keys(app))) != list(filter(None, values)):
        raise RuntimeError("KDE could not register Win+E")


def move_shortcut(enable, app):
    src, dest = (DOLPHIN, app) if enable else (app, DOLPHIN)
    old = keys(src)
    if META_E in old:
        set_keys(src, [k for k in old if k != META_E])
    owner = call(KGLOBAL, "action", "(i)", META_E)
    if not owner:
        set_keys(dest, [*keys(dest), META_E])
    elif owner[0] != dest and enable:
        raise RuntimeError("Win+E is in use")


def quote(path, systemd=False):
    text = str(path)
    if any(c in text for c in "\n\r\0"):
        raise ValueError("Invalid installation path")
    if systemd:
        text = text.replace("%", "%%")
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def generated(exe, backend, gtk):
    script = ROOT / "filemanager-portal.py"
    args = f"/usr/bin/python3 -I {quote(script)}"
    output = {
        script: backend,
        PORTALS / "filemanager.portal":
            f"[portal]\nDBusName={PROVIDER}\nInterfaces={CHOOSER};\nUseIn=KDE\n",
        SERVICES / f"{FILE_MANAGER}.service":
            f"[D-BUS Service]\nName={FILE_MANAGER}\nExec={quote(exe)} --background\n",
        SERVICES / f"{PROVIDER}.service":
            f"[D-BUS Service]\nName={PROVIDER}\nExec={args}\nSystemdService={UNIT}\n",
        UNITS / UNIT:
            f"[Unit]\nDescription=FileManager file chooser\nPartOf=graphical-session.target\n"
            f"[Service]\nType=dbus\nBusName={PROVIDER}\nExecStart=/usr/bin/python3 -I {quote(script, True)}\n",
        DROPIN: f"[Service]\nEnvironment={quote('XDG_DESKTOP_PORTAL_DIR=' + str(PORTALS), True)}\n",
    }
    if gtk:
        output[GTK] = '#!/bin/sh\nexport GTK_USE_PORTAL="${GTK_USE_PORTAL:-1}"\n'
    return output


def reload_services(enable, gtk):
    service("daemon-reload")
    call(DBUS, "ReloadConfig")
    if gtk:
        if enable:
            service("set-environment", "GTK_USE_PORTAL=1")
        elif "GTK_USE_PORTAL=1" in service("show-environment").splitlines():
            service("unset-environment", "GTK_USE_PORTAL")
    if enable:
        service("restart", UNIT)
    service("restart", PORTAL)
    if not enable and call(DBUS, "NameHasOwner", "(s)", PROVIDER):
        service("stop", UNIT)


def apply_record(record, enable):
    # 1.18 reads a single backend directory. Keep KDE, GTK and keyring available.
    if PORTALS.is_symlink():
        raise RuntimeError(f"Portal directory redirected: {PORTALS}")
    if enable:
        PORTALS.mkdir(exist_ok=True)
    # System backends can disappear before rollback. Older records lack a link list.
    directory = SYSTEM / "portals" if enable else PORTALS
    links = [SYSTEM / "portals" / p.name for p in directory.glob("*.portal")
             if "portals" not in record or p.name in record["portals"]]
    links.append(PREFS)
    for src in links:
        link = PORTALS / src.name
        if enable and not link.is_symlink():
            link.symlink_to(src)
        elif not enable and link.is_symlink() and link.readlink() == src:
            link.unlink()
    files = generated(record["exe"], record["backend"], record["gtk"])
    for path, text in files.items():
        if enable:
            if path.exists() or path.is_symlink():
                raise RuntimeError(f"Already exists: {path}")
            write(path, text)
        elif not path.is_symlink() and path.is_file() and path.read_bytes() == text.encode():
            write(path, None)
    for path, key, sections in [(MIME, "inode/directory", ["Default Applications", "Added Associations"]),
                                (PREFS, CHOOSER, ["preferred"])]:
        if not enable and path.is_symlink():
            continue
        original, target = record[path.name]
        current = read(path)
        if enable:
            if current != original:
                raise RuntimeError(f"Settings changed while enabling integration: {path}")
            write(path, target)
        elif current == original:
            continue
        elif current == target:
            write(path, original)
        elif current is not None:
            prior = (original or record["base"]) if path == PREFS else original
            updated = current
            for section in sections:
                if setting(current, section, key) == setting(target, section, key):
                    updated = setting(updated, section, key, setting(prior, section, key))
            if updated != current:
                write(path, updated)
    try:
        if record["shortcut"]:
            move_shortcut(enable, record.get("app", APP))
    finally:
        if not enable:
            reload_services(False, record["gtk"])
    if enable:
        reload_services(True, record["gtk"])


def enable(exe, backend):
    if STATE.exists():
        return
    if not executable_match(exe) or not backend:
        raise RuntimeError("Install FileManager before enabling desktop integration")
    if "XDG_DESKTOP_PORTAL_DIR=" in service("show", PORTAL, "-p", "Environment", "--value"):
        raise RuntimeError("A custom portal directory is already configured")
    for path in (MIME, PREFS):
        if path.is_symlink() or (path.exists() and not path.is_file()):
            raise RuntimeError(f"Cannot update redirected settings: {path}")
    original = read(PREFS)
    base = next((read(p) for p in (PREFS, PREFS.with_name("portals.conf"),
                Path("/etc/xdg/xdg-desktop-portal/kde-portals.conf"),
                Path("/etc/xdg/xdg-desktop-portal/portals.conf"),
                SYSTEM / "kde-portals.conf") if p.is_file()), "[preferred]\ndefault=kde\n")
    mime = read(MIME)
    record = dict(exe=str(exe), backend=backend, base=base, app=APP,
                  portals=[p.name for p in (SYSTEM / "portals").glob("*.portal")],
                  shortcut=META_E in keys(DOLPHIN) and META_E not in keys(APP),
                  gtk=not GTK.exists()
                      and not any(s.startswith("GTK_USE_PORTAL=") for s in service("show-environment").splitlines()))
    record[MIME.name] = [mime, folder_config(mime)]
    record[PREFS.name] = [original, setting(base, "preferred", CHOOSER, "filemanager;kde;")]
    for path in generated(exe, backend, record["gtk"]):
        if path.exists() or path.is_symlink():
            raise RuntimeError(f"Already exists: {path}")
    if PORTALS.is_symlink() or (PORTALS.exists() and any(PORTALS.iterdir())):
        raise RuntimeError(f"Portal directory in use: {PORTALS}")
    write(STATE, json.dumps(record, ensure_ascii=False))
    try:
        apply_record(record, True)
        if not status(exe)["chooser"]:
            raise RuntimeError("File chooser did not start")
    except Exception:
        disable()
        raise


def disable():
    if STATE.exists():
        apply_record(json.loads(read(STATE)), False)
        STATE.unlink()


def executable_match(exe):
    app = Gio.DesktopAppInfo.new(APP)
    if not app:
        return False
    program = GLib.find_program_in_path(GLib.shell_parse_argv(app.get_commandline())[1][0])
    return bool(program and exe.is_file() and Path(program).resolve() == exe.resolve())


def status(exe):
    supported = "KDE" in os.getenv("XDG_CURRENT_DESKTOP", "").split(":") and (SYSTEM/"portals/kde.portal").is_file() and executable_match(exe)
    # GIO caches associations for the life of this helper, including across a switch.
    default = subprocess.run(["/usr/bin/xdg-mime", "query", "default", "inode/directory"],
                             text=True, capture_output=True, timeout=8).stdout.strip()
    active = STATE.is_file()
    try:
        shortcut = supported and META_E in keys(APP)
    except GLib.Error:
        shortcut = False
    return dict(supported=supported, enabled=active, folder=default == APP,
                shortcut=shortcut,
                chooser=active and not PREFS.is_symlink()
                        and setting(read(PREFS), "preferred", CHOOSER) == "filemanager;kde;"
                        and call(DBUS, "NameHasOwner", "(s)", PROVIDER)
                        and call(DBUS, "NameHasOwner", "(s)", DESKTOP))


def main(op, exe):
    if op == "status":
        return status(exe)
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (ROOT / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if op == "enable" and status(exe)["supported"]:
            enable(exe, sys.stdin.read())
        elif op == "disable":
            disable()
        else:
            raise RuntimeError("KDE desktop integration unavailable")
    return status(exe)


if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.argv[1], Path(sys.argv[2]))))
    except Exception as e:
        sys.exit(str(e))
