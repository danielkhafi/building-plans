// קריאת טבלה 5 (זכויות והוראות בניה, מצב מוצע) מהוראות התוכנית.
// קלט: עמודים [{it:[[x,y,רוחב,טקסט]...]}]. פלט: {t: האם נמצאה טבלה, r:[{c:[תאי שטח], f:קומות, h:גובה, a:שטח מעל הקרקע, s:גודל מגרש, p:תכסית, raw}]}
const mid = t => t[0] + t[2] / 2;
const num = s => { s = s.replace(/,(?=\d{3})/g, "").trim(); return /^\d+(\.\d+)?$/.test(s) ? +s : null; };
const clean = s => s.replace(/\(\s*\d+(\s*,\s*\d+)*\s*\)/g, " ").replace(/\)\s*\d+(\s*,\s*\d+)*\s*\(/g, " ").replace(/\s+/g, " ").trim();
export function floorsOf(s) {   // רק מספר, או טווח (המירבי). כל נוסח אחר לא מתורגם למספר
  s = clean(s); if (num(s) != null) return num(s);
  const m = /^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/.exec(s); return m ? Math.max(+m[1], +m[2]) : null;
}
export function cellsOf(s) {
  const out = []; s = s.replace(/\s*([-–])\s*/g, "-").replace(/\s*,\s*/g, ",");
  for (const p of s.split(/[,\s]+/)) { let m; if (/^\d+[א-תA-Za-z]?$/.test(p)) out.push(p.replace(/^0+(?=\d)/, "")); else if ((m = /^(\d+)-(\d+)$/.exec(p))) { let a = +m[1], b = +m[2]; if (a > b) [a, b] = [b, a]; if (b - a < 200) for (let i = a; i <= b; i++) out.push(String(i)); } }
  return [...new Set(out)];
}
function header(it) {
  const y0 = Math.max(...it.filter(t => /^תאי שטח$/.test(t[3].trim())).map(t => t[1])); if (!isFinite(y0)) return null;
  const cellH = it.find(t => t[3].trim() === "תאי שטח" && t[1] === y0);
  // שורת הנתונים הראשונה: מספר בעמודת תאי השטח
  const first = it.filter(t => t[1] < y0 - 8 && Math.abs(mid(t) - mid(cellH)) < 22 && /^\d/.test(t[3].trim())).map(t => t[1]).sort((a, b) => b - a)[0]; if (first == null) return null;
  const H = it.filter(t => t[1] <= y0 + 1 && t[1] > first + 3 && t[0] > 45), st = [];
  for (const t of H.slice().sort((a, b) => b[1] - a[1])) { const c = mid(t), s = st.find(s => Math.abs(s.c - c) < 7 && s.last - t[1] < 13); if (s) { s.t += " " + t[3].trim(); s.last = t[1]; s.lo = Math.min(s.lo, t[0]); s.hi = Math.max(s.hi, t[0] + t[2]); } else st.push({ c, t: t[3].trim(), top: t[1], last: t[1], lo: t[0], hi: t[0] + t[2] }); }
  // עמודות עלה: אין תחתיהן כותרת אחרת
  for (const s of st) s.kids = st.filter(k => k !== s && k.top < s.last && k.c > s.lo - 40 && k.c < s.hi + 40 && Math.abs(k.c - s.c) < 75);
  return { st, first, y0, cell: st.find(s => /^תאי שטח/.test(s.t)) };
}
function columns(h) {
  const { st } = h, find = re => st.find(s => re.test(s.t)), low = Math.min(...st.map(s => s.last));
  const leaf = st.filter(s => !st.some(k => k !== s && k.top < s.last && k.c > s.lo - 8 && k.c < s.hi + 8)), col = {};
  const near = (g, re) => { const o = st.filter(s => /^(מספר קומות|מספר יח|שטחי בני|קו בנין|גובה)/.test(s.t) && s.top >= g.top - 1); return leaf.filter(s => re.test(s.t) && s !== g && s.top < g.last && o.reduce((a, b) => Math.abs(b.c - s.c) < Math.abs(a.c - s.c) ? b : a) === g); };
  const fl = find(/^מספר קומות/); if (fl) { const k = near(fl, /^מעל/); col.f = k.length ? k.sort((a, b) => Math.abs(a.c - fl.c) - Math.abs(b.c - fl.c))[0] : near(fl, /^מתחת/).length ? null : /מתחת/.test(fl.t) ? null : fl; }
  col.h = find(/^גובה.*הכניסה/); if (!col.h) { const g = find(/^גובה/); if (g && near(g, /^מעל/)[0]) col.h = near(g, /^מעל/)[0]; else if (g && !/מוחלט|ים/.test(g.t)) col.h = g; }
  col.p = find(/^תכסית/); const sz = find(/^גודל מגרש|^גודל/); col.s = st.find(s => /גודל.*מוחלט|^מוחלט/.test(s.t)) || sz;
  const ar = find(/^שטחי בני/);
  col.pct = !!ar && /%/.test(ar.t); col.use = find(/^שימוש/);
  if (ar) { const up = near(ar, /^מעל/)[0]; if (up) col.a = [up]; else { const sub = st.find(s => /^מעל הכניסה/.test(s.t) && Math.abs(s.c - ar.c) < 120 && s !== col.f && s !== col.h), dn = st.find(s => /^מתחת/.test(s.t) && s.top === (sub || {}).top); if (sub) col.a = leaf.filter(s => /^(עיקרי|שרות|שירות)/.test(s.t) && Math.abs(s.c - sub.c) < 60 && (!dn || Math.abs(s.c - sub.c) < Math.abs(s.c - dn.c))); } }
  return { col, leaf };
}
export function rights(pages) {
  let on = false, h = null, C = null; const rows = []; let seen = false;
  for (const { it } of pages) {
    const txt = it.map(t => t[3]).join(" ");
    if (/טבלת זכויות והוראות בניה\s*[-–]\s*מצב מוצע/.test(txt)) on = true; if (!on) continue;
    const nh = header(it); if (nh) { h = nh; C = columns(h); seen = true; } else if (!h) continue; else if (!/תאי שטח/.test(txt)) break;
    if (!nh) continue;
    const end = Math.max(15, ...it.filter(t => /האמור בטבלה זו גובר|הערכים בטבלה מתייחסים|^הוראות טבלה|הערות לטבלת/.test(t[3])).map(t => t[1]));
    const cs = C.leaf.map(s => s.c).sort((a, b) => a - b), body = it.filter(t => t[1] <= h.first + 1 && t[1] > end && t[0] > 45);
    // מיזוג פריטים צמודים באותה שורה, ואז שיוך לעמודה הקרובה לפי מרכז
    const lines = new Map(); for (const t of body) { const k = [...lines.keys()].find(y => Math.abs(y - t[1]) < 3) ?? t[1]; if (!lines.has(k)) lines.set(k, []); lines.get(k).push(t); }
    let cur = null;
    for (const y of [...lines.keys()].sort((a, b) => b - a)) {
      const runs = []; for (const t of lines.get(y).sort((a, b) => b[0] - a[0])) { const r = runs[runs.length - 1]; if (r && r.lo - (t[0] + t[2]) < 6.5) { r.lo = t[0]; r.t += /^[\d.]+$/.test(t[3]) && /\d$/.test(r.t) ? " " + t[3] : " " + t[3].trim(); } else runs.push({ lo: t[0], hi: t[0] + t[2], t: t[3].trim() }); }
      const at = {}; for (const r of runs) { const c = (r.lo + r.hi) / 2, k = cs.reduce((a, b) => Math.abs(b - c) < Math.abs(a - c) ? b : a); at[k] = at[k] ? at[k] + " " + r.t : r.t; }
      const get = s => s && at[s.c] != null ? at[s.c] : ""; const cell = get(h.cell), yeud = st1(C, at, h);
      if (/\d/.test(cell) && yeud && !(cur && /[,\-–]\s*$/.test(cur.c))) { cur = { c: cell, v: {}, pct: C.col.pct, tot: /^סך|^סה"?כ/.test(get(C.col.use)) }; rows.push(cur); } else if (cur && cell) cur.c += " " + cell;
      if (!cur) continue;
      for (const k of ["f", "h", "p", "s"]) { const s = get(C.col[k]); if (s) cur.v[k] = cur.v[k] ? cur.v[k] + " " + s : s; }
      for (const s of C.col.a || []) { const n = num(clean(get(s))); if (n != null) cur.v.a = (cur.v.a || 0) + n; }
    }
    if (/האמור בטבלה זו גובר|הערכים בטבלה מתייחסים/.test(txt)) break;
  }
  const r = rows.map(x => { const o = { c: cellsOf(x.c) }, v = x.v; if (v.f) { const f = floorsOf(v.f); if (f != null) o.f = f; else o.raw = clean(v.f).slice(0, 40); } if (v.h) { const n = floorsOf(v.h); if (n != null) { if (n > 2 && n <= 250 && (!o.f || (n / o.f >= 2.2 && n / o.f <= 12))) o.h = n; else o.hx = n; } } if (v.a) o[x.pct ? "ap" : "a"] = Math.round(v.a); if (x.tot) o.tot = 1; if (v.s) { const n = num(clean(v.s)); if (n) o.s = n; } if (v.p) { const n = num(clean(v.p).replace("%", "")); if (n) o.p = n; } if (!o.raw) delete o.raw; return o; }).filter(o => o.c.length);
  return { t: seen, r };
}
function st1(C, at, h) { return C.leaf.some(s => /^יעוד/.test(s.t) && at[s.c]); }
