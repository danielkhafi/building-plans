"""בדיקה חד-פעמית: מה יש בקובצי המקור (שדות, ערכים, מערכת קואורדינטות)."""
import io, json, sys, zipfile, tempfile, pathlib, requests, geopandas as gpd
API = "https://data.gov.il/api/3/action/package_show?id="
IDS = "lrt_line lrt_stat metro_line metro_stat rail_stat rail_freq_2026 rail_strategic rail_strat_station brt_line nataz_kayam nataz_planned fast_lanes interchange_codes tma_3 tma_3_points ttl_transport".split()
S = requests.Session(); S.headers["User-Agent"] = "building-plans-map/1.0 (+https://github.com/danielkhafi/building-plans)"
out = {}
for i in IDS:
    o = out[i] = {}
    try:
        r = S.get(API + i, timeout=60); o["api"] = r.status_code; res = r.json()["result"]["resources"]
        o["resources"] = [[x["name"], x["format"], (x.get("last_modified") or "")[:10], x["url"].split("/")[-1]] for x in res]
        c = [x for x in res if x["url"].lower().endswith(".zip") and not any(k in x["url"].lower() for k in ("kmz", "kml"))]
        if not c: o["err"] = "no shp"; continue
        r = S.get(c[0]["url"], timeout=180); o["dl"] = [r.status_code, len(r.content), r.headers.get("content-type")]
        with tempfile.TemporaryDirectory() as t:
            z = zipfile.ZipFile(io.BytesIO(r.content)); o["files"] = z.namelist()[:12]; z.extractall(t)
            shp = next(p for p in pathlib.Path(t).rglob("*") if p.suffix.lower() == ".shp")
            g = gpd.read_file(shp)
        o["crs"] = str(g.crs)[:60]; o["n"] = len(g); o["geom"] = g.geom_type.value_counts(dropna=False).to_dict()
        o["bounds"] = [round(float(x), 1) for x in g.total_bounds]
        o["cols"] = {}
        for k in g.columns.drop("geometry"):
            v = g[k].astype(str).value_counts()
            o["cols"][k] = dict(list(v.items())[:14 if len(v) <= 14 else 3]) | ({"__distinct": len(v)} if len(v) > 14 else {})
    except Exception as e: o["err"] = repr(e)[:300]
    print(i, o.get("dl"), o.get("n"), o.get("err"))
pathlib.Path("data/_inspect.json").write_text(json.dumps(out, ensure_ascii=False, indent=1, default=str))
