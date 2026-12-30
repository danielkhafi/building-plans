// קומות וגובה מותרים לפי תא שטח, מתוך טבלת הזכויות בהוראות של תוכניות מאושרות (קובצי PDF באתר רשות מקרקעי ישראל).
// בקשה אחת בדקה. אם האתר מפסיק לענות: הפסקה, ואחרי 3 כישלונות ברצף ממשיכים למחרת. הקבצים לא נשמרים.
import fs from "node:fs"; import zlib from "node:zlib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { rights } from "./rights.mjs";
const BASE = "https://apps.land.gov.il/IturTabotData/", OUT = "floors_out/", BUDGET = +(process.env.BUDGET || 1500), GAP = +(process.env.GAP || 60) * 1e3, V = 1;
const UA = "building-plans-map/1.0 (+https://github.com/danielkhafi/building-plans)", sleep = ms => new Promise(r => setTimeout(r, ms)), today = new Date().toISOString().slice(0, 10);
const plans = JSON.parse(zlib.gunzipSync(fs.readFileSync("docs_in/all.json.gz"))).plans;
fs.mkdirSync(OUT, { recursive: true }); let db = {}; try { db = JSON.parse(zlib.gunzipSync(fs.readFileSync(OUT + "all.json.gz"))); } catch { }
const old = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10), by = new Map();
for (const [k, v] of Object.entries(plans)) { const u = v.t[0]?.[1], e = db[k]; if (!u || !/^takanonim[^/]*\/.+\.pdf$/i.test(u)) continue; if (e && e.v === V && !(e.e === 404 && e.d <= old)) continue; const g = k.slice(0, 3); if (!by.has(g)) by.set(g, []); by.get(g).push([k, u]); }
// חדש קודם, לסירוגין בין מרחבי התכנון, כדי שכל הארץ תתקדם יחד
for (const a of by.values()) a.sort((x, y) => y[0].localeCompare(x[0])); const queue = []; for (let i = 0, more = true; more; i++) { more = false; for (const a of by.values()) if (a[i]) { queue.push(a[i]); more = true; } }
const first = (process.env.FIRST || "").split(/[\s,]+/).filter(Boolean); const rank = k => first.includes(k) ? 2 : first.includes(k.slice(0, 3)) ? 1 : 0; queue.sort((a, b) => rank(b[0]) - rank(a[0]));   // תוכנית או מרחב תכנון (3 ספרות)
async function read(buf) { const doc = await getDocument({ data: new Uint8Array(buf), useSystemFonts: false, verbosity: 0 }).promise, out = []; for (let i = 1; i <= doc.numPages; i++) { const p = await doc.getPage(i); out.push({ it: (await p.getTextContent()).items.filter(t => t.str.trim()).map(t => [Math.round(t.transform[4]), Math.round(t.transform[5]), Math.round(t.width), t.str]) }); } await doc.destroy(); return out; }
let n = 0, fails = 0, pauses = 0, error = ""; const start = Date.now(), LIMIT = 270 * 60e3; const c = { ok: 0, none: 0, 404: 0, bad: 0 };
for (const [k, u] of queue.slice(0, BUDGET)) {
  if (Date.now() - start > LIMIT) { error = "נגמר הזמן להיום"; break; } if (pauses >= 6) { error = "אתר הרשות מפסיק לענות לסירוגין"; break; }
  let r; try { r = await fetch(BASE + u.split("/").map(encodeURIComponent).join("/"), { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(40e3) }); }
  catch (e) { if (++fails >= 3) { error = "אתר הרשות הפסיק לענות"; break; } pauses++; console.log("הפסקה אחרי", n, "ב-" + Math.round((Date.now() - start) / 6e4), "דקות"); await sleep(300e3); continue; }
  if ([401, 403, 429].includes(r.status)) { error = "HTTP " + r.status; break; }
  if (r.status === 404) { db[k] = { v: V, d: today, e: 404 }; c[404]++; }
  else if (r.ok) { try { const pages = await read(await r.arrayBuffer()), num = k, txt = pages[0].it.map(t => t[3]).join(" "); const x = rights(pages); if (/^\d{3}-\d{7}$/.test(num) && !pages.some(p => p.it.some(t => t[3].includes(num))) && !txt.includes(num)) { db[k] = { v: V, d: today, e: "number" }; c.bad++; } else { db[k] = { v: V, d: today, r: x.r }; if (!x.r.length) db[k].e = "table"; c[x.r.length ? "ok" : "none"]++; } } catch (e) { db[k] = { v: V, d: today, e: "pdf" }; c.bad++; } }
  else { if (++fails >= 3) { error = "HTTP " + r.status; break; } pauses++; console.log("הפסקה אחרי", n, "ב-" + Math.round((Date.now() - start) / 6e4), "דקות"); await sleep(300e3); continue; }
  fails = 0; n++; if (n % 20 === 0) console.log(n, JSON.stringify(c)); await sleep(GAP);
}
const shard = k => { const m = /^(\d{3})-0*(\d+)/.exec(k); return m ? `${m[1]}_${+m[2] % 8}` : "x"; }, sh = {};
for (const [k, v] of Object.entries(db)) (sh[shard(k)] ||= {})[k] = v;
for (const f of fs.readdirSync(OUT)) if (/^f_/.test(f)) fs.unlinkSync(OUT + f);
for (const [s, v] of Object.entries(sh)) fs.writeFileSync(`${OUT}f_${s}.json`, JSON.stringify(v));
fs.writeFileSync(OUT + "all.json.gz", zlib.gzipSync(JSON.stringify(db)));
const all = Object.values(db); fs.writeFileSync(OUT + "meta.json", JSON.stringify({ checked: new Date().toISOString(), read: all.length, floors: all.filter(v => v.r?.some(x => x.f || x.h)).length, missing: all.filter(v => v.e === 404).length, left: queue.length - n, shards: Object.keys(sh).sort(), error }));
console.log("נקראו", n, JSON.stringify(c), "נותרו", queue.length - n, error);
