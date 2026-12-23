"use strict";

const ENTITIES = {
  weather: "weather.forecast_home",
  inside: "sensor.living_area_temperature",
  living: "binary_sensor.living_area_openings",
  sleeping: "binary_sensor.sleeping_area_openings",
  bathroom: "binary_sensor.bathroom_openings",
  garage: "cover.garagentor",
  washer: "sensor.waschraum_waschmaschine_maschinenzustand",
  washerEnd: "sensor.waschraum_waschmaschine_fertigstellungszeit",
  washerDone: "input_boolean.wasche_wartet",
  love: "sensor.love_note",
};
const TIMERS = {
  "sensor.echo_plus_nachster_timer": "Echo Plus",
  "sensor.echo_dot_schlafzimmer_nachster_timer": "Schlafzimmer",
  "sensor.firetv_wohnzimmer_nachster_timer": "Wohnzimmer",
  "sensor.firetv_schlafzimmer_nachster_timer": "Schlafzimmer TV",
  "sensor.firetv_garage_nachster_timer": "Garage",
  "sensor.fire_tv_stick_ina_nachster_timer": "Ina",
};
const ECHO_DOT = {
  room: "Echo Dot",
  next: "sensor.echo_dot_3_9c7387_next_timer",
  name: "sensor.echo_dot_3_9c7387_next_timer_name",
  ringing: "sensor.echo_dot_3_9c7387_ringing_timers",
};
const TIMER_POLL_MS = 10000;
const CALENDAR = "calendar.familie_partner";
const DAYS_AHEAD = 21;
const CONTENT = "sensor.nest_hub_content";
const CONTENT_POLL_MS = 3000;
const POLL_MS = 60000;
const WASTE = {
  "Gelber Sack": { title: "Gelber Sack", color: "#df8e1d" },
  Papier: { title: "Blaue Tonne", color: "#1e66f5" },
  Restabfall: { title: "Restmüll", color: "#5c5f77" },
};
const WASTE_POLL_MS = 3600000;
const WASHER_DONE = "🧺 Wäsche fertig";

const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WEATHER = {
  "clear-night": ["🌙", "Klar"], cloudy: ["☁️", "Bewölkt"], exceptional: ["⚠️", "Unwetter"], fog: ["🌫️", "Nebel"],
  hail: ["🌨️", "Hagel"], lightning: ["🌩️", "Gewitter"], "lightning-rainy": ["⛈️", "Gewitter"], partlycloudy: ["⛅", "Teils bewölkt"],
  pouring: ["🌧️", "Starkregen"], rainy: ["🌦️", "Regen"], snowy: ["❄️", "Schnee"], "snowy-rainy": ["🌨️", "Schneeregen"],
  sunny: ["☀️", "Sonnig"], windy: ["💨", "Windig"], "windy-variant": ["💨", "Windig"],
};
const SHIFTS = {
  Früh: { name: "Frühdienst", color: "#df8e1d", g: ["#df8e1d", "#fe640b"], sym: "☀︎" },
  Spät: { name: "Spätdienst", color: "#fe640b", g: ["#fe640b", "#e64553"], sym: "☀︎" },
  Nacht: { name: "Nachtdienst", color: "#7287fd", g: ["#7287fd", "#8839ef"], sym: "☾" },
  other: { color: "#179299", g: ["#179299", "#209fb5"], sym: "✚" },
  Bereitschaft: { name: "Bereitschaft", color: "#7c7f93", g: ["#7c7f93", "#5c5f77"], sym: "☏" },
  Urlaub: { name: "Urlaub", color: "#40a02b", g: ["#40a02b", "#179299"], sym: "✿" },
};

const fixed = new URLSearchParams(location.search).get("now");
const offset = fixed ? new Date(fixed) - Date.now() : 0;
const now = () => new Date(Date.now() + offset);

const states = {};
let events = [];
let waste = [];
let wasteAt = 0;
let lastOk = 0;
let timers = [];
let content = null;
let shownContent = "";
let dismissed = "";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const hm = (d) => d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
const dayFromIso = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const at = (day, h, m) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
const dayDiff = (a, b) => Math.round((midnight(b) - midnight(a)) / 86400000);
const longDate = (d) => WEEKDAYS[d.getDay()] + ", " + d.getDate() + ". " + MONTHS[d.getMonth()];
const shortDate = (d) => WEEKDAYS[d.getDay()] + ", " + d.getDate() + "." + (d.getMonth() + 1) + ".";
const num = (v, digits) => Number(v).toFixed(digits).replace(".", ",");

function relDay(d) {
  const n = dayDiff(now(), d);
  if (n <= 0) return "heute";
  if (n === 1) return "morgen";
  if (n === 2) return "übermorgen";
  return "in " + n + " Tagen";
}

function duration(ms) {
  const min = Math.max(0, Math.ceil(ms / 60000));
  if (min >= 2880) return Math.round(min / 1440) + " Tage";
  const h = Math.floor(min / 60);
  return h ? h + " h " + (min % 60) + " min" : min + " min";
}

function parseEvent(ev) {
  const title = (ev.summary || "").trim();
  const day = dayFromIso(ev.start.date || ev.start.dateTime);
  const m = title.match(/^(\S+)\s+(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})\s*Uhr$/i);
  if (m) {
    const start = at(day, +m[2], +m[3]);
    let end = at(day, +m[4], +m[5]);
    if (end <= start) end = addDays(end, 1);
    const type = SHIFTS[m[1]] && m[1] !== "other" ? SHIFTS[m[1]] : { ...SHIFTS.other, name: m[1] };
    return { shift: true, type, start, end };
  }
  if (/^bereitschaft$/i.test(title)) {
    return { shift: true, allDay: true, type: SHIFTS.Bereitschaft, start: day, end: addDays(day, 1) };
  }
  let last = day;
  if (ev.end.date) last = addDays(dayFromIso(ev.end.date), -1);
  else if (ev.end.dateTime) last = dayFromIso(ev.end.dateTime);
  if (last < day) last = day;
  if (/^urlaub$/i.test(title)) {
    return { shift: true, allDay: true, type: SHIFTS.Urlaub, start: day, end: addDays(last, 1), last };
  }
  const t = title.match(/\s*(\d{1,2})(?:[:.](\d{2}))?\s*Uhr\b/i);
  const name = t ? title.replace(t[0], " ").replace(/\s+/g, " ").trim() : title;
  return { shift: false, title: name || title, day, last, time: t ? at(day, +t[1], +(t[2] || 0)) : null };
}

async function getJson(path) {
  const r = await fetch(path, { cache: "no-store" });
  if (!r.ok) throw new Error(path + ": " + r.status);
  return r.json();
}

function parseWaste(ics) {
  return ics.replace(/\r?\n[ \t]/g, "").split("BEGIN:VEVENT").slice(1).map((v) => {
    const sum = (v.match(/^SUMMARY[^:]*:(.*)$/m) || [])[1];
    const d = (v.match(/^DTSTART[^:]*:(\d{8})/m) || [])[1];
    const type = sum && WASTE[sum.trim()];
    if (!type || !d) return null;
    const day = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8));
    return { type, day };
  }).filter(Boolean);
}

function nextWaste(t) {
  const from = t.getHours() < 12 ? midnight(t) : addDays(midnight(t), 1);
  const next = waste.filter((w) => w.day >= from).sort((a, b) => a.day - b.day)[0];
  if (!next) return [];
  const types = Object.values(WASTE).filter((type) => waste.some((w) => w.type === type && +w.day === +next.day));
  return [{ shift: false, bins: types.map((type) => type.color), title: types.map((type) => type.title).join(" + "),
    day: next.day, last: next.day, time: null }];
}

async function loadWaste() {
  if (Date.now() - wasteAt < WASTE_POLL_MS) return;
  const r = await fetch("/abfall.ics", { cache: "no-store" });
  if (!r.ok) throw new Error("/abfall.ics: " + r.status);
  waste = parseWaste(await r.text());
  wasteAt = Date.now();
}

function countdown(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, "0");
  return h ? h + ":" + String(mm).padStart(2, "0") + ":" + ss : mm + ":" + ss;
}

async function loadEchoDotTimers() {
  const [next, name, ringing] = await Promise.all([ECHO_DOT.next, ECHO_DOT.name, ECHO_DOT.ringing]
    .map(async (id) => (await getJson("/api/states/" + id)).state));
  const text = (s) => (s === "unknown" || s === "unavailable" ? "" : s);
  const list = [];
  if (text(ringing)) list.push({ room: ECHO_DOT.room, label: ringing, end: new Date(0) });
  const end = new Date(next);
  if (end > now()) list.push({ room: ECHO_DOT.room, label: text(name), end });
  return list;
}

async function loadTimers() {
  const ids = Object.keys(TIMERS);
  const [next, results] = await Promise.all([
    loadEchoDotTimers().catch(() => []),
    Promise.allSettled(ids.map((id) => getJson("/api/states/" + id))),
  ]);
  results.forEach((r, i) => {
    if (r.status !== "fulfilled") return;
    const end = new Date(r.value.state);
    if (isNaN(end)) return;
    const a = r.value.attributes || {};
    next.push({ room: TIMERS[ids[i]], label: a.label || a.timer_label || "", end });
  });
  timers = next.sort((a, b) => a.end - b.end);
  render();
}

async function load() {
  loadWaste().then(render, () => {});
  const keys = Object.keys(ENTITIES);
  const today = midnight(now());
  const range = "?start=" + encodeURIComponent(addDays(today, -1).toISOString()) +
    "&end=" + encodeURIComponent(addDays(today, DAYS_AHEAD + 1).toISOString());
  const results = await Promise.allSettled([
    getJson("/api/calendars/" + CALENDAR + range),
    ...keys.map((k) => getJson("/api/states/" + ENTITIES[k])),
  ]);
  if (results[0].status === "fulfilled") events = results[0].value.map(parseEvent);
  keys.forEach((k, i) => { if (results[i + 1].status === "fulfilled") states[k] = results[i + 1].value; });
  if (results.some((r) => r.status === "fulfilled")) lastOk = Date.now();
  render();
}

const st = (k) => (states[k] ? states[k].state : undefined);

function renderWeather() {
  const w = states.weather;
  if (!w) return "";
  const [ico, label] = WEATHER[w.state] || ["🌡️", w.state];
  const a = w.attributes;
  const lines = [label + (a.wind_speed != null ? " · Wind " + Math.round(a.wind_speed) + " " + (a.wind_speed_unit || "km/h") : "")];
  const inside = parseFloat(st("inside"));
  if (!isNaN(inside)) lines.push("Innen " + num(inside, 1) + "°");
  return '<div class="ico">' + ico + '</div><div class="t">' + (a.temperature != null ? Math.round(a.temperature) + "°" : "") +
    '</div><div class="d">' + lines.map(esc).join("<br>") + "</div>";
}

function renderEvents(t) {
  const today = midnight(t);
  const list = events.concat(nextWaste(t))
    .filter((e) => !e.shift && e.last >= today && !(e.time && t - e.time > 3600000))
    .sort((a, b) => (a.time || a.day) - (b.time || b.day))
    .slice(0, 2);
  if (!list.length) return '<div class="empty">Nichts geplant</div>';
  return list.map((e) => {
    const d = e.day < today ? today : e.day;
    const sub = [e.day < today ? "bis " + shortDate(e.last) : relDay(d)];
    if (e.time) sub.push(hm(e.time) + " Uhr");
    return '<div class="ev"><div class="day"><span>' + WEEKDAYS[d.getDay()].slice(0, 2) + "</span><b>" + d.getDate() +
      '.</b></div><div><div class="ttl">' +
      (e.bins || []).map((c) => '<span class="bin" style="--c:' + c + '"></span>').join("") + esc(e.title) + '</div><div class="sub">' + esc(sub.join(" · ")) + "</div></div></div>";
  }).join("");
}

function shiftTime(s) {
  if (s.type === SHIFTS.Urlaub) return s.last > s.start ? "bis " + shortDate(s.last) : "ganztägig";
  return s.allDay ? "ganztägig" : hm(s.start) + " – " + hm(s.end);
}

function renderHero(s, t) {
  const el = $("hero");
  if (!s) {
    el.style.setProperty("--g1", "#9ca0b0");
    el.style.setProperty("--g2", "#7c7f93");
    el.innerHTML = '<div class="who">Angelinas Dienstplan</div><div class="row"><div class="kind">Frei</div></div>' +
      '<div class="when" style="margin-top:8px">keine Dienste in den nächsten ' + DAYS_AHEAD + " Tagen</div>";
    return;
  }
  el.style.setProperty("--g1", s.type.g[0]);
  el.style.setProperty("--g2", s.type.g[1]);
  const sym = '<div class="sym">' + s.type.sym + "</div>";
  if (s.start <= t) {
    const who = s.type === SHIFTS.Urlaub ? "Angelina hat Urlaub" : s.type === SHIFTS.Bereitschaft ? "Angelina hat Bereitschaft" : "Angelina ist im Dienst";
    const until = s.allDay ? (s.type === SHIFTS.Urlaub ? "bis " + shortDate(s.last) : "heute")
      : "bis " + (dayDiff(t, s.end) ? "morgen " : "") + hm(s.end);
    const pct = Math.min(100, Math.max(0, (100 * (t - s.start)) / (s.end - s.start)));
    el.innerHTML = '<div class="who">' + who + '</div><div class="rel">noch ' + duration(s.end - t) + "</div>" +
      '<div class="row"><div class="kind">' + esc(s.type.name) + '</div><div class="when">' + esc(until) + "</div></div>" +
      '<div class="bar"><div style="width:' + pct.toFixed(1) + '%"></div></div>' + sym;
    return;
  }
  el.innerHTML = '<div class="who">Angelinas nächster Dienst</div><div class="rel">' + relDay(s.start) + "</div>" +
    '<div class="row"><div class="kind">' + esc(s.type.name) + "</div></div>" +
    '<div class="when" style="margin-top:8px">' + longDate(s.start) + '</div><div class="time">' + esc(shiftTime(s)) + "</div>" + sym;
}

function renderTimers(t) {
  const rooms = new Set(timers.map((x) => x.room)).size;
  return timers.map((x) => {
    const name = [x.label, rooms > 1 ? x.room : ""].filter(Boolean).join(" · ") || "Timer";
    if (x.end <= t) return '<div class="pill timer done"><span class="name">⏰ ' + esc(name) + "</span> abgelaufen</div>";
    return '<div class="pill timer"><span class="name">⏱ ' + esc(name) + '</span> <b class="cd" data-end="' + x.end.getTime() + '">' +
      countdown(x.end - t) + "</b></div>";
  }).join("");
}

function tickTimers() {
  const t = now();
  for (const el of document.querySelectorAll(".cd")) {
    const left = +el.dataset.end - t;
    if (left <= 0) return render();
    el.textContent = countdown(left);
  }
}

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

// Table columns do not shrink below a word, so long ones get soft hyphens.
const LONG_WORD = /\S{20}(?=\S{4})/g;

function tableRow(cells, tag) {
  const tr = node("tr");
  tr.append(...cells.map((c) => node(tag, "", c.replace(LONG_WORD, "$&\u00ad"))));
  return tr;
}

const BLOCKS = {
  text: (b) => node("p", "", b.text),
  list: (b) => bulletList(b),
  steps: (b) => markedList("ol", b.items, (i) => String(i + 1)),
  ingredients: (b) => blockTable(b),
  table: (b) => blockTable(b),
  image: (b) => blockImage(b),
  chart: (b) => blockChart(b),
};

function markedList(tag, items, mark, notes) {
  const list = node(tag);
  list.append(...items.map((text, i) => {
    const li = node("li");
    const label = node("span", "", text);
    if (notes && notes[i]) label.append("\u2002", node("small", "", notes[i]));
    li.append(node("span", "mark", mark(i)), label);
    return li;
  }));
  return list;
}

// Only a to-do list has notes.
function bulletList({ items, notes }) {
  const list = markedList("ul", items, () => "•", notes);
  if (items.length > 4 && (notes || items.every((text) => text.length <= 40))) list.className = "short";
  return list;
}

function blockTable(b) {
  const table = node("table");
  if (b.columns && b.columns.length) table.append(tableRow(b.columns, "th"));
  table.append(...b.rows.map((cells) => tableRow(cells, "td")));
  return table;
}

function blockImage(b) {
  const figure = node("figure");
  const img = node("img");
  img.alt = "";
  img.src = "/bild/" + b.file;
  img.addEventListener("error", () => figure.replaceChildren(node("p", "", "Das Bild konnte nicht geladen werden.")));
  figure.append(img, node("figcaption", "", b.credit));
  return figure;
}

const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"];
const CHART = { right: 16, top: 34, bottom: 40 };
const VALUE_ROOM = 28;
const TICK_ROOM = 26;
const MAX_SLICES = 6;
const SCALES = [[1e12, "Bio."], [1e9, "Mrd."], [1e6, "Mio."]];
const MAX_TICK_DECIMALS = 3;

const sizes = new ResizeObserver((entries) => entries.forEach(({ target }) => {
  if (!target.clientHeight) return;
  if (target.draw) target.replaceChildren(target.draw(target.clientWidth, target.clientHeight));
  target.classList.remove("more");
  target.classList.toggle("more", target.scrollHeight > target.clientHeight + 1);
}));
// The border box, because the "more" class changes the padding.
const watchSize = (el) => sizes.observe(el, { box: "border-box" });

const ruler = document.createElement("canvas").getContext("2d");
function textWidth(text, size, weight = 400) {
  ruler.font = weight + " " + size + "px " + getComputedStyle($("screen")).fontFamily;
  return ruler.measureText(text).width;
}

function fitText(text, room, size) {
  let short = text;
  while (short.length > 1 && textWidth(short, size) > room) short = short.slice(0, -2) + "…";
  return short;
}

const decimalsFor = (step) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
const german = (v, digits) =>
  (v || 0).toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });

function tickFormat(ticks) {
  const step = ticks[1] - ticks[0];
  const max = Math.max(...ticks.map(Math.abs));
  const [scale, name] = SCALES.find(([s]) => max >= s && decimalsFor(step / s) <= MAX_TICK_DECIMALS) || [1, ""];
  const digits = decimalsFor(step / scale);
  return (v) => (Math.abs(v) < step / 2 ? "0" : german(v / scale, digits) + (name && " " + name));
}

function ownDecimals(v) {
  return (v.toFixed(10).replace(/0+$/, "").split(".")[1] || "").length;
}

// More digits than the axis, but never more than the data has and never a false zero.
function valueFormat(values) {
  const step = tickStep(Math.min(...values), Math.max(...values));
  const large = Math.max(...values.map(Math.abs)) >= 1000;
  const wanted = large ? decimalsFor(step) + (step < 1 ? 1 : 0) : Math.max(decimalsFor(step) + 1, 2);
  const digits = Math.min(Math.max(...values.map(ownDecimals)), wanted);
  return (v) => {
    const [scale, name] = SCALES.find(([s]) => s >= 1e9 && Math.abs(v) >= s) || [1, ""];
    if (name) return german(v / scale, Math.min(ownDecimals(v / scale), Math.max(decimalsFor(step / scale) + 1, 1))) + " " + name;
    if (v && Math.abs(v) < 10 ** -digits) return v.toLocaleString("de-DE", { maximumSignificantDigits: 2 });
    return german(v, digits);
  };
}

function svg(tag, attributes, text) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  if (text) el.textContent = text;
  return el;
}

function swatch(color) {
  const el = node("span", "swatch");
  el.style.background = color;
  return el;
}

function blockChart(b) {
  const chart = node("div", "plot");
  const known = b.series.flatMap((s) => s.values).filter((v) => v !== null);
  const missing = b.series.some((s) => s.values.includes(null));
  const inOrder = b.labels.every((label) => !label || /\d/.test(label));
  const horizontal = b.chart === "bar" &&
    (!inOrder || (b.series.length === 1 && b.labels.length <= 7 && Math.min(...known) >= 0));
  const head = node("p", "unit", b.unit);
  if (b.series.length > 1) {
    head.append(...b.series.map((s, i) => {
      const key = node("span", "key");
      key.append(swatch(SERIES_COLORS[i]), s.name);
      return key;
    }));
  }
  if (b.chart === "bar" && missing) head.append(node("span", "", "– keine Daten"));
  chart.append(head);
  const area = node("div", "area");
  if (b.chart === "donut") area.append(donut(b));
  else if (horizontal) area.append(rowBars(b, known));
  else {
    area.classList.add("axis");
    area.draw = (width, height) => axisChart(b, known, width, height);
  }
  watchSize(area);
  chart.append(area);
  if (b.note) chart.append(node("p", "note", b.note));
  chart.append(node("p", "source", "Quelle: " + b.source));
  return chart;
}

function rowBars(b, known) {
  const low = Math.min(0, ...known);
  const range = Math.max(0, ...known) - low || 1;
  const format = valueFormat(known);
  const rows = node("div", "rows");
  b.labels.forEach((label, i) => b.series.forEach((s, n) => {
    const v = s.values[i];
    const track = node("div", "track");
    const bar = node("div", "bar" + (v < 0 ? " negative" : ""));
    bar.style.background = SERIES_COLORS[n];
    bar.style.left = (100 * (Math.min(v, 0) - low)) / range + "%";
    bar.style.width = (100 * Math.abs(v)) / range + "%";
    track.append(bar);
    rows.append(node("span", "label", n ? "" : label), track, node("b", "", v === null ? "–" : format(v)));
  }));
  return rows;
}

function donut(b) {
  let slices = b.labels.map((label, i) => ({ label, value: b.series[0].values[i] })).sort((x, y) => y.value - x.value);
  if (slices.length > MAX_SLICES) {
    const rest = slices.slice(MAX_SLICES - 1).reduce((sum, s) => sum + s.value, 0);
    slices = [...slices.slice(0, MAX_SLICES - 1), { label: "Übrige", value: rest }];
  }
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const format = valueFormat(slices.map((s) => s.value));
  const radius = 120;
  const length = 2 * Math.PI * radius;
  const ring = svg("svg", { viewBox: "0 0 320 320", class: "ring" });
  const legend = node("div", "legend");
  let start = 0;
  slices.forEach((s, i) => {
    const part = (s.value / total) * length;
    if (part) {
      ring.append(svg("circle", {
        cx: 160, cy: 160, r: radius, fill: "none", stroke: SERIES_COLORS[i], "stroke-width": 64, transform: "rotate(-90 160 160)",
        "stroke-dasharray": Math.max(part - (part < length ? 3 : 0), 1) + " " + length, "stroke-dashoffset": -start,
      }));
    }
    start += part;
    const percent = (100 * s.value) / total;
    const share = percent > 0 && percent < 0.5 ? "< 1 %" : Math.round(percent) + " %";
    legend.append(swatch(SERIES_COLORS[i]), node("span", "", s.label), node("span", "", b.unit === "%" ? "" : share),
      node("b", "", format(s.value) + (b.unit === "%" ? " %" : "")));
  });
  const el = node("div", "donut");
  el.append(ring, legend);
  return el;
}

function tickStep(low, high, most = 5) {
  const span = high - low || Math.abs(high) || 1;
  const power = 10 ** Math.floor(Math.log10(span / most));
  return [1, 2, 5, 10, 20].map((m) => m * power).find((s) => span / s <= most);
}

function axisTicks(low, high, most) {
  const step = tickStep(low, high, most);
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(Math.ceil(high / step - 1e-9), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

function axisChart(b, known, width, height) {
  const { right, top } = CHART;
  const bars = b.chart === "bar";
  const min = Math.min(...known);
  const max = Math.max(...known);
  // Values under the lowest points stay above the axis labels.
  const bottom = CHART.bottom + (!bars || min < 0 ? VALUE_ROOM : 0);
  const most = Math.min(5, Math.max(1, Math.floor((height - top - bottom) / TICK_ROOM) - 1));
  const ticks = axisTicks(bars ? Math.min(0, min) : min, bars ? Math.max(0, max) : max, most);
  const format = tickFormat(ticks);
  const left = Math.max(...ticks.map((t) => textWidth(format(t), 20))) + 24;
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const slot = (width - left - right) / (bars ? b.labels.length : Math.max(b.labels.length - 1, 1));
  const x = (i) => left + slot * (bars ? i + 0.5 : i);
  const y = (v) => top + ((high - v) / (high - low)) * (height - top - bottom);
  const el = svg("svg", { width, height });

  for (const t of ticks) {
    el.append(svg("line", { x1: left, x2: width - right, y1: y(t), y2: y(t), class: format(t) === "0" ? "base" : "grid" }),
      svg("text", { x: left - 12, y: y(t) + 7, "text-anchor": "end" }, format(t)));
  }
  axisLabels(el, b.labels, x, slot, width, height);
  if (bars) drawBars(el, b, { slot, x, y, known, left, width });
  else {
    b.series.forEach((s, n) => drawLine(el, s.values, SERIES_COLORS[n], x, y));
    if (b.series.length === 1) labelLine(el, b.series[0].values, { x, y, left, width });
  }
  return el;
}

function centred(el, text, at, y, { size, weight, className = "", left = 0, width }) {
  const half = textWidth(text, size, weight) / 2;
  const x = Math.min(Math.max(at, left + half), width - half);
  el.append(svg("text", { x, y, "text-anchor": "middle", class: className }, text));
}

function axisLabels(el, all, x, slot, width, height) {
  const size = 20;
  const gap = 16;
  const labels = all.map((text, i) => ({ text: fitText(text, 200, size), i })).filter(({ text }) => text);
  const widest = Math.max(...labels.map(({ text }) => textWidth(text, size)));
  const spacing = slot * (labels.length > 1 ? labels[1].i - labels[0].i : 1);
  const every = Math.ceil((widest + gap) / spacing);
  let end = 0;
  labels.filter((_, n) => n % every === 0).forEach(({ text, i }) => {
    const half = textWidth(text, size) / 2;
    const middle = Math.min(Math.max(x(i), half), width - half);
    if (middle - half < end) return;
    end = middle + half + gap;
    centred(el, text, middle, height - 8, { size, width });
  });
}

function drawBars(el, b, { slot, x, y, known, left: axis, width }) {
  const count = b.series.length;
  const thick = Math.max(2, Math.min(24, (slot * 0.8) / count - 2));
  const format = valueFormat(known);
  const all = count === 1 && slot >= Math.max(...known.map((v) => textWidth(format(v), 24, 700))) + 8;
  const extreme = known.reduce((a, v) => (Math.abs(v) > Math.abs(a) ? v : a));
  let labelled = false;
  b.series.forEach((s, n) => s.values.forEach((v, i) => {
    const left = x(i) + (n - count / 2) * (thick + 2) + 1;
    const middle = left + thick / 2;
    if (v === null) {
      el.append(svg("rect", { x: left, y: y(0) - 10, width: thick, height: 3, class: "missing" }));
      return;
    }
    const zero = y(0);
    const tip = y(v);
    const round = Math.min(4, thick / 2, Math.abs(zero - tip));
    const away = v < 0 ? -round : round;
    el.append(svg("path", {
      fill: SERIES_COLORS[n],
      d: "M" + left + " " + zero + "V" + (tip + away) + "q0 " + -away + " " + round + " " + -away +
        "h" + (thick - 2 * round) + "q" + round + " 0 " + round + " " + away + "V" + zero + "Z",
    }));
    if (all || (v === extreme && !labelled)) {
      labelled = true;
      centred(el, format(v), middle, v < 0 ? tip + 24 : tip - 8, { size: 24, weight: 700, className: "value", left: axis, width });
    }
  }));
}

function drawLine(el, values, color, x, y) {
  let path = "";
  values.forEach((v, i) => {
    if (v === null) return;
    const starts = i === 0 || values[i - 1] === null;
    path += (starts ? "M" : "L") + x(i).toFixed(1) + " " + y(v).toFixed(1);
    if (starts && (i === values.length - 1 || values[i + 1] === null)) el.append(svg("circle", { cx: x(i), cy: y(v), r: 5, fill: color }));
  });
  el.append(svg("path", { d: path, stroke: color, class: "line" }));
}

function labelLine(el, values, { x, y, left, width }) {
  const known = values.map((v, i) => ({ v, i })).filter(({ v }) => v !== null);
  const format = valueFormat(known.map(({ v }) => v));
  const highest = known.reduce((a, b) => (b.v > a.v ? b : a));
  const lowest = known.reduce((a, b) => (b.v < a.v ? b : a));
  const points = [[highest, -14]];
  if (lowest.v < highest.v) points.push([lowest, 28]);
  for (const [{ v, i }, shift] of points) {
    el.append(svg("circle", { cx: x(i), cy: y(v), r: 6, fill: SERIES_COLORS[0], class: "dot" }));
    centred(el, format(v), x(i), y(v) + shift, { size: 24, weight: 700, className: "value", left, width });
  }
}

// A single block of these types fills the page.
const FILLING = new Set(["chart", "image"]);

function contentColumn(className, blocks) {
  const column = node("div", "scroll " + className);
  if (className === "single") watchSize(column);
  column.append(...blocks.map((b) => {
    const el = node("div", "block " + b.type);
    if (b.heading) el.append(node("h2", "", b.heading));
    el.append(BLOCKS[b.type](b));
    return el;
  }));
  return column;
}

function contentBody({ state, attributes: a }) {
  if (state === "ready") {
    const blocks = a.blocks.filter((b) => BLOCKS[b.type]);
    const aside = blocks.filter((b) => b.type === "ingredients");
    const rest = blocks.filter((b) => b.type !== "ingredients");
    return aside.length && rest.length
      ? [contentColumn("ingredients", aside), contentColumn("", rest)]
      : [contentColumn(blocks.length > 1 ? "" : FILLING.has(blocks[0].type) ? "single" : "alone", blocks)];
  }
  const notice = node("div", "notice", state === "error" ? a.title : "");
  if (state === "preparing") notice.append(node("div", "dots", "Wird vorbereitet …"));
  return [notice];
}

function renderContent() {
  const a = content && content.attributes;
  const visible = Boolean(a && a.id && a.id !== dismissed && a.expires > Date.now());
  $("content").hidden = !visible;
  if (!visible) {
    shownContent = "";
    return;
  }
  const key = a.id + content.state + content.last_updated;
  if (key === shownContent) return;
  const scroll = shownContent.startsWith(a.id + content.state) ? document.querySelector("#content-body .scroll") : null;
  const scrolled = scroll ? scroll.scrollTop : 0;
  shownContent = key;
  $("content-title").textContent = content.state === "error" ? "" : a.title;
  $("content-subtitle").textContent = a.subtitle || "";
  sizes.disconnect();
  $("content-body").replaceChildren(...contentBody(content));
  if (scrolled) document.querySelector("#content-body .scroll").scrollTop = scrolled;
}

async function loadContent() {
  const r = await fetch("/api/states/" + CONTENT, { cache: "no-store" });
  if (r.ok) content = await r.json();
  else if (r.status === 404) content = null;
  renderContent();
}

function dismissContent() {
  dismissed = content.attributes.id;
  renderContent();
  fetch("/dismiss/" + dismissed, { method: "POST" }).catch(() => {});
}

function renderAlerts(t) {
  const pills = [];
  if (st("living") === "on") pills.push(["", "🪟 Wohnbereich offen"]);
  if (st("sleeping") === "on") pills.push(["", "🪟 Schlafbereich offen"]);
  if (st("bathroom") === "on") pills.push(["", "🪟 Bad offen"]);
  const garage = { open: "🚗 Garage offen", opening: "🚗 Garage öffnet", closing: "🚗 Garage schließt" }[st("garage")];
  if (garage) pills.push(["", garage]);
  if (st("washer") === "run") {
    const end = new Date(st("washerEnd"));
    pills.push(["info", "🧺 Wäsche läuft" + (end > t ? " · bis " + hm(end) : "")]);
  } else if (st("washer") === "pause") pills.push(["info", "🧺 Waschmaschine pausiert"]);
  else if (st("washerDone") === "on") pills.push(["ok", WASHER_DONE]);
  if (Date.now() - lastOk > 5 * POLL_MS) pills.push(["off", "Keine Verbindung zu Home Assistant"]);
  return renderTimers(t) + pills.map(([c, txt]) => '<div class="pill ' + c + '">' + esc(txt) + "</div>").join("");
}

function render() {
  const t = now();
  $("clock").textContent = hm(t);
  $("date").textContent = longDate(t);
  $("wx").innerHTML = renderWeather();
  $("events").innerHTML = renderEvents(t);
  const shifts = events.filter((e) => e.shift && e.end > t).sort((a, b) => a.start - b.start);
  renderHero(shifts[0], t);
  $("next").innerHTML = shifts.slice(1, 3).map((s) =>
    '<div class="mini" style="--c:' + s.type.color + '"><div class="w">' + shortDate(s.start) + '</div><div class="k">' +
    esc(s.type.name) + '</div><div class="tm">' + esc(shiftTime(s)) + "</div></div>").join("");
  $("alerts").innerHTML = renderAlerts(t);
  $("content-alerts").innerHTML = renderTimers(t) +
    (st("washerDone") === "on" ? '<div class="pill ok">' + WASHER_DONE + "</div>" : "");
  const note = (st("love") || "").replace(/^[\s❤️♥]+|[\s❤️♥]+$/gu, "");
  const love = $("love");
  love.classList.toggle("long", note.length > 70);
  love.innerHTML = note && note !== "unknown" && note !== "unavailable"
    ? '<span class="heart">♥</span>' + esc(note) + '<span class="heart">♥</span>' : "";
}

function fit() {
  const k = Math.min(innerWidth / 1024, innerHeight / 600);
  $("screen").style.transform = "scale(" + k + ")";
}

function tick() {
  render();
  setTimeout(tick, 60000 - (now().getTime() % 60000) + 50);
}

fit();
addEventListener("resize", fit);
tick();
load();
setInterval(load, POLL_MS);
loadTimers();
setInterval(() => loadTimers().catch(() => {}), TIMER_POLL_MS);
setInterval(tickTimers, 1000);
$("content-close").addEventListener("click", dismissContent);
loadContent().catch(() => {});
setInterval(() => loadContent().catch(() => {}), CONTENT_POLL_MS);
setInterval(renderContent, 1000);
