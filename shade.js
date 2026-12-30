"use strict";
// הצללה: מיקום השמש, רשת גבהים (קרקע + מבנים) וקרן לכיוון השמש. כל החישוב בדפדפן.
(function () {
const M = 111195, RAD = Math.PI / 180, EYE = 1.5, R = 600, MARGIN = 600, RES = 2.5, STEPMIN = 5, TZ = "Asia/Jerusalem";
const $ = id => document.getElementById(id);
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids.filter(k => k != null)); return e; };
const num = (n, d = 0) => n.toLocaleString("he-IL", { maximumFractionDigits: d });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const S = { open: false, at: null, label: "", date: today(), min: 720, mode: "now", grid: null, busy: false, err: "", run: 0, pt: null, plans: [], play: 0, wk: null };
let map, ready = false, marker = null;

/* ---------- שמש ---------- */
/** גובה ואזימוט השמש במעלות (אזימוט מצפון, עם כיוון השעון). נוסחאות NOAA, כולל שבירת אור */
function sun(ms, lat, lon) {
  const jc = (ms / 864e5 + 2440587.5 - 2451545) / 36525, L = (280.46646 + jc * (36000.76983 + jc * .0003032)) % 360, g = 357.52911 + jc * (35999.05029 - .0001537 * jc), e = .016708634 - jc * (.000042037 + .0000001267 * jc);
  const c = Math.sin(g * RAD) * (1.914602 - jc * (.004817 + .000014 * jc)) + Math.sin(2 * g * RAD) * (.019993 - .000101 * jc) + Math.sin(3 * g * RAD) * .000289, om = 125.04 - 1934.136 * jc, lam = L + c - .00569 - .00478 * Math.sin(om * RAD);
  const ob = 23 + (26 + (21.448 - jc * (46.815 + jc * (.00059 - jc * .001813))) / 60) / 60 + .00256 * Math.cos(om * RAD), dec = Math.asin(Math.sin(ob * RAD) * Math.sin(lam * RAD)), y = Math.tan(ob / 2 * RAD) ** 2;
  const eq = 4 / RAD * (y * Math.sin(2 * L * RAD) - 2 * e * Math.sin(g * RAD) + 4 * e * y * Math.sin(g * RAD) * Math.cos(2 * L * RAD) - .5 * y * y * Math.sin(4 * L * RAD) - 1.25 * e * e * Math.sin(2 * g * RAD));
  const tst = (((ms / 6e4) % 1440 + eq + 4 * lon) % 1440 + 1440) % 1440, ha = (tst / 4 < 0 ? tst / 4 + 180 : tst / 4 - 180) * RAD, la = lat * RAD;
  const z = Math.acos(Math.max(-1, Math.min(1, Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)))); let alt = 90 - z / RAD;
  const az = (Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(dec) * Math.cos(la)) / RAD + 180) % 360, t = Math.tan(alt * RAD);
  alt += (alt > 85 ? 0 : alt > 5 ? 58.1 / t - .07 / t ** 3 + .000086 / t ** 5 : alt > -.575 ? 1735 + alt * (-518.2 + alt * (103.4 + alt * (-12.79 + alt * .711))) : -20.772 / t) / 3600;
  return { alt, az };
}
/** דקות מחצות בשעון ישראל => זמן מוחלט (כולל שעון קיץ) */
const off = new Map();
function utc(date, min) { if (!off.has(date)) { const n = Date.parse(date + "T12:00:00Z"), p = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(n).split(":"); off.set(date, +p[0] * 60 + +p[1] - 720); } return Date.parse(date + "T00:00:00Z") + (min - off.get(date)) * 6e4; }
function daylight(date, lat, lon) { let a = null, b = null; for (let m = 180; m < 1320; m++) if (sun(utc(date, m), lat, lon).alt > 0) { if (a == null) a = m; b = m; } return [a, b]; }
const hm = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m) % 60).padStart(2, "0")}`;
const dur = m => { const h = Math.floor(m / 60), r = Math.round(m % 60); return h ? `${h}:${String(r).padStart(2, "0")} שעות` : `${r} דקות`; };
const show = d => d.split("-").reverse().map(Number).join("/");

/* ---------- רשת גבהים ---------- */
/** box במטרים ביחס ל-at: [מערב, דרום, מזרח, צפון] */
async function build(at, box, res, plans) {
  const kx = Math.cos(at[1] * RAD) * M, W = Math.ceil((box[2] - box[0]) / res), H = Math.ceil((box[3] - box[1]) / res), bb = [at[0] + box[0] / kx, at[1] + box[1] / M, at[0] + box[2] / kx, at[1] + box[3] / M];
  const [ex, gr, pl] = await Promise.all([window.Build.buildings(bb), window.Walk.ground(bb).catch(() => null), window.Build.planned(plans).catch(() => null)]);
  const G = { at, box, res, W, H, kx, z: new Float32Array(W * H), now: null, fut: null, P: [], solid: new Uint8Array(W * H), flat: false, warn: ex.err.slice(), plErr: !pl, rep: pl && pl.rep };
  // קרקע: דגימה כל 10 תאים ואינטרפולציה
  let bad = 0, n = 0, lo = Infinity; const D = 10, gw = Math.ceil(W / D) + 2, gh = Math.ceil(H / D) + 2, c = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const v = gr ? gr(Math.min(bb[2], at[0] + (box[0] + i * D * res) / kx), Math.min(bb[3], at[1] + (box[1] + j * D * res) / M)) : NaN; c[j * gw + i] = v; n++; if (v !== v) bad++; else if (v < lo) lo = v; }
  if (bad > n * .3) { G.flat = true; c.fill(0); } else for (let i = 0; i < c.length; i++) if (c[i] !== c[i]) c[i] = lo;
  if (!G.flat) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = (x + .5) / D, v = (y + .5) / D, i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * gw + i; G.z[y * W + x] = (c[k] * (1 - a) + c[k + 1] * a) * (1 - b) + (c[k + gw] * (1 - a) + c[k + gw + 1] * a) * b; }
  G.now = G.z.slice(); G.top = -Infinity;
  const loc = r => r.map(p => [((p[0] - at[0]) * kx - box[0]) / res, ((p[1] - at[1]) * M - box[1]) / res]);
  function fill(ring, h, T, flag) {
    let y0 = Infinity, y1 = -Infinity, sx = 0, sy = 0; for (const p of ring) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; sx += p[0]; sy += p[1]; } const cx = Math.max(0, Math.min(W - 1, sx / ring.length | 0)), cy = Math.max(0, Math.min(H - 1, sy / ring.length | 0)), top = G.z[cy * W + cx] + h; if (y1 > 0 && y0 < H) G.P.push({ r: ring, top: h > 0 ? top : -1e9, f: flag });
    for (let y = Math.max(0, Math.ceil(y0 - .5)); y <= Math.min(H - 1, Math.floor(y1 - .5)); y++) { const X = [], v = y + .5; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > v) !== (ring[j][1] > v)) X.push((ring[j][0] - ring[i][0]) * (v - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]); X.sort((a, b) => a - b);
      for (let q = 0; q + 1 < X.length; q += 2) for (let x = Math.max(0, Math.ceil(X[q] - .5)); x <= Math.min(W - 1, Math.floor(X[q + 1] - .5)); x++) { const k = y * W + x; if (flag) G.solid[k] |= flag; if (h > 0 && top > T[k]) T[k] = top; } }
  }
  const cnt = { m: 0, e: 0, x: 0 }; for (const b of ex.list) { const r = loc(b.ring), p = r[0]; if (p[0] < 0 || p[1] < 0 || p[0] > W || p[1] > H) { fill(r, b.h, G.now, 1); continue; } cnt[b.k]++; fill(r, b.h, G.now, 1); }
  G.fut = G.now.slice(); G.cnt = cnt; G.vol = 0; for (const v of pl ? pl.list : []) { const r = loc(v.ring); if (r.some(p => p[0] > 0 && p[1] > 0 && p[0] < W && p[1] < H)) G.vol++; fill(r, v.h, G.fut, 2); }
  G.max = { now: G.now.reduce((a, b) => b > a ? b : a, -Infinity), fut: G.fut.reduce((a, b) => b > a ? b : a, -Infinity) };
  return G;
}
/** האם הקרן מהתא אל השמש חסומה */
function blocked(G, T, max, x, y, s, start) {
  if (s.alt <= 0) return true; const t = Math.tan(s.alt * RAD) * G.res, dx = Math.sin(s.az * RAD), dy = Math.cos(s.az * RAD), W = G.W, H = G.H, z0 = start ?? G.z[(y | 0) * W + (x | 0)] + EYE;
  for (let i = 1; ; i++) { const z = z0 + i * t; if (z > max) return false; const a = x + dx * i, b = y + dy * i; if (a < 0 || b < 0 || a >= W || b >= H) return false; if (T[(b | 0) * W + (a | 0)] > z) return true; }
}
const cell = (G, x, y) => [(x - G.box[0]) / G.res, (y - G.box[1]) / G.res];
/** אותה בדיקה לפי קווי המבנים עצמם, לנקודה בודדת. fut: כולל מתוכננים */
function blockedExact(G, fut, p, s) {
  if (s.alt <= 0) return true; const t = Math.tan(s.alt * RAD) * G.res, dx = Math.sin(s.az * RAD), dy = Math.cos(s.az * RAD), z0 = G.z[(p.y | 0) * G.W + (p.x | 0)] + EYE;
  for (const b of G.P) { if ((b.f === 2 && !fut) || b.top <= z0) continue; const lim = (b.top - z0) / t, r = b.r;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const ax = r[j][0] - p.x, ay = r[j][1] - p.y, ex = r[i][0] - r[j][0], ey = r[i][1] - r[j][1], den = dx * ey - dy * ex; if (!den) continue; const d = (ax * ey - ay * ex) / den, u = (ax * dy - ay * dx) / den; if (d > 0 && d < lim && u >= 0 && u <= 1) return true; } }
  return !G.flat && blocked(G, G.z, G.zmax ?? (G.zmax = G.z.reduce((a, b) => b > a ? b : a, -Infinity)), p.x, p.y, s);
}
const within = (G, x, y) => G.P.some(({ r }) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; });
/** נקודת קרקע פתוחה קרובה, עד 60 מ', שאינה בתוך מבנה קיים או מתוכנן */
function openCell(G, x, y) { const [a, b] = cell(G, x, y); let best = null; const n = Math.ceil(60 / G.res); if (!within(G, a, b)) return { x: a, y: b, moved: 0 }; const free = (u, v) => { for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) if (G.solid[(v + j) * G.W + u + i]) return false; return true; }; for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const d = Math.hypot(i, j); if (d > n || (best && d >= best.d)) continue; const u = Math.floor(a) + i, v = Math.floor(b) + j; if (u < 1 || v < 1 || u >= G.W - 1 || v >= G.H - 1 || !free(u, v)) continue; best = { d, u, v }; } return best && { x: best.u + .5, y: best.v + .5, moved: Math.hypot(best.u + .5 - a, best.v + .5 - b) * G.res }; }
/** דקות שמש ישירה ביום שלם: [קטעים, סך דקות] */
function sunlight(G, fut, p, date) {
  const [a, b] = daylight(date, G.at[1], G.at[0]), out = []; let total = 0, cur = null;
  for (let m = a; m < b; m = (Math.floor(m / STEPMIN) + 1) * STEPMIN) { const lit = !blockedExact(G, fut, p, sun(utc(date, m), G.at[1], G.at[0])), e = Math.min(b, (Math.floor(m / STEPMIN) + 1) * STEPMIN); if (lit) { total += e - m; if (cur && cur[1] === m) cur[1] = e; else out.push(cur = [m, e]); } }
  return { parts: out, total, day: b - a, from: a, to: b };
}

/* ---------- מפה ---------- */
const canvas = document.createElement("canvas"); const BLANK = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const corners = (at, r) => { const kx = Math.cos(at[1] * RAD) * M, a = r / kx, b = r / M; return [[at[0] - a, at[1] + b], [at[0] + a, at[1] + b], [at[0] + a, at[1] - b], [at[0] - a, at[1] - b]]; };
function init(m) { map = m; map.addSource("shade", { type: "image", url: BLANK, coordinates: corners([34.95, 31.9], 10) }); map.addLayer({ id: "shade-r", type: "raster", source: "shade", layout: { visibility: "none" }, paint: { "raster-fade-duration": 0, "raster-resampling": "linear" } }, map.getLayer("b3-x") ? "b3-x" : undefined); ready = true; paint(); }
let queued = 0; const paint = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; draw(); }); };
function draw() {
  if (!ready) return; const on = S.open && S.grid; map.setLayoutProperty("shade-r", "visibility", on ? "visible" : "none"); if (!on) return;
  const G = S.grid, s = sun(utc(S.date, S.min), G.at[1], G.at[0]), n = 2 * R / RES, o = MARGIN / RES, src = map.getSource("shade");
  canvas.width = canvas.height = n; const c = canvas.getContext("2d"), im = c.createImageData(n, n), D = im.data;
  if (s.alt > 0) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = (n - 1 - y) * n + x, gx = x + o + .5, gy = y + o + .5, a = blocked(G, G.now, G.max.now, gx, gy, s), b = S.mode === "fut" && !a && blocked(G, G.fut, G.max.fut, gx, gy, s);
    if (a) { D[k * 4] = 24; D[k * 4 + 1] = 36; D[k * 4 + 2] = 72; D[k * 4 + 3] = 120; } else if (b) { D[k * 4] = 226; D[k * 4 + 1] = 74; D[k * 4 + 2] = 10; D[k * 4 + 3] = 135; }
  }
  c.putImageData(im, 0, 0); src.updateImage({ url: canvas.toDataURL(), coordinates: corners(G.at, R) });
  if (map.setLight) map.setLight({ anchor: "map", position: [1.5, s.az, Math.max(5, 90 - Math.max(5, s.alt))], intensity: .35 });
}
function mark() { if (marker) { marker.remove(); marker = null; } if (!S.open || !map || !S.pt) return; marker = new maplibregl.Marker({ color: "#d5008f" }).setLngLat(S.pt.ll).addTo(map); }
const ll = (G, p) => [G.at[0] + (G.box[0] + p.x * G.res) / G.kx, G.at[1] + (G.box[1] + p.y * G.res) / M];

/* ---------- תצוגה ---------- */
async function go() {
  if (!S.open) return; if (!S.at) return render(); const run = ++S.run; S.busy = true; S.err = ""; render();
  try { const h = R + MARGIN, G = await build(S.at, [-h, -h, h, h], RES, S.plans); if (run !== S.run) return; S.grid = G; const p = openCell(G, 0, 0); S.pt = p ? { ...p, ll: ll(G, p) } : null; if (S.first !== false) { S.first = false; } }
  catch (e) { if (run !== S.run) return; S.err = "החישוב לא הצליח: " + e.message; S.grid = null; }
  S.busy = false; clampTime(); render(); mark(); paint();
}
function clampTime() { const [a, b] = S.at ? daylight(S.date, S.at[1], S.at[0]) : [360, 1080]; S.sun = [a, b]; S.min = Math.max(Math.ceil(a / 5) * 5, Math.min(Math.floor(b / 5) * 5, S.min)); }
function pick(at) { S.at = at; S.label = "הנקודה שסומנה במפה"; go(); }
const DATES = y => [["21/6", `${y}-06-21`], ["21/12", `${y}-12-21`], ["21/3", `${y}-03-21`]];
function bar(v) { const s = el("div", { className: "sbar" }); for (const [a, b] of v.parts) { const i = el("i"); i.style.insetInlineStart = (a - v.from) / v.day * 100 + "%"; i.style.width = (b - a) / v.day * 100 + "%"; s.append(i); } return s; }
const list = v => v.parts.length ? v.parts.map(p => `${hm(p[0])} עד ${hm(p[1])}`).join(", ") : "אין שמש ישירה";
function controls(prefix, change) {
  const y = S.date.slice(0, 4), d = el("input", { type: "date", id: prefix + "date", value: S.date, ariaLabel: "תאריך" }); d.onchange = () => { if (/^\d{4}-\d\d-\d\d$/.test(d.value)) { S.date = d.value; clampTime(); change(); } };
  const row = el("div", { className: "sdates" }, ...DATES(y).map(([t, v]) => { const b = el("button", { type: "button", textContent: t, ariaPressed: String(v === S.date) }); b.onclick = () => { S.date = v; clampTime(); change(); }; return b; }), d);
  const o = el("output", { textContent: hm(S.min) }), i = el("input", { type: "range", id: prefix + "time", min: Math.floor(S.sun[0] / 5) * 5, max: Math.ceil(S.sun[1] / 5) * 5, step: 5, value: S.min, ariaLabel: "שעה" }); i.oninput = () => { S.min = +i.value; o.textContent = hm(S.min); if (prefix === "s") { paint(); note(); } }; i.onchange = () => { S.min = +i.value; if (prefix !== "s") change(); };
  return [row, el("div", { className: "stime" }, el("b", {}, "שעה ", o), i), el("div", { className: "sends muted" }, el("span", { textContent: "זריחה " + hm(S.sun[0]) }), el("span", { textContent: "שקיעה " + hm(S.sun[1]) }))];
}
function note() { const n = $("snote"), G = S.grid; if (!n || !G) return; const s = sun(utc(S.date, S.min), G.at[1], G.at[0]); n.textContent = `גובה השמש: ${num(Math.max(0, s.alt), 1)}°.` + (s.alt < 9 ? " השמש נמוכה, וצללים של מבנים רחוקים מ-600 מ' אולי חסרים." : ""); const t = $("stime"); if (t && +t.value !== S.min) { t.value = S.min; t.parentElement.querySelector("output").textContent = hm(S.min); } }
/** אזהרות משותפות לשתי הלשוניות */
function warnings(G) {
  const c = G.cnt, t = c.m + c.e + c.x, pc = v => t ? Math.round(v / t * 100) : 0, k = [];
  if (t) k.push(el("p", { className: c.x ? "warn" : "", textContent: `ל-${pc(c.x)}% מהמבנים באזור החישוב (${num(c.x)} מתוך ${num(t)}) חסר גובה, והצל שלהם לא מחושב. ל-${pc(c.e)}% הגובה משוער בלבד, ול-${pc(c.m)}% הוא מדוד.` })); else k.push(el("p", { className: "warn", textContent: "אין מבנים במקור באזור הזה." }));
  k.push(el("p", { textContent: G.flat ? "אין נתון גובה קרקע לאזור הזה. החישוב מניח קרקע ישרה." : "גובה הקרקע נלקח בחשבון, בקירוב (מודל ברזולוציה של 30 מ')." }));
  for (const w of G.warn) k.push(el("p", { className: "warn", textContent: w }));
  const away = S.home ? Math.hypot((G.at[0] - S.home[0]) * G.kx, (G.at[1] - S.home[1]) * M) : 0; if (away > 300) k.push(el("p", { className: "warn", textContent: `הנקודה במרחק ${num(away)} מ' ממקום החיפוש, והתוכניות נטענו לפי מקום החיפוש. לחישוב עתידי מלא חפשו את הנקודה עצמה.` }));
  const r = G.rep; if (G.plErr) k.push(el("p", { className: "warn", textContent: "נתוני התוכניות לא נטענו, ולכן המצב העתידי זהה לקיים." }));
  else if (!r || !r.total) k.push(el("p", { textContent: "אין תוכניות מאושרות לפי החיפוש והמסננים, ולכן המצב העתידי זהה לקיים." }));
  else k.push(el("p", { className: r.ok < r.total ? "warn" : "", textContent: `המצב העתידי כולל ${num(r.ok)} מתוך ${num(r.total)} תוכניות מאושרות. ` + (r.ok < r.total ? "ליתר אין עדיין נתוני גובה, ולכן ייתכן שיהיה יותר צל ממה שמוצג." : "") }));
  return k;
}
function render() {
  if (!S.open) return; const box = $("shade"), k = [], G = S.grid, keep = document.activeElement && document.activeElement.id;
  if (!S.at) { box.replaceChildren(el("p", { textContent: "חפשו כתובת או לחצו על המפה כדי לחשב צל." })); return; }
  if (!S.sun) clampTime(); k.push(el("p", { className: "muted", textContent: S.label }));
  const play = el("button", { type: "button", id: "splay", textContent: S.play ? "עצירה" : "הפעלת היום" }); play.onclick = () => { if (S.play) stop(); else { if (S.min >= S.sun[1] - 5) S.min = Math.ceil(S.sun[0] / 5) * 5; S.play = setInterval(() => { S.min += 10; if (S.min >= S.sun[1]) { S.min = Math.floor(S.sun[1] / 5) * 5; stop(); } paint(); note(); }, 220); } render(); };
  const seg = el("div", { className: "tabs two" }, ...[["now", "מצב קיים"], ["fut", "כולל מתוכננים"]].map(([v, t]) => { const b = el("button", { type: "button", textContent: t, ariaPressed: String(S.mode === v) }); b.onclick = () => { S.mode = v; window.Build.state.showPl = v === "fut"; window.Build.layers(); render(); paint(); }; return b; }));
  k.push(...controls("s", () => { render(); paint(); }), play, seg, el("p", { id: "snote", className: "muted" }));
  if (S.busy) k.push(el("p", { textContent: "מחשב צללים" })); if (S.err) k.push(el("p", { className: "warn", textContent: S.err }));
  if (G && !S.busy) {
    k.push(el("h2", { textContent: "שמש ישירה בנקודה" }));
    if (!S.pt) k.push(el("p", { className: "warn", textContent: "אין קרקע פתוחה עד 60 מ' מהנקודה. לחצו על מקום אחר במפה." }));
    else {
      const a = sunlight(G, false, S.pt, S.date), b = sunlight(G, true, S.pt, S.date), d = b.total - a.total;
      if (S.pt.moved) k.push(el("p", { textContent: `הנקודה שנבחרה נמצאת על מבנה. החישוב הוא לקרקע הפתוחה הקרובה, במרחק ${num(S.pt.moved)} מ' ממנה (הסיכה במפה).` }));
      for (const [t, v] of [["לפני", a], ["אחרי בניית המתוכננים", b]]) k.push(el("div", { className: "sday" }, el("div", { className: "ph" }, el("b", { textContent: t }), el("span", { textContent: dur(v.total) })), bar(v), el("small", { textContent: list(v) })));
      k.push(el("p", { textContent: d < 0 ? `ב-${show(S.date)} הנקודה תאבד ${dur(-d)} של שמש.` : `ב-${show(S.date)} אין הבדל לפי הנתונים שיש.` }));
      const rows = DATES(S.date.slice(0, 4)).map(([t, v]) => [t, sunlight(G, false, S.pt, v), sunlight(G, true, S.pt, v)]);
      k.push(el("table", { className: "wt" }, el("thead", {}, el("tr", {}, ...["שמש ישירה ביום", "לפני", "אחרי"].map(t => el("th", { scope: "col", textContent: t })))), el("tbody", {}, ...rows.map(([t, x, z]) => el("tr", {}, el("th", { scope: "row", textContent: t }), el("td", { textContent: hm(x.total) }), el("td", { textContent: hm(z.total) }))))));
    }
    k.push(el("h2", { textContent: "מגבלות" }), ...warnings(G), el("p", { className: "muted", textContent: `החישוב הוא לגובה ${EYE} מ' מעל הקרקע, ביום בהיר, במרווחים של ${STEPMIN} דקות. עצים, גדרות ומרפסות לא נכללים. מבנים קיימים לא הוסרו מהמצב העתידי. לא מתאים לחוות דעת הצללה רשמית.` }));
  }
  box.replaceChildren(...k); if (keep && $(keep)) $(keep).focus({ preventScroll: true }); note();
}
function stop() { clearInterval(S.play); S.play = 0; if (S.open) render(); }
function open(on) { const was = S.open; S.open = on; if (!on) { if (S.play) stop(); mark(); paint(); if (was) { window.Build.state.showPl = true; if (map && map.setLight) map.setLight({ anchor: "viewport", position: [1.15, 210, 30], intensity: .5 }); } return; } window.Build.state.showPl = S.mode === "fut"; window.Build.layers(); if (!S.grid && !S.busy) go(); else { render(); mark(); paint(); } }
function search(at, label) { S.run++; S.at = at; S.home = at; S.label = label; S.grid = null; S.pt = null; S.busy = false; S.plans = []; S.sun = null; S.wk = null; mark(); paint(); if (S.open) go(); }
function plans(l) { S.plans = l.filter(p => p.approved).slice(0, 400); S.grid = null; S.wk = null; if (S.open) go(); }

/* ---------- צל במסלולי הליכה ---------- */
const TARGETS = [["bus", "תחנת אוטובוס"], ["rail", 'רכבת או רק"ל'], ["super", "סופר"], ["school", "בית ספר"], ["gan", "גן או מעון"], ["park", "פארק או גינה"], ["clinic", "מרפאה"], ["food", "מסעדה או בית קפה"]];
async function walkGrid(r) {
  const rt = []; for (const [c, t] of TARGETS) { const p = c === "rail" ? r.rail.find(x => x.s === "existing") : r.pois.find(x => x.c === c); if (!p || !p.end) continue; const path = window.Walk.route(r, p.end); if (path) rt.push({ t, name: p.name, min: p.t, path }); }
  if (!rt.length) throw new Error("לא נמצאו מסלולים"); const all = rt.flatMap(x => x.path), X = all.map(p => p[0]), Y = all.map(p => p[1]), m = 350, box = [Math.min(...X) - m, Math.min(...Y) - m, Math.max(...X) + m, Math.max(...Y) + m];
  return { rt, G: await build(r.at, box, 3, S.plans) };
}
/** אחוז אורך המסלול שמוצל, לפי דגימה כל 3 מ'. קטע שעובר בתוך מבנה לא נספר */
function pathShade(G, T, max, path, s) { let n = 0, d = 0; for (let i = 1; i < path.length; i++) { const [a, b] = path[i - 1], [c, e] = path[i], L = Math.hypot(c - a, e - b), k = Math.max(1, Math.round(L / 3)); for (let j = 0; j < k; j++) { const f = (j + .5) / k, [x, y] = cell(G, a + (c - a) * f, b + (e - b) * f), q = (y | 0) * G.W + (x | 0); if (G.solid[q] & 1) continue; n += L / k; if (blocked(G, T, max, x, y, s)) d += L / k; } } return n ? d / n : null; }
function walkSection(r, again) {
  const k = [el("h2", { textContent: "צל במסלולי ההליכה" })];
  if (S.wk && S.wk.r !== r) S.wk = null;
  if (!S.at || S.at.join() !== r.at.join()) return [];
  if (!S.wk || S.wk.err) { const b = el("button", { type: "button", id: "wshade", textContent: "חישוב הצל בדרך" }); b.onclick = async () => { S.wk = { r, busy: true }; again(); try { const w = await walkGrid(r); if (S.wk && S.wk.r === r) S.wk = { r, ...w }; } catch (e) { S.wk = { r, err: e.message }; } again(); }; k.push(el("p", { textContent: "איזה חלק מהדרך ליעד הקרוב בכל תחום נמצא בצל מבנים, לפי תאריך ושעה." }), S.wk ? el("p", { className: "warn", textContent: "החישוב לא הצליח: " + S.wk.err }) : null, b); return k.filter(Boolean); }
  if (S.wk.busy) return [...k, el("p", { textContent: "מחשב צל" })];
  if (!S.sun) clampTime(); const { rt, G } = S.wk, s = sun(utc(S.date, S.min), G.at[1], G.at[0]); k.push(...controls("w", again));
  if (s.alt <= 0) k.push(el("p", { textContent: "השמש מתחת לאופק בשעה הזאת." }));
  else { const pc = v => v == null ? "לא ידוע" : Math.round(v * 100) + "%"; k.push(el("table", { className: "wt" }, el("thead", {}, el("tr", {}, ...["מוצל בדרך אל", "היום", "עתידי"].map(t => el("th", { scope: "col", textContent: t })))), el("tbody", {}, ...rt.map(x => el("tr", {}, el("th", { scope: "row" }, x.t, el("small", { textContent: ` ${x.min < 60 ? "פחות מדקה" : Math.round(x.min / 60) + " דק'"}` })), el("td", { textContent: pc(pathShade(G, G.now, G.max.now, x.path, s)) }), el("td", { textContent: pc(pathShade(G, G.fut, G.max.fut, x.path, s)) }))))), ...warnings(G), el("p", { className: "muted", textContent: "עצים, סככות וצל של מבנים שמעבר לכ-350 מ' מהמסלול לא נכללים." })); }
  return k;
}
window.Shade = { init, open, search, plans, pick, walkSection, state: S, sun, utc, daylight, build, sunlight, openCell, blocked, blockedExact, within, pathShade, hm };
})();
