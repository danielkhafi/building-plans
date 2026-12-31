// לוגיקת הנתונים: פנייה למקורות, דפדוף, סינון. ללא תצוגה.
"use strict";
(function (root) {
const PLANS = "https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/xplan_without_77_78/MapServer/1/query";
const OVER = "https://www.over.org.il/api/nadlan/card";
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const PAGE = 1000;          // maxRecordCount של השירות
const MAX_PLANS = 5000;     // מעבר לזה מבקשים לצמצם אזור, ולא חותכים בשקט
const FIELDS = ["objectid","pl_number","pl_name","station_desc","internet_short_status","on_hold_date","pl_date_8","last_update_date",
  "pl_landuse_string","entity_subtype_desc","plan_county_name","jurstiction_area_name","district_name","pl_area_dunam","pl_objectives","pl_url",
  "pq_authorised_quantity_120","quantity_delta_120","quantity_delta_125","quantity_delta_110","quantity_delta_75","quantity_delta_60","quantity_delta_80","quantity_delta_105"];
// השמות הם הכינויים (alias) שהשירות עצמו מפרסם לשדות
const QUANT = [["quantity_delta_120","שינוי מס' יח' דיור"],["pq_authorised_quantity_120",'מגורים מאושר יח"ד'],["quantity_delta_125",'שינוי שטח דיור מ"ר'],
  ["quantity_delta_110","שינוי מס' יח' דיור מיוחד"],["quantity_delta_75",'שינוי בשטח מבני מסחר מ"ר'],["quantity_delta_60",'שינוי בשטח מבני תעסוקה מ"ר'],
  ["quantity_delta_80",'שינוי בשטח מבני ציבור מ"ר'],["quantity_delta_105",'שינוי מוצע מלונאות מ"ר']];
const APPROVED = "אישור";
const cache = new Map(), TTL = 30 * 60e3;

async function getJson(url, body, signal) {
  let last;
  for (let i = 0; i < 2; i++) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 60e3);
    const stop = () => ctl.abort();
    if (signal) { if (signal.aborted) throw new DOMException("בוטל", "AbortError"); signal.addEventListener("abort", stop); }
    try {
      const r = await fetch(url, body ? { method: "POST", body: new URLSearchParams(body), signal: ctl.signal } : { signal: ctl.signal });
      if (!r.ok) { const e = new Error("המקור החזיר שגיאה " + r.status); e.status = r.status; throw e; }
      const d = await r.json();
      if (d.error) throw new Error("המקור דחה את הבקשה: " + (d.error.message || d.error.code));
      return d;
    } catch (e) {
      if (signal && signal.aborted) throw new DOMException("בוטל", "AbortError");
      last = e;
      if (e.status && e.status < 500) break;   // חסימה או מגבלה: לא מנסים שוב
    } finally { clearTimeout(timer); if (signal) signal.removeEventListener("abort", stop); }
  }
  throw last.name === "AbortError" ? new Error("המקור לא ענה בתוך דקה") : last instanceof TypeError ? new Error("אין תשובה מהמקור") : last;
}
const ask = (o, signal) => getJson(PLANS, { f: "json", ...o }, signal);

function spatial(area) {
  const g = area.geometry, o = { inSR: "4326", spatialRel: "esriSpatialRelIntersects" };
  if (g.type === "Point") Object.assign(o, { geometryType: "esriGeometryPoint", geometry: g.coordinates.join(",") });
  else {
    const rings = (g.type === "Polygon" ? [g.coordinates] : g.coordinates).flatMap(p => p.map((r, i) => {
      const cw = r.reduce((s, a, k) => { const b = r[(k + 1) % r.length]; return s + (b[0] - a[0]) * (b[1] + a[1]); }, 0) > 0;
      return cw === (i === 0) ? r : [...r].reverse();
    }));
    Object.assign(o, { geometryType: "esriGeometryPolygon", geometry: JSON.stringify({ rings, spatialReference: { wkid: 4326 } }) });
  }
  if (area.distance > 0) Object.assign(o, { distance: String(area.distance), units: "esriSRUnit_Meter" });
  return o;
}

/** כל התוכניות שנוגעות באזור, בכל הסטטוסים. מוודא שמספר השורות שווה לספירה של המקור. */
async function plansIn(area, onProgress, signal) {
  const key = JSON.stringify(area), hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit;
  const s = spatial(area), base = { ...s, where: "1=1" };
  const total = (await ask({ ...base, returnCountOnly: "true" }, signal)).count;
  if (typeof total !== "number") throw new Error("המקור לא החזיר ספירה");
  if (total > MAX_PLANS) throw new Error(`באזור יש ${total.toLocaleString("he")} תוכניות. צמצמו את האזור (עד ${MAX_PLANS.toLocaleString("he")}).`);
  const got = new Map();
  for (let off = 0; off < total; off += PAGE) {
    onProgress && onProgress(got.size, total);
    const d = await ask({ ...base, outFields: FIELDS.join(","), returnGeometry: "false", orderByFields: "objectid", resultOffset: String(off), resultRecordCount: String(PAGE) }, signal);
    for (const f of d.features || []) got.set(f.attributes.objectid, normalise(f.attributes));
  }
  const res = { plans: [...got.values()], total, at: Date.now() };
  if (res.plans.length === total) cache.set(key, res);
  return res;
}

const shapes = new Map();
/** גבולות לתוכניות המבוקשות (WGS84, ההמרה מרשת ישראל נעשית בשירות). */
async function shapesFor(ids, onBatch, signal) {
  const need = ids.filter(i => !shapes.has(i));
  for (let i = 0; i < need.length; i += 100) {
    const part = need.slice(i, i + 100);
    const d = await getJson(PLANS, { f: "geojson", objectIds: part.join(","), outFields: "objectid", returnGeometry: "true", outSR: "4326", geometryPrecision: "6", maxAllowableOffset: "0.00001" }, signal);
    for (const f of d.features || []) if (f.geometry) shapes.set(f.properties.objectid, f.geometry);
    onBatch && onBatch(Math.min(i + 100, need.length), need.length);
  }
  return ids.filter(i => shapes.has(i)).map(i => ({ id: i, geometry: shapes.get(i) }));
}

const clean = v => { const s = v == null ? "" : String(v).trim(); return s; };
function normalise(a) {
  const approved = a.station_desc === APPROVED;
  let date = null, dateKind = "none";
  if (approved && a.on_hold_date) { date = a.on_hold_date; dateKind = "approval"; }
  else if (approved && a.pl_date_8) { date = a.pl_date_8; dateKind = "published"; }
  else if (!approved && a.last_update_date) { date = a.last_update_date; dateKind = "updated"; }
  return { id: a.objectid, number: clean(a.pl_number), name: clean(a.pl_name), status: clean(a.station_desc) || "ללא סטטוס", sub: clean(a.internet_short_status),
    approved, date, dateKind, published: a.pl_date_8 || null, updated: a.last_update_date || null,
    uses: [...new Set(clean(a.pl_landuse_string).split(",").map(x => x.trim()).filter(Boolean))],
    type: clean(a.entity_subtype_desc), town: clean(a.plan_county_name) || clean(a.jurstiction_area_name), district: clean(a.district_name),
    dunam: a.pl_area_dunam, goals: clean(a.pl_objectives).split("^").map(x => x.trim()).filter(Boolean).pop() || "",
    url: /^https:\/\/mavat\.iplan\.gov\.il\//.test(clean(a.pl_url)) ? clean(a.pl_url) : "",
    quant: QUANT.filter(([k]) => typeof a[k] === "number" && a[k] !== 0).map(([k, label]) => ({ key: k, label, value: a[k] })) };
}

/** f: {statuses:Set|null, uses:Set|null, from, to (ms או null), undated:boolean} */
function filter(plans, f) {
  let undated = 0, dated = 0;
  const out = plans.filter(p => {
    if (f.always && f.always(p) && !(f.uses && f.uses.size)) return true;
    if (f.statuses && !f.statuses.has(p.status)) return false;
    if (f.uses && f.uses.size && !p.uses.some(u => f.uses.has(u))) return false;
    if (f.from == null && f.to == null) return true;
    if (p.date == null) { undated++; return !!f.undated; }
    const ok = (f.from == null || p.date >= f.from) && (f.to == null || p.date < f.to + 864e5);
    if (!ok) dated++;
    return ok;
  });
  out.sort((a, b) => (b.date || 0) - (a.date || 0) || a.number.localeCompare(b.number, "he"));
  return { list: out, undated, dated };
}

let lastGeo = 0;
async function address(q, signal) {
  const text = q.trim().replace(/\s+/g, " "), key = "geo4:" + text;
  try { const c = JSON.parse(localStorage.getItem(key)); if (c && Date.now() - c.at < 30 * 864e5) return c.r; } catch (e) {}
  const wait = lastGeo + 1100 - Date.now(); lastGeo = Date.now() + Math.max(0, wait);   // עד בקשה אחת בשנייה
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const d = await getJson(NOMINATIM + "?" + new URLSearchParams({ format: "jsonv2", limit: "6", countrycodes: "il,ps", "accept-language": "he", addressdetails: "1", q: text }), null, signal);
  const wants = (text.match(/\d+/) || [])[0];
  const seen = new Set(), r = [];
  for (const x of d) {
    const a = x.address || {}, town = a.city || a.town || a.village || a.municipality || a.suburb || "";
    const label = [[a.road, a.house_number].filter(Boolean).join(" ") || x.name, town].filter(Boolean).join(", ") || x.display_name;
    if (seen.has(label)) continue; seen.add(label);
    r.push({ lon: +x.lon, lat: +x.lat, label, full: x.display_name, exact: !wants || String(a.house_number || "").split(/[;,\s-]/).includes(wants) });
  }
  if (wants && !r.some(x => x.exact)) {
    const found = await register(text, wants, d, signal).catch(e => { if (e.name === "AbortError") throw e; return null; });
    if (found && found.length) r.splice(0, r.length, ...found);
  }
  // אם רק תוצאה מדויקת אחת היא בעיר שהוקלדה, אין צורך לשאול
  const plain = t => t.replace(/[^\u05d0-\u05ea0-9]+/g, " ").trim(), typed = " " + plain(text) + " ";
  const inTown = r.filter(x => x.exact && typed.includes(" " + plain(x.label.split(",").pop()) + " "));
  if (inTown.length === 1) r.splice(0, r.length, inTown[0]);
  if (r.length) try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), r })); } catch (e) {}
  return r;
}

/** מספר בית שחסר ב-OpenStreetMap: מרשם הכתובות דרך "גרסאות לעם", עד 3 פניות. */
async function register(text, number, places, signal) {
  const tries = [], seen = new Set();
  const add = (city, name) => { const street = (name || "").replace(/^(שדרות|שד')\s+/, "שד "); const k = city + "|" + street; if (city && street && street.length > 1 && !seen.has(k)) { seen.add(k); tries.push([city, street]); } };
  const towns = [...new Set(places.map(x => { const a = x.address || {}; return (a.city || a.town || a.village || "").replace(/-/g, " "); }).filter(Boolean))];
  const flat = " " + text.replace(/[,\-]/g, " ").replace(/\s+/g, " ") + " ";
  const town = towns.find(t => flat.includes(" " + t + " ")) || towns[0];
  if (town) add(town, flat.replace(" " + town + " ", " ").replace(new RegExp("(^|\\s)" + number + "(?=\\s|$)"), " ").replace(/\s+/g, " ").trim());
  for (const x of places) { const a = x.address || {}; if (a.road) add((a.city || a.town || a.village || "").replace(/-/g, " "), a.road); }
  for (const [city, street] of tries.slice(0, 3)) {
    const d = await getJson(OVER.replace("card", "address") + "?" + new URLSearchParams({ city, street, number }), null, signal);
    const out = new Map();
    for (const p of d.data || []) for (const a of (p.identity && p.identity.addresses) || p.addresses || [])
      if (String(a.house) === number && typeof a.lat === "number" && !out.has(a.street)) out.set(a.street, { lon: a.lon, lat: a.lat, label: `${a.street} ${a.house}, ${city}`, full: [a.neighbourhood, "מרשם הכתובות"].filter(Boolean).join(", "), exact: true });
    if (out.size) return [...out.values()];
  }
  return null;
}

async function parcel(gush, helka, signal) {
  const d = await getJson(OVER + "?" + new URLSearchParams({ gush, helka }), null, signal);
  const p = d.parcel;
  if (!p || !p.geometry) return null;
  return { geometry: p.geometry, point: [p.point.lon, p.point.lat], town: (p.settlement && p.settlement.name) || "", area: p.legal_area,
    street: (p.addresses && p.addresses[0]) ? [p.addresses[0].street, p.addresses[0].house].filter(Boolean).join(" ") : "" };
}

async function sourceDate(signal) {
  const d = await ask({ where: "1=1", outStatistics: JSON.stringify([{ statisticType: "max", onStatisticField: "last_update_date", outStatisticFieldName: "mx" }]) }, signal);
  const v = d.features && d.features[0] && Object.values(d.features[0].attributes)[0];
  return typeof v === "number" ? v : null;
}
const fmt = ms => ms == null ? "" : new Intl.DateTimeFormat("he-IL", { timeZone: "UTC", day: "numeric", month: "numeric", year: "numeric" }).format(ms).replace(/\./g, "/");

/** מתחמי התחדשות עירונית, משרד הבינוי והשיכון (data.gov.il). מפתח: מספר תוכנית בלי רווחים. */
const RENEWAL = "https://data.gov.il/api/3/action/datastore_search?resource_id=f65a0daf-f737-49c5-9424-d378d52104f5";
const planKey = s => clean(s).replace(/\s+/g, "");
let renewalP = null;
function renewal() {
  return renewalP = renewalP || (async () => {
    const by = new Map(); let got = 0, total = 1;
    while (got < total) {
      const d = await getJson(`${RENEWAL}&limit=5000&offset=${got}`), r = d.result;
      if (!r || !r.records) throw new Error("המקור לא החזיר רשומות");
      total = r.total; if (!r.records.length) break; got += r.records.length;
      for (const x of r.records) { const k = planKey(x.MisparTochnit); if (!k) continue;
        if (!by.has(k)) by.set(k, []);
        by.get(k).push({ name: clean(x.ShemMitcham), status: clean(x.Status), now: clean(x.YachadKayam), next: clean(x.YachadMutza), permits: clean(x.SachHeterim), track: clean(x.Maslul), declared: clean(x.TaarichHachraza), works: clean(x.Bebitzua) }); }
    }
    return by;
  })().catch(e => { renewalP = null; throw e; });
}

root.Core = { renewal, planKey, plansIn, shapesFor, filter, address, parcel, sourceDate, fmt, normalise, APPROVED, QUANT };
})(typeof window !== "undefined" ? window : globalThis);
