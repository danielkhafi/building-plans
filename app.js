"use strict";
(function () {
const $ = id => document.getElementById(id), C = window.Core;
const COLORS = { "אישור": "#12803c", "הכרעה בהתנגדויות / אישור": "#5a9e2f", "הפקדה להתנגדויות/השגות": "#d06a00", "במילוי תנאים להפקדה": "#b58900", "בבדיקה תכנונית": "#7a3fc4", "בהליך אישור": "#0b7fa8" };
const color = s => COLORS[s] || "#66707c";
const num = n => n.toLocaleString("he-IL", { maximumFractionDigits: 1 });
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids.filter(k => k != null)); return e; };
const S = { area: null, label: "", kind: "", data: null, shown: [], undated: 0, limit: 50, sel: null, statuses: new Set([C.APPROVED]), uses: new Set(), ctl: null, shapeCtl: null, draw: null, missing: 0 };
let map, mapReady = false;

/* ---------- מפה ---------- */
async function initMap() {
  let style = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#eef0f2" } }] };
  try {
    const r = await fetch("https://tiles.openfreemap.org/styles/liberty"); if (!r.ok) throw 0;
    style = await r.json();
    for (const l of style.layers) if (l.type === "symbol" && l.layout && JSON.stringify(l.layout["text-field"] || "").includes("name"))
      l.layout["text-field"] = ["coalesce", ["get", "name:he"], ["get", "name"]];
  } catch (e) { say("מפת הרקע לא זמינה כרגע. החיפוש והתוכניות ממשיכים לעבוד.", true); }
  try { maplibregl.setRTLTextPlugin(new URL("vendor/rtl-text.js", location.href).href, false).catch(() => {}); } catch (e) {}
  try { map = new maplibregl.Map({ container: "map", style, center: [34.95, 31.9], zoom: 7.3, maxPitch: 0, dragRotate: false, attributionControl: { compact: true, customAttribution: "תוכניות: מינהל התכנון" } }); }
  catch (e) { say("הדפדפן לא מצליח להציג מפה (נדרש WebGL). הרשימה עובדת.", true); return; }
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
  map.addControl(new maplibregl.GeolocateControl({}), "top-left");
  map.on("load", () => {
    const empty = { type: "FeatureCollection", features: [] };
    for (const s of ["plans", "area", "draw"]) map.addSource(s, { type: "geojson", data: empty });
    map.addLayer({ id: "area-f", type: "fill", source: "area", paint: { "fill-color": "#0b57d0", "fill-opacity": .06 } });
    map.addLayer({ id: "plans-f", type: "fill", source: "plans", layout: { "fill-sort-key": ["get", "sort"] }, paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["get", "big"], .02, .16] } });
    map.addLayer({ id: "plans-l", type: "line", source: "plans", layout: { "line-sort-key": ["get", "sort"] }, paint: { "line-color": ["get", "color"], "line-width": 1.8 } });
    map.addLayer({ id: "sel", type: "line", source: "plans", filter: ["==", ["get", "id"], -1], paint: { "line-color": "#d5008f", "line-width": 4 } });
    map.addLayer({ id: "area-l", type: "line", source: "area", paint: { "line-color": "#0b57d0", "line-width": 2, "line-dasharray": [2, 2] } });
    map.addLayer({ id: "area-p", type: "circle", source: "area", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 7, "circle-color": "#0b57d0", "circle-stroke-color": "#fff", "circle-stroke-width": 3 } });
    map.addLayer({ id: "draw-f", type: "fill", source: "draw", paint: { "fill-color": "#d5008f", "fill-opacity": .1 } });
    map.addLayer({ id: "draw-l", type: "line", source: "draw", paint: { "line-color": "#d5008f", "line-width": 3 } });
    map.addLayer({ id: "draw-p", type: "circle", source: "draw", paint: { "circle-radius": 5, "circle-color": "#d5008f" } });
    mapReady = true; window.Walk.init(map); window.Transit.init(map); window.Build.init(map); window.Shade.init(map); window.Permits.init(map); paintArea(); paintPlans();
    // הקרדיט מוצג פתוח בהתחלה, ואז מתקפל לכפתור (i) כדי לא לכסות את המפה
    setTimeout(() => { const c = document.querySelector(".maplibregl-ctrl-attrib"); if (c && innerWidth <= 800) { c.classList.remove("maplibregl-compact-show"); c.removeAttribute("open"); } }, 6000);
  });
  map.on("click", onClick);
  map.on("mousemove", e => { if (mapReady) map.getCanvas().style.cursor = S.draw ? "crosshair" : map.queryRenderedFeatures(e.point, { layers: ["plans-f"] }).length ? "pointer" : ""; });
}
let popup;
function onClick(e) {
  const c = [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)];
  if (S.draw) { S.draw.push(c); paintDraw(); return; }
  if (!mapReady) return;
  if (popup) popup.remove();
  if (window.Shade.state.open) return window.Shade.pick(c);
  if (window.Permits.state.open) return searchPoint(c, "הנקודה שסומנה במפה");
  const ids = [...new Set((window.Walk.state.open || window.Build.state.open ? [] : map.queryRenderedFeatures(e.point, { layers: ["plans-f"] })).map(f => f.properties.id))];
  const here = () => searchPoint(c, "הנקודה שסומנה במפה"), lines = [...window.Build.hits(e.point), ...window.Walk.hits(e.point), ...window.Transit.hits(e.point)];
  if (!ids.length && !lines.length) return here();
  const plans = S.shown.filter(p => ids.includes(p.id)), box = el("div", {}, ...lines);
  if (plans.length) box.append(el("b", { textContent: plans.length === 1 ? "תוכנית אחת בנקודה" : `${plans.length} תוכניות בנקודה` }));
  for (const p of plans) { const b = el("button", { className: "p dot", type: "button", textContent: p.name || p.number }); b.style.setProperty("--c", color(p.status)); b.onclick = () => { popup.remove(); view("plans"); select(p.id, true); }; box.append(b); }
  const go = el("button", { className: "primary", type: "button", textContent: "חיפוש סביב הנקודה" }); go.onclick = () => { popup.remove(); here(); }; box.append(go);
  popup = new maplibregl.Popup({ maxWidth: "300px" }).setLngLat(e.lngLat).setDOMContent(box).addTo(map);
  const m = $("map").getBoundingClientRect(), q = popup.getElement().getBoundingClientRect(), dx = q.left < m.left + 6 ? q.left - m.left - 6 : q.right > m.right - 6 ? q.right - m.right + 6 : 0, dy = q.top < m.top + 6 ? q.top - m.top - 6 : q.bottom > m.bottom - 6 ? q.bottom - m.bottom + 6 : 0;
  if (dx || dy) map.panBy([dx, dy], { duration: 200 });
}
function circle([lon, lat], m) {
  const pts = [], R = 6371008.8, d = m / R, la = lat * Math.PI / 180, lo = lon * Math.PI / 180;
  for (let i = 0; i <= 72; i++) { const b = i * Math.PI / 36, y = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b)); pts.push([(lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(y))) * 180 / Math.PI, y * 180 / Math.PI]); }
  return { type: "Polygon", coordinates: [pts] };
}
const middle = g => { if (g.type === "Point") return g.coordinates; const c = coords(g), x = c.map(p => p[0]), y = c.map(p => p[1]); return [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2]; };
const coords = g => g.type === "Point" ? [g.coordinates] : g.type === "LineString" ? g.coordinates : g.type === "Polygon" ? g.coordinates.flat() : g.coordinates.flat(2);
function fit(g, pad) {
  if (!map) return;
  const c = coords(g), x = c.map(p => p[0]), y = c.map(p => p[1]);
  map.fitBounds([[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]], { padding: pad || 40, maxZoom: 17, duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 700 });
}
function paintArea() {
  if (!mapReady) return;
  const f = [];
  if (S.area) { f.push({ type: "Feature", properties: {}, geometry: S.area.geometry }); if (S.area.geometry.type === "Point") f.push({ type: "Feature", properties: {}, geometry: circle(S.area.geometry.coordinates, S.area.distance) }); }
  map.getSource("area").setData({ type: "FeatureCollection", features: f });
}
function paintDraw() {
  const d = S.draw || [], f = d.map(c => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: c } }));
  if (d.length === 2) f.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: d } });
  if (d.length > 2) f.push({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...d, d[0]]] } });
  if (mapReady) map.getSource("draw").setData({ type: "FeatureCollection", features: f });
  $("drawDone").disabled = d.length < 3;
}
async function paintPlans() {
  if (S.shapeCtl) S.shapeCtl.abort();
  const list = S.shown, ctl = S.shapeCtl = new AbortController();
  S.missing = 0;
  const put = shapes => {
    if (!mapReady) return;
    const by = new Map(list.map(p => [p.id, p]));
    map.getSource("plans").setData({ type: "FeatureCollection", features: shapes.map(s => { const p = by.get(s.id); return { type: "Feature", geometry: s.geometry, properties: { id: s.id, color: color(p.status), big: (p.dunam || 0) > 2000, sort: -(p.dunam || 0) } }; }) });
  };
  if (!mapReady) return;
  if (!list.length) return put([]);
  try {
    const shapes = await C.shapesFor(list.map(p => p.id), (a, b) => { if (b > 100) say(`טוען גבולות: ${a} מתוך ${b}`); }, ctl.signal);
    if (ctl.signal.aborted) return;
    put(shapes); S.missing = list.length - shapes.length; summary();
  } catch (e) { if (e.name !== "AbortError") { put([]); say("הרשימה נטענה, אבל גבולות התוכניות לא: " + e.message, true); } }
}

/* ---------- חיפוש ---------- */
function say(t, err) { const s = $("status"); s.className = err ? "err" : ""; s.replaceChildren(...[].concat(t).filter(Boolean).map(x => x instanceof Node ? x : el("p", { textContent: x }))); }
const radius = () => +document.querySelector("[name=r]:checked").value;
function begin() { if (S.ctl) S.ctl.abort(); S.ctl = new AbortController(); $("choices").hidden = true; return S.ctl.signal; }
function searchPoint(c, label) { S.kind = "point"; return run({ geometry: { type: "Point", coordinates: c }, distance: radius() }, label); }
async function run(area, label, note) {
  const signal = begin();
  Object.assign(S, { area, label, note: note || "", data: null, shown: [], sel: null, limit: 50 });
  $("radius").disabled = S.kind === "draw";
  paintArea(); render(); paintPlans(); window.Transit.search(middle(area.geometry), label, area.geometry.type !== "Point"); window.Walk.search(middle(area.geometry), label, area.geometry.type !== "Point"); window.Build.search(middle(area.geometry)); window.Shade.search(middle(area.geometry), label); window.Permits.search(middle(area.geometry), label, S.kind);
  fit(area.geometry.type === "Point" ? circle(area.geometry.coordinates, area.distance) : area.geometry, area.distance && area.geometry.type !== "Point" ? 120 : 40);
  say("מחפש תוכניות במינהל התכנון. באזור גדול זה יכול לקחת חצי דקה.");
  try {
    const rq = C.renewal().then(m => { S.renewal = m; S.renewalErr = false; }, () => { S.renewalErr = true; });
    const d = await C.plansIn(area, (a, b) => b > 1000 && say(`טוען תוכניות: ${num(a)} מתוך ${num(b)}`), signal);
    if (signal.aborted) return;
    await Promise.race([rq, new Promise(r => setTimeout(r, 4000))]);
    if (signal.aborted) return;
    S.data = d; buildFilters(); apply();
    if (!S.renewal && !S.renewalErr) rq.then(() => { if (S.data === d) apply(); });
  } catch (e) { if (e.name !== "AbortError") say(["מינהל התכנון: " + e.message, "אין כרגע תוצאות להציג. אפשר לנסות שוב בעוד כמה דקות."], true); }
}
$("formAddr").onsubmit = async e => {
  e.preventDefault(); const q = $("q").value.trim(); if (!q) return;
  const signal = begin(); say("מחפש כתובת");
  try {
    const r = await C.address(q, signal);
    if (signal.aborted) return;
    if (!r.length) return say("הכתובת לא נמצאה. נסו להוסיף עיר, או ללחוץ על המקום במפה.", true);
    if (r.length === 1 && r[0].exact) return searchPoint([r[0].lon, r[0].lat], r[0].label);
    say(r.some(x => x.exact) ? "" : "מספר הבית לא נמצא במקור. אפשר לבחור את הרחוב, או ללחוץ על המקום המדויק במפה.");
    $("choices").replaceChildren(el("p", { textContent: "לאיזה מקום התכוונתם?" }), ...r.sort((a, b) => b.exact - a.exact).map(x => { const b = el("button", { type: "button" }, x.label, el("small", { textContent: (x.exact ? "" : "מיקום משוער. ") + x.full })); b.onclick = () => searchPoint([x.lon, x.lat], x.label + (x.exact ? "" : " (מיקום משוער)")); return b; }));
    $("choices").hidden = false;
  } catch (e) { if (e.name !== "AbortError") say("חיפוש הכתובות: " + e.message + ". אפשר ללחוץ על המקום במפה.", true); }
};
$("formParcel").onsubmit = async e => {
  e.preventDefault(); const g = $("gush").value, h = $("helka").value, signal = begin(); say("מחפש גוש וחלקה");
  try {
    const p = await C.parcel(g, h, signal);
    if (signal.aborted) return;
    if (!p) return say(`גוש ${g} חלקה ${h} לא נמצאו במקור.`, true);
    S.kind = "parcel";
    run({ geometry: p.geometry, distance: radius() }, `גוש ${g} חלקה ${h}` + (p.town ? `, ${p.town}` : ""), "הרדיוס נמדד מגבול החלקה.");
  } catch (e) { if (e.name !== "AbortError") say(e.status === 429 ? "מקור הגושים הגיע למגבלת הפניות. נסו שוב מאוחר יותר, או חפשו לפי כתובת." : "חיפוש גוש/חלקה: " + e.message + ". אפשר לחפש לפי כתובת.", true); }
};
function tab(p) { $("tabAddr").ariaSelected = String(!p); $("tabParcel").ariaSelected = String(p); $("formAddr").hidden = p; $("formParcel").hidden = !p; $("choices").hidden = true; }
$("tabAddr").onclick = () => tab(false); $("tabParcel").onclick = () => tab(true);
document.querySelectorAll("[name=r]").forEach(i => i.onchange = () => { if (S.area && S.kind !== "draw") run({ ...S.area, distance: radius() }, S.label, S.note); });
function drawMode(on) { S.draw = on ? [] : null; $("drawbar").hidden = !on; $("drawBtn").ariaPressed = String(on); if (map) on ? map.doubleClickZoom.disable() : map.doubleClickZoom.enable(); if (popup) popup.remove(); paintDraw(); }
$("drawBtn").onclick = () => { if (!mapReady) return say("המפה עדיין לא נטענה.", true); drawMode(!S.draw); };
$("drawCancel").onclick = () => drawMode(false);
$("drawDone").onclick = () => { const r = [...S.draw, S.draw[0]]; drawMode(false); S.kind = "draw"; run({ geometry: { type: "Polygon", coordinates: [r] }, distance: 0 }, "אזור שסומן במפה"); };

/* ---------- תוכניות / תחבורה ---------- */
function view(v) {
  for (const [b, n] of [["viewPlans", "plans"], ["viewTransit", "transit"], ["viewWalk", "walk"], ["view3d", "3d"], ["viewShade", "shade"], ["viewPermits", "permits"]]) $(b).ariaSelected = String(v === n);
  $("panel").classList.toggle("t", v !== "plans"); $("transit").hidden = v !== "transit"; $("walk").hidden = v !== "walk"; $("legend").hidden = v === "walk" || v === "3d" || v === "shade"; $("build3").hidden = v !== "3d"; $("shade").hidden = v !== "shade"; $("permits").hidden = v !== "permits"; window.Permits.open(v === "permits");
  if (v === "transit") window.Transit.open();
  window.Walk.open(v === "walk"); if (v !== "shade") window.Shade.open(false); window.Build.open(v === "3d" || v === "shade"); if (v === "shade") window.Shade.open(true); else if (v === "3d") window.Build.layers();
}
$("viewPlans").onclick = () => view("plans"); $("viewTransit").onclick = () => view("transit"); $("viewWalk").onclick = () => view("walk"); $("view3d").onclick = () => view("3d"); $("viewShade").onclick = () => view("shade"); $("viewPermits").onclick = () => view("permits");

/* ---------- מסננים ---------- */
function tally(get) { const m = new Map(); for (const p of S.data.plans) for (const v of get(p)) m.set(v, (m.get(v) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); }
function checks(box, items, set, onSet) {
  box.replaceChildren(...items.map(([v, n]) => { const i = el("input", { type: "checkbox", checked: set.has(v) }); i.onchange = () => { i.checked ? set.add(v) : set.delete(v); onSet && onSet(); S.limit = 50; apply(); }; const l = el("label", { className: "check" }, i, el("span", { textContent: v }), el("span", { className: "n", textContent: num(n) })); l.dataset.v = v; return l; }));
}
function buildFilters() {
  checks($("statuses"), tally(p => [p.status]), S.statuses);
  const uses = tally(p => p.uses), have = new Set(uses.map(u => u[0]));
  for (const u of [...S.uses]) if (!have.has(u)) uses.unshift([u, 0]);
  checks($("uses"), uses, S.uses); $("usesFind").hidden = uses.length < 8; $("usesFind").value = "";
}
$("usesFind").oninput = e => $("uses").querySelectorAll("label").forEach(l => l.hidden = !l.dataset.v.includes(e.target.value.trim()));
$("usesClear").onclick = () => { S.uses.clear(); if (S.data) { buildFilters(); apply(); } };
function range() {
  const v = $("period").value, day = s => s ? Date.parse(s + "T00:00:00Z") : null;
  if (v === "all") return [null, null]; if (v === "custom") return [day($("from").value), day($("to").value)];
  const n = new Date(); return [Date.UTC(n.getFullYear() - +v, n.getMonth(), n.getDate()), null];
}
$("period").onchange = () => { $("custom").hidden = $("period").value !== "custom"; apply(); };
for (const i of ["from", "to", "undated", "renewal"]) $(i).onchange = apply;
$("reset").onclick = () => { S.statuses = new Set([C.APPROVED]); S.uses.clear(); $("period").value = "10"; $("renewal").checked = true; $("custom").hidden = true; $("from").value = $("to").value = ""; $("undated").checked = false; if (S.data) buildFilters(); apply(); };
function filterText() {
  const p = $("period"), per = p.value === "custom" ? [$("from").value && "מ-" + C.fmt(Date.parse($("from").value)), $("to").value && "עד " + C.fmt(Date.parse($("to").value))].filter(Boolean).join(" ") || "כל התאריכים" : p.selectedOptions[0].text;
  const st = [...S.statuses]; return [st.length === 1 ? (st[0] === C.APPROVED ? "מאושרות" : st[0]) : st.length ? st.length + " סטטוסים" : "לא נבחר סטטוס", per, S.uses.size ? S.uses.size + " ייעודים" : ""].filter(Boolean).join(", ");
}
const ren = p => S.renewal && S.renewal.get(C.planKey(p.number));
function apply() {
  $("filterSum").textContent = filterText(); $("usesClear").hidden = !S.uses.size;
  if (!S.data) return;
  const [from, to] = range();
  const r = C.filter(S.data.plans, { statuses: S.statuses, uses: S.uses, from, to, undated: $("undated").checked, always: $("renewal").checked ? p => !!ren(p) : null });
  S.shown = r.list; S.undated = r.undated; S.dated = r.dated; if (!S.shown.some(p => p.id === S.sel)) S.sel = null;
  render(); summary(); paintPlans(); window.Build.plans(S.shown); window.Shade.plans(S.shown);
}
function summary() {
  const d = S.data; if (!d) return;
  const t = [`${S.label}: מוצגות ${num(S.shown.length)} מתוך ${num(d.total)} תוכניות שנוגעות באזור.`, S.note];
  let err = false;
  if (d.plans.length !== d.total) { t.push(`שימו לב: המקור החזיר רק ${num(d.plans.length)} מתוך ${num(d.total)}. הרשימה חלקית.`); err = true; }
  if (S.undated && !$("undated").checked) t.push(`עוד ${num(S.undated)} תוכניות מתאימות אינן מוצגות כי אין להן תאריך במקור. אפשר להציג אותן במסננים.`);
  const rn = S.shown.filter(ren).length;
  if (rn) t.push(rn === 1 ? "אחת מהתוכניות המוצגות היא מתחם פינוי־בינוי, והיא מסומנת ברשימה." : `${num(rn)} מהתוכניות המוצגות הן מתחמי פינוי־בינוי, והן מסומנות ברשימה.`);
  if (S.renewalErr) t.push("מאגר הפינוי־בינוי של משרד הבינוי לא זמין כרגע, ולכן אין סימון של מתחמים.");
  if (S.dated) { const b = el("button", { type: "button", className: "link", textContent: "להציג את כל התאריכים" }); b.onclick = () => { $("period").value = "all"; $("custom").hidden = true; apply(); }; t.push(el("p", {}, `עוד ${num(S.dated)} תוכניות מתאימות מוסתרות בגלל מסנן התאריכים. `, b)); }
  if (S.missing) t.push(`ל-${num(S.missing)} תוכניות אין גבול במקור, והן מופיעות רק ברשימה.`);
  if (!S.shown.length && d.total) t.push("אפשר להרחיב את התאריך או הסטטוס במסננים.");
  say(t, err);
}

/* ---------- רשימה ---------- */
const DATE = { approval: "אישור", published: "פרסום ברשומות", updated: "עדכון אחרון", none: "" };
const dateText = p => p.date ? `${DATE[p.dateKind]}: ${C.fmt(p.date)}` : "אין תאריך במקור";
function details(p) {
  const dl = el("dl"), row = (k, v) => v && dl.append(el("dt", { textContent: k }), el("dd", { textContent: v }));
  row("מספר", p.number); row("סטטוס", p.status + (p.sub ? ` (${p.sub})` : ""));
  row("תאריך אישור", p.approved ? (p.dateKind === "approval" ? C.fmt(p.date) : "חסר במקור") : "לא אושרה");
  row("פרסום ברשומות", p.published ? C.fmt(p.published) : p.approved ? "חסר במקור" : ""); row("עדכון אחרון", C.fmt(p.updated));
  for (const r of ren(p) || []) {
    row("פינוי־בינוי", [r.name && "מתחם " + r.name, r.status].filter(Boolean).join(": "));
    row("דירות במתחם", [r.now && r.now + " קיימות", r.next && r.next + " מוצעות"].filter(Boolean).join(", "));
    row("היתרים", r.permits ? r.permits + ' יח"ד' : "לא צוינו במקור"); row("הוכרז", r.declared);
  }
  row("סוג", p.type); row("מקום", [p.town, p.district && "מחוז " + p.district].filter(Boolean).join(", "));
  row("שטח", p.dunam ? num(p.dunam) + " דונם" : ""); row("ייעודים", p.uses.join(", ") || "חסר במקור");
  if (p.quant.length) for (const q of p.quant) row(q.label, num(q.value)); else row("יחידות ושטחים", "לא צוינו במקור");
  row("מטרה", p.goals);
  const box = el("div", {}, dl);
  box.append(p.url ? el("a", { className: "open", href: p.url, target: "_blank", rel: "noopener", textContent: 'פתיחה במבא"ת' }) : el("p", { className: "muted", textContent: "אין קישור במקור" }), window.Docs.section(p));
  return box;
}
function render() {
  $("bar").hidden = !S.shown.length; $("count").textContent = S.shown.length === 1 ? "תוכנית אחת" : num(S.shown.length) + " תוכניות, מהחדשה לישנה";
  $("list").replaceChildren(...S.shown.slice(0, S.limit).map(p => {
    const b = el("button", { type: "button", className: "plan" }, el("b", { textContent: p.name || p.number }));
    const st = el("span", { className: "dot", textContent: p.status }); st.style.setProperty("--c", color(p.status));
    const u = p.quant.find(q => q.key === "quantity_delta_120");
    b.append(el("span", { className: "meta" }, st, ren(p) ? el("span", { className: "tag", textContent: "פינוי־בינוי" }) : null, el("span", { textContent: dateText(p) }), u ? el("span", { textContent: `שינוי יח"ד: ${num(u.value)}` }) : null, el("span", { textContent: p.number })));
    b.ariaExpanded = String(p.id === S.sel); b.onclick = () => select(p.id === S.sel ? null : p.id);
    const li = el("li", { id: "p" + p.id }, b); if (p.id === S.sel) { li.className = "sel"; li.append(details(p)); } return li;
  }));
  $("more").hidden = S.shown.length <= S.limit;
  const st = [...new Set(S.shown.map(p => p.status))];
  $("legend").replaceChildren(...st.slice(0, 7).map(s => { const d = el("div", { className: "dot", textContent: s }); d.style.setProperty("--c", color(s)); return d; }));
}
$("more").onclick = () => { S.limit += 100; render(); };
async function select(id, fromMap) {
  S.sel = id; const i = S.shown.findIndex(p => p.id === id); if (i >= S.limit) S.limit = i + 20;
  render(); if (mapReady) map.setFilter("sel", ["==", ["get", "id"], id == null ? -1 : id]);
  if (id == null) return;
  if (fromMap) $("p" + id).scrollIntoView({ block: "center" });
  else { $("p" + id).querySelector("button").focus({ preventScroll: true }); try { const [s] = await C.shapesFor([id]); if (s && S.sel === id) fit(s.geometry, 60); } catch (e) {} }
}

/* ---------- אקסל ---------- */
function lib(src) { return new Promise((ok, no) => { if (window.XLSX) return ok(); const s = el("script", { src }); s.onload = ok; s.onerror = () => no(new Error("רכיב האקסל לא נטען")); document.head.append(s); }); }
$("xls").onclick = async () => {
  try {
    await lib("vendor/xlsx.js"); const X = window.XLSX;
    const day = ms => ms == null ? "" : { t: "n", v: Math.round(ms / 864e5) + 25569, z: "dd/mm/yyyy" };
    const head = ["מספר תוכנית", "שם", "סטטוס", "שלב", "תאריך אישור", "פרסום ברשומות", "עדכון אחרון", "ייעודים", ...C.QUANT.map(q => q[1]), "שטח (דונם)", "סוג", "יישוב", "מחוז", "פינוי־בינוי: מצב", "קישור למקור"];
    const rows = S.shown.map(p => [p.number, p.name, p.status, p.sub, p.dateKind === "approval" ? day(p.date) : "", day(p.published), day(p.updated), p.uses.join(", "), ...C.QUANT.map(q => { const v = p.quant.find(x => x.key === q[0]); return v ? v.value : ""; }), p.dunam ?? "", p.type, p.town, p.district, (ren(p) || []).map(r => r.status).join("; "), p.url ? { t: "s", v: p.url, l: { Target: p.url } } : ""]);
    const ws = X.utils.aoa_to_sheet([head, ...rows]); ws["!cols"] = head.map((h, i) => ({ wch: [16, 44, 18, 16, 12, 14, 12, 40][i] || (i === head.length - 1 ? 48 : 14) })); ws["!autofilter"] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: head.length - 1 } }) };
    const info = X.utils.aoa_to_sheet([["מקום", S.label], ["רדיוס (מטר)", S.area.distance || "לא רלוונטי"], ["מסננים", filterText()], ["נשלף בתאריך", new Date(S.data.at).toLocaleString("he-IL")], ["תוכניות באזור", S.data.total], ["תוכניות בקובץ", S.shown.length], ["לא נכללו: ללא תאריך", $("undated").checked ? 0 : S.undated], ["לא נכללו: מסנן תאריכים", S.dated], ["מקור", "מינהל התכנון, XPLAN; פינוי־בינוי: משרד הבינוי והשיכון, data.gov.il"], ["מה חסר", "תוכניות שלא הוגשו באופן מקוון (לפני 2011), הודעות 77-78 והיתרי בנייה (קישור לחיפוש העירוני נמצא בלשונית היתרים). תא ריק או 0 במקור מוצג כריק."], ["מעמד", "מידע לא מחייב. יש לבדוק במבא\"ת."]]); info["!cols"] = [{ wch: 24 }, { wch: 90 }];
    const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] }; X.utils.book_append_sheet(wb, ws, "תוכניות"); X.utils.book_append_sheet(wb, info, "מקור ומגבלות");
    const n = new Date(), z = x => String(x).padStart(2, "0"); const url = URL.createObjectURL(new Blob([X.write(wb, { type: "array", bookType: "xlsx" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = el("a", { href: url, download: `plans_${n.getFullYear()}-${z(n.getMonth() + 1)}-${z(n.getDate())}.xlsx` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30e3);
  } catch (e) { say("הייצוא לא הצליח: " + e.message, true); }
};

$("aboutBtn").onclick = () => $("about").showModal();
apply();
say("חפשו כתובת או גוש/חלקה, או לחצו על המפה.");
C.sourceDate().then(d => $("fresh").textContent = d ? `מינהל התכנון: העדכון האחרון במקור הוא מ-${C.fmt(d)}. נבדק עכשיו.` : "מינהל התכנון: תאריך העדכון לא ידוע.").catch(e => $("fresh").textContent = "מינהל התכנון לא זמין כרגע: " + e.message);
window.Transit.onFocus = g => fit(g, 70); window.Walk.onArea = g => fit(g, 25); window.Permits.onArea = g => fit(g, 120);
initMap();
window.__app = S;
})();
