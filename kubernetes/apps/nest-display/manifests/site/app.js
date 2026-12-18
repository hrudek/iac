"use strict";
// The nginx proxy only forwards an allowlist of GET paths; keep requests in sync with values.yaml.
// ?now=2026-12-11T15:10 shifts the clock for testing.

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
// Alexa Devices "next timer" sensors (timestamp, unavailable without a timer) and the name shown for each Echo.
const TIMERS = {
  "sensor.echo_plus_nachster_timer": "Echo Plus",
  "sensor.echo_dot_schlafzimmer_nachster_timer": "Schlafzimmer",
  "sensor.firetv_wohnzimmer_nachster_timer": "Wohnzimmer",
  "sensor.firetv_schlafzimmer_nachster_timer": "Schlafzimmer TV",
  "sensor.firetv_garage_nachster_timer": "Garage",
  "sensor.fire_tv_stick_ina_nachster_timer": "Ina",
};
const TIMER_POLL_MS = 10000;
const CALENDAR = "calendar.familie_partner";
const DAYS_AHEAD = 21;
const POLL_MS = 60000;
// ENNI waste pickups via nginx (/abfall.ics); only these types, keyed by the ICS SUMMARY.
const WASTE = {
  "Gelber Sack": { title: "Gelber Sack", color: "#df8e1d" },
  Papier: { title: "Blaue Tonne", color: "#1e66f5" },
  Restabfall: { title: "Restmüll", color: "#5c5f77" },
};
const WASTE_POLL_MS = 3600000;

const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WEATHER = {
  "clear-night": ["🌙", "Klar"], cloudy: ["☁️", "Bewölkt"], exceptional: ["⚠️", "Unwetter"], fog: ["🌫️", "Nebel"],
  hail: ["🌨️", "Hagel"], lightning: ["🌩️", "Gewitter"], "lightning-rainy": ["⛈️", "Gewitter"], partlycloudy: ["⛅", "Teils bewölkt"],
  pouring: ["🌧️", "Starkregen"], rainy: ["🌦️", "Regen"], snowy: ["❄️", "Schnee"], "snowy-rainy": ["🌨️", "Schneeregen"],
  sunny: ["☀️", "Sonnig"], windy: ["💨", "Windig"], "windy-variant": ["💨", "Windig"],
};
// Shift types by the first word of the title. Unknown types (T4P, S3P, ...) use "other".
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

// The calendar's own times are wrong: only the date of the start and the title count.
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
  if (ev.end.date) last = addDays(dayFromIso(ev.end.date), -1); // all-day end is exclusive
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

// All-day events only: DTSTART;VALUE=DATE:YYYYMMDD and SUMMARY are all we need.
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

// Only the next pickup day (types on the same day in one row), so the two slots keep room for appointments.
// It drops at noon on the day: the bins are out by then.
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

// Remaining time as m:ss or h:mm:ss; the page ticks these every second.
function countdown(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, "0");
  return h ? h + ":" + String(mm).padStart(2, "0") + ":" + ss : mm + ":" + ss;
}

async function loadTimers() {
  const ids = Object.keys(TIMERS);
  const results = await Promise.allSettled(ids.map((id) => getJson("/api/states/" + id)));
  const next = [];
  results.forEach((r, i) => {
    if (r.status !== "fulfilled") return;
    const end = new Date(r.value.state);
    if (isNaN(end)) return; // unavailable: no timer on this Echo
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
    .filter((e) => !e.shift && e.last >= today && !(e.time && t - e.time > 3600000)) // drop timed ones an hour after they start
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
    if (x.end <= t) return '<div class="pill timer done">⏰ ' + esc(name) + " abgelaufen</div>";
    return '<div class="pill timer">⏱ ' + esc(name) + ' <b class="cd" data-end="' + x.end.getTime() + '">' +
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

function renderAlerts(t) {
  const pills = [];
  if (st("living") === "on") pills.push(["", "🪟 Wohnbereich offen"]);
  if (st("sleeping") === "on") pills.push(["", "🪟 Schlafbereich offen"]);
  if (st("bathroom") === "on") pills.push(["", "🪟 Bad offen"]);
  const garage = { open: "🚗 Garage offen", opening: "🚗 Garage öffnet", closing: "🚗 Garage schließt" }[st("garage")];
  if (garage) pills.push(["", garage]);
  // "Wäsche fertig" comes only from the HA automation waesche_wartet (cleared when the washer is switched on, at most one hour);
  // vorgangsstatus stays "finish" after the washer powers off, so it is not used here.
  if (st("washer") === "run") {
    const end = new Date(st("washerEnd"));
    pills.push(["info", "🧺 Wäsche läuft" + (end > t ? " · bis " + hm(end) : "")]);
  } else if (st("washer") === "pause") pills.push(["info", "🧺 Waschmaschine pausiert"]);
  else if (st("washerDone") === "on") pills.push(["ok", "🧺 Wäsche fertig"]);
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
