"""Build the Night sky genres: constellations, bright stars, deep-sky (Messier) objects.

Usage:  python scripts/fetch_sky.py

Each item is a Wikipedia lead (like the other knowledge genres) plus a star
chart drawn here as a small inline SVG from real star positions:
  - constellations: the stick figure, its brightest stars named, neighbouring
    constellations faint around it
  - stars and Messier objects: a ~30 degree patch of sky centred on the object,
    which is ringed, with nearby constellations labelled

Star data: d3-celestial by Olaf Frohn (BSD 3-clause), from the Hipparcos
catalogue: https://github.com/ofrohn/d3-celestial
"""
import json
import math
import re
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_wiki import api, paragraphs  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = ROOT / ".cache" / "sky"
SRC = "https://cdn.jsdelivr.net/gh/ofrohn/d3-celestial@master/data/"

W, H, PAD = 600, 420, 34
STAR_LIMIT = 5.2          # faintest background star drawn
FIELD = 0.55              # radians across for star / Messier charts (~31 degrees)


def load(name):
    f = CACHE / name
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        f.write_bytes(urllib.request.urlopen(SRC + name, timeout=60).read())
    return json.loads(f.read_text(encoding="utf-8"))


STARS = [(f["id"], *f["geometry"]["coordinates"], f["properties"]["mag"]) for f in load("stars.6.json")["features"]]
NAMES = load("starnames.json")
CONS = {f["id"]: f for f in load("constellations.json")["features"]}
LINES = {f["id"]: f["geometry"]["coordinates"] for f in load("constellations.lines.json")["features"]}
MESSIER = load("messier.json")["features"]
BOUNDS = {f["id"]: f["geometry"] for f in load("constellations.bounds.json")["features"]}

R = math.radians


def vec(ra, dec):
    ra, dec = R(ra), R(dec)
    return (math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec))


def radec(v):
    x, y, z = v
    n = math.sqrt(x * x + y * y + z * z)
    return math.degrees(math.atan2(y, x)), math.degrees(math.asin(z / n))


class Projection:
    """Stereographic projection around (ra0, dec0), east to the left as on a sky map."""

    def __init__(self, ra0, dec0):
        self.ra0, self.d0 = R(ra0), R(dec0)
        self.k, self.cx, self.cy = 1.0, W / 2, H / 2

    def raw(self, ra, dec):
        d, dra = R(dec), R(ra) - self.ra0
        cosc = math.sin(self.d0) * math.sin(d) + math.cos(self.d0) * math.cos(d) * math.cos(dra)
        if cosc < 0.2:
            return None
        k = 2 / (1 + cosc)
        x = k * math.cos(d) * math.sin(dra)
        y = k * (math.cos(self.d0) * math.sin(d) - math.sin(self.d0) * math.cos(d) * math.cos(dra))
        return -x, -y          # flip x (east left) and y (SVG y grows downward)

    def __call__(self, ra, dec):
        p = self.raw(ra, dec)
        if p is None:
            return None
        return self.cx + p[0] * self.k, self.cy + p[1] * self.k


def inside(p, m=0):
    return p and -m <= p[0] <= W + m and -m <= p[1] <= H + m


def path(polylines, proj):
    out = []
    for line in polylines:
        pts = [proj(ra, dec) for ra, dec in line]
        seg = []
        for p in pts + [None]:
            if p is not None and inside(p, 200):
                seg.append(p)
                continue
            if len(seg) > 1:
                out.append("M" + "L".join(f"{x:.0f} {y:.0f}" for x, y in seg))
            seg = []
    return "".join(out)


def radius(mag):
    return max(0.7, min(6.0, 3.9 - 0.62 * mag))


def star_name(hid):
    n = NAMES.get(str(hid)) or {}
    return n.get("name") or ""


def chart(proj, focus=None, ring=None, ring_label=None, label_stars=4, label_cons=False):
    """SVG text. focus: constellation id drawn bright; others faint."""
    parts = []
    others = "".join(path(LINES[c], proj) for c in LINES if c != focus)
    if others:
        parts.append(f'<path class="o" d="{others}"/>')
    if focus:
        parts.append(f'<path class="l" d="{path(LINES[focus], proj)}"/>')

    dots, labels = [], []
    named = []
    for hid, ra, dec, mag in STARS:
        if mag > STAR_LIMIT:
            continue
        p = proj(ra, dec)
        if not inside(p, 4):
            continue
        dots.append(f'<circle cx="{p[0]:.0f}" cy="{p[1]:.0f}" r="{radius(mag):.1f}"/>')
        nm = star_name(hid)
        con = (NAMES.get(str(hid)) or {}).get("c")
        if nm and mag < 3.6 and (focus is None or con == focus):
            named.append((mag, nm, p))
    parts.append('<g class="s">' + "".join(dots) + "</g>")

    for mag, nm, p in sorted(named)[:label_stars]:
        if ring_label and nm == ring_label:
            continue
        anchor = ' text-anchor="end"' if p[0] > W - 90 else ""
        dx = -8 if anchor else 8
        labels.append(f'<text x="{p[0] + dx:.0f}" y="{p[1] + 4:.0f}"{anchor}>{nm}</text>')

    if label_cons:
        for cid, f in CONS.items():
            ra, dec = f["geometry"]["coordinates"]
            p = proj(ra, dec)
            name = f["properties"]["name"].upper()
            half = len(name) * 4.6 + 6          # ~half the label width at 12px with letter-spacing
            if p and half <= p[0] <= W - half and 18 <= p[1] <= H - 10:
                labels.append(f'<text class="c" x="{p[0]:.0f}" y="{p[1]:.0f}" text-anchor="middle">'
                              f'{name}</text>')
    if ring:
        p = proj(*ring)
        parts.append(f'<circle class="h" cx="{p[0]:.0f}" cy="{p[1]:.0f}" r="11"/>')
        if ring_label:
            anchor = ' text-anchor="end"' if p[0] > W - 120 else ""
            dx = -16 if anchor else 16
            labels.append(f'<text class="hl" x="{p[0] + dx:.0f}" y="{p[1] + 5:.0f}"{anchor}>{ring_label}</text>')
    parts.append('<g class="t">' + "".join(labels) + "</g>")
    return f'<svg class="sky" viewBox="0 0 {W} {H}" role="img">' + "".join(parts) + "</svg>"


def constellation_chart(cid):
    pts = [(ra, dec) for line in LINES[cid] for ra, dec in line]
    vs = [vec(ra, dec) for ra, dec in pts]
    c = radec(tuple(sum(v[i] for v in vs) for i in range(3)))
    proj = Projection(*c)
    raw = [proj.raw(ra, dec) for ra, dec in pts]
    raw = [p for p in raw if p]
    xs, ys = [p[0] for p in raw], [p[1] for p in raw]
    w, h = max(max(xs) - min(xs), 0.16), max(max(ys) - min(ys), 0.12)   # zoom cap for tiny ones (Sagitta, Crux)
    proj.k = min((W - 2 * PAD) / w, (H - 2 * PAD) / h)
    proj.cx = W / 2 - (max(xs) + min(xs)) / 2 * proj.k
    proj.cy = H / 2 - (max(ys) + min(ys)) / 2 * proj.k
    return chart(proj, focus=cid)


def locator_chart(ra, dec, label, focus=None):
    proj = Projection(ra, dec)
    proj.k = W / FIELD
    return chart(proj, focus=focus, ring=(ra, dec), ring_label=label, label_stars=3, label_cons=True)


# ---------------------------------------------------------------- Wikipedia
def leads(candidates, accept=lambda p: True):
    """candidates: list of (key, [title options]); returns {key: page} for the first acceptable title."""
    found, pending = {}, list(candidates)
    rnd = 0
    while pending and rnd < 3:
        batch_titles = {}
        for key, opts in pending:
            if rnd < len(opts):
                batch_titles.setdefault(opts[rnd], []).append(key)
        titles = list(batch_titles)
        for i in range(0, len(titles), 20):
            chunk = titles[i:i + 20]
            res = api({"prop": "extracts|description|pageprops", "exintro": 1, "explaintext": 1, "exlimit": 20,
                       "titles": "|".join(chunk)})
            alias = {}
            for k in ("normalized", "redirects"):
                for r in res["query"].get(k, []):
                    alias[r["from"]] = r["to"]
            pages = {p["title"]: p for p in res["query"].get("pages", []) if "missing" not in p}
            for t in chunk:
                tt = t
                while tt in alias:
                    tt = alias[tt]
                p = pages.get(tt)
                if p and "disambiguation" not in (p.get("pageprops") or {}) and accept(p):
                    for key in batch_titles[t]:
                        found.setdefault(key, p)
            time.sleep(2.0)
        pending = [(k, o) for k, o in pending if k not in found]
        rnd += 1
    return found


def item(p, svg, meta, maxp=5):
    paras = paragraphs(p.get("extract", ""))[:maxp]
    return {"id": f"w{p['pageid']}", "t": p["title"], "d": p.get("description", ""),
            "x": "\n\n".join(paras), "m": meta, "svg": svg}


def write(name, items):
    out = DATA / f"{name}.json"
    out.write_text(json.dumps({"type": "wiki", "items": items}, ensure_ascii=False, separators=(",", ":")),
                   encoding="utf-8")
    print(f"{name}: {len(items)} items, {out.stat().st_size // 1024} KB")


MESSIER_TYPES = {"gc": "Globular cluster", "oc": "Open cluster", "pn": "Planetary nebula", "snr": "Supernova remnant",
                 "en": "Emission nebula", "rn": "Reflection nebula", "bn": "Nebula", "dn": "Dark nebula",
                 "sg": "Spiral galaxy", "eg": "Elliptical galaxy", "ig": "Irregular galaxy", "lg": "Lenticular galaxy",
                 "s0": "Lenticular galaxy", "sd": "Dwarf galaxy", "e": "Elliptical galaxy", "i": "Irregular galaxy",
                 "s": "Spiral galaxy", "ds": "Double star", "as": "Asterism", "pos": "Star cloud", "sc": "Star cloud",
                 "c+n": "Cluster and nebula", "sfr": "Star-forming nebula"}


def con_id(ra, dec):
    """IAU constellation containing the point.

    The official boundaries run along lines of right ascension and declination,
    so a point-in-polygon test in (RA, Dec) works, with RA unwrapped around the
    point. Casting the ray north means a polygon wrapped around the north
    celestial pole (Ursa Minor) has its answer inverted.
    """
    def contains(ring):
        pts = [(((r - ra + 180) % 360) - 180, d) for r, d in ring]
        wind, hit = 0.0, False
        for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]):
            dx = ((x2 - x1 + 180) % 360) - 180
            wind += dx
            if abs(x2 - x1) > 180:           # edge jumps across RA = point + 180 deg
                continue
            if (x1 > 0) != (x2 > 0) and y1 + (0 - x1) * (y2 - y1) / (x2 - x1) > dec:
                hit = not hit
        if abs(wind) > 180 and sum(y for _, y in pts) > 0:
            hit = not hit                     # ring circles the north pole
        return hit

    for cid, g in BOUNDS.items():
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        if any(contains(poly[0]) for poly in polys):
            return cid if cid in LINES else cid[:3]
    v = vec(ra, dec)  # fallback: nearest stick figure
    return max(LINES, key=lambda c: max(sum(a * b for a, b in zip(v, vec(r, d))) for l in LINES[c] for r, d in l))


def con_of(ra, dec):
    return CONS[con_id(ra, dec)]["properties"]["name"]


def main():
    # Constellations
    ids = [c for c in CONS if c in LINES]
    pages = leads([(c, [f"{CONS[c]['properties']['name']} (constellation)", CONS[c]["properties"]["name"]])
                   for c in ids],
                  accept=lambda p: "constellation" in (p.get("description", "") + p.get("extract", "")[:300]).lower())
    items = []
    for c in sorted(ids, key=lambda c: int(CONS[c]["properties"].get("rank", 9)) * 100 +
                    ids.index(c)):
        if c not in pages:
            print("  ! no article for", CONS[c]["properties"]["name"])
            continue
        meta = {"1": "Major constellation", "2": "Constellation", "3": "Faint constellation"}.get(
            str(CONS[c]["properties"].get("rank")), "Constellation")
        it = item(pages[c], constellation_chart(c), meta)
        it["t"] = CONS[c]["properties"]["name"]
        items.append(it)
    write("sky-constellations", items)

    # Bright named stars (brightest first)
    bright = sorted((mag, hid, ra, dec) for hid, ra, dec, mag in STARS if mag <= 2.6 and star_name(hid))
    keys = [(str(hid), [f"{star_name(hid)} (star)", star_name(hid)]) for _, hid, _, _ in bright]
    starish = re.compile(r"\bstar|binary|giant|dwarf|system\b", re.I)
    pages = leads(keys, accept=lambda p: bool(starish.search(p.get("description", "") + " " +
                                                               p.get("extract", "")[:200])))
    items = []
    for mag, hid, ra, dec in bright:
        p = pages.get(str(hid))
        if not p:
            print("  ! no article for", star_name(hid))
            continue
        con = NAMES[str(hid)].get("c")
        con_name = CONS[con]["properties"]["name"] if con in CONS else con_of(ra, dec)
        svg = locator_chart(ra, dec, star_name(hid), focus=con if con in LINES else None)
        items.append(item(p, svg, f"Magnitude {mag:.1f} · in {con_name}"))
    write("sky-stars", items)

    # Messier objects
    keys = [(f["id"], [f"Messier {f['id'][1:]}"]) for f in MESSIER]
    pages = leads(keys)
    items = []
    for f in MESSIER:
        p = pages.get(f["id"])
        if not p:
            print("  ! no article for", f["id"])
            continue
        ra, dec = f["geometry"]["coordinates"]
        pr = f["properties"]
        kind = MESSIER_TYPES.get(pr.get("type", ""), "Deep-sky object")
        cid = con_id(ra, dec)
        con = CONS[cid]["properties"]["name"]
        svg = locator_chart(ra, dec, f["id"], focus=cid)
        it = item(p, svg, f"{f['id']} · {kind} · in {con}")
        items.append(it)
    write("sky-deep", items)


if __name__ == "__main__":
    main()
