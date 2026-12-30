"use strict";
// הליכתיות: רשת רחובות, זמני הליכה, ציון והשוואה. כל החישוב נעשה בדפדפן.
(function () {
const BASES = ["https://raw.githubusercontent.com/danielkhafi/building-plans/walk/", "https://cdn.jsdelivr.net/gh/danielkhafi/building-plans@walk/"];
const Q = 1e6, SPEED = 5 / 3.6, MAX = 900, BANDS = [300, 600, 900], BCOL = ["#0b7a4b", "#e0a100", "#c8501e"], REACH = 80;
const CATS = [
  { id: "transit", name: "תחבורה ציבורית", w: 25, src: "משרד התחבורה" }, { id: "super", name: "סופר", w: 20, color: "#1565c0" }, { id: "school", name: "בית ספר", w: 12, color: "#6a1b9a", src: "משרד החינוך" },
  { id: "gan", name: "גן או מעון", w: 10, color: "#d81b60", src: "משרד החינוך" }, { id: "park", name: "פארק או גינה", w: 13, color: "#2e7d32" }, { id: "clinic", name: "מרפאה", w: 8, color: "#c62828" }, { id: "food", name: "מסעדות ובתי קפה", w: 12, color: "#8d5524" }];
const FOOD_N = 10, DOT = { ...Object.fromEntries(CATS.map(c => [c.id, c.color])), bus: "#455a64" };
const $ = id => document.getElementById(id);
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids.filter(k => k != null)); return e; };
const S = { open: false, at: null, label: "", poly: false, slope: true, w: Object.fromEntries(CATS.map(c => [c.id, c.w])), res: null, err: "", busy: false, cmp: [], show: new Set(["bus"]), run: 0, wopen: false };
let map, meta, base = 0;
const tiles = new Map();

async function grab(path, kind) {
  let last;
  for (let i = 0; i < BASES.length; i++) {
    const b = BASES[(base + i) % BASES.length], c = new AbortController(), t = setTimeout(() => c.abort(), 30e3);
    try {
      const r = await fetch(b + path, { signal: c.signal }); if (!r.ok) throw new Error("שגיאה " + r.status);
      const d = kind === "gz" ? JSON.parse(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).text()) : await r.json();
      base = (base + i) % BASES.length; return d;
    } catch (e) { last = e; } finally { clearTimeout(t); }
  }
  throw new Error(last instanceof TypeError || last.name === "AbortError" ? "אין תשובה מהשרת" : last.message);
}
async function getMeta() { if (!meta) { const m = await grab("meta.json"); m.set = new Set(m.tiles); meta = m; } return meta; }
async function getTile(k) {
  if (!meta.set.has(k)) return null;
  if (!tiles.has(k)) tiles.set(k, grab(k + ".json.gz", "gz").catch(e => { tiles.delete(k); throw e; }));
  return tiles.get(k);
}

/* ---------- רשת וזמנים ---------- */
// טובלר, מנורמל ל-5 קמ"ש במישור. שיפוע מוגבל ל-35%, ובמדרגות חצי מהירות.
const tobler = s => Math.exp(-3.5 * Math.abs(s + .05)) / Math.exp(-3.5 * .05);
function cost(len, dz, steps, slope) {
  if (steps) return len / (SPEED * .5);
  return len / (SPEED * (slope ? Math.max(.25, tobler(Math.max(-.35, Math.min(.35, dz / Math.max(len, 25))))) : 1));   // מקטע קצר: השיפוע נמדד על 25 מ' לפחות, נגד רעש
}
function graph(parts, o) {
  const kx = Math.cos(o[1] * Math.PI / 180) * 111195, ky = 111195, id = new Map(), X = [], Y = [], Z = [], E = [], adj = [];
  const node = (lon, lat, z) => { const k = Math.round(lon * Q) + "," + Math.round(lat * Q); let i = id.get(k); if (i === undefined) { i = X.length; id.set(k, i); X.push((lon - o[0]) * kx); Y.push((lat - o[1]) * ky); Z.push(z / 10); adj.push([]); } return i; };
  const pois = new Map();
  for (const [key, t] of parts) {
    const [tx, ty] = key.split("_").map(Number), ox = tx * meta.step, oy = ty * meta.step;
    for (const [list, st] of [[t.c, 0], [t.s, 1]]) for (const c of list) {
      let x = 0, y = 0, z = 0, p = -1;
      for (let i = 0; i < c.length; i += 3) { x += c[i]; y += c[i + 1]; z += c[i + 2]; const n = node(ox + x / Q, oy + y / Q, z); if (p >= 0 && p !== n) { adj[p].push(E.length); adj[n].push(E.length); E.push([p, n, st, Math.hypot(X[p] - X[n], Y[p] - Y[n])]); } p = n; }
    }
    for (const [c, name, i, ...q] of t.p) { let P = pois.get(i); if (!P) pois.set(i, P = { c, name, pts: [] }); for (let j = 0; j < q.length; j += 2) P.pts.push([(ox + q[j] / Q - o[0]) * kx, (oy + q[j + 1] / Q - o[1]) * ky]); }
  }
  return { X, Y, Z, E, adj, pois: [...pois.values()], kx, ky, o };
}
function index(g, cell = 100) {
  const m = new Map();
  g.E.forEach(([a, b], i) => { const x0 = Math.min(g.X[a], g.X[b]), x1 = Math.max(g.X[a], g.X[b]), y0 = Math.min(g.Y[a], g.Y[b]), y1 = Math.max(g.Y[a], g.Y[b]);
    for (let x = Math.floor(x0 / cell); x <= Math.floor(x1 / cell); x++) for (let y = Math.floor(y0 / cell); y <= Math.floor(y1 / cell); y++) { const k = x * 65536 + y; (m.get(k) || m.set(k, []).get(k)).push(i); } });
  g.near = (px, py, max, ok) => { let best = null; const r = Math.ceil(max / cell), cx = Math.floor(px / cell), cy = Math.floor(py / cell);
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) for (const i of m.get(x * 65536 + y) || []) { if (ok && !ok(i)) continue; const [a, b] = g.E[i], dx = g.X[b] - g.X[a], dy = g.Y[b] - g.Y[a], q = dx * dx + dy * dy, f = q ? Math.max(0, Math.min(1, ((px - g.X[a]) * dx + (py - g.Y[a]) * dy) / q)) : 0, d = Math.hypot(g.X[a] + f * dx - px, g.Y[a] + f * dy - py); if (d <= max && (!best || d < best.d)) best = { i, f, d }; }
    return best; };
}
// רכיבים מנותקים קטנים (שביל בחצר סגורה) לא משמשים כנקודת מוצא
function parts(g) { const c = new Int32Array(g.X.length).fill(-1), size = []; for (let s = 0; s < c.length; s++) { if (c[s] >= 0) continue; const st = [s]; c[s] = size.length; let n = 0; while (st.length) { const v = st.pop(); n++; for (const e of g.adj[v]) { const w = g.E[e][0] === v ? g.E[e][1] : g.E[e][0]; if (c[w] < 0) { c[w] = size.length; st.push(w); } } } size.push(n); } return i => size[c[g.E[i][0]]] >= 60; }
function dijkstra(g, s, slope) {
  const T = new Float64Array(g.X.length).fill(Infinity), H = [], push = (t, v) => { let i = H.length; H.push([t, v]); while (i) { const p = (i - 1) >> 1; if (H[p][0] <= t) break; H[i] = H[p]; i = p; } H[i] = [t, v]; };
  const pop = () => { const r = H[0], l = H.pop(); if (H.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= H.length) break; if (c + 1 < H.length && H[c + 1][0] < H[c][0]) c++; if (H[c][0] >= l[0]) break; H[i] = H[c]; i = c; } H[i] = l; } return r; };
  const [a, b, st, len] = g.E[s.i], z = g.Z[a] + (g.Z[b] - g.Z[a]) * s.f, t0 = s.d / SPEED;
  const start = (v, l) => { const t = t0 + cost(l, g.Z[v] - z, st, slope); if (t < T[v]) { T[v] = t; push(t, v); } };
  start(a, len * s.f); start(b, len * (1 - s.f));
  while (H.length) { const [t, v] = pop(); if (t > T[v]) continue; if (t > MAX + 120) break;
    for (const e of g.adj[v]) { const E = g.E[e], w = E[0] === v ? E[1] : E[0], n = t + cost(E[3], g.Z[w] - g.Z[v], E[2], slope); if (n < T[w]) { T[w] = n; push(n, w); } } }
  return T;
}
function reachTime(g, T, src, slope, px, py, max) {
  const h = g.near(px, py, max, g.main); if (!h) return Infinity;
  const [a, b, st, len] = g.E[h.i], z = g.Z[a] + (g.Z[b] - g.Z[a]) * h.f;
  let t = Math.min(T[a] + cost(len * h.f, z - g.Z[a], st, slope), T[b] + cost(len * (1 - h.f), z - g.Z[b], st, slope));
  if (h.i === src.i) t = Math.min(t, src.d / SPEED + cost(len * Math.abs(h.f - src.f), 0, st, slope));
  return t + h.d / SPEED;
}
function areas(g, T, src, slope) {
  const cell = 20, half = Math.ceil((MAX * SPEED + 200) / cell), n = 2 * half + 1, F = BANDS.map(() => new Float32Array(n * n)), R = 45;
  const dot = (x, y, t) => { for (let gx = Math.floor((x - R) / cell); gx <= Math.ceil((x + R) / cell); gx++) for (let gy = Math.floor((y - R) / cell); gy <= Math.ceil((y + R) / cell); gy++) { const c = gx + half, r = gy + half; if (c < 1 || r < 1 || c >= n - 1 || r >= n - 1) continue; const v = 1 - Math.hypot(gx * cell - x, gy * cell - y) / R; if (v <= 0) continue; for (let k = 0; k < 3; k++) if (t <= BANDS[k] && F[k][r * n + c] < v) F[k][r * n + c] = v; } };
  g.E.forEach(([a, b, st, len], i) => { if (T[a] > MAX && T[b] > MAX) return; const m = Math.max(1, Math.ceil(len / 15)); for (let j = 0; j <= m; j++) { const f = j / m, z = g.Z[a] + (g.Z[b] - g.Z[a]) * f; let t = Math.min(T[a] + cost(len * f, z - g.Z[a], st, slope), T[b] + cost(len * (1 - f), z - g.Z[b], st, slope)); if (i === src.i) t = Math.min(t, src.d / SPEED + len * Math.abs(f - src.f) / SPEED); dot(g.X[a] + (g.X[b] - g.X[a]) * f, g.Y[a] + (g.Y[b] - g.Y[a]) * f, t); } });
  dot(0, 0, 0);
  const ll = p => [g.o[0] + (p[0] - .5 - half) * cell / g.kx, g.o[1] + (p[1] - .5 - half) * cell / g.ky];
  return BANDS.map((b, k) => { const c = window.d3c.contours().size([n, n]).thresholds([.12])(F[k])[0]; let m2 = 0;
    const coords = c.coordinates.map(p => p.filter((r, i) => i === 0 || Math.abs(ring(r)) * cell * cell > 6000)); coords.forEach(p => p.forEach((r, i) => { m2 += (i ? -1 : 1) * Math.abs(ring(r)) * cell * cell; }));
    return { type: "Feature", properties: { b: k }, km2: m2 / 1e6, geometry: { type: "MultiPolygon", coordinates: coords.map(p => p.map(r => r.map(ll))) } }; });
}
const ring = r => { let s = 0; for (let i = 1; i < r.length; i++) s += r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1]; return s / 2; };
const FUT = ["construction", "approved", "planned"];

async function analyse(at, slope) {
  await getMeta();
  const step = meta.step, r = (MAX * SPEED * 1.02 + 150) / 111195, rx = r / Math.cos(at[1] * Math.PI / 180), keys = [];
  for (let x = Math.floor((at[0] - rx) / step); x <= Math.floor((at[0] + rx) / step); x++) for (let y = Math.floor((at[1] - r) / step); y <= Math.floor((at[1] + r) / step); y++) keys.push(x + "_" + y);
  const got = (await Promise.all(keys.map(async k => [k, await getTile(k)]))).filter(x => x[1]);
  const g = graph(got, at); index(g); g.main = parts(g);
  const src = g.near(0, 0, 250, g.main); if (!src) throw new Error("אין רחוב או שביל עד 250 מ' מהנקודה");
  const T = dijkstra(g, src, slope), out = { at, src: src.d, slope, pois: [], rail: [] };
  for (const p of g.pois) { let t = Infinity, end = null; for (const [x, y] of p.pts) if (Math.hypot(x, y) < MAX * SPEED + 100) { const v = reachTime(g, T, src, slope, x, y, p.c === "park" ? 40 : REACH); if (v < t) { t = v; end = [x, y, p.c === "park" ? 40 : REACH]; } } if (t <= MAX) { const c = p.pts.reduce((b, q) => Math.hypot(...q) < Math.hypot(...b) ? q : b); out.pois.push({ c: p.c, name: p.name, t, end, at: [at[0] + c[0] / g.kx, at[1] + c[1] / g.ky] }); } }
  const TR = window.Transit; out.railErr = [];
  for (const id of ["lrt", "metro", "rail"]) { await TR.load(id); if (!TR.state.data[id]) { out.railErr.push(id); continue; }
    for (const f of TR.state.data[id]) { const p = f.properties; if (p.k !== "stop" || p.s === "unknown") continue; const x = (f.geometry.coordinates[0] - at[0]) * g.kx, y = (f.geometry.coordinates[1] - at[1]) * g.ky; if (Math.hypot(x, y) > MAX * SPEED + 100) continue; const t = reachTime(g, T, src, slope, x, y, 150); if (t <= MAX) out.rail.push({ t, end: [x, y, 150], name: p.n, type: { lrt: "רכבת קלה", metro: "מטרו", rail: "רכבת" }[id], s: p.s, st: TR.names[p.s], o: p.o || "" }); } }
  out.pois.sort((a, b) => a.t - b.t); out.rail.sort((a, b) => a.t - b.t);
  out.areas = areas(g, T, src, slope); out.g = g; out.T = T; out.s = src; return out;
}
/** מסלול ההליכה מהכתובת ליעד, כנקודות במטרים ביחס לכתובת. משוחזר מזמני ההגעה. */
function route(r, end) {
  const { g, T, s, slope } = r, h = g.near(end[0], end[1], end[2], g.main); if (!h) return null;
  const pt = (i, f) => { const [a, b] = g.E[i]; return [g.X[a] + (g.X[b] - g.X[a]) * f, g.Y[a] + (g.Y[b] - g.Y[a]) * f]; }, first = pt(s.i, s.f), last = pt(h.i, h.f);
  const [a, b, st, len] = g.E[h.i], z = g.Z[a] + (g.Z[b] - g.Z[a]) * h.f, ta = T[a] + cost(len * h.f, z - g.Z[a], st, slope), tb = T[b] + cost(len * (1 - h.f), z - g.Z[b], st, slope);
  if (h.i === s.i && s.d / SPEED + cost(len * Math.abs(h.f - s.f), 0, st, slope) <= Math.min(ta, tb)) return [first, last];
  let v = ta < tb ? a : b; const out = [last], [sa, sb] = g.E[s.i];
  for (let n = 0; n < 20000; n++) {
    out.push([g.X[v], g.Y[v]]); let best = null;
    for (const e of g.adj[v]) { const E = g.E[e], w = E[0] === v ? E[1] : E[0]; if (T[w] < T[v] && Math.abs(T[w] + cost(E[3], g.Z[v] - g.Z[w], E[2], slope) - T[v]) < 1e-6) { best = w; break; } }
    if (best == null) break; v = best;
  }
  if (v !== sa && v !== sb) return null; out.push(first); return out.reverse();
}
/** גובה קרקע מוחלק לשטח נתון. מחזיר פונקציה (קו אורך, קו רוחב) => מטרים או NaN */
async function ground(bb) {
  await getMeta(); const st = meta.step, T = new Map(), jobs = [], N = 41;
  for (let x = Math.floor(bb[0] / st + 1e-9); x <= Math.floor(bb[2] / st + 1e-9); x++) for (let y = Math.floor(bb[1] / st + 1e-9); y <= Math.floor(bb[3] / st + 1e-9); y++) jobs.push(getTile(x + "_" + y).then(t => t && t.g && T.set(x + "_" + y, t.g)));
  await Promise.all(jobs);
  return (lon, lat) => { const x = Math.floor(lon / st + 1e-9), y = Math.floor(lat / st + 1e-9), g = T.get(x + "_" + y); if (!g) return NaN; const u = Math.max(0, Math.min(N - 1.001, (lon / st - x) * (N - 1))), v = Math.max(0, Math.min(N - 1.001, (lat / st - y) * (N - 1))), i = Math.floor(u), j = Math.floor(v), q = (a, b) => g[b * N + a] ?? NaN, fu = u - i, fv = v - j; return ((q(i, j) * (1 - fu) + q(i + 1, j) * fu) * (1 - fv) + (q(i, j + 1) * (1 - fu) + q(i + 1, j + 1) * fu) * fv) / 10; };
}

/* ---------- ציון ---------- */
const decay = t => t == null ? 0 : t <= 300 ? 100 : t >= 900 ? 0 : 100 * (900 - t) / 600;   // 100 עד 5 דקות, ויורד עד 0 ב-15
function score(r, future) {
  const first = c => { const p = r.pois.find(p => p.c === c); return p && p.t; }, parts = {};
  for (const c of CATS) {
    if (c.id === "transit") { const st = r.rail.find(x => x.s === "existing" || (future && FUT.includes(x.s))); parts.transit = .5 * decay(first("bus")) + .5 * decay(st && st.t); }
    else if (c.id === "food") parts.food = .7 * decay(first("food")) + 30 * Math.min(1, r.pois.filter(p => p.c === "food" && p.t <= 600).length / FOOD_N);
    else parts[c.id] = decay(first(c.id));
  }
  const W = CATS.reduce((s, c) => s + S.w[c.id], 0); return { parts, W, total: W ? CATS.reduce((s, c) => s + parts[c.id] * S.w[c.id], 0) / W : 0 };
}
const mins = t => t == null ? "מעל 15 דק'" : t < 60 ? "פחות מדקה" : Math.round(t / 60) + " דק'";

/* ---------- מפה ---------- */
function init(m) {
  map = m; const e = { type: "FeatureCollection", features: [] };
  map.addSource("walk", { type: "geojson", data: e }); map.addSource("walkp", { type: "geojson", data: e });
  const c = ["match", ["get", "b"], 0, BCOL[0], 1, BCOL[1], BCOL[2]];
  map.addLayer({ id: "walk-f", type: "fill", source: "walk", paint: { "fill-color": c, "fill-opacity": .2 } }); map.addLayer({ id: "walk-l", type: "line", source: "walk", paint: { "line-color": c, "line-width": 2.2 } });
  map.addLayer({ id: "walk-p", type: "circle", source: "walkp", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 3.5, 17, 7], "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-stroke-width": 1.2 } });
  paint();
}
function paint() {
  if (!map || !map.getSource("walk")) return; const on = S.open && S.res;
  map.getSource("walk").setData({ type: "FeatureCollection", features: on ? [...S.res.areas].reverse() : [] });
  map.getSource("walkp").setData({ type: "FeatureCollection", features: on ? S.res.pois.filter(p => S.show.has(p.c)).map(p => ({ type: "Feature", geometry: { type: "Point", coordinates: p.at }, properties: { color: DOT[p.c], name: p.name, c: p.c, t: p.t } })) : [] });
  for (const l of ["plans-f", "plans-l", "area-f", "area-l"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", S.open ? "none" : "visible");
}
function hits(pt) {
  if (!S.open || !map || !map.getLayer("walk-p")) return [];
  return map.queryRenderedFeatures([[pt.x - 6, pt.y - 6], [pt.x + 6, pt.y + 6]], { layers: ["walk-p"] }).slice(0, 6).map(f => { const p = f.properties; return el("div", { className: "tl" }, el("b", { textContent: p.c === "bus" ? "תחנת אוטובוס " + p.name : p.name || "ללא שם במקור" }), el("small", { textContent: (p.c === "bus" ? "" : CATS.find(c => c.id === p.c).name + ". ") + mins(p.t) + " הליכה" })); });
}

/* ---------- תצוגה ---------- */
async function go() {
  if (!S.open || !S.at) return render(); const run = ++S.run; S.busy = true; S.err = ""; S.res = null; render(); paint();
  try { const r = await analyse(S.at, S.slope); if (run !== S.run) return; S.res = r; if (API.onArea) API.onArea(r.areas[2].geometry); }
  catch (e) { if (run !== S.run) return; S.err = e.message; } S.busy = false; render(); paint();
}
const near = (r, c) => r.pois.find(p => p.c === c), upto = (r, c, t) => r.pois.filter(p => p.c === c && p.t <= t).length;
function table(r, a) {
  const row = (id, name, get, sw) => { const b = el("tr"), i = el("input", { type: "checkbox", id: "wp-" + id, checked: S.show.has(id), ariaLabel: "הצגה על המפה: " + name }); i.onchange = () => { i.checked ? S.show.add(id) : S.show.delete(id); paint(); };
    const s = el("span", { className: "pt" }); s.style.background = DOT[id] || "#455a64"; b.append(el("th", { scope: "row" }, el("label", { className: "check" }, sw ? i : null, sw ? s : null, el("span", { textContent: name }))), ...get.map(x => el("td", { textContent: x }))); return b; };
  const cnt = c => BANDS.map(t => num(upto(r, c, t))), rs = r.rail.filter(x => x.s === "existing");
  return el("table", { className: "wt" }, el("thead", {}, el("tr", {}, ...["כמה יש בטווח", "5 דק'", "10 דק'", "15 דק'"].map(t => el("th", { textContent: t, scope: "col" })))),
    el("tbody", {}, row("bus", "תחנות אוטובוס", cnt("bus"), true), row("rail", "תחנות רכבת ורק\"ל", BANDS.map(t => num(rs.filter(x => x.t <= t).length))), ...CATS.slice(1).map(c => row(c.id, c.name, cnt(c.id), true))));
}
const num = n => n.toLocaleString("he-IL");
function detail(c, r) {
  if (c.id === "transit") { const b = near(r, "bus"), s = r.rail.find(x => x.s === "existing"); return `אוטובוס: ${mins(b && b.t)}. רכבת או רק"ל: ${s ? s.name + ", " + mins(s.t) : mins()}`; }
  const p = near(r, c.id); return (p ? `${p.name || "ללא שם במקור"}, ${mins(p.t)}` : mins()) + (c.id === "food" ? `. ${upto(r, "food", 600)} עד 10 דק'` : "");
}
function render() {
  if (!S.open) return; const box = $("walk"), kids = [], r = S.res, keep = document.activeElement && document.activeElement.id;
  if (!S.at) kids.push(el("p", { className: "muted", textContent: "חפשו כתובת או לחצו על המפה כדי לחשב הליכתיות." }));
  else kids.push(el("p", { className: "muted", textContent: S.label + (S.poly ? ". מחושב ממרכז השטח." : "") }));
  if (S.busy) kids.push(el("p", { textContent: "מחשב מסלולי הליכה" }));
  if (S.err) { const b = el("button", { type: "button", textContent: "ניסיון נוסף" }); b.onclick = go; kids.push(el("p", { className: "warn", textContent: "החישוב לא הצליח: " + S.err }), b); }
  if (r) {
    const now = score(r, false), fut = score(r, true), diff = Math.round(fut.total) - Math.round(now.total);
    kids.push(el("div", { className: "score" }, el("strong", { textContent: Math.round(now.total) }), el("div", {}, el("b", { textContent: "ציון הליכתיות מתוך 100" }), el("small", { textContent: "חישוב של האתר, לא מדד רשמי" }))));
    if (r.src > 60) kids.push(el("p", { className: "warn", textContent: `הרחוב הקרוב ביותר נמצא ${Math.round(r.src)} מ' מהנקודה. כדאי לבדוק שהמיקום נכון.` }));
    const key = el("div", { className: "bands" }, ...r.areas.map((a, i) => { const s = el("span", { textContent: `${BANDS[i] / 60} דק': ${a.km2.toLocaleString("he-IL", { maximumFractionDigits: 2 })} קמ"ר` }); s.style.setProperty("--c", BCOL[i]); return s; })); kids.push(key);
    const sl = el("input", { type: "checkbox", id: "wslope", checked: S.slope }); sl.onchange = () => { S.slope = sl.checked; go(); }; kids.push(el("label", { className: "check" }, sl, el("span", { textContent: "להתחשב בשיפוע (גובה משוער)" })));
    const have = S.cmp.some(c => c.key === S.at.join() + S.slope), add = el("button", { type: "button", id: "wadd", className: "primary", textContent: have ? "הכתובת בהשוואה" : S.cmp.length >= 3 ? "ההשוואה מלאה (3 כתובות)" : "הוספה להשוואה", disabled: have || S.cmp.length >= 3 }); add.onclick = () => { S.cmp.push({ key: S.at.join() + S.slope, label: S.label, r }); render(); }; kids.push(add);
    const f = r.rail.filter(x => FUT.includes(x.s)); kids.push(el("h2", { textContent: "היום ואחרי פתיחת תחנות מתוכננות" }));
    if (!f.length) kids.push(el("p", { textContent: "אין תחנות מתוכננות עד 15 דקות הליכה, ולכן הציון לא משתנה." }));
    else kids.push(el("p", { textContent: `היום ${Math.round(now.total)}, אחרי הפתיחה ${Math.round(fut.total)}` + (diff > 0 ? ` (עלייה של ${diff}).` : ". הציון לא משתנה, כי כבר יש תחנה קרובה לא פחות.") }), el("ul", {}, ...f.slice(0, 6).map(x => el("li", { textContent: `${x.type} ${x.name}: ${mins(x.t)}. ${x.st}${x.o ? ". " + x.o : ""}` }))), f.length > 6 ? el("p", { className: "muted", textContent: `ועוד ${f.length - 6} תחנות.` }) : null);
    if (r.railErr.length) kids.push(el("p", { className: "warn", textContent: "חלק מנתוני הרכבות לא נטענו, ולכן ציון התחבורה חלקי." }));
    kids.push(el("h2", { textContent: "איך חושב הציון" }), el("div", {}, ...CATS.map(c => { const v = now.parts[c.id], bar = el("i"); bar.style.width = v + "%"; return el("div", { className: "part" }, el("div", { className: "ph" }, el("b", { textContent: c.name }), el("span", { textContent: `${Math.round(v)} × ${now.W ? Math.round(100 * S.w[c.id] / now.W) : 0}% = ${(now.W ? v * S.w[c.id] / now.W : 0).toLocaleString("he-IL", { maximumFractionDigits: 1 })}` })), el("div", { className: "pb" }, bar), el("small", { textContent: detail(c, r) })); })));
    const wd = el("details", {}, el("summary", { textContent: "שינוי משקלים" })); wd.open = S.wopen; wd.ontoggle = () => { S.wopen = wd.open; };
    for (const c of CATS) { const i = el("input", { type: "range", min: 0, max: 40, step: 1, value: S.w[c.id], id: "w-" + c.id }), o = el("output", { textContent: S.w[c.id] }); i.oninput = () => { o.textContent = i.value; }; i.onchange = () => { S.w[c.id] = +i.value; save(); render(); }; wd.append(el("label", { className: "wr" }, el("span", { textContent: c.name }), i, o)); }
    const rs = el("button", { type: "button", textContent: "חזרה למשקלים המקוריים" }); rs.onclick = () => { CATS.forEach(c => { S.w[c.id] = c.w; }); save(); render(); }; wd.append(rs); kids.push(wd);
    kids.push(el("p", { className: "muted", textContent: `כל תחום מקבל 100 עד 5 דקות הליכה, ויורד בהדרגה עד 0 ב-15 דקות. בתחבורה: חצי לאוטובוס וחצי לרכבת או רק"ל. במסעדות: 70% למרחק ו-30% למבחר (${FOOD_N} מקומות עד 10 דקות נותנים את מלוא החלק).` }));
    kids.push(el("h2", { textContent: "מה נמצא בכל טווח" }), table(r));
  }
  if (r && window.Shade) kids.push(...window.Shade.walkSection(r, render));
  if (S.cmp.length) kids.push(...compare());
  if (r && meta) kids.push(el("p", { className: "muted", textContent: `הליכה ב-5 קמ"ש לאורך רחובות ושבילים. רחובות ושירותים: OpenStreetMap, נכון ל-${day(meta.osm)}. מוסדות חינוך: משרד החינוך, ${day(meta.edu)}; ${num(meta.edu_skipped)} מוסדות בארץ בלי כתובת מדויקת לא נכללים. תחנות אוטובוס: משרד התחבורה, ${day(meta.bus)}. גובה: Copernicus DEM, רזולוציה של 30 מ', פחות מדויק ליד בניינים. מרפאות, סופרים ובתי אוכל חסרים בחלק מהמקומות, ולכן ציון נמוך יכול לנבוע מחוסר מידע.` }));
  box.replaceChildren(...kids.filter(k => k)); if (keep && $(keep)) $(keep).focus({ preventScroll: true });
}
const day = s => s ? s.slice(0, 10).split("-").reverse().map(Number).join("/") : "תאריך לא ידוע";
function compare() {
  const n = S.cmp, sc = n.map(c => [score(c.r, false), score(c.r, true)]), best = Math.max(...sc.map(s => Math.round(s[0].total)));
  const tr = (h, f, bold) => el("tr", {}, el("th", { scope: "row", textContent: h }), ...n.map((c, i) => el("td", { textContent: f(c.r, i), className: bold && Math.round(sc[i][0].total) === best && n.length > 1 ? "best" : "" })));
  const head = el("tr", {}, el("th"), ...n.map((c, i) => { const b = el("button", { type: "button", className: "link", textContent: "הסרה", ariaLabel: "הסרה מההשוואה: " + c.label }); b.onclick = () => { S.cmp.splice(i, 1); render(); }; return el("th", { scope: "col" }, c.label + (c.r.slope ? "" : " (בלי שיפוע)"), b); }));
  return [el("h2", { textContent: "השוואה בין כתובות" }), n.length < 2 ? el("p", { className: "muted", textContent: "חפשו כתובת נוספת והוסיפו אותה. אפשר להשוות עד 3." }) : null,
    el("div", { className: "scroll" }, el("table", { className: "wt cmp" }, el("thead", {}, head), el("tbody", {}, tr("ציון היום", (r, i) => Math.round(sc[i][0].total), true), tr("אחרי תחנות מתוכננות", (r, i) => Math.round(sc[i][1].total)), tr("אוטובוס", r => mins((near(r, "bus") || {}).t)), tr('רכבת או רק"ל', r => mins((r.rail.find(x => x.s === "existing") || {}).t)), ...CATS.slice(1).map(c => tr(c.name, r => mins((near(r, c.id) || {}).t))), tr("מסעדות עד 10 דק'", r => upto(r, "food", 600)), tr("שטח ב-15 דק'", r => r.areas[2].km2.toLocaleString("he-IL", { maximumFractionDigits: 1 }) + ' קמ"ר'))))].filter(Boolean);
}
function save() { try { localStorage.setItem("walkw", JSON.stringify(S.w)); } catch (e) {} }
try { const w = JSON.parse(localStorage.getItem("walkw")); for (const c of CATS) if (w && Number.isFinite(w[c.id]) && w[c.id] >= 0 && w[c.id] <= 40) S.w[c.id] = w[c.id]; } catch (e) {}
function open(on) { const was = S.open; S.open = on; if (on && S.at && !S.res && !S.busy) go(); else { if (on && !was) render(); paint(); if (on && S.res && API.onArea) API.onArea(S.res.areas[2].geometry); } }
function search(at, label, poly) { if (S.at && S.at.join() === at.join()) { S.label = label; return S.open; } S.run++; Object.assign(S, { at, label, poly, res: null, err: "", busy: false }); paint(); if (S.open) go(); return S.open; }
const API = window.Walk = { init, open, search, hits, state: S, analyse, score, reachTime, route, ground };
})();
