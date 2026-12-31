"""עדכון יומי של שכבות התחבורה. כותב data/*.geojson (WGS84) ו-data/status.json.

הגאומטריה: עותק "גרסאות לעם" (over.org.il) של קובצי משרד התחבורה.
תאריך העדכון הרשמי: ממשק ה-API של data.gov.il.
אם שכבה נכשלת, הקובץ הקודם נשאר והתקלה נרשמת ב-status.json.
"""
import datetime as dt, gzip, json, math, pathlib, re, sys, time
import requests
from pyproj import Transformer

OUT = pathlib.Path(__file__).resolve().parent.parent / "data"; OUT.mkdir(exist_ok=True)
OVER, GOV = "https://www.over.org.il", "https://data.gov.il/api/3/action/package_show"
S = requests.Session(); S.headers["User-Agent"] = "building-plans-map/1.0 (+https://github.com/danielkhafi/building-plans)"
ITM = Transformer.from_crs(2039, 4326, always_xy=True)
NOW = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
EX, CO, AP, PL, UN = "existing", "construction", "approved", "planned", "unknown"
last = 0.0

def get(url, **params):
    """בקשה עם השהיה (המגבלה היא 20 בדקה), וניסיון נוסף רק בתקלת שרת."""
    global last
    for attempt in range(3):
        time.sleep(max(0, last + 4 - time.time())); last = time.time()
        try: r = S.get(url, params=params, timeout=120)
        except requests.RequestException:
            if attempt == 2: raise
            continue
        if r.status_code == 429 and attempt < 2: time.sleep(min(120, int(r.headers.get("Retry-After") or 60))); continue
        if r.status_code >= 500 and attempt < 2: time.sleep(10); continue
        r.raise_for_status(); return r

catalogue = None
def current(prefix):
    """שם הטבלה משתנה כשנקלטת גרסה חדשה. מחפש את הנוכחית לפי אותו מאגר, ורק עם גאומטריה."""
    global catalogue
    if catalogue is None: catalogue = get(f"{OVER}/api/tables").json()["tables"]
    c = [t["table"] for t in sorted(catalogue, key=lambda t: "SHP" not in (t.get("title") or "")) if t["table"].startswith(prefix) and (t.get("field_flags") or {}).get("has_geometry")]
    if not c: raise RuntimeError("אין כרגע טבלה עם גאומטריה במאגר " + prefix)
    return c[0]

def table(name, retry=True):
    try: return rows(name)
    except requests.HTTPError as e:
        if e.response.status_code != 404 or not retry: raise
    prefix = re.match(r"append_.+?_[0-9a-f]{8}(?=_|$)", name).group(0)
    return table(current(prefix), False)

def rows(name):
    feats, off = [], 0
    while True:
        d = get(f"{OVER}/api/tables/{name}/features", limit=1000, offset=off).json()
        feats += d["features"]
        if not d.get("exceededTransferLimit") or not d["features"]: return feats
        off += len(d["features"])

def archived(dataset):
    """הקובץ האחרון ששמור בארכיון. מחזיר גם מתי נקלט."""
    v = get(f"{OVER}/api/v1/datasets/{dataset}/versions").json()
    for x in sorted(v if isinstance(v, list) else v.get("items") or v.get("versions") or [], key=lambda x: -x["version_number"]):
        for r in x.get("resources") or []:
            if r["name"] == "_geojson":
                b = get(r["download_url"]).content
                return json.loads(gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b)["features"], (x.get("detected_at") or x.get("metadata_modified") or "")[:10]
    raise RuntimeError("אין קובץ בארכיון")

def official(name):
    r = get(GOV, id=name).json()["result"]
    d = [x.get("last_modified") or "" for x in r["resources"] if re.search(r"csv|zip|shp|km", x["format"] or "", re.I)]
    return max(d)[:10] or None

# ---------- גאומטריה ----------
def fix(c):
    if isinstance(c[0], (int, float)):
        x, y = c[0], c[1]
        if abs(x) > 180: x, y = ITM.transform(x, y)
        return [round(x, 5), round(y, 5)]
    return [fix(p) for p in c]
def flat(c): return [c] if isinstance(c[0], (int, float)) else [q for p in c for q in flat(p)]
def thin(line, tol=2e-5):
    """דילול של כ-2 מטר (דאגלס-פויקר)."""
    if len(line) < 3: return line
    keep, stack = {0, len(line) - 1}, [(0, len(line) - 1)]
    while stack:
        a, b = stack.pop(); (x1, y1), (x2, y2) = line[a], line[b]; L = math.hypot(x2 - x1, y2 - y1); best, at = 0, None
        for i in range(a + 1, b):
            x, y = line[i]; d = abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / L if L else math.hypot(x - x1, y - y1)
            if d > best: best, at = d, i
        if best > tol: keep.add(at); stack += [(a, at), (at, b)]
    return [line[i] for i in sorted(keep)]
def feat(g, kind, status, raw, **p):
    if not g or not g.get("coordinates"): return None
    t, c = g["type"], fix(g["coordinates"])
    if kind == "stop":
        pts = flat(c); g = {"type": "Point", "coordinates": pts[0]}
    else:
        g = {"type": "MultiLineString", "coordinates": [thin(l) for l in ([c] if t == "LineString" else c)]}
    if not all(33.5 < x < 36.5 and 29 < y < 34 for x, y in flat(g["coordinates"])): raise ValueError("קואורדינטות מחוץ לישראל")
    return {"type": "Feature", "geometry": g, "properties": {"k": kind, "s": status, "r": raw, **{a: b for a, b in p.items() if b not in (None, "")}}}
def txt(v): v = re.sub(r"\s+", " ", str(v if v is not None else "")).replace('""', '"').strip(); return "" if v.lower() in ("none", "nan", "null", "<null>", "-1") else v
def month(v):
    m = re.match(r"(20\d\d)(\d\d)", txt(v)); return f"{int(m[2])}/{m[1]}" if m and 1 <= int(m[2]) <= 12 else ""
def pick(p, *names):
    low = {k.lower(): v for k, v in p.items()}
    for n in names:
        if txt(low.get(n.lower())): return txt(low[n.lower()])
    return ""
def cls(raw, table_):
    """מיפוי לפי הערכים שבמקור בלבד. ערך שלא מוכר מסומן "לא ידוע"."""
    for key, s in table_:
        if raw.startswith(key): return s
    return UN
def metres(a, b):
    k = math.cos(math.radians((a[1] + b[1]) / 2)); return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111195

def to_line(p, g):
    best, k = 1e9, math.cos(math.radians(p[1]))
    for l in ([g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]):
        l = fix(l)
        for a, b in zip(l, l[1:]):
            ax, ay, bx, by = (a[0] - p[0]) * k, a[1] - p[1], (b[0] - p[0]) * k, b[1] - p[1]; dx, dy = bx - ax, by - ay; q = dx * dx + dy * dy
            t = 0 if not q else max(0, min(1, -(ax * dx + ay * dy) / q)); best = min(best, math.hypot(ax + t * dx, ay + t * dy) * 111195)
    return best
def store(name):
    """טבלה מלאה מה-API הרשמי של data.gov.il."""
    res = get(GOV, id=name).json()["result"]["resources"]; rid = next(r["id"] for r in res if r.get("datastore_active"))
    d = get(GOV.replace("package_show", "datastore_search"), resource_id=rid, limit=5000).json()["result"]
    if len(d["records"]) != d["total"]: raise ValueError(f"{name}: התקבלו {len(d['records'])} מתוך {d['total']}")
    return d["records"]

# ---------- שכבות ----------
def lrt():
    """הקובץ הארצי מתעדכן באיחור, ולכן מה שפעיל נקבע לפי שני מאגרי "הרשת הפעילה" של משרד התחבורה."""
    LINE = [("קיים", EX), ("ביצוע", CO), ("תכנון", PL)]; same = lambda t: t.replace("וו", "ו")
    active, tracks = store("lrt_stations_area"), {same(pick(r, "RAILNAME")) for r in store("lrt_track_segments") if pick(r, "STATUS") == "מסילה קיימת"}
    if len(active) < 50: raise ValueError(f"רק {len(active)} תחנות פעילות במקור")
    out, by, opened, swapped, doubt = [], {}, 0, 0, 0
    lines = table("append_lrt_line_2c1dcc6b")
    for f in lines:
        p = f["properties"]; raw = pick(p, "STATUS"); raw = "תכנון מפורט" if raw == "תכנון מפור" else raw   # המקור קוטע ל-10 תווים
        ends = [same(pick(p, "START_")), same(pick(p, "DESTNATION"))]; st, x = cls(raw, LINE), ""
        if st != EX and all(ends) and any(all(e in t for e in ends) for t in tracks): st, x = EX, "מופיע כמסילה קיימת במאגר הרשת הפעילה"; opened += 1
        out.append(feat(f["geometry"], "line", st, raw, n=(lambda n: n if n.startswith("קו") else "קו " + n)(pick(p, "NAME")), a=pick(p, "MTR_AREA"), d=" - ".join(e for e in (pick(p, "START_"), pick(p, "DESTNATION")) if e), m=month(pick(p, "YEARMONTH")), x=x))
        if st != EX: by.setdefault((pick(p, "NAME"), pick(p, "MTR_AREA")), set()).add(raw)
    pts = []
    for r in active:
        q = list(ITM.transform(float(r["X"]), float(r["Y"]))); pts.append(q); y = pick(r, "YEAROPEN")[:4]
        out.append(feat({"type": "Point", "coordinates": q}, "stop", EX, "קיימת", n=pick(r, "STATIONN"), l="אדום", a="מטרופולין " + pick(r, "METROPOLIN"), o=f"נפתחה ב-{y}" if y else "", m="/".join(pick(r, "D_UPDATE").split("/")[1:]).lstrip("0")))
    for f in table("append_lrt_stat_b4aacea3_b2ca8ac5"):
        p = f["properties"]; raw = pick(p, "STATUS"); key = (pick(p, "LINE"), pick(p, "MTR_AREA")); pt = flat(fix(f["geometry"]["coordinates"]))[0]
        red = raw == "קיימת" or "אדום" in key[0].split("_")
        if red and min(metres(pt, q) for q in pts) < 200: swapped += raw != "קיימת"; continue   # כבר מוצגת מהמאגר הפעיל
        st, s_, x = by.get(key, set()), cls(raw, [("קיימת", EX), ("מתוכננת", PL)]), ""
        on = [g for g in lines if pick(g["properties"], "STATUS") == "קיים" and (pick(g["properties"], "NAME"), pick(g["properties"], "MTR_AREA")) == key]
        if raw != "קיימת" and on and min(to_line(pt, g["geometry"]) for g in on) < 60: s_, x = UN, "על קו פעיל, אבל לא מופיעה במאגר הרשת הפעילה"; doubt += 1
        elif raw == "קיימת": s_, x = UN, "לא מופיעה במאגר הרשת הפעילה"; doubt += 1
        elif len(st) == 1: x = f"סטטוס הקו במקור: {next(iter(st))}"
        out.append(feat(f["geometry"], "stop", s_, raw, n=pick(p, "STAT_NAME"), l=key[0], a=key[1], m=month(pick(p, "YEARMONTH")), x=x))
    return out, {"notes": [f"{len(active)} התחנות הקיימות הן לפי מאגר הרשת הפעילה. בקובץ הארצי, {swapped} מהן ו-{opened} מהקווים הפעילים עדיין מסומנים כמתוכננים"] + ([f"{doubt} תחנות מסומנות כלא ידוע בגלל סתירה בין המאגרים"] if doubt else [])}
def metro():
    raw = "מתוכנן (לפי תיאור המאגר)"; out = []
    for f in table("append_metro_line_90b23bd7"):
        p = f["properties"]; out.append(feat(f["geometry"], "line", PL, raw, n=pick(p, "NAME"), d=pick(p, "DESCRPTION"), m=month(pick(p, "YEARMONTH"))))
    for f in table("govmap_210536_8b97803b_43be906f"):
        p = f["properties"]; out.append(feat(f["geometry"], "stop", PL, raw, n=pick(p, "name"), l=pick(p, "line"), m=month(pick(p, "yearmonth"))))
    return out, {}
def rail():
    LINE = [("קיימת", EX), ("בבניה", CO), ("מאושר", AP), ("מתוכנן", PL)]
    out, stops, old, dup = [], [], 0, 0
    for f in table("govmap_240752_bad7af62_5cd291bd"):
        p = f["properties"]; raw = pick(p, "status_nam")
        if raw == "היסטורי": old += 1; continue
        out.append(feat(f["geometry"], "line", cls(raw, LINE), raw, n=pick(p, "note"), d=pick(p, "data_sourc"), p=pick(p, "plan_num")))
    for f in table("govmap_240756_11323df1_2054dc70"):
        p = f["properties"]; raw = pick(p, "status_1")
        x = feat(f["geometry"], "stop", cls(raw, [("נוסעים", EX), ("בבניה", CO)]), "תחנת נוסעים פעילה" if raw == "נוסעים" else raw, n=pick(p, "asset_name")); out.append(x); stops.append(x["geometry"]["coordinates"])
    for f in table("append_rail_strat_station_1ec26577_d92803f7"):
        p = f["properties"]; y = pick(p, "YEAR")[:4]; x = feat(f["geometry"], "stop", PL if y > str(NOW.year) else UN, "בתכנית האסטרטגית לרכבת (2016)", n=pick(p, "STAT_NAMEH", "NAME"), o=f"שנת יעד בתכנית מ-2016: {y}" if y else "")
        if min(metres(x["geometry"]["coordinates"], s) for s in stops) < 600: dup += 1; continue
        out.append(x)
    return out, {"notes": [f"{old} מסילות היסטוריות לא מוצגות", f"{dup} תחנות מהתכנית האסטרטגית לא מוצגות, כי יש תחנה פעילה או בבנייה עד 600 מ' מהן"]}
def brt():
    fs, at = archived("0609c687-a052-4601-83b8-3540a809f317"); out = []
    for f in fs:
        p = f["properties"]; raw = pick(p, "STATUS")
        out.append(feat(f["geometry"], "line", CO if raw == "בביצוע" else PL if re.search("תכנון|ישימות", raw) else UN, raw, n=pick(p, "NAME") or "קו " + pick(p, "LINE", "NUM_LINES"), d=" - ".join(x for x in (pick(p, "ORIGIN"), pick(p, "DESTNATION")) if x), m=pick(p, "date")))
    return out, {"copy": at}
def busway():
    out, gone = [], 0
    for f in table("append_nataz_kayam_7062fbba"):
        p = f["properties"]; raw = pick(p, "STATUS")
        if raw.startswith("מבוטל"): gone += 1; continue
        out.append(feat(f["geometry"], "line", cls(raw, [("קיים", EX)]), "קיים, מיועד לביטול" if raw.startswith("קיים ויבוט") else "קיים" if raw.startswith("קיים") else raw, n=pick(p, "PTLNAME") or pick(p, "STREETNAME"), a=pick(p, "AUTHORITY")))
    fs, at = archived("2887ef43-8623-4cb2-adb0-9d6036f92917")
    for f in fs:
        p = f["properties"]; raw = pick(p, "STATUS"); o = pick(p, "INAUGUR")
        out.append(feat(f["geometry"], "line", cls(raw, [("בביצוע", CO), ("בתכנון", PL), ("עתידי", PL), ("פרוגרמטי", PL)]), raw, n=pick(p, "PTLNAME") or pick(p, "STREETNAME", "ROADNAME"), a=pick(p, "AUTHORITY"), o=f"מועד במקור: {o}" if re.search(r"20[2-9]\d", o) else "", m=month(pick(p, "YEARMONTH"))))
    return out, {"copy": at, "notes": [f"{gone} נתיבים שבוטלו לא מוצגים"]}
def fast():
    out, extra = [], {}
    try: fs = table("append_fast_lanes_f47fa978")
    except (requests.HTTPError, RuntimeError): fs, at = archived("f47fa978-69f7-4df0-bc2a-1e491bd98e15"); extra = {"copy": at}
    for f in fs:
        p = f["properties"]; raw = pick(p, "STATUS")
        out.append(feat(f["geometry"], "line", cls(raw, [("נפתח לתנועה", EX), ("קיים", EX), ("ביצוע", CO), ("סטטוטוריקה", PL)]), raw or "אין סטטוס במקור", n=pick(p, "SEGMENT"), a="כביש " + pick(p, "ROAD").replace("כביש", "").strip(), m=month(pick(p, "YEARMONTH"))))
    return out, extra

LAYERS = {  # שם: (פונקציה, מאגרים רשמיים לתאריך, קישור לשכבה)
    "lrt": (lrt, ["lrt_line", "lrt_stat", "lrt_stations_area"]), "metro": (metro, ["metro_line", "metro_stat"]), "rail": (rail, ["rail_stat", "rail_strat_station"]),
    "brt": (brt, ["brt_line"]), "busway": (busway, ["nataz_kayam", "nataz_planned"]), "fast": (fast, ["fast_lanes"])}

def main():
    path = OUT / "status.json"; prev = json.loads(path.read_text("utf-8")) if path.exists() else {"layers": {}}
    st, bad = {"checked": NOW.isoformat(), "layers": {}}, 0
    for name, (fn, pk) in LAYERS.items():
        old = prev["layers"].get(name, {}); file = OUT / f"{name}.geojson"; row = {**old, "checked": NOW.isoformat()}; row.pop("error", None)
        dates = {}
        for k in pk:
            try: dates[k] = official(k)
            except Exception as e: dates[k] = old.get("official", {}).get(k); print("date", k, repr(e)[:150])
        row["official"] = dates
        try:
            fs, extra = fn(); fs = [f for f in fs if f]
            if not fs or len(fs) < 0.5 * old.get("count", 0): raise ValueError(f"התקבלו רק {len(fs)} פריטים, לעומת {old.get('count')} קודם")
            counts = {}
            for f in fs: key = f["properties"]["k"] + ":" + f["properties"]["s"]; counts[key] = counts.get(key, 0) + 1
            body = json.dumps({"type": "FeatureCollection", "features": fs}, ensure_ascii=False, separators=(",", ":"))
            if not file.exists() or file.read_text("utf-8") != body: file.write_text(body, "utf-8"); row["changed"] = NOW.date().isoformat()
            row.pop("notes", None); row.pop("copy", None); row.update(ok=True, count=len(fs), counts=counts, fetched=NOW.isoformat(), **extra)
        except Exception as e:
            bad += 1; row.update(ok=False, error=(f"{type(e).__name__}: {e}")[:200])
        st["layers"][name] = row; print(name, row.get("ok"), row.get("count"), row.get("counts"), row.get("error", ""), file.stat().st_size if file.exists() else 0)
    path.write_text(json.dumps(st, ensure_ascii=False, indent=1), "utf-8")
    return bad
if __name__ == "__main__":
    n = main(); (OUT.parent / ".failed").write_text(str(n))
