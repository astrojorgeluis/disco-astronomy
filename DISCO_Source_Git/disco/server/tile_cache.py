"""Byte-limited process LRU and disposable disk cache for source tiles."""

import hashlib
import os
import threading
from collections import OrderedDict
from pathlib import Path

import numpy as np


class TileCache:
    def __init__(self, folder, memory_bytes=32 * 1024 * 1024, disk_bytes=256 * 1024 * 1024):
        self.folder = Path(folder)
        self.memory_bytes, self.disk_bytes = memory_bytes, disk_bytes
        self.entries = OrderedDict()
        self.bytes = 0
        self.lock = threading.RLock()

    def get(self, key, compute):
        digest = hashlib.sha256(key.encode()).hexdigest()
        with self.lock:
            cached = self.entries.get(digest)
            if cached is not None:
                self.entries.move_to_end(digest)
                return cached
        path = self.folder / (digest + ".npy")
        try:
            result = np.load(path, allow_pickle=False)
            os.utime(path, None)
        except (OSError, ValueError):
            result = compute()
            try:
                self.folder.mkdir(parents=True, exist_ok=True)
                # Unique temp names make parallel requests safe.
                import tempfile

                with tempfile.NamedTemporaryFile(dir=self.folder, suffix=".tmp", delete=False) as f:
                    temp = f.name
                    np.save(f, result, allow_pickle=False)
                os.replace(temp, path)
                self._trim_disk()
            except OSError:
                pass  # Cache failure must never prevent image display.
        with self.lock:
            old = self.entries.pop(digest, None)
            if old is not None:
                self.bytes -= old.nbytes
            self.entries[digest] = result
            self.bytes += result.nbytes
            while self.bytes > self.memory_bytes and self.entries:
                _, victim = self.entries.popitem(last=False)
                self.bytes -= victim.nbytes
        return result

    def _trim_disk(self):
        with self.lock:
            files = sorted(self.folder.glob("*.npy"), key=lambda p: p.stat().st_mtime)
            size = sum(p.stat().st_size for p in files)
            for file in files:
                if size <= self.disk_bytes:
                    break
                try:
                    n = file.stat().st_size
                    file.unlink()
                    size -= n
                except OSError:
                    pass
