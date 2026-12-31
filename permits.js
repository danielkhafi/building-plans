"use strict";
// היתרי בנייה: זיהוי עיר וחלקה, וקישור לחיפוש העירוני. האתר לא שולף היתרים ולא שומר אותם.
(function () {
const API = "https://www.over.org.il/api/nadlan/", $ = id => document.getElementById(id);
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids.filter(k => k != null)); return e; };
// q: דף הבקשות, b: דף תיקי הבניין, id: מזהה העירייה במערכת קומפלוט. נבדק ידנית ב-31/12/2026
const CITY = {
  7900: { id: 84, q: "https://www.petah-tikva.muni.il/engineering/permit/request2", b: "https://www.petah-tikva.muni.il/engineering/planning-and-building/building2" },
  4000: { id: 16, q: "https://haifa.complot.co.il/iturbakashot/", b: "https://haifa.complot.co.il/tikbinyan/" },
  9000: { id: 105, q: "https://br7.complot.co.il/iturbakashot/" },
  8300: { id: 108, q: "https://www.rishonlezion.muni.il/Residents/Construction/newengine/Pages/request2.aspx", b: "https://www.rishonlezion.muni.il/Residents/Construction/newengine/Pages/buildings2.aspx" },
  8600: { id: 3, q: "https://handasa.ramat-gan.muni.il/iturbakashot/", b: "https://handasa.ramat-gan.muni.il/tikbinyan/" },
  6100: { id: 75, q: "https://www.bnei-brak.muni.il/%d7%aa%d7%95%d7%a9%d7%91%d7%99%d7%9d/vadad-tichnun-bnya/request/" },
  5000: { s: "https://www.tel-aviv.gov.il/Residents/Construction/Pages/LocatingRequest.aspx", t: "איתור בקשות והיתרים, עיריית תל אביב-יפו" },
  3000: { s: "https://ykpubdata.jerusalem.muni.il/#/?SystemCode=26400046", t: "איתור תיק רישוי, עיריית ירושלים" },
  6600: { s: "https://www.holon.muni.il/Residents/Engineering/LocatingInformation/Pages/request.aspx", t: "איתור בקשות להיתר, עיריית חולון" },
  70: { s: "https://digital.ashdod.muni.il/page/handasa-new", t: "אתר ההנדסה, עיריית אשדוד", weak: true },
  7400: { s: "https://www.netanya.muni.il/CityHall/Engineering/LicensingCenter/Pages/default.aspx", t: "רישוי בנייה, עיריית נתניה", weak: true } };
const S = { open: false, at: null, label: "", kind: "", res: null, err: "", busy: false, run: 0 };
let map, ready = false; const memo = new Map();
async function json(url) { if (memo.has(url)) return memo.get(url); const r = await fetch(url, { signal: AbortSignal.timeout(30e3) }); if (!r.ok) { const e = new Error("שגיאה " + r.status); e.status = r.status; throw e; } const d = await r.json(); memo.set(url, d); return d; }
const card = q => json(API + "card?" + new URLSearchParams(q)).then(d => d.parcel);
const pack = p => ({ town: p.settlement && p.settlement.name || "", code: p.settlement && p.settlement.code, gush: p.gush, suffix: p.gush_suffix || 0, helka: p.helka, geometry: p.geometry || null, addr: (p.addresses || []).filter(a => a.street && a.house).slice(0, 3).map(a => `${a.street} ${a.house}`) });
/** החלקות של המקום: גוש/חלקה שהוקלדו, כתובת ממרשם הכתובות, או החלקה שמתחת לנקודה */
async function find(at, label, kind) {
  let m = /^גוש (\d+) חלקה (\d+)/.exec(label);
  if (kind === "parcel" && m) { const p = await card({ gush: m[1], helka: m[2] }); return { by: "parcel", list: p ? [pack(p)] : [] }; }
  m = /^(.+?) (\d+)[^,\d]*, ([^,(]+)$/.exec(label.trim());
  if (kind === "point" && m) {
    const d = await json(API + "address?" + new URLSearchParams({ city: m[3].trim().replace(/-/g, " "), street: m[1].replace(/^(שדרות|שד')\s+/, "שד "), number: m[2] })).catch(e => { if (e.status === 429) throw e; return null; });
    const k = Math.cos(at[1] * Math.PI / 180), near = i => !i.point || Math.hypot((i.point.lon - at[0]) * k, i.point.lat - at[1]) * 111195 < 400;   // רחוב באותו שם במקום אחר
    const ids = ((d && d.data) || []).map(x => x.identity).filter(i => i && near(i) && (i.addresses || []).some(a => String(a.house) === m[2])).slice(0, 4), list = [];
    for (const i of ids) { const p = await card({ gush: i.gush, helka: i.helka }).catch(() => null); if (p) list.push({ ...pack(p), addr: i.addresses.filter(a => String(a.house) === m[2]).slice(0, 1).map(a => `${a.street} ${a.house}`) }); }
    if (list.length) return { by: "address", list };
  }
  const p = await card({ lat: at[1].toFixed(6), lon: at[0].toFixed(6) }); return { by: "point", list: p && p.gush ? [pack(p)] : [] };
}
const deep = (c, p, file) => file ? `${c.b}#search/GetTikimByGush&siteid=${c.id}&g=${p.gush}&h=${p.helka}&l=true&arguments=siteid,g,h,m,l` : `${c.q}#search/GetBakashotByGush&siteid=${c.id}&grp=0&t=0&g=${p.gush}&h=${p.helka}&l=true&arguments=siteid,grp,t,g,h,l`;

function init(m) {
  map = m; map.addSource("permit", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "permit-f", type: "fill", source: "permit", paint: { "fill-color": "#6a1b9a", "fill-opacity": .25 } }); map.addLayer({ id: "permit-l", type: "line", source: "permit", paint: { "line-color": "#6a1b9a", "line-width": 3 } });
  ready = true; paint();
}
function paint() { if (ready) map.getSource("permit").setData({ type: "FeatureCollection", features: S.open && S.res ? S.res.list.filter(p => p.geometry).map(p => ({ type: "Feature", properties: {}, geometry: p.geometry })) : [] }); }
async function go() {
  if (!S.open) return; if (!S.at) return render(); const run = ++S.run; S.busy = true; S.err = ""; S.res = null; render(); paint();
  try { const r = await find(S.at, S.label, S.kind); if (run !== S.run) return; S.res = r; const g = r.list.find(p => p.geometry); if (g && P.onArea) P.onArea(g.geometry); }
  catch (e) { if (run !== S.run) return; S.err = e.status === 429 ? "מקור הגושים הגיע למגבלת הפניות. נסו שוב מאוחר יותר." : "זיהוי החלקה לא הצליח. נסו שוב בעוד כמה דקות."; }
  S.busy = false; render(); paint();
}
const link = (href, textContent, main) => el("a", { href, target: "_blank", rel: "noopener", className: "plink" + (main ? " main" : ""), textContent });
function block(p) {
  const c = CITY[p.code], k = [el("h2", { textContent: `${p.town ? p.town + ", " : ""}גוש ${p.gush} חלקה ${p.helka}` })];
  if (p.addr.length) k.push(el("p", { className: "muted", textContent: "כתובת במרשם: " + p.addr.join(", ") }));
  if (!c) k.push(el("p", { textContent: `עוד לא נבדק חיפוש היתרים ${p.town ? "ב" + p.town : "במקום הזה"}. היתרי בנייה מתפרסמים באתר הוועדה המקומית לתכנון ובנייה.` }));
  else if (c.id) { k.push(link(deep(c, p), "בקשות והיתרים לחלקה", true)); if (c.b) k.push(link(deep(c, p, true), "תיק הבניין")); k.push(el("p", { className: "muted", textContent: "נפתח באתר העירייה עם תוצאות לחלקה הזאת. אם אין תוצאות, ייתכן שהבקשות רשומות על חלקה ישנה או סמוכה." })); if (p.suffix) k.push(el("p", { className: "warn", textContent: "לגוש הזה יש תת-גוש, והחיפוש העירוני לא מתחשב בו. בדקו שהתוצאות תואמות את הכתובת." })); }
  else k.push(link(c.s, c.t, true), el("p", { textContent: c.weak ? "לא נמצא דף חיפוש היתרים ישיר. זה דף הנדסה כללי של העירייה." : `אי אפשר לפתוח שם את החלקה אוטומטית. הקלידו גוש ${p.gush} וחלקה ${p.helka}.` }));
  return k;
}
function render() {
  if (!S.open) return; const k = [], r = S.res;
  if (!S.at) k.push(el("p", { textContent: "חפשו כתובת או גוש/חלקה, או לחצו על מגרש במפה." }));
  else {
    k.push(el("p", { className: "muted", textContent: S.label })); if (S.busy) k.push(el("p", { textContent: "מזהה את החלקה" }));
    if (S.err) { const b = el("button", { type: "button", textContent: "ניסיון נוסף" }); b.onclick = go; k.push(el("p", { className: "warn", textContent: S.err }), b); }
    if (r && !r.list.length) k.push(el("p", { textContent: "לא נמצאה חלקה במקום הזה. נסו ללחוץ על המגרש עצמו במפה." }));
    if (r && r.list.length) { if (r.list.length > 1) k.push(el("p", { textContent: "לכתובת הזאת רשומות כמה חלקות." })); for (const p of r.list) k.push(...block(p)); k.push(el("p", { textContent: (r.by === "point" ? "החלקה נקבעה לפי הנקודה במפה, והיא יכולה להיות חלקה שכנה. " : "") + "החלקה מסומנת בסגול. אם זה לא המגרש הנכון, לחצו עליו במפה." })); }
  }
  k.push(el("p", { className: "muted", textContent: "היתרי בנייה נפרדים מהתוכניות (תב\"ע): תוכנית קובעת מה מותר לבנות, והיתר הוא אישור לבנות בפועל. האתר לא שומר היתרים ולא יודע אם ניתנו. גוש וחלקה: גרסאות לעם, עותק לא רשמי של נתוני המרכז למיפוי ישראל." }));
  $("permits").replaceChildren(...k);
}
function open(on) { const was = S.open; S.open = on; if (on && S.at && !S.res && !S.busy) go(); else { if (on && !was) render(); paint(); } }
function search(at, label, kind) { S.run++; Object.assign(S, { at, label, kind, res: null, err: "", busy: false }); paint(); if (S.open) go(); }
const P = window.Permits = { init, open, search, find, deep, state: S, CITY };
})();
