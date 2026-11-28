"""Generate the Driftleaf app icons (no dependencies). Usage: python scripts/make_icons.py"""
import math, struct, zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "icons"
BG = (246, 241, 231); LEAF = (181, 84, 60); VEIN = (233, 180, 92)


def render(size, ss=4):
    n = size * ss
    acc = [[0, 0, 0] for _ in range(size * size)]
    c = n / 2
    # Leaf = intersection of two discs (a vesica), tilted 40 degrees, with a
    # midrib and a short stem poking out of the lower-left tip.
    half_len, r = n * 0.33, n * 0.38              # tip-to-centre length, disc radius
    off = math.sqrt(r * r - half_len * half_len)  # disc centres sit off the long axis
    ang = math.radians(-40)
    ca, sa = math.cos(ang), math.sin(ang)
    for y in range(n):
        for x in range(n):
            # rotate into leaf space: u along the leaf, v across it
            dx, dy = x - c, y - c
            u, v = dx * ca - dy * sa, dx * sa + dy * ca
            # slight curl: bend the leaf so it looks like it's drifting
            v += 0.0009 / ss * (u * u) - n * 0.03
            col = BG
            inside = (u ** 2 + (v - off) ** 2 < r * r) and (u ** 2 + (v + off) ** 2 < r * r)
            if inside:
                col = LEAF
                if abs(v) < n * 0.011 and u > -half_len * 0.95:
                    col = VEIN
                # side veins
                for k in (-0.45, -0.1, 0.25):
                    s = u - half_len * k
                    if 0 < s < n * 0.13 and abs(abs(v) - s * 0.85) < n * 0.008:
                        col = VEIN
            elif -half_len - n * 0.1 < u < -half_len + n * 0.02 and abs(v) < n * 0.012:
                col = LEAF  # stem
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
