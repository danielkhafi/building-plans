"""מבנים קיימים לתצוגת תלת־ממד, באריחים של 0.02 מעלות.

קווי מתאר, גובה וקומות: OpenStreetMap (Geofabrik), ODbL. קומות בבאר שבע: עיריית באר שבע, data.gov.il.
תל אביב לא נשמרת כאן: האתר שולף אותה ישירות מהעירייה.
כל מבנה: [מקור, ערך, [x,y,dx,dy...]]. מקור: 0 חסר, 1 גובה מ-OSM (מטרים), 2 קומות מ-OSM, 3 קומות מעיריית באר שבע.
"""
import collections, datetime as dt, json, math, pathlib, re, shutil, sys, time, urllib.error, urllib.request
import osmium
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from update import get, GOV

OUT, PBF, STEP, Q = pathlib.Path("bld_out"), "israel.osm.pbf", 0.02, 1e6
URL = "https://download.geofabrik.de/asia/israel-and-palestine-latest.osm.pbf"
SKIP = {"no", "demolished", "razed", "ruins", "collapsed", "construction", "proposed"}

def number(s, lo, hi):
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(m|meters?|מ'?)?\s*", s or "")
    return float(m[1]) if m and lo <= float(m[1]) <= hi else None

def main():
    for i in range(5):
        try: urllib.request.urlretrieve(URL, PBF); break
        except (urllib.error.URLError, urllib.error.ContentTooShortError, ConnectionError, TimeoutError):
            if i == 4: raise
            time.sleep(20 * (i + 1))
    stamp = osmium.io.Reader(PBF).header().get("osmosis_replication_timestamp") or ""
    B = []
    for o in osmium.FileProcessor(PBF).with_locations().with_areas().with_filter(osmium.filter.KeyFilter("building")):
        if not o.is_area() or o.tags.get("building") in SKIP or o.tags.get("location") == "underground": continue
        t = o.tags; h = number(t.get("height"), 2, 400); f = number(t.get("building:levels"), 1, 100)
        src, val = (1, h) if h else (2, f) if f else (0, 0)
        for ring in o.outer_rings():
            r = [(n.lon, n.lat) for n in ring if n.location.valid()]
            if len(r) >= 4: B.append([src, val, r])
    print("buildings", len(B), collections.Counter(b[0] for b in B))

    # ---- באר שבע: נקודה עם מספר קומות לכל מבנה ----
    RID, pts, bs = "676cfeb1-d257-4870-9d93-26c1aeced98b", [], {}
    try:
        while True:
            d = get(GOV.replace("package_show", "datastore_search"), resource_id=RID, limit=10000, offset=len(pts), sort="_id").json()["result"]; pts += d["records"]
            if len(pts) >= d["total"] or not d["records"]: break
        if len(pts) != d["total"]: raise ValueError("רשימה חלקית")
        grid = collections.defaultdict(list)
        for i, b in enumerate(B):
            xs, ys = [p[0] for p in b[2]], [p[1] for p in b[2]]
            if 34.7 < xs[0] < 34.9 and 31.15 < ys[0] < 31.35:
                for gx in range(int(min(xs) * 1000), int(max(xs) * 1000) + 1):
                    for gy in range(int(min(ys) * 1000), int(max(ys) * 1000) + 1): grid[gx, gy].append(i)
        def inside(p, r):
            c = False
            for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]):
                if (y1 > p[1]) != (y2 > p[1]) and p[0] < (x2 - x1) * (p[1] - y1) / (y2 - y1) + x1: c = not c
            return c
        hit = {}
        for p in pts:
            f = p.get("floors") or 0
            if not 1 <= f <= 100: continue
            for i in grid.get((int(p["lon"] * 1000), int(p["lat"] * 1000)), []):
                if inside((p["lon"], p["lat"]), B[i][2]): hit[i] = max(hit.get(i, 0), f); break
        for i, f in hit.items(): B[i][0], B[i][1] = 3, f
        bs = {"rows": len(pts), "matched": len(hit)}; print("באר שבע", bs)
    except Exception as e: bs = {"error": str(e)[:120]}; print("באר שבע נכשלה", e)

    if len(B) < 300000: raise SystemExit("מעט מדי מבנים, לא מפרסמים")
    tiles = collections.defaultdict(list)
    for s, v, r in B:
        x = (min(p[0] for p in r) + max(p[0] for p in r)) / 2; y = (min(p[1] for p in r) + max(p[1] for p in r)) / 2
        tx, ty = math.floor(x / STEP + 1e-9), math.floor(y / STEP + 1e-9); out, px, py = [], round(tx * STEP * Q), round(ty * STEP * Q)
        if r[0] == r[-1]: r = r[:-1]
        for lon, lat in r: a, b = round(lon * Q), round(lat * Q); out += [a - px, b - py]; px, py = a, b
        tiles[tx, ty].append([s, round(v, 1) if v % 1 else int(v), out])
    shutil.rmtree(OUT, ignore_errors=True); OUT.mkdir()
    for (x, y), b in tiles.items(): (OUT / f"b_{x}_{y}.json").write_text(json.dumps(b, separators=(",", ":")))
    c = collections.Counter(b[0] for b in B)
    (OUT / "meta.json").write_text(json.dumps({"checked": dt.datetime.now(dt.timezone.utc).isoformat()[:19] + "Z", "osm": stamp, "total": len(B), "missing": c[0], "height": c[1], "levels": c[2], "br7": bs, "tiles": sorted(f"{x}_{y}" for x, y in tiles)}, ensure_ascii=False))
    print("tiles", len(tiles), "MB", sum(f.stat().st_size for f in OUT.iterdir()) / 1e6)

if __name__ == "__main__": main()
