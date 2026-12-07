"""Contain native children before their first instruction on Windows."""
from __future__ import annotations

import ctypes
from ctypes import wintypes


class _BasicLimits(ctypes.Structure):
    _fields_ = [
        ("process_time", ctypes.c_longlong),
        ("job_time", ctypes.c_longlong),
        ("flags", wintypes.DWORD),
        ("min_working_set", ctypes.c_size_t),
        ("max_working_set", ctypes.c_size_t),
        ("active_process_limit", wintypes.DWORD),
        ("affinity", ctypes.c_size_t),
        ("priority_class", wintypes.DWORD),
        ("scheduling_class", wintypes.DWORD),
    ]


class _ExtendedLimits(ctypes.Structure):
    _fields_ = [
        ("basic", _BasicLimits),
        ("io_counters", ctypes.c_ulonglong * 6),
        ("memory_limits", ctypes.c_size_t * 4),
    ]


class WindowsJob:
    creation_flag = 0x00000004  # CREATE_SUSPENDED

    def __init__(self) -> None:
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self._close = kernel.CloseHandle
        self._close.argtypes = [wintypes.HANDLE]
        create = kernel.CreateJobObjectW
        create.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        create.restype = wintypes.HANDLE
        self._handle = create(None, None)
        if not self._handle:
            raise ctypes.WinError(ctypes.get_last_error())
        configure = kernel.SetInformationJobObject
        configure.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        limits = _ExtendedLimits()
        limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not configure(self._handle, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
            error = ctypes.WinError(ctypes.get_last_error())
            self.close()
            raise error
        self._assign = kernel.AssignProcessToJobObject
        self._assign.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        self._resume = ctypes.WinDLL("ntdll").NtResumeProcess
        self._resume.argtypes = [wintypes.HANDLE]

    def start(self, process) -> None:
        # Popen closes the primary thread handle. Resume only after job assignment.
        handle = int(process._handle)
        if not self._assign(self._handle, handle):
            raise ctypes.WinError(ctypes.get_last_error())
        if self._resume(handle) != 0:
            raise OSError("Could not resume the contained process.")

    def close(self) -> None:
        if self._handle:
            self._close(self._handle)
            self._handle = None
