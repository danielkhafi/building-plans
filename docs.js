"use strict";
// מסמכי תוכנית: אינדקס קישורים לאתר רשות מקרקעי ישראל. הקבצים נפתחים ישירות משם.
(function () {
const BASES = ["https://raw.githubusercontent.com/danielkhafi/building-plans/docs/", "https://cdn.jsdelivr.net/gh/danielkhafi/building-plans@docs/"];
const FILES = "https://apps.land.gov.il/IturTabotData/", RAMI = "https://apps.land.gov.il/TabaSearch/";
// קודי הנספחים כפי שהם במקור
const GROUPS = [["נספח בינוי ואדריכלות", c => [4, 61, 63].includes(c[2]) || /^בינוי/.test(c[0])], ["נספח תנועה", c => [38, 39, 19, 7].includes(c[2]) || /^(תנועה|חניה)/.test(c[0])], ["חתכים", c => c[2] === 46 || /חתכ|חתך/.test(c[0])]];
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids.filter(k => k != null)); return e; };
let metaP; const shards = new Map();
async function grab(path) {
  let last; for (const b of BASES) { const c = new AbortController(), t = setTimeout(() => c.abort(), 20e3); try { const r = await fetch(b + path, { signal: c.signal }); if (!r.ok) throw new Error("שגיאה " + r.status); return await r.json(); } catch (e) { last = e; } finally { clearTimeout(t); } } throw last;
}
const meta = () => metaP || (metaP = grab("meta.json").catch(e => { metaP = null; throw e; }));
const norm = n => String(n || "").replace(/[\s\\]+/g, "").replace(/״/g, '"');
const shard = k => { const m = /^(\d{3})-0*(\d+)/.exec(k); return m ? `${m[1]}_${Number(m[2]) % 8}` : "x"; };
async function find(number) {
  const m = await meta(), k = norm(number), s = shard(k); if (!m.shards.includes(s)) return { m, row: null };
  if (!shards.has(s)) shards.set(s, grab(`d_${s}.json`).catch(e => { shards.delete(s); throw e; }));
  const d = await shards.get(s); return { m, row: Object.hasOwn(d, k) ? d[k] : null };
}
const day = s => s ? s.slice(0, 10).split("-").reverse().map(Number).join("/") : "";
const href = p => FILES + p.split("/").map(encodeURIComponent).join("/");
function link(d, name) {
  const ext = d[1].split(".").pop().toUpperCase();
  if (d[3] === 0) return el("li", {}, el("span", { className: "gone", textContent: `${name || d[0] || "מסמך"}: הקובץ חסר באתר הרשות` }));
  return el("li", {}, el("a", { href: href(d[1]), target: "_blank", rel: "noopener", textContent: name || d[0] || "מסמך" }), el("small", { textContent: ` ${ext}${d[3] === 1 ? "" : " · טרם נבדק"}` }));
}
function group(title, items, none, name) { return el("div", { className: "dg" }, el("b", { textContent: title }), items.length ? el("ul", {}, ...items.map(d => link(d, name && name(d)))) : el("p", { className: "muted", textContent: none })); }
function fallback(p) {
  const a = p.url ? el("a", { href: p.url, target: "_blank", rel: "noopener", textContent: 'דף התוכנית במבא"ת' }) : null;
  return el("p", { className: "muted" }, "אפשר לחפש את המסמכים ב", a || 'מבא"ת', " או ב", el("a", { href: RAMI, target: "_blank", rel: "noopener", textContent: "אתר רשות מקרקעי ישראל" }), ` לפי המספר ${p.number}.`);
}
function section(p) {
  const box = el("section", { className: "docs" }, el("h3", { textContent: "מסמכי התוכנית" })), body = el("div", {}, el("p", { className: "muted", textContent: "מחפש מסמכים" })); box.append(body);
  find(p.number).then(({ m, row }) => {
    const has = row && ["t", "s", "n", "z"].some(k => row[k].length);
    if (!has) {
      const why = row ? "התוכנית מופיעה באתר רשות מקרקעי ישראל בלי מסמכים." : !p.approved ? "האינדקס כולל רק תוכניות מאושרות." : `לא נמצאו מסמכים באינדקס. הוא כולל תוכניות שפורסמו לתוקף מ-${day(m.from)} ואילך, ומתרחב אחורה בכל לילה.`;
      return body.replaceChildren(el("p", { textContent: why }), fallback(p));
    }
    const left = row.n.slice(), take = f => { const r = left.filter(f); r.forEach(x => left.splice(left.indexOf(x), 1)); return r; };
    const cuts = take(GROUPS[2][1]), bui = take(GROUPS[0][1]), tra = take(GROUPS[1][1]);
    const more = left.length ? el("details", {}, el("summary", { textContent: `נספחים נוספים (${left.length})` }), el("ul", {}, ...left.map(d => link(d)))) : null;
    body.replaceChildren(...[group("הוראות התוכנית", row.t, "לא נמצא", () => "הוראות התוכנית"), group("תשריט", row.s, "לא נמצא"), group(GROUPS[0][0], bui, "לא נמצא"), group(GROUPS[1][0], tra, "לא נמצא"), group("חתכים", cuts, "לא נמצא מסמך חתכים נפרד"), more,
      group("קובצי מיפוי להורדה", row.z, "לא נמצאו", d => 'קובצי ממ"ג' + ((/[\d.]+ [KM]B/.exec(d[0]) || [""])[0].replace(/([\d.]+) (.B)/, (x, n, u) => ` (${Math.round(n * 10) / 10} ${u === "MB" ? 'מ"ב' : 'ק"ב'})`))),
      row.z.length ? el("p", { className: "muted", textContent: "קובץ ZIP. בקבצים שנבדקו יש קו כחול בפורמט SHP ותשריט מעוגן כתמונה, בלי DWG." }) : null,
      ["t", "s", "n", "z"].some(k => row[k].some(x => x[3] !== 1)) ? el("p", { className: "muted", textContent: "חלק מהקישורים באתר הרשות מובילים לקבצים שלא קיימים. ״טרם נבדק״ פירושו שעוד לא וידאנו שהקובץ נפתח." }) : null,
      ["t", "s", "n", "z"].some(k => row[k].some(x => x[3] !== 1)) ? fallback(p) : null,
      el("p", { className: "muted", textContent: `מקור: רשות מקרקעי ישראל, נבדק ב-${day(row.at)}. הקבצים נפתחים בלשונית חדשה, כי הרשות לא מאפשרת להציג אותם בתוך אתרים אחרים. הנוסח הקובע נמצא במבא"ת.` })].filter(Boolean));
  }).catch(() => body.replaceChildren(el("p", { className: "warn", textContent: "אינדקס המסמכים לא זמין כרגע." }), fallback(p)));
  return box;
}
window.Docs = { section, find, norm, shard, href };
})();
