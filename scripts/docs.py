"""אינדקס מסמכי תוכניות מאתר רשות מקרקעי ישראל (שמות וקישורים בלבד, לא הקבצים עצמם).

עבודה עדינה: בקשה אחת בכל פעם, השהיה בין בקשות, ומספר מוגבל של בקשות בכל לילה.
קודם מתעדכנים השבועות האחרונים, ואז משלימים אחורה בהדרגה. אם האתר חוסם, עוצרים מיד.
"""
import datetime as dt, gzip, json, os, pathlib, re, sys, time, requests
API = "https://apps.land.gov.il/TabaSearch/api//SerachPlans/GetPlans"
OUT = pathlib.Path("docs_out"); BUDGET = int(os.environ.get("BUDGET", "60")); RECENT, START, CAP = 45, dt.date(2011, 1, 1), 150
S = requests.Session(); S.headers["User-Agent"] = "building-plans-map/1.0 (+https://github.com/danielkhafi/building-plans)"
BASE, FILES_BUDGET = "https://apps.land.gov.il/IturTabotData/", int(os.environ.get("FILES", "900"))
class Blocked(Exception): pass
used = errors = 0

def ask(a, b):
    global used
    used += 1; time.sleep(3)
    iso = lambda d: d.isoformat() + "T00:00:00.000Z"
    r = S.post(API, json={"planNumber": "", "gush": "", "chelka": "", "statuses": [8], "planTypes": None, "fromStatusDate": iso(a), "toStatusDate": iso(b), "planTypesUsed": False}, timeout=120)
    if r.status_code in (401, 403, 429): raise Blocked(f"HTTP {r.status_code}")
    r.raise_for_status()
    if "json" not in r.headers.get("content-type", ""): raise Blocked("התקבל דף במקום נתונים")
    return r.json().get("plansSmall") or []

def span(a, b, save):
    """כל התוכניות בין שני תאריכים. תוצאה שהגיעה למגבלה מפוצלת, כדי שלא יחסרו תוכניות."""
    global errors
    try: p = ask(a, b)
    except (requests.HTTPError, requests.Timeout) as e:   # עומס בשרת: ממתינים ומבקשים פחות. אחרי 6 תקלות עוצרים
        errors += 1; print("תקלה", a, b, getattr(e.response, "status_code", "timeout"))
        if errors > 6: raise
        time.sleep(45)
        if a < b: m = a + (b - a) // 2; span(a, m, save); span(m + dt.timedelta(1), b, save); return
        p = ask(a, b)
    if len(p) >= CAP and a < b:
        m = a + (b - a) // 2; span(a, m, save); span(m + dt.timedelta(1), b, save); return
    if len(p) >= CAP: print("יום עם יותר מ-150 תוכניות", a)
    for x in p: save(x)

def norm(n): return re.sub(r"[\s\\]+", "", n or "").replace("״", '"')
def doc(d): return [re.sub(r"[_\s]+", " ", d.get("info") or "").strip(), (d.get("path") or "").replace("\\", "/").replace("/IturTabotData/", "", 1), d.get("codeMismach") or 0]

def main():
    OUT.mkdir(exist_ok=True); f = OUT / "all.json.gz"
    db = json.loads(gzip.decompress(f.read_bytes())) if f.exists() else {"plans": {}, "done": None}
    plans, today = db["plans"], dt.date.today(); err = None
    def save(x):
        d = x.get("documentsSet") or {}; m = re.match(r"\s*(\d\d)/(\d\d)/(\d\d)", x.get("statusDate") or "")
        row = {"t": [doc(d["takanon"])] if d.get("takanon") else [], "s": [doc(y) for y in d.get("tasritim") or []], "n": [doc(y) for y in d.get("nispachim") or []], "z": [doc(d["mmg"])] if d.get("mmg") else [], "at": today.isoformat()}
        k = norm(x["planNumber"]); old = {y[1]: y[3:] for c in "tsnz" for y in plans.get(k, {}).get(c, []) if len(y) > 3}
        for c in "tsnz":
            for y in row[c]:
                if y[1] in old: y.extend(old[y[1]])
        if any(row[c] for c in "tsnz") or k not in plans: plans[k] = row
    try:
        b = today
        while b > today - dt.timedelta(RECENT): a = b - dt.timedelta(3); span(a, b, save); b = a - dt.timedelta(1)
        cur = dt.date.fromisoformat(db["done"]) - dt.timedelta(1) if db["done"] else b
        while cur >= START and used < BUDGET:
            a = max(START, cur - dt.timedelta(3)); span(a, cur, save); db["done"] = a.isoformat(); cur = a - dt.timedelta(1)
    except Blocked as e: err = f"האתר חסם את הגישה: {e}"
    except requests.RequestException as e: err = f"תקלת רשת: {type(e).__name__}"
    print("בקשות", used, "תוכניות", len(plans), "הושלם אחורה עד", db["done"], err or "")
    if err and not plans: raise SystemExit(err)
    try: check(plans)
    except (Blocked, requests.RequestException) as e: print("בדיקת הקבצים נעצרה", repr(e)[:120])
    db["checked"] = dt.datetime.now(dt.timezone.utc).isoformat()[:19] + "Z"; f.write_bytes(gzip.compress(json.dumps(db, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0))
    # קובץ קטן לכל קידומת מספר, כדי שהדפדפן יוריד רק מה שצריך
    by = {}
    for k, v in plans.items(): by.setdefault(shard(k), {})[k] = v
    for p in OUT.glob("d_*.json"): p.unlink()
    for s, v in by.items(): (OUT / f"d_{s}.json").write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")), "utf-8")
    (OUT / "meta.json").write_text(json.dumps({"checked": db["checked"], "from": db["done"] or b.isoformat(), "count": len(plans), "docs": sum(any(v[c] for c in "tsnz") for v in plans.values()), "shards": sorted(by), "error": err}, ensure_ascii=False), "utf-8")
def check(plans):
    """האם הקובץ באמת קיים: באתר הרשות יש קישורים לקבצים שלא הועלו. בקשת HEAD בלבד, בלי הורדה."""
    n = bad = fails = 0; todo = [y for c in ("t", "s", "z", "n") for v in sorted(plans.values(), key=lambda v: str(v.get("at")), reverse=True) for y in v[c] if len(y) < 4]
    # קובץ שנמצא חסר נבדק שוב אחרי 14 יום, עד 15 בלילה
    limit = (dt.date.today() - dt.timedelta(days=14)).isoformat()
    again = [y for v in plans.values() for c in "tszn" for y in v[c] if len(y) > 3 and y[3] == 0 and (len(y) < 5 or y[4] <= limit)]
    k = min(len(again), 15); todo = again[:k] + todo
    for y in todo[:FILES_BUDGET]:
        try: r = S.head(BASE + "/".join(requests.utils.quote(p) for p in y[1].split("/")), timeout=30)
        except requests.RequestException:
            fails += 1
            if fails >= 4: print("האתר לא עונה, ממשיכים בלילה הבא"); break
            time.sleep(60); continue
        if r.status_code in (401, 403, 429): raise Blocked(f"HTTP {r.status_code}")
        fails = 0
        if r.status_code in (200, 404): y[3:] = [1] if r.status_code == 200 else [0, dt.date.today().isoformat()]; n += 1; bad += r.status_code == 404
        time.sleep(2)
    print("קבצים שנבדקו", n, "חסרים", bad, "נותרו", len(todo) - n)

def shard(k): m = re.match(r"(\d{3})-0*(\d+)", k); return f"{m[1]}_{int(m[2]) % 8}" if m else "x"
if __name__ == "__main__": main()
