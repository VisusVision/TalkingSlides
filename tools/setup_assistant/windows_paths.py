"""Hold stable directory identities during a Windows clone."""
from __future__ import annotations

import ctypes
from contextlib import contextmanager
from ctypes import wintypes
from pathlib import Path


class _FileInformation(ctypes.Structure):
    _fields_ = [
        ("attributes", wintypes.DWORD),
        ("times", wintypes.FILETIME * 3),
        ("volume_serial", wintypes.DWORD),
        ("size_high", wintypes.DWORD),
        ("size_low", wintypes.DWORD),
        ("links", wintypes.DWORD),
        ("index_high", wintypes.DWORD),
        ("index_low", wintypes.DWORD),
    ]


@contextmanager
def directory_handle(path: Path, *, rename=False):
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    open_file = kernel.CreateFileW
    open_file.argtypes = [
        wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
        wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE,
    ]
    open_file.restype = wintypes.HANDLE
    # Open the directory itself, declining shared delete access while it is in use.
    handle = open_file(str(path), 0x80 | (0x10000 if rename else 0), 3, None, 3, 0x02200000, None)
    if handle == wintypes.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    close = kernel.CloseHandle
    close.argtypes = [wintypes.HANDLE]
    try:
        read = kernel.GetFileInformationByHandle
        read.argtypes = [wintypes.HANDLE, ctypes.POINTER(_FileInformation)]
        info = _FileInformation()
        if not read(handle, ctypes.byref(info)):
            raise ctypes.WinError(ctypes.get_last_error())
        if info.attributes & 0x400 or not info.attributes & 0x10:
            raise ValueError("A clone path became a reparse point or stopped being a directory.")
        yield handle
    finally:
        close(handle)


def rename_directory(handle, destination: Path) -> None:
    name = str(destination).encode("utf-16-le")

    class RenameInformation(ctypes.Structure):
        _fields_ = [
            ("flags", wintypes.DWORD),
            ("root", wintypes.HANDLE),
            ("name_bytes", wintypes.DWORD),
            ("name", ctypes.c_byte * (len(name) + 2)),
        ]

    info = RenameInformation()
    info.name_bytes = len(name)
    ctypes.memmove(ctypes.addressof(info) + RenameInformation.name.offset, name, len(name))
    rename = ctypes.WinDLL("kernel32", use_last_error=True).SetFileInformationByHandle
    rename.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    # FileRenameInfo with ReplaceIfExists = FALSE.
    if not rename(handle, 3, ctypes.byref(info), ctypes.sizeof(info)):
        raise ctypes.WinError(ctypes.get_last_error())
