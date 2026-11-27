"""Generate the app icons (no dependencies). Usage: python scripts/make_icons.py"""
import math, struct, zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "icons"
BG = (246, 241, 231); PETAL = (181, 84, 60); CORE = (233, 180, 92)

def render(size, ss=4):
    n = size * ss
    acc = [[0, 0, 0] for _ in range(size * size)]
    c = n / 2
    r_petal, d_petal, r_core = n * 0.15, n * 0.17, n * 0.085
    centers = [(c + d_petal * math.cos(a), c + d_petal * math.sin(a))
               for a in (k * 2 * math.pi / 6 - math.pi / 2 for k in range(6))]
    for y in range(n):
        for x in range(n):
            col = BG
            if any((x - px) ** 2 + (y - py) ** 2 < r_petal ** 2 for px, py in centers):
                col = PETAL
            if (x - c) ** 2 + (y - c) ** 2 < r_core ** 2:
                col = CORE
            a = acc[(y // ss) * size + x // ss]
            a[0] += col[0]; a[1] += col[1]; a[2] += col[2]
    k = ss * ss
    return [tuple(v // k for v in a) for a in acc]

def png(path, size):
    px = render(size)
    raw = b"".join(b"\x00" + bytes(v for p in px[y * size:(y + 1) * size] for v in p) for y in range(size))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) \
        + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.write_bytes(data)
    print("wrote", path)

OUT.mkdir(exist_ok=True)
for name, s in [("apple-touch-icon.png", 180), ("icon-192.png", 192), ("icon-512.png", 512)]:
    png(OUT / name, s)
