"use strict";
// תלת־ממד: מבנים קיימים ומתוכננים. כל גובה מסומן "מדוד", "משוער" או "חסר". בלי גובה ובלי קומות אין נפח.
(function () {
const RAW = b => ["https://raw.githubusercontent.com/danielkhafi/building-plans/" + b + "/", "https://cdn.jsdelivr.net/gh/danielkhafi/building-plans@" + b + "/"];
const TLV = "https://gisn.tel-aviv.gov.il/arcgis/rest/services/IView2/MapServer/513/query", TBOX = [34.735, 32.02, 34.86, 32.155];
const CELLS = "https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/xplan_without_77_78/MapServer/4/query";
const STEP = .02, PER = 3.5, MINZ = 14, KIND = { m: "מדוד", e: "משוער", x: "חסר" }, COL = { m: "#3f73ad", e: "#c3a66f", x: "#8b939c", p: "#e8590c" };
const S = { open: false, at: null, plans: [], ex: [], pl: [], showEx: true, showPl: true, err: [], busy: 0, far: false, rep: null };
let map, ready = false, nav = null, token = 0, ptoken = 0;
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids.filter(k => k != null)); return e; };
const num = (n, d = 0) => n.toLocaleString("he-IL", { maximumFractionDigits: d }), rd = p => Math.round(p * 10) / 10;
const K = Math.PI / 180, M = 111195;
async function json(url, body, ms = 40e3) { const r = await fetch(url, { method: body ? "POST" : "GET", body: body && new URLSearchParams(body), signal: AbortSignal.timeout(ms) }); if (!r.ok) { const e = new Error("שגיאה " + r.status); e.status = r.status; throw e; } const d = await r.json(); if (d.error && typeof d.error === "object") throw new Error(d.error.message || "שגיאה"); return d; }
const memo = new Map(), once = (k, f) => { if (!memo.has(k)) memo.set(k, f().catch(e => { memo.delete(k); throw e; })); return memo.get(k); };
const grab = (branch, path) => once(branch + path, async () => { let last; for (const b of RAW(branch)) try { return await json(b + path); } catch (e) { last = e; } throw last; });

/* ---------- מבנים קיימים ---------- */
function decode(b, x, y) { const q = 1e6; let px = Math.round(x * STEP * q), py = Math.round(y * STEP * q); const r = []; for (let i = 0; i < b[2].length; i += 2) { px += b[2][i]; py += b[2][i + 1]; r.push([px / q, py / q]); } r.push(r[0]); return r; }
const box = r => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, y] of r) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; } return [a, b, c, d]; };
const inside = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
function centre(r) { let a = 0, x = 0, y = 0; const [ox, oy] = r[0]; for (let i = 0; i < r.length - 1; i++) { const x1 = r[i][0] - ox, y1 = r[i][1] - oy, x2 = r[i + 1][0] - ox, y2 = r[i + 1][1] - oy, c = x1 * y2 - x2 * y1; a += c; x += (x1 + x2) * c; y += (y1 + y2) * c; } return a ? [ox + x / a / 3, oy + y / a / 3] : r[0]; }
const area = r => { let a = 0; const k = Math.cos(r[0][1] * K) * M; for (let i = 0; i < r.length - 1; i++) a += (r[i][0] - r[0][0]) * k * (r[i + 1][1] - r[0][1]) * M - (r[i + 1][0] - r[0][0]) * k * (r[i][1] - r[0][1]) * M; return Math.abs(a / 2); };
function existing(src, val, ring) {
  if (src === 1) return { k: "e", h: val, ring, why: "גובה שהוזן ב-OpenStreetMap. דרך המדידה לא ידועה" };
  if (src === 2 || src === 3) return { k: "e", h: rd(val * PER), f: val, ring, why: `${num(val, 1)} קומות (${src === 2 ? "OpenStreetMap" : "עיריית באר שבע"}) × ${PER} מ'` };
  if (src === 4) return { k: "e", h: val, ring, sat: 1, why: "הערכה מתצלומי לוויין, שנת 2020 (3D-GloBFP). בבדיקה בתל אביב חציון הסטייה היה כ-5 מ', ובמגדלים הרבה יותר" };
  return { k: "x", h: 0, ring, why: "אין גובה, קומות או הערכה במקורות" };
}
async function tlv(x, y) {
  return once(`tlv${x}_${y}`, async () => {
    const out = []; for (let off = 0; ; off += 2000) {
      const d = await json(TLV, { f: "json", where: "1=1", geometry: [x * STEP, y * STEP, (x + 1) * STEP, (y + 1) * STEP].join(","), geometryType: "esriGeometryEnvelope", inSR: "4326", outSR: "4326", spatialRel: "esriSpatialRelIntersects", outFields: "oid_mivne,t_sug_mivne,ms_komot,shem_mivne,gova_simplex_2019,year", geometryPrecision: "6", orderByFields: "oid_mivne", resultOffset: String(off), resultRecordCount: "2000" });
      for (const f of d.features || []) { const a = f.attributes, r = f.geometry && f.geometry.rings && f.geometry.rings[0]; if (!r || r.length < 4) continue; const c = centre(r); if (Math.floor(c[0] / STEP + 1e-9) !== x || Math.floor(c[1] / STEP + 1e-9) !== y) continue;
        const o = { ring: r, name: a.shem_mivne || "", year: a.year, type: a.t_sug_mivne, tlv: 1 };
        if (a.gova_simplex_2019 > 0) Object.assign(o, { k: "m", h: rd(a.gova_simplex_2019), f: a.ms_komot || null, why: 'עיריית תל אביב-יפו, השדה "גובה מבנה" (gova_simplex_2019)' });
        else if (a.ms_komot > 0) Object.assign(o, { k: "e", h: rd(a.ms_komot * PER), f: a.ms_komot, why: `${num(a.ms_komot)} קומות (עיריית תל אביב-יפו) × ${PER} מ'` });
        else Object.assign(o, { k: "x", h: 0, why: "אין גובה ואין מספר קומות במקור (עיריית תל אביב-יפו)" });
        out.push(o); }
      if (!d.exceededTransferLimit || !(d.features || []).length) return out;
    }
  });
}
/** בתל אביב נתוני העירייה מחליפים כל מבנה OSM שחופף להם */
function merge(osm, city) {
  if (!city.length) return osm;
  const g = new Map(), key = (x, y) => x + "_" + y, cell = v => Math.floor(v * 2000);
  for (const b of city) { const [a, c, d, e] = box(b.ring); b.c = centre(b.ring); b.bb = [a, c, d, e]; for (let x = cell(a); x <= cell(d); x++) for (let y = cell(c); y <= cell(e); y++) { const k = key(x, y); (g.get(k) || g.set(k, []).get(k)).push(b); } }
  return osm.filter(o => { const c = centre(o.ring), [a, b, d, e] = box(o.ring); for (let x = cell(a); x <= cell(d); x++) for (let y = cell(b); y <= cell(e); y++) for (const t of g.get(key(x, y)) || []) if (inside(c, t.ring) || (t.c[0] > a && t.c[0] < d && t.c[1] > b && t.c[1] < e && inside(t.c, o.ring))) return false; return true; }).concat(city);
}
const tileOf = v => Math.floor(v / STEP + 1e-9);
/** כל המבנים הקיימים במלבן [מערב, דרום, מזרח, צפון] */
async function buildings(bb) {
  const meta = await grab("buildings", "meta.json"), have = meta.set || (meta.set = new Set(meta.tiles)), jobs = [], err = [];
  for (let x = tileOf(bb[0]); x <= tileOf(bb[2]); x++) for (let y = tileOf(bb[1]); y <= tileOf(bb[3]); y++) jobs.push((async () => {
    const a = have.has(x + "_" + y) ? (await once(`d${x}_${y}`, async () => (await grab("buildings", `b_${x}_${y}.json`)).map(b => existing(b[0], b[1], decode(b, x, y))))) : [];
    if ((x + 1) * STEP < TBOX[0] || x * STEP > TBOX[2] || (y + 1) * STEP < TBOX[1] || y * STEP > TBOX[3]) return a;
    try { return await once(`mix${x}_${y}`, async () => merge(a, await tlv(x, y))); } catch (e) { err.push("שרת המפות של עיריית תל אביב לא ענה. מוצגים נתוני OpenStreetMap."); return a; }
  })());
  return { list: (await Promise.all(jobs)).flat(), err: [...new Set(err)], meta };
}

/* ---------- מבנים מתוכננים ---------- */
const shard = window.Docs.shard, norm = window.Docs.norm;
async function rows(number) { const m = await grab("floors", "meta.json"), k = norm(number), s = shard(k); if (!m.shards.includes(s)) return null; const d = await grab("floors", `f_${s}.json`); return Object.hasOwn(d, k) ? d[k] : null; }
async function cells(numbers) {
  const need = numbers.filter(n => !memo.has("c" + n)), CH = 20;
  for (let i = 0; i < need.length; i += CH) {
    const part = need.slice(i, i + CH), got = new Map(part.map(n => [n, []]));
    for (let off = 0; ; off += 1000) { const d = await json(CELLS, { f: "geojson", where: `pl_number IN (${part.map(n => `'${n.replace(/'/g, "''")}'`).join(",")})`, outFields: "objectid,pl_number,num,mavat_name", orderByFields: "objectid", outSR: "4326", geometryPrecision: "6", resultOffset: String(off), resultRecordCount: "1000" }); for (const f of d.features || []) if (f.geometry && got.has(f.properties.pl_number)) got.get(f.properties.pl_number).push(f); if ((d.features || []).length < 1000) break; }
    for (const [n, f] of got) memo.set("c" + n, Promise.resolve(f));
  }
  return new Map(await Promise.all(numbers.map(async n => [n, await memo.get("c" + n)])));
}
/** נפח משוער לתא שטח: גובה או קומות מהטבלה, ובסיס לפי שטחי הבנייה חלקי מספר הקומות */
function volume(rs, ring) {
  // שורת סיכום: מסומנת "סך הכל", או שורה יחידה עם קומות ששטחה הוא סכום השורות האחרות
  const lone = rs.filter(r => r.f || r.h), rest = rs.filter(r => r !== lone[0] && r.a), sum = rest.reduce((t, r) => t + r.a, 0);
  const tot = rs.filter(r => r.tot || (lone.length === 1 && r === lone[0] && rest.length > 1 && Math.abs(r.a - sum) < .05 * sum)), use = tot.length && tot.some(r => r.f || r.h) ? tot : rs, size = area(ring);
  const f = Math.max(0, ...use.map(r => r.f || 0)), h = Math.max(0, ...use.map(r => r.h || 0)); if (!f && !h) return null;
  const n = f || Math.max(1, Math.round(h / PER)), lot = use.find(r => r.s)?.s || size;
  const built = use.reduce((s, r) => s + (r.a || 0) + (r.ap ? r.ap / 100 * lot : 0), 0), cover = Math.max(0, ...use.map(r => r.p || 0));
  let part = built ? built / n / size : cover ? cover / 100 : 1; if (cover) part = Math.min(part, cover / 100); part = Math.min(1, part);
  const c = centre(ring), q = Math.sqrt(part);
  return { h: rd(h || f * PER), f, given: !!h, built: Math.round(built), base: built ? "שטחי הבנייה חלקי מספר הקומות" : cover ? "התכסית המותרת" : "", part, ring: ring.map(p => [c[0] + (p[0] - c[0]) * q, c[1] + (p[1] - c[1]) * q]) };
}
async function planned(list) {
  const rep = { total: list.length, ok: 0, none: 0, unread: 0, missing: 0, why: [] }, out = [], good = [];
  const rs = await Promise.all(list.map(p => rows(p.number)));
  list.forEach((p, i) => { const r = rs[i]; if (!r) { rep.unread++; rep.why.push([p, "הוראות התוכנית עוד לא נקראו"]); } else if (r.e === 404) { rep.missing++; rep.why.push([p, "קובץ ההוראות חסר באתר רשות מקרקעי ישראל"]); } else if (!(r.r || []).some(x => x.f || x.h)) { rep.none++; rep.why.push([p, "אין גובה או קומות לפי תא שטח בטבלת הזכויות"]); } else good.push([p, r]); });
  const geo = await cells(good.map(g => g[0].number));
  for (const [p, r] of good) {
    const by = new Map(); for (const x of r.r) for (const c of x.c) (by.get(c) || by.set(c, []).get(c)).push(x);
    let any = false;
    for (const f of geo.get(p.number) || []) { const id = String(f.properties.num ?? "").trim().replace(/^0+(?=\d)/, ""), x = by.get(id); if (!x) continue;
      for (const poly of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) { const v = volume(x, poly[0]); if (v) { any = true; out.push({ ...v, plan: p, cell: id, use: f.properties.mavat_name || "" }); } } }
    if (any) rep.ok++; else { rep.none++; rep.why.push([p, "אין התאמה בין הטבלה לתאי השטח במפה"]); }
  }
  return { list: out, rep };
}

/* ---------- תצוגה ---------- */
const fc = f => ({ type: "FeatureCollection", features: f });
function init(m) {
  map = m;
  for (const l of map.getStyle().layers) if (l.type === "fill-extrusion") map.setLayoutProperty(l.id, "visibility", "none");   // מפת הרקע ממציאה 5 מ' כשאין גובה
  map.addSource("b3", { type: "geojson", data: fc([]) }); map.addSource("p3", { type: "geojson", data: fc([]) });
  const color = ["match", ["get", "k"], "m", COL.m, "e", COL.e, COL.x], vis = { visibility: "none" };
  map.addLayer({ id: "b3-x", type: "fill", source: "b3", layout: vis, filter: ["==", ["get", "k"], "x"], paint: { "fill-color": COL.x, "fill-opacity": .35 } });
  map.addLayer({ id: "b3-xl", type: "line", source: "b3", layout: vis, filter: ["==", ["get", "k"], "x"], paint: { "line-color": "#5b636c", "line-width": 1, "line-dasharray": [2, 2] } });
  map.addLayer({ id: "b3-v", type: "fill-extrusion", source: "b3", layout: vis, filter: ["!=", ["get", "k"], "x"], paint: { "fill-extrusion-color": color, "fill-extrusion-height": ["get", "h"], "fill-extrusion-opacity": .92 } });
  map.addLayer({ id: "p3-v", type: "fill-extrusion", source: "p3", layout: vis, paint: { "fill-extrusion-color": COL.p, "fill-extrusion-height": ["get", "h"], "fill-extrusion-opacity": .62 } });
  let t; map.on("moveend", () => { clearTimeout(t); if (S.open) t = setTimeout(load, 250); });
  ready = true; layers();
}
function layers() {
  if (!ready) return;
  const v = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  for (const i of ["b3-x", "b3-xl", "b3-v"]) v(i, S.open && S.showEx); v("p3-v", S.open && S.showPl);
  for (const l of map.getStyle().layers) if (l["source-layer"] === "building" && l.type === "fill") v(l.id, !S.open);
  v("plans-f", !S.open);
  let t = document.getElementById("cap3"); if (!t) { t = el("div", { id: "cap3" }); document.querySelector("main").append(t); }
  const sh = window.Shade && window.Shade.state.open;
  t.hidden = !S.open; t.replaceChildren(...(S.showPl ? [el("b", { textContent: "כתום: הדמיית נפח משוערת" })] : []), ...(sh ? [["#6f7a94", "צל"], ...(S.showPl ? [["#ee9a6c", "צל שיתווסף"]] : [])].map(([c, n]) => { const d = el("span", { className: "dot", textContent: n }); d.style.setProperty("--c", c); return d; }) : []), ...(S.showEx ? ["m", "e", "x"].map(k => { const d = el("span", { className: "dot", textContent: k === "x" ? "גובה חסר" : "גובה " + KIND[k] }); d.style.setProperty("--c", COL[k]); return d; }) : []));
}
async function load() {
  if (!S.open || !ready) return; const my = ++token;
  S.far = map.getZoom() < MINZ; if (S.far) { S.ex = []; map.getSource("b3").setData(fc([])); return render(); }
  const b = map.getBounds(), c = map.getCenter(), lim = .021; // בהטיה גדולה האופק רחוק: עד כ-2 ק"מ מהמרכז
  const bb = [Math.max(b.getWest(), c.lng - lim), Math.max(b.getSouth(), c.lat - lim), Math.min(b.getEast(), c.lng + lim), Math.min(b.getNorth(), c.lat + lim)];
  S.busy++; render();
  try { const r = await buildings(bb); if (my === token) { S.ex = r.list; S.err = r.err; S.meta = r.meta; S.bb = bb; map.getSource("b3").setData(fc(r.list.map((x, i) => ({ type: "Feature", properties: { i, k: x.k, h: x.h }, geometry: { type: "Polygon", coordinates: [x.ring] } })))); } }
  catch (e) { if (my === token) S.err = ["נתוני המבנים הקיימים לא זמינים כרגע."]; }
  S.busy--; render();
}
async function loadPlans() {
  if (!S.open || !ready) return; const my = ++ptoken, list = S.plans.filter(p => p.approved).slice(0, 400);
  S.rep = null; S.perr = ""; S.busy++; render();
  try { const r = await planned(list); if (my === ptoken) { S.pl = r.list; S.rep = r.rep; S.rep.cut = S.plans.filter(p => p.approved).length - list.length; S.dirty = false; map.getSource("p3").setData(fc(r.list.map((x, i) => ({ type: "Feature", properties: { i, h: x.h }, geometry: { type: "Polygon", coordinates: [x.ring] } })))); } }
  catch (e) { if (my === ptoken) { S.pl = []; map.getSource("p3").setData(fc([])); S.perr = "נתוני המבנים המתוכננים לא זמינים כרגע."; } }
  S.busy--; render();
}
function plans(list) { S.plans = list; S.dirty = true; if (S.open) loadPlans(); }
function hits(pt) {
  if (!S.open || !ready) return [];
  const f = map.queryRenderedFeatures(pt, { layers: ["p3-v", "b3-v", "b3-x"].filter(l => map.getLayoutProperty(l, "visibility") !== "none") }), out = [], seen = new Set();
  for (const x of f) { const k = x.layer.source + x.properties.i; if (seen.has(k) || out.length >= 2) continue; seen.add(k); const line = t => t ? el("p", { textContent: t }) : null;
    if (x.layer.source === "p3") { const v = S.pl[x.properties.i]; if (!v) continue; out.push(el("div", { className: "h3" }, el("b", { textContent: "הדמיית נפח משוערת" }), line(v.plan.name || v.plan.number), line(`תוכנית ${v.plan.number}, תא שטח ${v.cell}${v.use ? `, ${v.use}` : ""}`), line(`גובה: ${num(v.h, 1)} מ' (משוער)`), line(v.given ? "הגובה המרבי מטבלת הזכויות" + (v.f ? `, ${num(v.f, 1)} קומות` : "") : `${num(v.f, 1)} קומות בטבלת הזכויות × ${PER} מ'`), line(v.base ? "הבסיס חושב לפי " + v.base + ". הצורה והמיקום בתוך המגרש אינם תכנון אמיתי." : "שטח הבסיס לא ידוע, ולכן מוצג כל תא השטח."))); }
    else { const v = S.ex[x.properties.i]; if (!v) continue; out.push(el("div", { className: "h3" }, el("b", { textContent: v.name || "מבנה קיים" }), line(v.k === "x" ? "גובה: חסר" : `גובה: ${num(v.h, 1)} מ' (${KIND[v.k]})`), line(v.k === "m" && v.f ? `${num(v.f)} קומות` : ""), line(v.year ? `שנת בנייה במקור: ${v.year}` : ""), line("מקור: " + v.why))); } }
  return out;
}
function render() {
  const box = document.getElementById("build3"); if (!S.open) return;
  const n = { m: 0, e: 0, x: 0 }; if (S.bb) for (const b of S.ex) { const p = b.ring[0]; if (p[0] > S.bb[0] && p[0] < S.bb[2] && p[1] > S.bb[1] && p[1] < S.bb[3]) n[b.k]++; } const t = n.m + n.e + n.x, pc = v => t ? Math.round(v / t * 100) + "%" : "";
  const chk = (id, text, on, f) => { const i = el("input", { type: "checkbox", id, checked: on }); i.onchange = () => { f(i.checked); layers(); }; return el("label", { className: "check" }, i, el("span", { textContent: text })); };
  const row = (k, v) => { const s = el("span", { className: "dot", textContent: k === "x" ? "חסר (קו מתאר בלבד, בלי נפח)" : KIND[k] }); s.style.setProperty("--c", COL[k]); return el("tr", {}, el("td", {}, s), el("td", { textContent: num(v) }), el("td", { textContent: pc(v) })); };
  const kids = [el("p", { textContent: innerWidth > 800 ? "לסיבוב ולהטיה: גרירה עם הכפתור הימני בעכבר. לחיצה על מבנה מציגה את הגובה והמקור." : "לסיבוב ולהטיה: שתי אצבעות על המפה. לחיצה על מבנה מציגה את הגובה והמקור." })];
  if (S.busy) kids.push(el("p", { className: "muted", textContent: "טוען מבנים" }));
  kids.push(el("h2", { textContent: "מבנים קיימים" }), chk("ex3", "להציג במפה", S.showEx, v => S.showEx = v));
  if (S.far) kids.push(el("p", { textContent: "התקרבו במפה כדי לראות מבנים." })); else if (t) kids.push(el("table", { className: "t3" }, el("tbody", {}, row("m", n.m), row("e", n.e), row("x", n.x))), el("p", { className: "muted", textContent: "הספירה היא למבנים שבתצוגת המפה." }));
  else if (!S.busy && !S.err.length) kids.push(el("p", { textContent: "אין מבנים במקור באזור הזה." }));
  for (const e of S.err) kids.push(el("p", { className: "warn", textContent: e }));
  kids.push(el("h2", { textContent: "מבנים מתוכננים" }), chk("pl3", "להציג במפה (הדמיית נפח משוערת)", S.showPl, v => S.showPl = v));
  const r = S.rep;
  if (S.perr) kids.push(el("p", { className: "warn", textContent: S.perr }));
  else if (r && !S.plans.length) kids.push(el("p", { textContent: "חפשו מקום כדי לראות מבנים מתוכננים." }));
  else if (r) {
    kids.push(el("p", { textContent: `ל-${num(r.ok)} מתוך ${num(r.total)} תוכניות מאושרות באזור יש נפח משוער.` + (r.cut > 0 ? ` עוד ${num(r.cut)} תוכניות לא נבדקו, כי האזור גדול. אפשר לצמצם את הרדיוס.` : "") }));
    if (r.why.length) kids.push(el("details", {}, el("summary", { textContent: `למה אין נפח ל-${num(r.why.length)} תוכניות` }), el("ul", {}, ...[["הוראות התוכנית עוד לא נקראו (האתר קורא עוד תוכניות בכל יום)", r.unread], ["קובץ ההוראות חסר באתר רשות מקרקעי ישראל", r.missing], ["אין גובה או קומות שאפשר לשייך לתא שטח", r.none]].filter(x => x[1]).map(x => el("li", { textContent: `${x[0]}: ${num(x[1])}` })))));
  }
  kids.push(el("details", {}, el("summary", { textContent: "איך נקבע הגובה" }), el("ul", {},
    el("li", { textContent: "מדוד: גובה מבנה שפרסמה עיריית תל אביב-יפו. ביתר הערים לא נמצאה מדידה פתוחה לשימוש." }),
    el("li", { textContent: `משוער: מספר קומות כפול ${PER} מ', גובה שהוזן ב-OpenStreetMap, או הערכה מתצלומי לוויין משנת 2020. בבדיקה מול 4,081 מבנים שנמדדו בתל אביב, חציון הסטייה של ההערכה הלוויינית היה כ-5 מ'. במגדלים הסטייה גדולה בהרבה.` }),
    el("li", { textContent: "חסר: אין אף מקור לגובה. מוצג רק קו המתאר." }),
    el("li", { textContent: "מתוכנן: הגובה או הקומות המרביים מטבלת הזכויות של התוכנית. הבסיס לפי שטחי הבנייה, והוא ממורכז בתא השטח. בפועל אפשר שייבנו כמה בניינים, או שכבר נבנו." }),
    el("li", { textContent: "הקרקע מוצגת כמישור." }))));
  if (S.meta) kids.push(el("p", { className: "muted", textContent: `© התורמים ל-OpenStreetMap, נכון ל-${(S.meta.osm || S.meta.checked).slice(0, 10).split("-").reverse().map(Number).join("/")}. עיריית תל אביב-יפו (Data Tel-Aviv), עיריית באר שבע (data.gov.il). הערכה לוויינית: Che et al. 2024, 3D-GloBFP, CC BY 4.0. הוראות: רשות מקרקעי ישראל ומינהל התכנון.` }));
  const opened = [...box.querySelectorAll("details")].map(d => d.open && d.querySelector("summary").textContent.slice(0, 8)); box.replaceChildren(...kids); box.querySelectorAll("details").forEach(d => { if (opened.includes(d.querySelector("summary").textContent.slice(0, 8))) d.open = true; });
}
function open(on) {
  const was = S.open; S.open = on; if (on) render(); if (!ready) return; layers(); if (on === was) return;
  const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
  if (on) {
    map.setMaxPitch(70); map.dragRotate.enable(); map.touchZoomRotate.enableRotation(); map.touchPitch.enable(); nav = new maplibregl.NavigationControl({ showZoom: false, visualizePitch: true }); map.addControl(nav, "top-left");
    map.easeTo({ ...(S.at ? { center: S.at } : {}), zoom: S.at ? Math.max(16, Math.min(17, map.getZoom())) : map.getZoom(), pitch: 55, bearing: -20, duration: calm ? 0 : 800 }); if (S.dirty || !S.rep) loadPlans(); load();
  } else { if (nav) map.removeControl(nav); nav = null; map.dragRotate.disable(); map.touchZoomRotate.disableRotation(); map.touchPitch.disable(); map.easeTo({ pitch: 0, bearing: 0, duration: calm ? 0 : 500 }); setTimeout(() => { if (!S.open) map.setMaxPitch(0); }, calm ? 0 : 600); }
}
function search(at) { S.at = at; S.plans = []; S.pl = []; S.dirty = true; if (ready) map.getSource("p3").setData(fc([])); }
window.Build = { init, open, plans, search, hits, state: S, buildings, planned, volume, layers, PER };
})();
