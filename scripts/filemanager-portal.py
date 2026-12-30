#!/usr/bin/python3
"""User-session XDG FileChooser backend. Only the portal may request a selection."""
import json
import os
from functools import cache
from pathlib import Path
import stat
import uuid

from gi.repository import Gio, GLib

DESKTOP = "org.freedesktop.portal.Desktop"
ROOT = "/org/freedesktop/portal/desktop"
CHOOSER = "org.freedesktop.impl.portal.FileChooser"
REQUEST = "org.freedesktop.impl.portal.Request"
BACKEND = "org.freedesktop.impl.portal.desktop."
RUNNER = ("io.filemanager.Runner", "/io/filemanager/FileManager", "io.filemanager.Actions")
REPLY = GLib.VariantType.new("(ua{sv})")

METHODS = "".join(
    f'<method name="{name}"><arg type="o"/><arg type="s"/><arg type="s"/>'
    '<arg type="s"/><arg type="a{sv}"/><arg type="u" direction="out"/>'
    '<arg type="a{sv}" direction="out"/></method>'
    for name in ("OpenFile", "SaveFile", "SaveFiles")
)
INFO = Gio.DBusNodeInfo.new_for_xml(f"""
<node>
  <interface name="{CHOOSER}">{METHODS}</interface>
  <interface name="{REQUEST}">
    <method name="Close"/>
    <property name="version" type="u" access="read"/>
    <signal name="Created"/>
  </interface>
</node>""")


def local_path(value):
    if not isinstance(value, str) or not value.startswith("/") or value.startswith("//"):
        raise ValueError
    if "\0" in value or ".." in value.split("/"):
        raise ValueError
    return Path(value)


def decode_path(data):
    return local_path(bytes(data).removesuffix(b"\0").decode("utf-8"))


@cache
def mime_globs():
    globs = {}
    try:
        for line in Path("/usr/share/mime/globs2").read_text(encoding="utf-8").splitlines():
            parts = line.split(":")
            if len(parts) >= 3 and parts[0].isdigit():
                mime = parts[1].lower()
                for key in (mime, mime.partition("/")[0] + "/*"):
                    globs.setdefault(key, []).append((0, parts[2]))
    except (OSError, UnicodeError):
        pass
    return globs


def picker_request(method, app_id, title, opts):
    save = method == "SaveFile"
    if method == "SaveFiles" or opts.get("choices"):
        return None
    request = dict(appId=app_id, title=title, save=save,
                   directory=not save and opts.get("directory", False),
                   multiple=not save and opts.get("multiple", False))
    if opts.get("accept_label"):
        request["accept"] = opts["accept_label"]
    if save and opts.get("current_file"):
        path = decode_path(opts["current_file"])
        request.update(initial=str(path.parent), name=path.name)
    elif opts.get("current_folder"):
        request["initial"] = str(decode_path(opts["current_folder"]))
    if save and opts.get("current_name"):
        name = opts["current_name"]
        if "/" in name or name in (".", ".."):
            return None
        request["name"] = name
    filters = opts.get("filters", [])
    current = opts.get("current_filter")
    if current and not filters:
        filters = [current]
    if filters:
        request["filters"] = []
        if len(filters) > 512 or sum(len(patterns) for _, patterns in filters) > 512:
            return None
        expanded = 0
        for name, patterns in filters:
            if any(len(pattern) > 512 or kind not in (0, 1) for kind, pattern in patterns):
                return None
            extra = list(dict.fromkeys(glob for kind, mime in patterns if kind == 1
                                       for glob in mime_globs().get(mime.lower(), [])))
            expanded += len(extra)
            if expanded > 4096:
                return None
            request["filters"].append(dict(name=name, patterns=patterns + extra))
        request["filter"] = filters.index(current) if current else 0
    return request


def selection(request, answer, options):
    paths = answer["paths"]
    if not isinstance(paths, list) or not paths or (not request["multiple"] and len(paths) != 1):
        raise ValueError
    uris = []
    for value in paths:
        path = local_path(value)
        if request["save"]:
            if not path.name or not path.parent.is_dir():
                raise ValueError
            try:
                if not stat.S_ISREG(path.lstat().st_mode) or answer.get("overwrite") is not True:
                    raise ValueError
            except FileNotFoundError:
                pass
        elif not (path.is_dir() if request["directory"] else path.is_file()):
            raise ValueError
        uris.append(path.as_uri())
    results = {"uris": GLib.Variant("as", uris)}
    if "filters" in request:
        index = answer.get("filter", request["filter"])
        if type(index) is not int or not 0 <= index < len(request["filters"]):
            raise ValueError
        original = options.get("filters") or [options["current_filter"]]
        results["current_filter"] = GLib.Variant("(sa(us))", original[index])
    return results


def reply(status, results=None):
    return GLib.Variant("(ua{sv})", (status, results or {}))


class Request:
    def __init__(self, bus, sender, method, params, invocation):
        self.bus, self.sender, self.invocation = bus, sender, invocation
        self.method, self.params = method, params
        self.token = uuid.uuid4().hex
        self.fallback = None
        self.pending = Gio.Cancellable()
        self.handle, app_id, _, title, self.opts = params.unpack()
        self.registration = bus.register_object(
            self.handle, INFO.interfaces[1], self.close, lambda *_: GLib.Variant("u", 2))
        self.watch = Gio.bus_watch_name_on_connection(
            bus, sender, Gio.BusNameWatcherFlags.NONE, None, lambda *_: self.cancel())
        bus.emit_signal(sender, self.handle, REQUEST, "Created", None)
        try:
            self.request = picker_request(method, app_id, title, self.opts)
        except (TypeError, ValueError):
            self.request = None
        encoded = json.dumps(self.request, ensure_ascii=False)
        if self.request is None or len(encoded.encode("utf-8")) > 512 * 1024:
            self.delegate()
        else:
            args = GLib.Variant("(ss)", (self.token, encoded))
            bus.call(*RUNNER, "Choose", args, GLib.VariantType.new("(s)"),
                     Gio.DBusCallFlags.NONE, GLib.MAXINT, self.pending, self.chosen)

    def finish(self, response):
        if self.registration:
            self.bus.unregister_object(self.registration)
            self.registration = 0
            Gio.bus_unwatch_name(self.watch)
            self.invocation.return_value(response)

    def chosen(self, bus, result):
        if not self.registration:
            return
        try:
            answer = json.loads(bus.call_finish(result).unpack()[0])
            action = answer["action"]
            if action == "cancel":
                self.finish(reply(1))
            elif action == "kde":
                self.delegate()
            elif action == "accept":
                if any(isinstance(p, str) and p.startswith("fileos:bytes:") for p in answer["paths"]):
                    self.delegate()
                else:
                    self.finish(reply(0, selection(self.request, answer, self.opts)))
            else:
                self.finish(reply(2))
        except GLib.Error:
            self.delegate()
        except (KeyError, TypeError, ValueError, OSError):
            self.finish(reply(2))

    def delegate(self, provider=None):
        # KDE 5.27 does not implement SaveFiles. Call native backends directly to avoid recursion.
        if provider is None:
            if os.getenv("FILEMANAGER_PORTAL_DESKTOP") == "GNOME":
                provider = "gnome"
            else:
                provider = "gtk" if self.method == "SaveFiles" else "kde"
        self.fallback = BACKEND + provider
        self.bus.call(self.fallback, ROOT, CHOOSER, self.method, self.params, REPLY,
                      Gio.DBusCallFlags.NONE, GLib.MAXINT, self.pending, self.delegated)

    def delegated(self, bus, result):
        try:
            self.finish(bus.call_finish(result))
        except GLib.Error as error:
            unavailable = (Gio.DBusError.SERVICE_UNKNOWN, Gio.DBusError.UNKNOWN_METHOD,
                           Gio.DBusError.UNKNOWN_INTERFACE, Gio.DBusError.NOT_SUPPORTED)
            if self.registration and self.fallback == BACKEND + "gnome" and any(
                    error.matches(Gio.dbus_error_quark(), code) for code in unavailable):
                self.delegate("gtk")
            else:
                self.finish(reply(2))

    def close(self, bus, sender, path, interface, method, params, invocation):
        if sender != self.sender:
            return forbidden(invocation)
        self.cancel()
        invocation.return_value(None)

    def cancel(self):
        if not self.registration:
            return
        if self.fallback:
            target = (self.fallback, self.handle, REQUEST, "Close", None)
        else:
            target = (*RUNNER, "CancelChooser", GLib.Variant("(s)", (self.token,)))
        # Queue cancellation behind any outstanding D-Bus activation of the picker.
        self.bus.call(*target, None, Gio.DBusCallFlags.NONE, 5000, None)
        self.pending.cancel()
        self.finish(reply(1))


def forbidden(invocation):
    invocation.return_dbus_error("org.freedesktop.DBus.Error.AccessDenied", "Portal only")


def main():
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    portal = Gio.DBusProxy.new_sync(
        bus, Gio.DBusProxyFlags.DO_NOT_AUTO_START | Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES,
        None, DESKTOP, ROOT, "org.freedesktop.portal.FileChooser")

    def choose(bus, sender, path, interface, method, params, invocation):
        if sender != portal.get_name_owner():
            return forbidden(invocation)
        try:
            Request(bus, sender, method, params, invocation)
        except GLib.Error:
            invocation.return_value(reply(2))

    loop = GLib.MainLoop()
    bus.register_object(ROOT, INFO.interfaces[0], choose)
    Gio.bus_own_name_on_connection(bus, BACKEND + "filemanager", Gio.BusNameOwnerFlags.DO_NOT_QUEUE,
                                   None, lambda *_: loop.quit())
    loop.run()


if __name__ == "__main__":
    main()
