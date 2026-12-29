"use strict";
// שכבות תחבורה: טעינה, ציור, ומרחק אווירי מהמקום שנבחר.
(function () {
const RAW = "https://raw.githubusercontent.com/danielkhafi/building-plans/main/data/";
const IPLAN = "https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/road_compilation/MapServer/";
const TYPES = [
  { id: "lrt", name: "רכבת קלה", color: "#c2185b", stop: "תחנה", on: true }, { id: "metro", name: "מטרו", color: "#6a1b9a", stop: "תחנה", on: true },
  { id: "rail", name: "רכבת ישראל", color: "#37474f", stop: "תחנה", on: true }, { id: "brt", name: "אוטובוס מהיר (BRT)", color: "#e65100" },
  { id: "busway", name: 'נת"צים', color: "#a67c00" }, { id: "fast", name: "נתיבים מהירים", color: "#00838f" },
  { id: "inter", name: "מחלפים", color: "#4e342e", stop: "מחלף", live: 1 }, { id: "roads", name: "כבישים", color: "#8d6e63", live: 2, lazy: true }];
const STATUS = [["existing", "קיים"], ["construction", "בביצוע"], ["approved", "מאושר"], ["planned", "בתכנון"], ["unknown", "לא ידוע"]];
const SNAME = Object.fromEntries(STATUS), T = Object.fromEntries(TYPES.map(t => [t.id, t])), FAR = 20000;
const $ = id => document.getElementById(id);
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids.filter(k => k != null)); return e; };
const S = { on: new Set(), st: new Set(STATUS.map(s => s[0])), data: {}, err: {}, wait: {}, meta: null, at: null, label: "", poly: false, opened: false, lay: innerWidth > 800, upd: false };
let map;

async function json(url, body) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 60e3);
  try { const r = await fetch(url, { signal: c.signal, ...(body ? { method: "POST", body: new URLSearchParams(body) } : {}) }); if (!r.ok) throw new Error("שגיאה " + r.status); return await r.json(); }
  catch (e) { throw e.name === "AbortError" ? new Error("אין תשובה בתוך דקה") : e instanceof TypeError ? new Error("אין תשובה מהמקור") : e; } finally { clearTimeout(t); }
}
const file = n => json(RAW + n).catch(() => json("data/" + n));   // אם GitHub raw לא זמין, העותק שבאתר

// תמ"א 3: הסטטוס נקבע רק ממה שכתוב במקור
function roadStatus(type, plan) {
  if (/לביטול/.test(type)) return null;
  if (/מוצע|מתוכנ/.test(type)) return /מאושר/.test(plan) ? "approved" : "planned";
  return /קיימ|קיים/.test(type) && !/מאושר/.test(type) ? "existing" : "unknown";
}
async function live(t) {
  const q = IPLAN + t.live + "/query", base = { where: "1=1", f: "geojson" }, out = [];
  const total = (await json(q, { ...base, f: "json", returnCountOnly: "true" })).count;
  for (let off = 0; off < total; off += 1000) {
    const d = await json(q, { ...base, outFields: "Road_No,TypeRoadtx,Status,Tochnit_Nu,YP_Resu_Da", outSR: "4326", geometryPrecision: "5", maxAllowableOffset: "0.0001", orderByFields: "OBJECTID", resultOffset: String(off), resultRecordCount: "1000" });
    if (d.error || !d.features) throw new Error("המקור דחה את הבקשה");
    out.push(...d.features);
  }
  if (out.length !== total) throw new Error(`התקבלו ${out.length} מתוך ${total}`);
  return out.map(f => {
    const p = f.properties, c = k => String(p[k] ?? "").trim(), s = roadStatus(c("TypeRoadtx"), c("Status"));
    if (!s || !f.geometry) return null;
    const g = f.geometry.type === "MultiPoint" ? { type: "Point", coordinates: f.geometry.coordinates[0] } : f.geometry, no = /^(לא נמצא|0)?$/.test(c("Road_No")) ? "" : c("Road_No");
    return { type: "Feature", geometry: g, properties: { k: t.id === "inter" ? "stop" : "line", s, r: c("TypeRoadtx") || "אין סוג במקור", n: t.id === "inter" ? no || "מחלף ללא שם במקור" : no ? (/^\d/.test(no) ? "כביש " + no : no) : "כביש ללא מספר במקור", d: [c("Tochnit_Nu"), c("Status")].filter(Boolean).join(", ") } };
  }).filter(Boolean);
}
function load(id) {
  if (S.data[id] || S.wait[id]) return S.wait[id] || Promise.resolve();
  const t = T[id]; delete S.err[id];
  return S.wait[id] = (t.live ? live(t) : file(id + ".geojson").then(d => d.features)).then(f => { f.forEach((x, i) => { x.properties.t = id; x.properties.i = i; }); S.data[id] = f; })
    .catch(e => { S.err[id] = e.message; }).finally(() => { delete S.wait[id]; paint(); render(); });
}

/* ---------- מפה ---------- */
const DASH = { construction: [3, 1.2], approved: [1.6, 1.6], planned: [.2, 1.8] };
function init(m) {
  map = m;
  map.addSource("transit", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  const col = ["match", ["get", "t"], ...TYPES.flatMap(t => [t.id, t.color]), "#555"];
  for (const [s] of STATUS) map.addLayer({ id: "tr-" + s, type: "line", source: "transit", filter: ["all", ["==", ["get", "k"], "line"], ["==", ["get", "s"], s]], layout: { "line-cap": DASH[s] ? "round" : "butt", "line-join": "round" },
    paint: { "line-color": col, "line-opacity": s === "unknown" ? .5 : .95, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.4, 13, s === "unknown" ? 2 : 3.4, 16, s === "unknown" ? 3 : 5], ...(DASH[s] ? { "line-dasharray": DASH[s] } : {}) } });
  map.addLayer({ id: "tr-stop", type: "circle", source: "transit", filter: ["==", ["get", "k"], "stop"], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 1.8, 13, 5, 16, 8], "circle-color": ["case", ["==", ["get", "s"], "existing"], col, "#fff"], "circle-stroke-color": col, "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 8, .8, 13, 2.2], "circle-opacity": ["case", ["==", ["get", "s"], "unknown"], .5, 1] } });
  map.addLayer({ id: "tr-sel", type: "line", source: "transit", filter: ["==", ["get", "i"], -1], paint: { "line-color": "#ffd600", "line-width": 9, "line-opacity": .55 } }, "tr-existing");
  map.addLayer({ id: "tr-sels", type: "circle", source: "transit", filter: ["==", ["get", "i"], -1], paint: { "circle-radius": 14, "circle-color": "#ffd600", "circle-opacity": .6 } }, "tr-stop");
  paint();
}
function paint() {
  if (!map || !map.getSource("transit")) return;
  map.getSource("transit").setData({ type: "FeatureCollection", features: [...S.on].flatMap(id => (S.data[id] || []).filter(f => S.st.has(f.properties.s))) });
}
function hits(pt) {
  if (!map || !map.getLayer("tr-stop")) return [];
  const seen = new Set();
  return map.queryRenderedFeatures([[pt.x - 7, pt.y - 7], [pt.x + 7, pt.y + 7]], { layers: [...STATUS.map(s => "tr-" + s[0]), "tr-stop"] })
    .filter(f => { const k = f.properties.t + f.properties.i; return !seen.has(k) && seen.add(k); }).sort((a, b) => (b.properties.k === "stop") - (a.properties.k === "stop")).slice(0, 6)
    .map(f => el("div", { className: "tl" }, el("b", { textContent: title(f.properties) }), el("small", { textContent: T[f.properties.t].name + ". " + info(f.properties) })));
}
const title = p => p.n || "ללא שם במקור";
function info(p) {
  const same = SNAME[p.s] === p.r || p.r === "קיימת" || p.r === "קיימים" || p.r === "בבניה" || p.r === "ביצוע";
  return [SNAME[p.s] + (same ? "" : ` (במקור: ${p.r})`), p.l && "קו: " + p.l.replace(/_/g, ", "), p.d, p.x, p.o || (p.s === "existing" || p.s === "unknown" ? "" : "מועד פתיחה לא מופיע במקור"), p.m && "נכון ל-" + p.m].filter(Boolean).join(". ");
}

/* ---------- מרחקים ---------- */
function dist(p, g) {
  const k = Math.cos(p[1] * Math.PI / 180), R = 111195, X = c => [(c[0] - p[0]) * k, c[1] - p[1]];
  if (g.type === "Point") { const a = X(g.coordinates); return Math.hypot(...a) * R; }
  let best = Infinity;
  for (const l of g.type === "LineString" ? [g.coordinates] : g.coordinates) for (let i = 1; i < l.length; i++) {
    const a = X(l[i - 1]), b = X(l[i]), dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy, t = q ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / q)) : 0;
    best = Math.min(best, Math.hypot(a[0] + t * dx, a[1] + t * dy));
  }
  return best * R;
}
function nearest(id, kind, future) {
  let b = null;
  for (const f of S.data[id] || []) { const p = f.properties; if (p.k !== kind || !(future ? ["construction", "approved", "planned"] : id === "inter" ? ["existing", "unknown"] : ["existing"]).includes(p.s)) continue; const d = dist(S.at, f.geometry); if (!b || d < b.d) b = { d, f }; }
  return b;
}
const metres = d => d < 1000 ? Math.max(10, Math.round(d / 10) * 10) + " מ'" : (d / 1000).toLocaleString("he-IL", { maximumFractionDigits: 1 }) + ' ק"מ';

/* ---------- תצוגה ---------- */
function toggle(set, v, on) { on ? set.add(v) : set.delete(v); }
function rowFor(id, what, hit) {
  if (!hit || hit.d > FAR) return el("p", { className: "muted", textContent: `${what}: אין עד 20 ק"מ` });
  const p = hit.f.properties, b = el("button", { type: "button" }, el("b", { textContent: `${what}: ${title(p)}` }), el("span", { className: "km", textContent: metres(hit.d) }), el("small", { textContent: info(p) }));
  b.onclick = () => {
    S.on.add(id); S.st.add(p.s); paint(); render();
    for (const l of ["tr-sel", "tr-sels"]) map && map.setFilter(l, ["all", ["==", ["get", "t"], id], ["==", ["get", "i"], p.i]]);
    if (API.onFocus) API.onFocus(p.k === "stop" ? { type: "LineString", coordinates: [S.at, hit.f.geometry.coordinates] } : { type: "LineString", coordinates: [S.at, closest(hit.f.geometry)] });
  };
  return b;
}
function closest(g) { let b = null; for (const l of g.type === "LineString" ? [g.coordinates] : g.coordinates) for (const c of l) { const d = dist(S.at, { type: "Point", coordinates: c }); if (!b || d < b.d) b = { d, c }; } return b.c; }
function near(t) {
  const box = el("div", { className: "near" }), sw = el("span", { className: "sw existing" }); sw.style.setProperty("--c", t.color);
  box.append(el("h3", {}, sw, t.name));
  if (S.err[t.id]) { const b = el("button", { type: "button", textContent: "ניסיון נוסף" }); b.onclick = () => { load(t.id); render(); }; box.append(el("p", { className: "warn", textContent: "הנתונים לא נטענו: " + S.err[t.id] }), b); return box; }
  if (!S.data[t.id]) { box.append(el("p", { className: "muted", textContent: "טוען" })); return box; }
  if (t.stop) {
    if (t.id !== "metro") box.append(rowFor(t.id, t.id === "inter" ? "מחלף קיים או לא ידוע" : t.stop + " קיימת", nearest(t.id, "stop", false)));
    box.append(rowFor(t.id, t.stop + (t.id === "inter" ? " עתידי" : " עתידית"), nearest(t.id, "stop", true)));
    if (t.id !== "inter") box.append(rowFor(t.id, "תוואי עתידי", nearest(t.id, "line", true)));
  } else { if (t.id !== "brt") box.append(rowFor(t.id, "קיים", nearest(t.id, "line", false))); box.append(rowFor(t.id, "עתידי", nearest(t.id, "line", true))); }
  return box;
}
const day = s => s ? s.slice(0, 10).split("-").reverse().map(Number).join("/") : "";
function render() {
  const box = $("transit"); if (!S.opened) return;
  const keep = document.activeElement && document.activeElement.id;
  const types = el("div", { className: "grid" }, ...TYPES.map(t => { const i = el("input", { type: "checkbox", id: "tt-" + t.id, checked: S.on.has(t.id) }); i.onchange = () => { toggle(S.on, t.id, i.checked); if (i.checked) load(t.id); paint(); render(); }; const sw = el("span", { className: "sw existing" }); sw.style.setProperty("--c", t.color); return el("label", { className: "check" }, i, sw, el("span", { textContent: t.name + (S.wait[t.id] && S.on.has(t.id) ? " (טוען)" : "") })); }));
  const sts = el("div", { className: "grid" }, ...STATUS.map(([s, n]) => { const i = el("input", { type: "checkbox", id: "ts-" + s, checked: S.st.has(s) }); i.onchange = () => { toggle(S.st, s, i.checked); paint(); }; const sw = el("span", { className: "sw " + s }); sw.style.setProperty("--c", "#37474f"); return el("label", { className: "check" }, i, sw, el("span", { textContent: n })); }));
  const lay = el("details", {}, el("summary", { textContent: "שכבות על המפה" }), types, el("h2", { textContent: "מצב" }), sts);
  lay.open = S.lay; lay.ontoggle = () => { S.lay = lay.open; };
  const kids = [lay];
  const old = S.meta && Date.now() - Date.parse(S.meta.checked) > 3 * 864e5;
  if (S.meta === false) kids.push(el("p", { className: "warn", textContent: "לא ניתן לבדוק מתי הנתונים עודכנו." }));
  if (old) kids.push(el("p", { className: "warn", textContent: `הנתונים לא נבדקו מאז ${day(S.meta.checked)}. ייתכן שהם לא עדכניים.` }));
  kids.push(el("h2", { textContent: "הקרוב ביותר" }));
  if (!S.at) kids.push(el("p", { className: "muted", textContent: "חפשו כתובת או לחצו על המפה כדי לראות מרחקים." }));
  else kids.push(el("p", { className: "muted", textContent: `${S.label}. מרחק בקו אווירי${S.poly ? " ממרכז השטח" : ""}, לא מרחק הליכה.` }), ...TYPES.filter(t => !t.lazy || S.on.has(t.id)).map(near));
  if (S.meta) {
    const d = el("details", {}, el("summary", { textContent: `עדכניות הנתונים (נבדקו ב-${day(S.meta.checked)})` })), ul = el("ul");
    for (const t of TYPES) { const m = S.meta.layers[t.id];
      if (t.live) { ul.append(el("li", { textContent: `${t.name}: נשלף עכשיו ממינהל התכנון. תאריך העדכון לא מופיע במקור.` })); continue; }
      if (!m) continue;
      const o = Object.values(m.official || {}).filter(Boolean).sort(), late = m.copy && o.length && o[o.length - 1] > m.copy;
      ul.append(el("li", { textContent: `${t.name}: עודכן במקור ב-${o.length ? [...new Set(o.map(day))].join(" וב-") : "תאריך לא ידוע"}.` + (m.ok ? "" : ` הבדיקה האחרונה נכשלה, ומוצגים הנתונים מ-${day(m.fetched) || "מועד לא ידוע"}.`) + (late ? " יש במקור עדכון שעוד לא הגיע לאתר." : "") + (m.notes ? " " + m.notes.join(". ") + "." : "") })); }
    d.append(ul); d.open = S.upd; d.ontoggle = () => { S.upd = d.open; }; kids.push(d);
  }
  box.replaceChildren(...kids); if (keep && $(keep)) $(keep).focus({ preventScroll: true });
}
const base = () => { for (const t of TYPES) if (!t.lazy) load(t.id); };
function open() {
  if (!S.opened) { S.opened = true; TYPES.filter(t => t.on).forEach(t => S.on.add(t.id)); json(RAW + "status.json").catch(() => json("data/status.json")).then(m => { S.meta = m; }).catch(() => { S.meta = false; }).finally(render); base(); }
  render(); paint();
}
function search(at, label, poly) { Object.assign(S, { at, label, poly }); if (map && map.getLayer("tr-sel")) for (const l of ["tr-sel", "tr-sels"]) map.setFilter(l, ["==", ["get", "i"], -1]); render(); }
const API = window.Transit = { init, open, load, names: SNAME, search, hits, state: S, nearest, dist, roadStatus };
})();
