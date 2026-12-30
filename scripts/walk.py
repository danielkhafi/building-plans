"""נתוני הליכתיות: רשת רחובות ושבילים, גובה, ושירותים, באריחים של 0.02 מעלות.

רחובות, פארקים, סופרים, מרפאות ובתי אוכל: OpenStreetMap (Geofabrik), רישיון ODbL.
מוסדות חינוך: משרד החינוך. תחנות: משרד התחבורה. שניהם מה-API של data.gov.il.
גובה: Copernicus DEM GLO-30 (מודל פני שטח, מוחלק כדי להקטין השפעת מבנים).
"""
import collections, datetime as dt, gzip, json, math, pathlib, shutil, sys, time, urllib.error, urllib.request
import numpy as np, osmium, rasterio
from scipy import ndimage
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from update import get, store, pick, ITM, GOV

OUT = pathlib.Path("walk_out"); PBF = "israel.osm.pbf"; STEP, Q = 0.02, 1e6
URL = "https://download.geofabrik.de/asia/israel-and-palestine-latest.osm.pbf"
NO = {"motorway", "motorway_link", "construction", "proposed", "raceway", "bus_guideway", "busway", "escape", "corridor", "elevator", "platform", "abandoned", "razed", "no", "rest_area", "services", "planned", "disused"}
FOOT = {"yes", "designated", "permissive", "destination"}

def fetch(url, path):
    """הורדה עם 5 ניסיונות. קובץ שלא קיים (404) לא מנסים שוב."""
    for i in range(5):
        try: return urllib.request.urlretrieve(url, path)
        except urllib.error.HTTPError as e:
            if e.code == 404 or i == 4: raise
        except (urllib.error.URLError, urllib.error.ContentTooShortError, ConnectionError, TimeoutError):
            if i == 4: raise
        time.sleep(20 * (i + 1))

def walkable(t):
    h, foot = t.get("highway"), t.get("foot")
    if not h or h in NO or t.get("area") == "yes": return False
    if foot in ("no", "private", "use_sidepath"): return False
    if foot in FOOT: return True
    if t.get("access") in ("no", "private", "military"): return False
    if h in ("trunk", "trunk_link"): return t.get("sidewalk") in ("both", "left", "right", "yes")
    if h == "cycleway": return False
    return True

def poi(t):
    a, s, l = t.get("amenity"), t.get("shop"), t.get("leisure")
    if s == "supermarket": return "super"
    if a in ("clinic", "doctors") or t.get("healthcare") in ("clinic", "centre", "doctor"): return "clinic"
    if a in ("restaurant", "cafe", "fast_food"): return "food"
    if l in ("park", "garden") and t.get("access") not in ("private", "no", "customers") and t.get("garden:type") not in ("residential", "private"): return "park"
def label(t): return (t.get("name:he") or t.get("name") or "")[:60]

class Dem:
    def __init__(s):
        s.g = {}
        for y in range(29, 34):
            for x in (34, 35):
                n = f"Copernicus_DSM_COG_10_N{y:02d}_00_E{x:03d}_00_DEM"
                try: fetch(f"https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif", n + ".tif")
                except Exception as e: print("dem", n, e); continue
                with rasterio.open(n + ".tif") as r: a = r.read(1).astype("float32"); s.g[(x, y)] = (a, r.bounds)
        # לחישובי צל: החלקה חזקה יותר, כדי שמגדלים לא ייראו כגבעות
        s.soft = {k: (ndimage.gaussian_filter(ndimage.percentile_filter(a, 20, size=5), 2), b) for k, (a, b) in s.g.items()}
        # אחוזון נמוך בחלון של כ-90 מ' ואז החלקה: קירוב לקרקע בין מבנים
        for k, (a, b) in s.g.items(): s.g[k] = (ndimage.gaussian_filter(ndimage.percentile_filter(a, 25, size=3), 1.2), b)
    def at(s, lon, lat, soft=False):
        z = np.full(len(lon), np.nan, "float32"); ix, iy = np.floor(lon).astype(int), np.floor(lat).astype(int)
        for (x, y), (a, b) in (s.soft if soft else s.g).items():
            m = (ix == x) & (iy == y)
            if m.any():
                h, w = a.shape; c = (lon[m] - b.left) / (b.right - b.left) * w - .5; r = (b.top - lat[m]) / (b.top - b.bottom) * h - .5
                z[m] = ndimage.map_coordinates(a, [r, c], order=1, mode="nearest")
        return z

def tile(lon, lat): return math.floor(lon / STEP + 1e-9), math.floor(lat / STEP + 1e-9)
def thin(p, tol):
    if len(p) < 3: return list(range(len(p)))
    k = math.cos(math.radians(p[0][1])); keep, st = {0, len(p) - 1}, [(0, len(p) - 1)]
    while st:
        a, b = st.pop(); x1, y1, x2, y2 = p[a][0] * k, p[a][1], p[b][0] * k, p[b][1]; dx, dy = x2 - x1, y2 - y1; L = math.hypot(dx, dy); best, at = 0, None
        for i in range(a + 1, b):
            x, y = p[i][0] * k, p[i][1]; d = abs(dx * (y1 - y) - (x1 - x) * dy) / L if L else math.hypot(x - x1, y - y1)
            if d > best: best, at = d, i
        if best > tol: keep.add(at); st += [(a, at), (at, b)]
    return sorted(keep)

def main():
    fetch(URL, PBF)
    stamp = osmium.io.Reader(PBF).header().get("osmosis_replication_timestamp") or ""
    ways, use, pois = [], collections.Counter(), []
    for o in osmium.FileProcessor(PBF).with_locations().with_areas().with_filter(osmium.filter.KeyFilter("highway", "amenity", "shop", "leisure", "healthcare")):
        t = o.tags
        if o.is_way():
            if walkable(t):
                r = [(n.ref, n.lon, n.lat) for n in o.nodes if n.location.valid()]
                if len(r) > 1: ways.append((r, 1 if t.get("highway") == "steps" else 0)); use.update(n[0] for n in r); use[r[0][0]] += 1; use[r[-1][0]] += 1
        elif o.is_node():
            c = poi(t)
            if c and c != "park": pois.append((c, label(t), [(o.lon, o.lat)]))
        elif o.is_area():
            c = poi(t)
            if not c: continue
            ring = [(n.lon, n.lat) for ring in o.outer_rings() for n in ring if n.location.valid()]
            if not ring: continue
            if c == "park":   # נקודות לאורך ההיקף, כדי למדוד לכניסה הקרובה ולא למרכז
                pts, last = [], None
                for a, b in zip(ring, ring[1:] + ring[:1]):
                    d = math.hypot((a[0] - b[0]) * .85, a[1] - b[1]) * 111195
                    for i in range(max(1, int(min(d, 5000) // 60))):
                        f = i / max(1, int(min(d, 5000) // 60)); p = (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
                        if last is None or math.hypot((p[0] - last[0]) * .85, p[1] - last[1]) * 111195 > 45: pts.append(p); last = p
                w, h = (max(p[i] for p in ring) - min(p[i] for p in ring) for i in (0, 1))
                if w * .85 * h * 111195 ** 2 < 400: continue   # פחות מכ-400 מ"ר: לא פארק
                pois.append((c, label(t), pts[:400]))
            else: pois.append((c, label(t), [(sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring))]))
    osm = collections.Counter(p[0] for p in pois); print("ways", len(ways), "pois", osm)

    # ---- מקורות רשמיים ----
    def rows(name):
        res = get(GOV, id=name).json()["result"]["resources"]; r = next(r for r in res if r.get("datastore_active")); out = []
        while True:
            d = get(GOV.replace("package_show", "datastore_search"), resource_id=r["id"], limit=10000, offset=len(out), sort="_id").json()["result"]; out += d["records"]
            if len(out) >= d["total"] or not d["records"]: break
        if len(out) != d["total"]: raise ValueError(f"{name}: {len(out)} מתוך {d['total']}")
        return out, (r.get("last_modified") or "")[:10]
    edu, edu_at = rows("mosdot_edu"); kinds, skipped, off = collections.Counter(), 0, collections.Counter()
    for r in edu:
        k = pick(r, "TEUR_TAT_SUG_MISGERET"); st = pick(r, "TEUR_SHLAV_HINUH"); kinds[(k, st)] += 1
        if pick(r, "TEUR_STATUS") != "פעיל" or not pick(r, "X"): continue
        c = "gan" if k in ("גן ילדים", "מעון יום") else "school" if re_school(k, st) else None
        if not c: continue
        if pick(r, "RAMAT_DIYUK_MIKUM") == "נמוכה": skipped += 1; continue   # ממוקם במרכז היישוב, לא בכתובת
        try: lon, lat = ITM.transform(float(r["X"]), float(r["Y"]))
        except ValueError: continue
        if 34 < lon < 36 and 29 < lat < 34: pois.append((c, pick(r, "SHEM_MOSAD")[:60], [(lon, lat)])); off[c] += 1
    print("edu", kinds.most_common(40), "skipped", skipped)
    bus, bus_at = rows("bus_stops")
    for r in bus:
        if pick(r, "StationTypeName") in ("תחנה רגילה", "מסוף", "מרכזית רציפים") and r.get("Lat") and r.get("Long"): pois.append(("bus", pick(r, "StationId"), [(float(r["Long"]), float(r["Lat"]))])); off["bus"] += 1
    print("official", off)
    if len(ways) < 200000 or off["bus"] < 20000 or off["school"] < 3000 or off["gan"] < 8000: raise SystemExit("נתונים חסרים, לא מפרסמים")

    # ---- רשת ----
    chains = []
    for r, fl in ways:
        s = 0
        for i in range(1, len(r)):
            if i == len(r) - 1 or use[r[i][0]] > 1:
                p = [(x[1], x[2]) for x in r[s:i + 1]]; p = [p[j] for j in thin(p, 1.8e-5)]; chains.append((p, fl)); s = i
    del ways, use
    n = sum(len(c[0]) for c in chains); lon = np.fromiter((p[0] for c in chains for p in c[0]), "float64", n); lat = np.fromiter((p[1] for c in chains for p in c[0]), "float64", n)
    dem = Dem(); z = dem.at(lon, lat); print("no height", float(np.isnan(z).mean()))
    if np.isnan(z).mean() > .02: raise SystemExit("חסר גובה, לא מפרסמים")
    print("chains", len(chains), "vertices", n, "no height", int(np.isnan(z).sum()))
    tiles = collections.defaultdict(lambda: {"c": [], "s": [], "p": []}); at = 0
    for p, fl in chains:
        h = z[at:at + len(p)]; at += len(p); cur, key = None, None
        for i in range(1, len(p)):
            k = tile((p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2)
            if k != key:
                if cur: emit(tiles[key], key, cur, fl)
                key, cur = k, [(p[i - 1], h[i - 1])]
            cur.append((p[i], h[i]))
        emit(tiles[key], key, cur, fl)
    for i, (c, name, pts) in enumerate(pois):
        by = collections.defaultdict(list)
        for x, y in pts: by[tile(x, y)].append((x, y))
        for k, q in by.items():
            if k in tiles: tiles[k]["p"].append([c, name, i] + [round(v) for x, y in q for v in ((x - k[0] * STEP) * Q, (y - k[1] * STEP) * Q)])
    shutil.rmtree(OUT, ignore_errors=True); OUT.mkdir(); size = 0
    N = 41
    for (x, y), t in tiles.items():
        gx, gy = np.meshgrid(x * STEP + np.arange(N) * STEP / (N - 1), y * STEP + np.arange(N) * STEP / (N - 1))   # שורה = קו רוחב, מדרום לצפון
        h = dem.at(np.minimum(gx.ravel(), 35.99999), gy.ravel(), True); t["g"] = [None if v != v else round(float(v) * 10) for v in h]
        b = gzip.compress(json.dumps(t, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0); size += len(b); (OUT / f"{x}_{y}.json.gz").write_bytes(b)
    meta = {"built": dt.datetime.now(dt.timezone.utc).isoformat()[:19] + "Z", "osm": stamp[:10], "edu": edu_at, "bus": bus_at, "step": STEP, "tiles": sorted(f"{x}_{y}" for x, y in tiles), "counts": {**osm, **off}, "edu_skipped": skipped, "no_height": round(float(np.isnan(z).mean()), 4)}
    (OUT / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":"))); print("tiles", len(tiles), "MB", size / 1e6)

def re_school(k, st): return k in ("בית ספר", "ישיבה קטנה", "ישיבה תיכונית", "תלמוד תורה", "אולפנה")   # בלי מרכזים, חוות ומכללות
def emit(t, key, pts, fl):
    """שרשרת: [x, y, z, dx, dy, dz, ...] ביחס לפינת האריח, במיליוניות מעלה ובדצימטרים."""
    ox, oy = key[0] * STEP, key[1] * STEP; out, px, py, pz = [], 0, 0, 0
    for (x, y), h in pts:
        a, b, c = round((x - ox) * Q), round((y - oy) * Q), 0 if h != h else round(float(h) * 10); out += [a - px, b - py, c - pz]; px, py, pz = a, b, c
    t["s" if fl else "c"].append(out)
if __name__ == "__main__": main()
