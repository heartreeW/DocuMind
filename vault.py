"""Opt-in, endpoint-bound API credentials. No file, CLI or plaintext fallback."""

import ctypes as ct
import hashlib
import json
import re
import sys
from contextlib import ExitStack
from urllib.parse import urlsplit

from provider import BASES, endpoint


class VaultError(ValueError):
    """Safe for callers to translate. Do not include native errors or input."""


def available():
    return sys.platform in ("darwin", "win32")


def _target(cfg, *, online):
    provider = cfg.get("provider")
    account = cfg.get("account", "")
    if not isinstance(account, str) or len(account) > 256 or not account.isprintable():
        raise VaultError()
    if provider in BASES or provider == "cloudflare":
        # Use the exact same fixed URL and Cloudflare account validation as the client.
        url = endpoint(cfg)[0]
    elif provider == "custom":
        raw = cfg["base"].strip().rstrip("/")
        if not re.fullmatch(
            r"https://[A-Za-z0-9.-]+(?::443)?(?:/[a-zA-Z0-9._~-]+)*", raw
        ):
            raise VaultError()
        parts = urlsplit(raw)
        if (
            not parts.hostname
            or any(segment in (".", "..") for segment in parts.path.split("/"))
            or any(not label for label in parts.hostname.split("."))
        ):
            raise VaultError()
        if online:
            # Reject private/reserved addresses before storing or unlocking.
            # Actual provider requests also pin DNS and validate TLS independently.
            endpoint(cfg)
        url = "https://" + parts.hostname + parts.path
    else:
        raise VaultError()
    if not url.startswith("https://"):
        raise VaultError()
    # Avoid disclosing private account names and endpoint paths in item labels.
    scope = json.dumps([provider, url, account], separators=(",", ":")).encode()
    return f"DocuMind/v1/{provider}/" + hashlib.sha256(scope).hexdigest()


def _key(value):
    if not isinstance(value, str) or not re.fullmatch(r"[!-~]{1,2560}", value):
        raise VaultError()
    return value


def _call(action, cfg):
    try:
        if not available() or not isinstance(cfg, dict):
            raise VaultError()
        target = _target(cfg, online=action in ("read", "save"))
        data = _key(cfg.get("key")).encode("ascii") if action == "save" else None
        native = _mac if sys.platform == "darwin" else _windows
        return native(action, target, data)
    except Exception:  # noqa: BLE001 - prevent secrets or native errors reaching the API
        raise VaultError() from None


def saved(cfg):
    return _call("exists", cfg) is True


def save(cfg):
    _call("save", cfg)


def forget(cfg):
    _call("delete", cfg)


def resolve(cfg):
    """Internal use only. Never return, log or persist the resolved config."""
    if not isinstance(cfg, dict) or type(cfg.get("useSaved", False)) is not bool:
        raise VaultError()
    result = cfg.copy()
    if result.pop("useSaved", False):
        if result.get("key", "") != "":
            raise VaultError()
        result["key"] = _key(_call("read", result))
    return result


def _function(library, name, result, *args):
    fn = getattr(library, name)
    fn.argtypes = args
    fn.restype = result
    return fn


def _windows(action, target, data):
    from ctypes import wintypes as w

    class Credential(ct.Structure):
        _fields_ = [
            ("Flags", w.DWORD),
            ("Type", w.DWORD),
            ("TargetName", w.LPWSTR),
            ("Comment", w.LPWSTR),
            ("LastWritten", w.FILETIME),
            ("CredentialBlobSize", w.DWORD),
            ("CredentialBlob", ct.c_void_p),
            ("Persist", w.DWORD),
            ("AttributeCount", w.DWORD),
            ("Attributes", ct.c_void_p),
            ("TargetAlias", w.LPWSTR),
            ("UserName", w.LPWSTR),
        ]

    # LOAD_LIBRARY_SEARCH_SYSTEM32. Generic credentials persist locally only.
    api = ct.WinDLL("advapi32.dll", use_last_error=True, winmode=0x800)
    ref = ct.POINTER(Credential)
    generic, local_machine, missing = 1, 2, 1168
    if action == "save":
        write = _function(api, "CredWriteW", w.BOOL, ref, w.DWORD)
        blob = ct.create_string_buffer(data)
        item = Credential(
            Type=generic,
            TargetName=target,
            UserName="DocuMind",
            CredentialBlobSize=len(data),
            CredentialBlob=ct.addressof(blob),
            Persist=local_machine,
        )
        try:
            if not write(ct.byref(item), 0):
                raise VaultError()
        finally:
            ct.memset(blob, 0, len(blob))
        return
    if action == "delete":
        delete = _function(api, "CredDeleteW", w.BOOL, w.LPCWSTR, w.DWORD, w.DWORD)
        if not delete(target, generic, 0) and ct.get_last_error() != missing:
            raise VaultError()
        return
    read = _function(
        api, "CredReadW", w.BOOL, w.LPCWSTR, w.DWORD, w.DWORD, ct.POINTER(ref)
    )
    free = _function(api, "CredFree", None, ct.c_void_p)
    ptr = ref()
    if not read(target, generic, 0, ct.byref(ptr)):
        if ct.get_last_error() == missing:
            return False
        raise VaultError()
    try:
        if action == "exists":
            return True
        item = ptr.contents
        if not item.CredentialBlob or not 0 < item.CredentialBlobSize <= 2560:
            raise VaultError()
        return ct.string_at(item.CredentialBlob, item.CredentialBlobSize).decode(
            "ascii"
        )
    finally:
        free(ptr)


def _constant(library, name):
    value = ct.c_void_p.in_dll(library, name).value
    if not value:
        raise VaultError()
    return value


def _callbacks(library, name):
    return ct.addressof(ct.c_byte.in_dll(library, name))


def _mac(action, target, data):
    cf = ct.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    sec = ct.CDLL("/System/Library/Frameworks/Security.framework/Security")
    ref = ct.c_void_p
    size = ct.c_long
    release = _function(cf, "CFRelease", None, ref)
    dictionary = _function(cf, "CFDictionaryCreateMutable", ref, ref, size, ref, ref)
    put = _function(cf, "CFDictionarySetValue", None, ref, ref, ref)
    string = _function(
        cf, "CFStringCreateWithCString", ref, ref, ct.c_char_p, ct.c_uint32
    )
    missing = -25300  # errSecItemNotFound
    with ExitStack() as refs:

        def own(obj):
            if not obj:
                raise VaultError()
            refs.callback(release, obj)
            return obj

        def mapping():
            return own(
                dictionary(
                    None,
                    0,
                    _callbacks(cf, "kCFTypeDictionaryKeyCallBacks"),
                    _callbacks(cf, "kCFTypeDictionaryValueCallBacks"),
                )
            )

        def constant(name):
            return _constant(sec, name)

        query = mapping()
        put(query, constant("kSecClass"), constant("kSecClassGenericPassword"))
        put(
            query,
            constant("kSecAttrService"),
            own(string(None, b"DocuMind", 0x08000100)),
        )
        put(
            query,
            constant("kSecAttrAccount"),
            own(string(None, target.encode(), 0x08000100)),
        )
        if action == "delete":
            status = _function(sec, "SecItemDelete", ct.c_int32, ref)(query)
            if status not in (0, missing):
                raise VaultError()
            return
        if action == "save":
            make = _function(cf, "CFDataCreate", ref, ref, ct.c_char_p, size)
            value = own(make(None, data, len(data)))
            attrs = mapping()
            put(attrs, constant("kSecValueData"), value)
            status = _function(sec, "SecItemUpdate", ct.c_int32, ref, ref)(query, attrs)
            if status == missing:
                put(query, constant("kSecValueData"), value)
                status = _function(sec, "SecItemAdd", ct.c_int32, ref, ref)(query, None)
            if status:
                raise VaultError()
            return
        flag = "kSecReturnAttributes" if action == "exists" else "kSecReturnData"
        put(query, constant(flag), _constant(cf, "kCFBooleanTrue"))
        result = ref()
        copy = _function(sec, "SecItemCopyMatching", ct.c_int32, ref, ct.POINTER(ref))
        status = copy(query, ct.byref(result))
        if status == missing:
            return False
        if status:
            raise VaultError()
        own(result)
        if action == "exists":
            return True
        size_of = _function(cf, "CFDataGetLength", size, ref)
        contents = _function(cf, "CFDataGetBytePtr", ref, ref)
        length = size_of(result)
        pointer = contents(result)
        if not pointer or not 0 < length <= 2560:
            raise VaultError()
        return ct.string_at(pointer, length).decode("ascii")
