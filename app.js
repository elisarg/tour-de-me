/* =====================================================================
   Tour-de-me — interactive prototype
   ---------------------------------------------------------------------
   The story at each stop is written live by Claude, through server.js,
   from the verified material for that place. Outside Chicago the stops
   themselves are found live too, by discovery.js, from Wikipedia and
   OpenStreetMap.

   Everything else still comes from simulated_responses.json, picked with
   simple rules in this file: the Chicago routes, the map, GPS arrival,
   opening hours and the multi-day trip planner.

   With no API key, or with "mode": "simulated" in config.json, the
   pre-written stories in that same file are used instead and nothing is
   sent anywhere.
   ===================================================================== */

'use strict';

/* ---------------------------------------------------------------------
   VERSION — the single source of truth.
   Shown in the page header (not inside the phone), and read by
   build-single-file.ps1 to name the shareable file. Bump both fields
   when starting a new version folder, and add a CHANGELOG.md entry.
   --------------------------------------------------------------------- */
const APP_VERSION = { number: 'v13', date: '26 Nov 2026' };

/* Simulated playback runs faster than real time so a 10-minute story is
   demonstrable in ~30 seconds. Set to 1 for true length. */
const DEMO_SPEED = 20;
const WALK_ANIM_MS = 7000;

let SIM = null;

const state = {
  account: 'guest',
  location: null,
  prefs: {
    tourType: null,
    hours: 2,
    minutes: 0,
    focus: [],
    perStop: null,
    persona: null,
    format: null,
    comments: '',
    focusOther: ''      // v11 - what they typed under the Other interest chip
  },
  route: [],
  removedStops: [],
  addedStops: [],
  stopIndex: 0,
  visited: [],
  skipped: [],
  narrationEdits: 0,
  rating: null,
  comments: '',

  /* --- trip planning (logged-in path) --- */
  // context tells the tour flow who launched it and where to go afterwards
  context: { kind: 'instant' },
  trips: [],              // copied from SIM.trips at boot; session-only, no database
  currentTripId: null,
  tripPrefs: null,
  draftTrip: null,        // the plan being edited in step 8.1
  tripRatings: {},
  /* --- real AI (v4) --- */
  ai: { mode: 'simulated', model: null, hasKey: false, calls: 0, costUsd: 0,
        discovery: 'off', maxAddDistanceM: 1609, maxStartDistanceM: 2400,
        warnFirstStopM: 2000 },
  origin: null,           // v8 — where the TOUR is built from: { lat, lon, label, tier }
  /* v13 — where the VISITOR actually is. Usually the same as origin, but
     not for a planned day: there the tour is built around the neighbourhood
     while the visitor is still up to half an hour's walk away. Keeping them
     apart is what lets the "first stop is a long way off" warning measure
     the real walk instead of understating it. */
  userPosition: null,
  originCoords: null,     // v8 — the real position projected onto the drawn map
  liveStops: {},          // v8 — stopId -> the stop as discovery found it
  narrationText: '',      // whatever is currently on screen / being spoken
  narrationSource: 'simulated',  // 'live' | 'simulated' — what produced the text on screen
  narrationRequestId: null,      // ties a problem report to the exact AI call in the log
  liveBase: {},           // stopId -> the first live narration
  reviseFrom: '',         // v11 — the exact text a Shorter/Longer/… press will revise
  reportKind: null,       // which problem chip is selected in the report sheet

  /* --- v12: Ask a question ---
     Keyed by stop id rather than cleared on arrival, because pressing a
     Shorter or Focus chip calls openStop() again — clearing there would
     throw the thread away every time the visitor adjusted the story.
     A new stop simply has no entry yet, which is the behaviour we want. */
  qa: {},                 // stopId -> [ { q, a, answered, requestId, mode } ]
  askBusy: false,         // a question is in flight; the Ask button is disabled
  askSource: 'typed',     // v13: 'typed' | 'suggestion' — which prompts get used
  reportAbout: 'story',   // 'story' | 'answer' — what the report sheet is about
  reportAnswer: null,     // the { q, a, requestId } being reported, when about an answer

  /* v12 — set when a live tour could not be built. The generating screen
     checks it instead of opening an empty route, and showNoStops() reads
     the reason off it. */
  routeBlocked: null,
  tripBlocked: null,      // v13 — set when a city could not be planned
  farStartWarned: false,  // v13 — the long-first-walk popup fires once per tour
  farStartPending: null,

  // player
  variant: 'base',
  mode: 'audio',
  playing: false,
  speed: 1,
  elapsed: 0,
  duration: 0,
  timer: null,
  walkTimer: null
};

/* ===================== tiny helpers ===================== */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.prototype.slice.call(document.querySelectorAll(sel));
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
};
const mmss = (secs) => {
  const s = Math.max(0, Math.round(secs));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
const parseDuration = (txt) => {
  const p = String(txt || '10:00').split(':');
  return (parseInt(p[0], 10) || 0) * 60 + (parseInt(p[1], 10) || 0);
};
const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/* logEvent writes through innerHTML, and problem reports are free text */
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const speedLabel = () => String(state.speed) + '× speed';

/* paint the version badge immediately — it must show even if the JSON fails to load */
(function () {
  const label = APP_VERSION.number + ' · ' + APP_VERSION.date;
  const badge = document.getElementById('version-badge');
  if (badge) badge.textContent = label;
  // subtle marker inside the phone, on the two screens a session can start from
  Array.prototype.forEach.call(document.querySelectorAll('.version-mark'), (n) => {
    n.textContent = 'Tour-de-me ' + label;
  });
  document.title = 'Tour-de-me ' + APP_VERSION.number + ' · interactive prototype';
})();

/* ===================== feedback log ===================== */
function logEvent(tag, text) {
  const now = new Date();
  const item = el('div', 'log-item');
  item.appendChild(el('span', 'tag ' + tag, tag));
  const body = el('div', '', text);
  body.appendChild(el('span', 't', now.toLocaleTimeString()));
  item.appendChild(body);
  const log = $('#log');
  log.insertBefore(item, log.firstChild);   // newest first
  log.scrollTop = 0;
}

function renderProfile() {
  const p = state.prefs;
  const rows = [];
  rows.push(['Account', state.account === 'guest' ? 'Guest (not saved)' : state.account]);
  if (state.account !== 'guest') rows.push(['Saved trips', state.trips.length]);
  if (state.context.kind === 'activity') {
    const trip = tripById(state.context.tripId);
    const act = SIM.activities[state.context.activityId];
    if (trip) rows.push(['In trip', trip.name + ' · day ' + (state.context.dayIndex + 1)]);
    if (act) rows.push(['Activity', act.name]);
  }
  if (state.tripPrefs && state.tripPrefs.cityId) {
    rows.push(['Planning', state.tripPrefs.cityLabel + ' · ' + state.tripPrefs.days + ' days']);
  }
  if (state.location) rows.push(['Location', state.location.label]);
  if (p.tourType) rows.push(['Tour type', titleCase(p.tourType)]);
  if (p.tourType) rows.push(['Time budget', minutesLabel(totalPrefMinutes())]);
  if (p.focus.length) rows.push(['Focus', p.focus.map(titleCase).join(', ')]);
  if (p.perStop) rows.push(['Per stop', p.perStop + ' min']);
  if (p.persona) rows.push(['Persona', PERSONAS.find((x) => x.key === p.persona).label]);
  if (p.format) rows.push(['Format', titleCase(p.format)]);
  if (p.comments) rows.push(['Comments', p.comments]);
  if (state.route.length) rows.push(['Stops planned', state.route.length]);
  if (state.visited.length) rows.push(['Stops completed', state.visited.length]);
  if (state.skipped.length) rows.push(['Stops skipped', state.skipped.join(', ')]);
  if (state.removedStops.length) rows.push(['Stops removed', state.removedStops.join(', ')]);
  if (state.addedStops.length) rows.push(['Stops added', state.addedStops.join(', ')]);
  if (state.narrationEdits) rows.push(['Narration edits', state.narrationEdits]);
  if (state.rating) rows.push(['Rating', state.rating + ' / 5']);
  if (state.ai.calls) {
    rows.push(['AI calls', state.ai.calls + (state.ai.maxCalls ? ' of ' + state.ai.maxCalls : '')]);
    rows.push(['AI spend (est.)', '$' + state.ai.costUsd.toFixed(5)]);
  }

  const box = $('#profile');
  box.innerHTML = '';
  if (rows.length <= 1 && state.account === 'guest' && !state.location) {
    box.appendChild(el('p', 'side-p', 'Nothing captured yet.'));
    return;
  }
  rows.forEach(([k, v]) => {
    const row = el('div', 'row');
    row.appendChild(el('span', 'k', k));
    // textContent, not el()'s innerHTML: these values include the free-text
    // "Anything else?" note and the location the visitor typed
    const val = el('span', 'v');
    val.textContent = String(v);
    row.appendChild(val);
    box.appendChild(row);
  });
}

/* ===================== screen router ===================== */
function show(id) {
  $$('.screen').forEach((s) => s.classList.remove('active'));
  const target = $('#s-' + id);
  if (target) target.classList.add('active');
  $('#viewport').scrollTop = 0;
  closeSheet();
}

/* ===================== map rendering ===================== */
const MAP_W = 360, MAP_H = 190, PAD_X = 26, PAD_Y = 24;
const mx = (x) => PAD_X + (x / 100) * (MAP_W - PAD_X * 2);
const my = (y) => PAD_Y + (y / 100) * (MAP_H - PAD_Y * 2);

function gridMarkup() {
  let g = '';
  for (let x = 0; x <= MAP_W; x += 45) {
    g += `<line x1="${x}" y1="0" x2="${x}" y2="${MAP_H}" stroke="#fff" stroke-width="7" opacity=".75"/>`;
  }
  for (let y = 0; y <= MAP_H; y += 42) {
    g += `<line x1="0" y1="${y}" x2="${MAP_W}" y2="${y}" stroke="#fff" stroke-width="7" opacity=".75"/>`;
  }
  return g;
}

/* a five-pointed star, for the "you are here" marker */
function starPolygon(cx, cy, outer, inner) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    pts.push((cx + r * Math.cos(a)).toFixed(2) + ',' + (cy + r * Math.sin(a)).toFixed(2));
  }
  return pts.join(' ');
}

/* =====================================================================
   The route map.

   `stops` are numbered 1..N. `opts.origin` is where the visitor is
   standing, drawn as a starred circle rather than a number, with the
   dashed route running from it to stop 1 — so the walk to the start is
   visible rather than implied.

   Returns the points of the whole path INCLUDING the origin at index 0
   when one is given, so callers can animate along any leg of it.
   ===================================================================== */
function renderMap(container, stops, opts) {
  opts = opts || {};
  const stopPts = stops.map((s) => [mx(s.coords.x), my(s.coords.y)]);
  const originPt = opts.origin ? [mx(opts.origin.x), my(opts.origin.y)] : null;
  const pathPts = originPt ? [originPt].concat(stopPts) : stopPts;

  let svg = `<svg viewBox="0 0 ${MAP_W} ${MAP_H}" xmlns="http://www.w3.org/2000/svg">`;
  svg += gridMarkup();

  if (pathPts.length > 1) {
    const d = pathPts.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join(' ');
    svg += `<path d="${d}" fill="none" stroke="#DF6630" stroke-width="3.2"
             stroke-linecap="round" stroke-dasharray="1 9" opacity="${opts.dimRoute ? 0.35 : 1}"/>`;
  }

  if (opts.activeLeg) {
    const a = pathPts[opts.activeLeg[0]], b = pathPts[opts.activeLeg[1]];
    if (a && b) {
      svg += `<path id="active-leg" d="M${a[0]} ${a[1]} L${b[0]} ${b[1]}" fill="none"
               stroke="#DF6630" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="1 9"/>`;
    }
  }

  // drawn before the stops, so a stop sitting almost on top of it still reads
  if (originPt) {
    const [ox, oy] = originPt;
    svg += `<circle cx="${ox}" cy="${oy}" r="19" fill="#DF6630" opacity=".16"/>`;
    svg += `<circle cx="${ox}" cy="${oy}" r="11.5" fill="#DF6630" stroke="#fff" stroke-width="2.4"/>`;
    svg += `<polygon points="${starPolygon(ox, oy, 7, 3)}" fill="#fff"/>`;
  }

  const from = opts.numberFrom || 1;
  stopPts.forEach((p, i) => {
    const done = opts.doneUpTo !== undefined && i < opts.doneUpTo;
    const fill = done ? '#9FB9C6' : '#436A7D';
    svg += `<circle cx="${p[0]}" cy="${p[1]}" r="11" fill="${fill}" stroke="#fff" stroke-width="2"/>`;
    svg += `<text x="${p[0]}" y="${p[1] + 4}" text-anchor="middle" font-size="11"
             font-family="Poppins,sans-serif" font-weight="600" fill="#fff">${from + i}</text>`;
  });

  if (opts.walker) {
    const start = pathPts[opts.activeLeg ? opts.activeLeg[0] : 0];
    svg += `<circle id="walker" cx="${start[0]}" cy="${start[1]}"
             r="7" fill="#DF6630" stroke="#fff" stroke-width="3"/>`;
  }

  svg += '</svg>';
  container.innerHTML = svg;
  return pathPts;
}

function originMapPoint() {
  if (state.originCoords) return state.originCoords;
  return (state.location && state.location.coords) || null;
}

/* =====================================================================
   Drawing the route to true geography.

   Every stop now has a real latitude and longitude — the curated Chicago
   ones were geocoded in v8, the live ones come with their own. So the map
   can show real relative positions and distances instead of the hand-drawn
   layout the Chicago stops used to carry.

   The one case where it must NOT apply: a tour inside a single building.
   The four Art Institute stops are rooms at the same address, so a
   geographic map would stack them on one dot. Under about 80 m of spread
   the hand-drawn layout genuinely reads better, and is kept.

   Mutating stop.coords in place would corrupt simulated_responses.json in
   memory, since stopById() shares the coords object — so a NEW object is
   always assigned.
   ===================================================================== */
function geoOriginPoint() {
  if (state.origin && isFinite(state.origin.lat)) {
    return { lat: state.origin.lat, lon: state.origin.lon };
  }
  const d = SIM.location && SIM.location.detected;
  return (d && isFinite(d.lat)) ? { lat: d.lat, lon: d.lon } : null;
}

function projectRouteToMap() {
  const stops = state.route;
  if (!stops.length) return;

  const pts = stops.map(stopPoint);
  if (pts.some((p) => !p)) return;            // a stop we cannot place: leave the drawing alone

  const originGeo = geoOriginPoint();
  const latScale = Math.cos((pts[0].lat * Math.PI) / 180) || 1;

  /* The "is this all one building?" test looks at the STOPS ONLY. Including
     the origin here was a bug: the Art Institute rooms are at one address,
     but the start point is 400 m away, so the combined span cleared the
     threshold and all four rooms projected onto a single dot. */
  const stopLat = Math.max.apply(null, pts.map((p) => p.lat)) -
                  Math.min.apply(null, pts.map((p) => p.lat));
  const stopLon = (Math.max.apply(null, pts.map((p) => p.lon)) -
                   Math.min.apply(null, pts.map((p) => p.lon))) * latScale;
  if (Math.max(stopLat, stopLon) * 111320 < 80) return;

  // the drawing is framed around everything that will appear on it
  const all = originGeo ? [originGeo].concat(pts) : pts;
  const lats = all.map((p) => p.lat), lons = all.map((p) => p.lon);
  const minLat = Math.min.apply(null, lats), maxLat = Math.max.apply(null, lats);
  const minLon = Math.min.apply(null, lons), maxLon = Math.max.apply(null, lons);
  const spanLat = maxLat - minLat;
  const spanLon = (maxLon - minLon) * latScale;

  const span = Math.max(spanLat, spanLon, 0.0008);
  const midLat = (minLat + maxLat) / 2, midLon = (minLon + maxLon) / 2;
  const put = (p) => ({
    x: Math.round(50 + (((p.lon - midLon) * latScale) / span) * 68),
    y: Math.round(50 - ((p.lat - midLat) / span) * 68)     // north is up
  });

  stops.forEach((s, i) => { s.coords = put(pts[i]); });
  state.originCoords = originGeo ? put(originGeo) : null;
}

function renderSinglePin(container, coords, label) {
  let svg = `<svg viewBox="0 0 ${MAP_W} ${MAP_H}" xmlns="http://www.w3.org/2000/svg">`;
  svg += gridMarkup();
  /* the same starred circle the route map uses, so "you are here" looks
     the same wherever it appears */
  const x = mx(coords.x), y = my(coords.y);
  svg += `<circle cx="${x}" cy="${y}" r="26" fill="#DF6630" opacity=".16"/>`;
  svg += `<circle cx="${x}" cy="${y}" r="14" fill="#DF6630" stroke="#fff" stroke-width="2.6"/>`;
  svg += `<polygon points="${starPolygon(x, y, 8.5, 3.6)}" fill="#fff"/>`;
  svg += `<text x="${x}" y="${y + 34}" text-anchor="middle" font-size="11" font-family="Poppins,sans-serif"
           font-weight="600" fill="#436A7D">${label}</text>`;
  svg += '</svg>';
  container.innerHTML = svg;
}

/* ===================== preferences wizard ===================== */
const FOCUS_OPTIONS = ['history', 'architecture', 'culture', 'fun facts', 'food scene', 'sports', 'community', 'nature'];

const PERSONAS = [
  { key: 'must-sees', label: 'I want to see the must-sees and understand why they matter.' },
  { key: 'three-properly', label: "I'd rather see three things properly than ten things quickly." },
  { key: 'every-detail', label: 'I want to see every single detail of this place and become an expert.' },
  { key: 'like-a-local', label: 'I want to live the city like someone who lives here.' },
  { key: 'take-it-easy', label: 'I like to take it easy, with breaks and walking less.' }
];

/* ---------- choices ---------- */
const TOUR_TYPE_CHOICES = [
  { key: 'neighborhood', label: 'Neighborhood walk', sub: 'A walking loop through streets and landmarks' },
  { key: 'museum', label: 'Museum', sub: 'Rooms and works inside one building' },
  { key: 'street', label: 'Street', sub: 'One street, end to end' }
];

const TIME_CHOICES = [
  { key: 30, label: '30 min' },
  { key: 60, label: '1 h' },
  { key: 120, label: '2 h' },
  { key: 180, label: '3 h' },
  { key: 240, label: '4 h' }
];

const PER_STOP_CHOICES = [
  { key: 2, label: '2 min' },
  { key: 5, label: '5 min' },
  { key: 10, label: '10 min' }
];

const FORMAT_CHOICES = [
  { key: 'audio', label: 'Audio' },
  { key: 'text', label: 'Text' }
];

const DAY_CHOICES = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ key: n, label: String(n) }));
const HOURS_PER_DAY_CHOICES = [2, 3, 4, 5, 6].map((n) => ({ key: n, label: n + ' h' }));

/* Defaults, so every section can be skipped and the sticky button always works.
   A logged-in user's reloaded preferences are left alone. */
const PREF_DEFAULTS = {
  tourType: 'neighborhood',
  minutes: 120,
  focus: ['history', 'architecture'],
  perStop: 5,
  persona: 'must-sees',
  format: 'audio'
};

function totalPrefMinutes() { return state.prefs.hours * 60 + state.prefs.minutes; }

function setPrefMinutes(mins) {
  state.prefs.hours = Math.floor(mins / 60);
  state.prefs.minutes = mins % 60;
}

function minutesLabel(mins) {
  const h = Math.floor(mins / 60), m = mins % 60;
  if (h && m) return h + ' h ' + m + ' min';
  if (h) return h + ' h';
  return m + ' min';
}

function applyPrefDefaults() {
  const p = state.prefs;
  if (!p.tourType) p.tourType = PREF_DEFAULTS.tourType;
  if (!p.focus || !p.focus.length) p.focus = PREF_DEFAULTS.focus.slice();
  if (!p.perStop) p.perStop = PREF_DEFAULTS.perStop;
  if (!p.persona) p.persona = PREF_DEFAULTS.persona;
  if (!p.format) p.format = PREF_DEFAULTS.format;
  if (!totalPrefMinutes()) setPrefMinutes(PREF_DEFAULTS.minutes);
}

/* ===================== reusable quick-tap controls ===================== */

/* cards — for choices that need a line of explanation */
function optionList(items, getter, setter, onChange) {
  const wrap = el('div');
  items.forEach((it) => {
    const b = el('button', 'opt' + (getter() === it.key ? ' on' : ''));
    b.type = 'button';
    b.appendChild(el('span', 'opt-dot'));
    const text = el('div');
    text.appendChild(el('div', 'opt-label', it.label));
    if (it.sub) text.appendChild(el('div', 'opt-sub', it.sub));
    b.appendChild(text);
    b.addEventListener('click', () => {
      setter(it.key);
      wrap.querySelectorAll('.opt').forEach((o) => o.classList.remove('on'));
      b.classList.add('on');
      if (onChange) onChange();
    });
    wrap.appendChild(b);
  });
  return wrap;
}

/* chips — multi-select */
const OTHER_MAX = 100;

/* The interest chips. `other` adds an "Other" chip that reveals a short
   text box — passed in only by the tour questionnaire, so the trip planner
   keeps exactly the chips it had. */
function focusChips(getList, onChange, other) {
  const wrap = el('div', '');
  const row = el('div', 'chip-row');
  const options = other ? FOCUS_OPTIONS.concat('other') : FOCUS_OPTIONS;

  const box = el('div', 'other-box');
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = OTHER_MAX;
  input.placeholder = 'e.g. street food, film locations, Art Deco…';
  input.autocomplete = 'off';
  const counter = el('span', 'caption other-count', '');

  const paintCount = () => {
    counter.textContent = input.value.length + ' / ' + OTHER_MAX;
  };
  const showBox = () => {
    const on = getList().indexOf('other') >= 0;
    box.hidden = !on;
    if (on) { input.value = other.get() || ''; paintCount(); }
  };

  input.addEventListener('input', () => {
    other.set(input.value.slice(0, OTHER_MAX));
    paintCount();
  });
  input.addEventListener('change', () => { if (onChange) onChange(); });

  options.forEach((f) => {
    const b = el('button', 'chip' + (getList().indexOf(f) >= 0 ? ' on' : ''), titleCase(f));
    b.type = 'button';
    b.addEventListener('click', () => {
      const l = getList();
      const i = l.indexOf(f);
      if (i >= 0) l.splice(i, 1); else l.push(f);
      b.classList.toggle('on');
      if (f === 'other') {
        // unticking Other throws the text away rather than hiding it
        if (l.indexOf('other') < 0 && other) other.set('');
        showBox();
        if (!box.hidden) input.focus();
      }
      if (onChange) onChange();
    });
    row.appendChild(b);
  });

  wrap.appendChild(row);
  if (other) {
    const label = el('span', 'caption', 'What else are you interested in?');
    box.appendChild(label);
    box.appendChild(input);
    box.appendChild(counter);
    wrap.appendChild(box);
    showBox();
  }
  return wrap;
}

/* segmented control — a small set of mutually exclusive options */
function segmented(items, getter, setter, onChange) {
  const wrap = el('div', 'segmented');
  items.forEach((it) => {
    const b = el('button', getter() === it.key ? 'on' : '', it.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      setter(it.key);
      wrap.querySelectorAll('button').forEach((o) => o.classList.remove('on'));
      b.classList.add('on');
      if (onChange) onChange();
    });
    wrap.appendChild(b);
  });
  return wrap;
}

/* a row of tap targets — time budgets, day counts */
/* `groups` optionally breaks the buttons into fixed rows, e.g. [2, 3] for
   two on the first line and three on the second. Without it they all go on
   one line and wrap — which left the fifth time button alone on its own row,
   stretched across the whole screen. */
function tapRow(items, getter, setter, onChange, groups) {
  const wrap = el('div', 'tap-rows');
  const rows = [];
  if (groups && groups.length) {
    let at = 0;
    groups.forEach((n) => { if (at < items.length) rows.push(items.slice(at, at + n)); at += n; });
    if (at < items.length) rows.push(items.slice(at));   // anything left over
  } else {
    rows.push(items);
  }

  rows.forEach((group) => {
    const row = el('div', 'tap-row');
    group.forEach((it) => {
      const b = el('button', getter() === it.key ? 'on' : '', it.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        setter(it.key);
        // clear across every row, not just this one
        wrap.querySelectorAll('button').forEach((o) => o.classList.remove('on'));
        b.classList.add('on');
        if (onChange) onChange();
      });
      row.appendChild(b);
    });
    wrap.appendChild(row);
  });
  return wrap;
}

/* the one place typing is possible, and it is optional */
function noteBox(placeholder, getValue, setValue, onCommit) {
  const f = el('label', 'field');
  const t = document.createElement('textarea');
  t.rows = 3;
  t.placeholder = placeholder;
  t.value = getValue();
  t.addEventListener('input', () => setValue(t.value));
  t.addEventListener('change', () => { if (onCommit) onCommit(); });
  f.appendChild(t);
  return f;
}

/* section wrapper: header, current value, help text, control */
function prefSection(title, valueText, help, control) {
  const s = el('section', 'pref-section');
  const h = el('h3', 'pref-title');
  h.appendChild(el('span', '', title));
  h.appendChild(el('span', 'pref-value', valueText || ''));
  s.appendChild(h);
  if (help) s.appendChild(el('p', 'pref-help', help));
  s.appendChild(control);
  return s;
}

function renderSections(containerSel, sections) {
  const box = $(containerSel);
  box.innerHTML = '';
  sections.forEach((s, i) => {
    box.appendChild(prefSection(s.title, s.value(), s.help, s.render()));
    if (i < sections.length - 1) box.appendChild(el('div', 'pref-divider'));
  });
}

function updateSectionValues(containerSel, sections) {
  const vals = $(containerSel).querySelectorAll('.pref-value');
  sections.forEach((s, i) => { if (vals[i]) vals[i].textContent = s.value(); });
}

/* =====================================================================
   Step 3 — tour preferences, all on one scrollable screen.
   Same questions and options as before; only the layout changed.
   ===================================================================== */
const PREF_SECTIONS = [
  {
    id: 'tourType',
    title: 'What do you want to do?',
    help: 'Pick one — it decides the shape of the route.',
    value: () => {
      const c = TOUR_TYPE_CHOICES.filter((x) => x.key === state.prefs.tourType)[0];
      return c ? c.label : '';
    },
    render: () => optionList(TOUR_TYPE_CHOICES,
      () => state.prefs.tourType,
      (k) => { state.prefs.tourType = k; },
      () => prefChanged(0))
  },
  {
    id: 'focus',
    title: 'Your interests',
    help: 'Tap as many as you like. We weight the stories toward these.',
    value: () => state.prefs.focus.length + ' selected',
    render: () => focusChips(() => state.prefs.focus, () => prefChanged(1), {
      get: () => state.prefs.focusOther,
      set: (v) => { state.prefs.focusOther = v; }
    })
  },
  {
    id: 'time',
    title: 'How much time do you have?',
    help: 'A hard limit, not a suggestion — we trim the route to fit.',
    value: () => minutesLabel(totalPrefMinutes()),
    // two rows: 30 min / 1 h, then 2 h / 3 h / 4 h
    render: () => tapRow(TIME_CHOICES,
      () => totalPrefMinutes(),
      (k) => setPrefMinutes(k),
      () => prefChanged(2),
      [2, 3])
  },
  {
    id: 'perStop',
    title: 'How detailed should explanations be?',
    help: 'How long a story runs at each stop. You can stretch or trim any single one later.',
    value: () => state.prefs.perStop + ' min a stop',
    render: () => segmented(PER_STOP_CHOICES,
      () => state.prefs.perStop,
      (k) => { state.prefs.perStop = k; },
      () => prefChanged(3))
  },
  {
    id: 'persona',
    title: 'Your storytelling style',
    help: 'This sets the pace and the depth.',
    value: () => '',
    render: () => optionList(PERSONAS.map((p) => ({ key: p.key, label: p.label })),
      () => state.prefs.persona,
      (k) => { state.prefs.persona = k; },
      () => prefChanged(4))
  },
  {
    id: 'format',
    title: 'Listen or read?',
    help: 'You can switch at any stop.',
    value: () => titleCase(state.prefs.format),
    render: () => segmented(FORMAT_CHOICES,
      () => state.prefs.format,
      (k) => { state.prefs.format = k; },
      () => prefChanged(5))
  },
  {
    id: 'comments',
    title: 'Anything else?',
    help: 'Optional. Everything above is tap-only; this is the one box you can type in.',
    value: () => state.prefs.comments ? 'added' : 'optional',
    render: () => noteBox('e.g. travelling with a stroller, avoid stairs…',
      () => state.prefs.comments,
      (v) => { state.prefs.comments = v; },
      () => prefChanged(6))
  }
];

function prefChanged(index) {
  const s = PREF_SECTIONS[index];
  updateSectionValues('#prefs-sections', PREF_SECTIONS);
  logEvent('pref', '<b>' + s.title + '</b> ' + prefSummary(s));
  renderProfile();
}

function prefSummary(s) {
  if (s.id === 'focus') {
    const list = state.prefs.focus.map(titleCase).join(', ') || '(none)';
    return state.prefs.focusOther
      ? list + ' - ' + escapeHtml(state.prefs.focusOther) : list;
  }
  if (s.id === 'persona') return PERSONAS.filter((p) => p.key === state.prefs.persona)[0].label;
  if (s.id === 'comments') return escapeHtml(state.prefs.comments) || '(cleared)';
  return s.value();
}

function renderPrefsScreen() {
  applyPrefDefaults();
  renderSections('#prefs-sections', PREF_SECTIONS);
  renderProfile();
}

/* ===================== the stop catalogue ===================== */
/* Stops are defined once under "stops" in the JSON. Single tours (routePlans)
   and trip activities both reference them by id. */
function stopById(id) {
  const s = SIM.stops[id];
  if (!s) return null;
  return Object.assign({ id: id }, s);
}
function resolveStops(ids) {
  return (ids || []).map(stopById).filter(Boolean);
}

/* ===================== route building (simulated planner) ===================== */
function buildRoute() {
  const p = state.prefs;
  const plan = SIM.routePlans[p.tourType] || SIM.routePlans.neighborhood;
  const budget = p.hours * 60 + p.minutes;

  /* v12 — questions belong to the tour they were asked on. Curated stop
     ids are stable, so without this a second Chicago tour in the same
     session would open with the first tour's thread still in the box. */
  state.qa = {};
  state.askBusy = false;

  const planStops = resolveStops(plan.stopIds);

  // persona rules — simple, readable, and all in one place
  let perStop = p.perStop;
  let walkFactor = 1;
  let hardCap = planStops.length;
  if (p.persona === 'every-detail') perStop = Math.round(perStop * 1.5);
  if (p.persona === 'three-properly') hardCap = 3;
  if (p.persona === 'take-it-easy') { walkFactor = 1.3; perStop = Math.round(perStop * 1.1); }

  const chosen = [];
  let used = 0;
  for (const stop of planStops) {
    if (chosen.length >= hardCap) break;
    const cost = Math.round(stop.walkMinutes * walkFactor) + perStop;
    if (used + cost > budget && chosen.length >= 2) break;
    chosen.push(Object.assign({}, stop, {
      walkMinutes: Math.round(stop.walkMinutes * walkFactor),
      storyMinutes: perStop
    }));
    used += cost;
  }

  state.route = chosen;
  state.planMeta = {
    title: plan.title,
    summary: plan.summary,
    mapLabel: plan.mapLabel,
    totalMinutes: used,
    budget: budget,
    trimmed: planStops.length - chosen.length
  };
}

/* A trip activity is already sized to the day, so every stop in it is used. */
function buildActivityRoute(activity, prefs) {
  let perStop = prefs.perStop;
  let walkFactor = 1;
  if (prefs.persona === 'every-detail') perStop = Math.round(perStop * 1.5);
  if (prefs.persona === 'take-it-easy') { walkFactor = 1.3; perStop = Math.round(perStop * 1.1); }

  state.route = resolveStops(activity.stopIds).map((s) => Object.assign({}, s, {
    walkMinutes: Math.max(1, Math.round(s.walkMinutes * walkFactor)),
    storyMinutes: perStop
  }));
  state.planMeta = {
    title: activity.name,
    summary: activity.blurb,
    mapLabel: activity.mapLabel,
    totalMinutes: routeTotals().total,
    budget: prefs.hoursPerDay ? prefs.hoursPerDay * 60 : 0,
    trimmed: 0
  };
}

/* How long an activity takes under a given set of preferences — used by the trip planner. */
function activityMinutes(activity, prefs) {
  const stops = resolveStops(activity.stopIds);
  const walk = stops.reduce((a, s) => a + s.walkMinutes, 0);
  return walk + stops.length * (prefs.perStop || 5);
}

function routeTotals() {
  const walk = state.route.reduce((a, s) => a + s.walkMinutes, 0);
  const story = state.route.reduce((a, s) => a + (s.storyMinutes || state.prefs.perStop), 0);
  return { walk, story, total: walk + story };
}

/* ===================== narration (simulated AI output) ===================== */
function getNarration(stop, variantKey) {
  // v8 — a stop found live has no hand-written narration. The AI writes it
  // from the Wikipedia material the server kept. This is only what shows
  // if the AI is unavailable, so it stays short and honest rather than
  // pretending to be a story.
  const live = state.liveStops[stop.id];
  if (live) {
    return {
      arrival: "You've arrived at " + stop.name + '.',
      duration: (stop.storyMinutes || 5) + ':00',
      text: live.shortDescription +
        '\n\nThe full story for this stop is written when you arrive, from the source below. ' +
        'Right now the AI is not available, so this is all we can tell you without inventing anything.',
      sources: live.sources || [],
      note: 'Found automatically. No hand-checked material exists for this stop.'
    };
  }

  const n = SIM.narrations[stop.id];
  if (!n) {
    return {
      arrival: "You've arrived at " + stop.name + '.',
      duration: '5:00',
      text: 'No narration is written for this stop yet. Add one under "narrations" in simulated_responses.json.',
      sources: [],
      fellBack: false,
      note: 'This stop has no entry in simulated_responses.json.'
    };
  }
  let key = variantKey;
  let note = null;
  if (!n.variants[key]) {
    note = isAngle(key)
      /* The Focus-on angles are written by the AI from the verified material.
         There is no hand-written version to show, and writing one would be
         pretending the angle was applied. Say so instead. */
      ? 'The AI is not available, so this is the standard story — it has not been retold ' +
        'with a focus on ' + variantLabel(key).replace('Focus on ', '') + '.'
      : 'No “' + key + '” version is written for this stop — showing the standard one. Add it under "narrations.' +
        stop.id + '.variants" in simulated_responses.json.';
    key = 'base';
  }
  const v = n.variants[key];

  // personalisation: append the focus note that matches the user's interests
  const notes = n.focusNotes || {};
  const matched = state.prefs.focus.filter((f) => notes[f]).slice(0, 2).map((f) => notes[f]);
  const text = v.text + (matched.length ? '\n\n' + matched.join('\n\n') : '');

  return {
    arrival: n.arrival,
    duration: v.duration,
    text: text,
    sources: n.sources || [],
    note: note
  };
}

/* ===================== player ===================== */
/* =====================================================================
   REAL AI (v4)
   The browser never holds the API key and never calls Anthropic directly.
   It asks our own little server (server.js), which does the talking.
   Everything here degrades to the simulated text if anything goes wrong.
   ===================================================================== */

function aiAvailable() {
  if (window.__SIM_INLINE__) return false;        // the shareable single file is always simulated
  return state.ai.mode === 'live' && state.ai.hasKey;
}

/* Finding real stops and writing stories about them are SEPARATE abilities,
   and conflating them was a bug. Discovery talks to Wikipedia and Nominatim,
   which are free and anonymous — no API key, no account, no billing. Only
   the narration needs a Claude key.

   Gating discovery behind aiAvailable() meant a teammate who had not set up
   billing yet was locked to Chicago for no reason. They should still get
   real stops where they are standing, with the canned narration. */
function discoveryAvailable() {
  if (window.__SIM_INLINE__) return false;        // no server behind the single file
  return state.ai.discovery === 'live';
}

/* Ask the server what mode it is in. Called once at startup. */
function loadAiStatus() {
  return fetch('/api/status')
    .then((r) => (r.ok ? r.json() : null))
    .then((s) => {
      if (!s) return;
      state.ai.mode = s.mode;
      state.ai.model = s.model;
      state.ai.hasKey = !!s.hasKey;
      state.ai.maxCalls = s.maxCalls;
      state.ai.discovery = s.discovery || 'off';
      if (s.maxAddDistanceM) state.ai.maxAddDistanceM = s.maxAddDistanceM;
      if (s.maxStartDistanceM) state.ai.maxStartDistanceM = s.maxStartDistanceM;   // v13
      if (s.warnFirstStopM) state.ai.warnFirstStopM = s.warnFirstStopM;            // v13
      paintAiBadge();
      if (state.ai.discovery === 'live') {
        logEvent('nav', '<b>Live stop discovery is on</b> — tours can be built anywhere. ' +
          'This uses Wikipedia and OpenStreetMap, and needs no API key.');
      }
      if (s.mode === 'live' && !s.hasKey) {
        logEvent('nav', '<b>Live mode is on but no API key was found</b> — using simulated text. ' +
          'Copy <code>.env.example</code> to <code>.env</code> and add your key.');
      } else if (s.mode === 'live') {
        logEvent('nav', '<b>Live AI connected</b> — ' + s.model + ' via ' + s.provider);
      } else {
        logEvent('nav', '<b>Simulated mode</b> — no AI calls will be made (set "mode" in config.json)');
      }
    })
    .catch(() => { /* no server: the single-file build. Stay simulated. */ });
}

function paintAiBadge() {
  const live = aiAvailable();
  const txt = live ? 'LIVE AI · ' + (state.ai.model || '') : 'SIMULATED';
  Array.prototype.forEach.call(document.querySelectorAll('.ai-badge'), (n) => {
    n.textContent = txt;
    n.classList.toggle('live', live);
  });
}

/* Send a UI event to the server so it lands in the same log file. */
function logToServer(payload) {
  if (window.__SIM_INLINE__) return;
  try {
    fetch('/api/log', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => {});
  } catch (e) { /* never let logging break the app */ }
}

const wordCount = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

/* =====================================================================
   What each button asks for, as a number.

   Before v11 the instructions were sentences with no measurement in them
   ("shorter — trim it down"), and Longer and Deeper said almost the same
   thing. So Shorter stayed long and Deeper came back barely changed.

   Each target is worked out from the text CURRENTLY on screen, so a second
   press halves what the first press produced rather than the original.
   ===================================================================== */
const MIN_WORDS = 40;

/* v11 — the "Focus on…" row. These run through exactly the same revision
   machinery as Shorter/Longer/Simpler/Deeper: they are just another
   instruction to the model, sent with the text currently on screen. They
   ask for a change of ANGLE at the same length, which is why
   targetWordsFor and withinTarget leave them on the default branch.

   The row offers exactly the interests from the questionnaire, minus Other
   (which is free text, not an angle). It is BUILT from FOCUS_OPTIONS rather
   than written out in the HTML, so adding an interest adds the matching
   angle and the two lists can never drift apart. Each one needs a matching
   "angle-<key>" entry in config.json under feedbackLabels. */
const angleKey = (focus) => 'angle-' + String(focus).replace(/\s+/g, '-');

const VARIANT_LABELS = { shorter: 'Shorter', longer: 'Longer', simpler: 'Simpler', deeper: 'Deeper' };
FOCUS_OPTIONS.forEach((f) => { VARIANT_LABELS[angleKey(f)] = 'Focus on ' + f; });

const variantLabel = (v) => VARIANT_LABELS[v] || titleCase(v);
const isAngle = (v) => String(v || '').indexOf('angle-') === 0;

/* Called once at boot. The chips carry data-variant like every other
   revision button, so the existing click handler picks them up unchanged. */
function buildAngleRow() {
  const row = $('#focus-angles');
  if (!row) return;
  row.innerHTML = '';
  FOCUS_OPTIONS.forEach((f) => {
    const b = el('button', 'chip', titleCase(f));
    b.type = 'button';
    b.dataset.variant = angleKey(f);
    row.appendChild(b);
  });
}

function targetWordsFor(variant, current) {
  switch (variant) {
    case 'shorter': return Math.max(MIN_WORDS, Math.round(current / 2));
    case 'longer':  return Math.round(current * 1.5);
    case 'simpler': return current;                 // same length, plainer words
    case 'deeper':  return Math.round(current * 1.25);
    default:        return current;
  }
}

/* How far off target we will tolerate before asking again. Shorter is the
   one people notice, so it is held tightest. */
function withinTarget(variant, got, target) {
  /* The Focus-on angles are never retried for length. A short answer there
     usually means the material had nothing on that angle and the model said
     so — which is exactly what we asked for. Nagging it about the word count
     would be nagging it to fill the gap. */
  if (isAngle(variant)) return true;
  if (variant === 'shorter') return got <= target * 1.35;
  if (variant === 'longer')  return got >= target * 0.7;
  if (variant === 'deeper')  return got >= target * 0.6;
  return got >= target * 0.5 && got <= target * 1.8;   // simpler: roughly the same
}

/* The one place the app asks for a narration. */
function requestLiveNarration(stop, retryOf) {
  const prefs = state.prefs;
  const personaEntry = PERSONAS.filter((p) => p.key === prefs.persona)[0];
  const minutes = stop.storyMinutes || prefs.perStop || 5;
  const revising = state.variant && state.variant !== 'base';

  /* Revise what is on screen, not the first version ever generated. This
     is what makes the buttons stack: Shorter then Shorter again, or
     Shorter then Deeper, each building on the last. */
  const basis = revising ? (state.reviseFrom || state.liveBase[stop.id] || '') : '';
  const basisWords = wordCount(basis);
  const target = revising ? targetWordsFor(state.variant, basisWords) : 0;

  const body = {
    stopId: stop.id,
    stopName: stop.name,
    category: stop.category,
    minutes: minutes,
    feedback: revising ? state.variant : null,
    targetWords: revising ? target : null,
    previousWords: revising ? basisWords : null,
    retry: retryOf || null,      // { text, gotWords } from the attempt that missed
    previousText: basis,
    prefs: {
      focus: (prefs.focus || []).map(titleCase),
      personaLabel: personaEntry ? personaEntry.label : null,
      tourType: prefs.tourType,
      format: prefs.format,
      comments: prefs.comments || '',
      focusOther: prefs.focusOther || ''
    }
  };

  return fetch('/api/narrate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
    .then((r) => r.json())
    .then((res) => {
      if (res.mode !== 'live' || !res.text) {
        logEvent('nav', '<b>Fell back to the written story</b> — ' +
          escapeHtml(res.reason || 'the AI was not available'));
        return null;
      }

      state.ai.calls++;
      if (typeof res.costUsd === 'number') state.ai.costUsd += res.costUsd;
      if (!revising) state.liveBase[stop.id] = res.text;

      const got = wordCount(res.text);
      const u = res.usage || {};
      logEvent('ai',
        '<b>' + (revising ? 'Rewritten by AI' : 'Written by AI') + ':</b> ' + stop.name +
        (revising ? '<br>' + state.variant + ': ' + basisWords + ' → ' + got +
                    ' words (asked for about ' + target + ')' : '<br>' + got + ' words') +
        '<br>' + (res.model || '') + ' · ' +
        (u.input_tokens || 0) + ' in / ' + (u.output_tokens || 0) + ' out · ' +
        (typeof res.costUsd === 'number' ? '$' + res.costUsd.toFixed(5) : 'cost n/a') + ' · ' +
        Math.round((res.latencyMs || 0) / 100) / 10 + 's' +
        (res.selfReportedConfidence
          ? '<br>self-reported confidence ' + res.selfReportedConfidence + '/5 (not a probability)'
          : ''));

      logToServer({ action: 'narration_result', variant: state.variant,
                    stopId: stop.id, stopName: stop.name,
                    wordsBefore: basisWords, wordsAfter: got, targetWords: target,
                    onTarget: !revising || withinTarget(state.variant, got, target),
                    wasRetry: !!retryOf, requestId: res.requestId || null });
      renderProfile();

      /* Missed the target badly — ask once more before showing it. One
         retry only: a second miss is the model's honest best, and making
         the visitor wait twice over is worse than a story 20% too long. */
      if (revising && !retryOf && !withinTarget(state.variant, got, target)) {
        logEvent('nav', '<b>That revision missed the target</b> — ' + got +
          ' words against about ' + target + '. Asking once more.');
        return requestLiveNarration(stop, { text: res.text, gotWords: got });
      }

      return { text: res.text, durationSecs: estimateSecs(res.text), requestId: res.requestId || null };
    })
    .catch((err) => {
      logEvent('nav', '<b>Could not reach the local server</b> — using the written story. ' +
        escapeHtml(err.message));
      return null;
    });
}

function buildWave(container, bars) {
  container.innerHTML = '';
  for (let i = 0; i < bars; i++) {
    const b = document.createElement('i');
    const h = 12 + Math.abs(Math.sin(i * 1.7) * 26) + (i % 3) * 5;
    b.style.height = Math.round(h) + '%';
    container.appendChild(b);
  }
}

function paintWave(ratio) {
  const bars = $('#stop-wave').children;
  const cut = Math.floor(bars.length * ratio);
  for (let i = 0; i < bars.length; i++) {
    bars[i].classList.toggle('played', i < cut);
  }
}

/* ===================== speaking out loud =====================
   Real speech, using the voice already built into the browser.
   No API, no key, no cost, works offline. If the browser has no
   voices we fall back to the simulated progress bar below. */

const speech = {
  supported: typeof window !== 'undefined' && 'speechSynthesis' in window,
  voice: null, chunks: [], index: 0, charsDone: 0, totalChars: 1,
  active: false
};

function pickVoice() {
  if (!speech.supported) return;
  const vs = window.speechSynthesis.getVoices() || [];
  if (!vs.length) return;
  speech.voice =
    vs.filter((v) => /^en[-_]GB/i.test(v.lang))[0] ||
    vs.filter((v) => /^en[-_]US/i.test(v.lang))[0] ||
    vs.filter((v) => /^en/i.test(v.lang))[0] || vs[0];
}

/* Chrome cuts long utterances short, so speak it a sentence or two at a
   time. This also gives us something honest to drive the progress bar with. */
function chunkText(text, max) {
  const out = [];
  text.split(/\n\n+/).forEach((para) => {
    const sentences = para.match(/[^.!?]+[.!?]*\s*/g) || [para];
    let buf = '';
    sentences.forEach((s) => {
      if (buf && (buf + s).length > max) { out.push(buf.trim()); buf = s; }
      else { buf += s; }
    });
    if (buf.trim()) out.push(buf.trim());
  });
  return out.filter(Boolean);
}

function speechStart(text, fromChunk) {
  if (!speech.supported) return false;
  window.speechSynthesis.cancel();
  // v12 — the story takes the voice back from any answer still being read
  answerSpeech.speaking = false;
  answerSpeech.paused = false;
  answerSpeech.key = null;
  if (fromChunk === undefined) {
    speech.chunks = chunkText(text, 180);
    speech.totalChars = Math.max(1, speech.chunks.join(' ').length);
    speech.index = 0;
    speech.charsDone = 0;
  }
  if (!speech.chunks.length) return false;
  speech.active = true;
  speakNext();
  return true;
}

function speakNext() {
  if (!speech.active || speech.index >= speech.chunks.length) {
    speech.active = false;
    state.playing = false;
    $('#play-btn').textContent = '▶';
    state.elapsed = state.duration;
    paintPlayer();
    $('#stop-note').hidden = false;
    $('#stop-note').textContent = 'Story finished. Tap “I\'m good, next!” when you\'re ready to move on.';
    return;
  }
  const chunk = speech.chunks[speech.index];
  const u = new SpeechSynthesisUtterance(chunk);
  u.rate = Math.max(0.5, Math.min(2, state.speed));
  if (speech.voice) u.voice = speech.voice;
  u.onboundary = (e) => {
    paintProgress((speech.charsDone + (e.charIndex || 0)) / speech.totalChars);
  };
  u.onend = () => {
    speech.charsDone += chunk.length + 1;
    speech.index++;
    paintProgress(speech.charsDone / speech.totalChars);
    if (speech.active) speakNext();
  };
  u.onerror = () => { speech.active = false; stopTicker(); };
  window.speechSynthesis.speak(u);
}

function speechStop() {
  if (!speech.supported) return;
  try { window.speechSynthesis.cancel(); } catch (e) {}
  speech.active = false;
  /* v12 — speechSynthesis is one shared voice, so stopping the story also
     stops an answer that was being read. Clear the flags or speakAnswer's
     queue would carry on firing into a cancelled synth. */
  answerSpeech.speaking = false;
  answerSpeech.paused = false;
  answerSpeech.key = null;
}

/* =====================================================================
   v12 — speaking an ANSWER, kept well away from the story player.

   speechStart() cannot be used for this. It overwrites speech.chunks,
   .index, .charsDone and .totalChars, and speakNext()'s onboundary and
   onend callbacks drive paintProgress() and, when the queue empties,
   write #play-btn, #stop-wave and "Story finished…" into #stop-note.
   Pushing an answer through it would leave the story's progress bar and
   note describing a story that never actually finished.

   So an answer gets its own queue with its own local state and no player
   callbacks at all. The only thing shared is chunkText(), because Chrome
   truncates long utterances whatever is speaking them, and the voice.

   An answer is NOT read out on arrival. Each one carries its own play /
   pause button instead, because an answer arriving mid-walk and starting
   to talk by itself is startling, and the visitor may well have asked
   precisely so they could read it.
   ===================================================================== */
const answerSpeech = { speaking: false, paused: false, key: null };

/* Which answer a button belongs to. Index alone is not enough: the same
   index means a different question at the next stop. */
function answerKey(index) {
  const stop = state.route[state.stopIndex];
  return (stop ? stop.id : '?') + ':' + index;
}

function speakAnswer(text, key) {
  if (!speech.supported || !text) return false;

  /* One voice, shared with the story. Taking it means cancelling whatever
     had it — the story, or a previous answer still being read.

     The resume() is not redundant: in Chrome, cancel() while the synth is
     PAUSED leaves it paused, and the next utterance is queued and never
     spoken. Pausing one answer and then playing another is an obvious
     thing to do, so without this the second answer would sit silent. */
  try {
    window.speechSynthesis.cancel();
    window.speechSynthesis.resume();
  } catch (e) {}
  speech.active = false;
  answerSpeech.speaking = true;
  answerSpeech.paused = false;
  answerSpeech.key = key || null;

  const chunks = chunkText(text, 180);
  if (!chunks.length) { answerSpeech.speaking = false; return false; }

  const mine = answerSpeech.key;
  let i = 0;
  const next = () => {
    // a different answer took the voice while this one was mid-queue
    if (!answerSpeech.speaking || answerSpeech.key !== mine || i >= chunks.length) {
      if (answerSpeech.key === mine && i >= chunks.length) {
        answerSpeech.speaking = false;
        answerSpeech.paused = false;
        answerSpeech.key = null;
        paintAnswerAudio();
      }
      return;
    }
    const u = new SpeechSynthesisUtterance(chunks[i++]);
    u.rate = Math.max(0.5, Math.min(2, state.speed));
    if (speech.voice) u.voice = speech.voice;
    u.onend = next;
    u.onerror = () => {
      if (answerSpeech.key !== mine) return;
      answerSpeech.speaking = false;
      answerSpeech.paused = false;
      answerSpeech.key = null;
      paintAnswerAudio();
    };
    window.speechSynthesis.speak(u);
  };
  next();
  paintAnswerAudio();
  return true;
}

/* Safe to call from anywhere, including closeSheet(): it does nothing
   unless an answer actually holds the voice, so it can never snatch the
   synth away from the story player. */
function stopAnswerSpeech() {
  if (!answerSpeech.speaking && !answerSpeech.paused) return;
  answerSpeech.speaking = false;
  answerSpeech.paused = false;
  answerSpeech.key = null;
  if (speech.supported) { try { window.speechSynthesis.cancel(); } catch (e) {} }
  paintAnswerAudio();
}

/* The play / pause button on one answer. Pressing play on a second answer
   hands the voice over rather than talking over the first. */
function toggleAnswerAudio(index) {
  const turn = askThread()[index];
  if (!turn) return;
  const key = answerKey(index);

  if (answerSpeech.key === key && answerSpeech.speaking) {
    try { window.speechSynthesis.pause(); } catch (e) {}
    answerSpeech.paused = true;
    answerSpeech.speaking = false;
    paintAnswerAudio();
    logToServer({ action: 'answer_audio', control: 'pause', requestId: turn.requestId || null });
    return;
  }

  if (answerSpeech.key === key && answerSpeech.paused) {
    try { window.speechSynthesis.resume(); } catch (e) {}
    answerSpeech.paused = false;
    answerSpeech.speaking = true;
    paintAnswerAudio();
    logToServer({ action: 'answer_audio', control: 'resume', requestId: turn.requestId || null });
    return;
  }

  /* Starting this one. Any story playing loses the voice, and the story
     player's own glyph has to be put back honestly. */
  stopPlayback();
  state.playing = false;
  const pb = $('#play-btn');
  if (pb) pb.textContent = '▶';

  speakAnswer(turn.a, key);
  logToServer({ action: 'answer_audio', control: 'play', requestId: turn.requestId || null,
                words: turn.words || null });
}

/* renderAskThread rebuilds the thread from scratch, so the glyphs are
   painted from state rather than toggled in place. */
function paintAnswerAudio() {
  $$('#ask-thread .ask-play').forEach((b) => {
    const mine = answerKey(Number(b.dataset.askPlay));
    const live = answerSpeech.key === mine;
    b.textContent = (live && answerSpeech.speaking) ? '❚❚' : '▶';
    b.classList.toggle('on', live);
    b.setAttribute('aria-label', (live && answerSpeech.speaking)
      ? 'Pause this answer' : 'Listen to this answer');
  });
}

function paintProgress(ratio) {
  const r = Math.max(0, Math.min(1, ratio));
  state.elapsed = r * state.duration;
  paintPlayer();
}

/* ---------- the simulated progress bar (fallback only) ---------- */
function stopTicker() {
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
  state.playing = false;
  $('#play-btn').textContent = '▶';
}

function startTicker() {
  stopTicker();
  state.playing = true;
  $('#play-btn').textContent = '❚❚';
  state.timer = setInterval(() => {
    state.elapsed += 0.1 * DEMO_SPEED * state.speed;
    if (state.elapsed >= state.duration) {
      state.elapsed = state.duration;
      stopTicker();
      $('#stop-note').hidden = false;
      $('#stop-note').textContent = 'Story finished. Tap “I\'m good, next!” when you\'re ready to move on.';
    }
    paintPlayer();
  }, 100);
}

/* ---------- one switch for both ---------- */
function startPlayback() {
  stopTicker();
  // nothing written yet: the play button is disabled, but guard anyway so a
  // stray call can never run a progress bar over an empty story
  if (!state.narrationText) return;
  if (speech.supported && state.narrationText) {
    state.playing = true;
    $('#play-btn').textContent = '❚❚';
    if (!speechStart(state.narrationText)) startTicker();
  } else {
    startTicker();
  }
}

function stopPlayback() {
  speechStop();
  stopTicker();
}

function pausePlayback() {
  if (speech.supported && speech.active) {
    try { window.speechSynthesis.pause(); } catch (e) {}
    state.playing = false;
    $('#play-btn').textContent = '▶';
    return;
  }
  stopTicker();
}

function resumePlayback() {
  if (speech.supported && speech.active) {
    try { window.speechSynthesis.resume(); } catch (e) {}
    state.playing = true;
    $('#play-btn').textContent = '❚❚';
    return;
  }
  startPlayback();
}

function paintPlayer() {
  $('#time-now').textContent = mmss(state.elapsed);
  $('#time-left').textContent = '-' + mmss(Math.max(0, state.duration - state.elapsed));
  paintWave(state.duration ? state.elapsed / state.duration : 0);
}

/* ===================== stop screen ===================== */
function openStop() {
  const stop = state.route[state.stopIndex];
  stopPlayback();

  $('#stop-eyebrow').textContent = 'Stop ' + (state.stopIndex + 1) + ' of ' + state.route.length +
    ' · ' + stop.category;
  $('#stop-name').textContent = stop.name;
  renderStopHours(stop);
  paintTierBadge();
  $$('#s-stop .chip').forEach((c) => c.classList.toggle('on', c.dataset.variant === state.variant));
  applyMode();
  buildWave($('#stop-wave'), 46);
  $('#speed-label').textContent = speedLabel();
  $('#btn-next-stop').textContent = state.stopIndex === state.route.length - 1
    ? 'Finish tour' : "I'm good, next!";
  show('stop');

  const sim = getNarration(stop, state.variant);
  $('#stop-arrival').textContent = sim.arrival + ' Here\'s its story.';

  if (aiAvailable()) {
    showWritingState();
    requestLiveNarration(stop).then((live) => {
      if (state.route[state.stopIndex] !== stop) return;   // user moved on
      if (live) {
        state.narrationSource = 'live';
        state.narrationRequestId = live.requestId;
        renderNarration(live.text, live.durationSecs, null);
      } else {
        state.narrationSource = 'simulated';
        state.narrationRequestId = null;
        renderNarration(sim.text, parseDuration(sim.duration), sim.note);
      }
    });
  } else {
    state.narrationSource = 'simulated';
    state.narrationRequestId = null;
    renderNarration(sim.text, parseDuration(sim.duration), sim.note);
  }
}

/* Nothing is written yet, so there is nothing to read and nothing to play.
   The text pane says "Writing your story…"; the audio pane used to show a
   player frozen at 0:00 with a dead play button, because the message lived
   in the hidden text pane. Both panes now say the same thing. */
function showWritingState() {
  state.narrationText = '';
  state.duration = 0;
  state.elapsed = 0;

  const tx = $('#stop-text');
  tx.innerHTML = '';
  tx.appendChild(el('p', 'writing', 'Writing your story…'));

  $('#audio-writing').hidden = false;
  $('#stop-player').hidden = true;
  buildWave($('#writing-wave'), 46);

  $('#stop-note').hidden = true;
  $('#play-btn').disabled = true;
  paintPlayer();
}

/* The story has arrived: put the player back. */
function hideWritingState() {
  $('#audio-writing').hidden = true;
  $('#stop-player').hidden = false;
}

function renderNarration(text, durationSecs, note) {
  state.narrationText = text;
  // When a real voice reads it, the clock should match the voice, not the
  // length written in the JSON. Only fall back to the written one if the
  // browser has no speech at all.
  state.duration = speech.supported ? estimateSecs(text) : (durationSecs || estimateSecs(text));
  state.elapsed = 0;

  /* The story is plain text and may come straight from the model, so it must
     never be parsed as HTML. el() writes through innerHTML, so each paragraph
     is escaped first — otherwise a "<" in a story breaks the page, and text a
     visitor typed could run script. */
  const tx = $('#stop-text');
  tx.innerHTML = '';
  text.split(/\n\s*\n/).forEach((para) => {
    if (para.trim()) tx.appendChild(el('p', '', escapeHtml(para.trim())));
  });

  hideWritingState();
  $('#stop-note').hidden = !note;
  if (note) $('#stop-note').textContent = note;
  $('#play-btn').disabled = false;

  /* The player is ready and silent — the visitor presses play when they
     are ready to listen, rather than having a voice start talking while
     they are still crossing the road. */
  stopPlayback();
  state.playing = false;
  $('#play-btn').textContent = '▶';
  paintPlayer();
}

function estimateSecs(text) {
  const words = (text || '').trim().split(/\s+/).length;
  return Math.max(10, Math.round((words / 150) * 60 / Math.max(0.5, state.speed)));
}

function applyMode() {
  const audio = state.mode === 'audio';
  $('#mode-audio').hidden = !audio;
  $('#mode-text').hidden = audio;
  $('#btn-mode').textContent = audio ? 'I want a text' : 'Convert to audio';
  $('#stop-hero').style.display = audio ? 'flex' : 'none';
}

/* ===================== walking screen ===================== */
function openWalking() {
  const stop = state.route[state.stopIndex];

  $('#walk-eyebrow').textContent = 'Stop ' + (state.stopIndex + 1) + ' of ' + state.route.length;
  $('#walk-title').textContent = state.stopIndex === 0
    ? "Let's go to the 1st stop: " + stop.name
    : 'Next stop: ' + stop.name;
  $('#walk-next').textContent = stop.shortDescription;

  // status of where you are heading, while there is still time to skip it
  const walkHours = $('#walk-hours');
  const wst = stopStatus(stop.id);
  walkHours.innerHTML = '';
  walkHours.hidden = wst.state === 'always';   // nothing useful to say about a plaza
  if (!walkHours.hidden) {
    walkHours.appendChild(statusChip(stop.id));
    if (wst.state === 'closed') {
      logEvent('nav', '<b>Heading to a closed stop:</b> ' + stop.name + ' — ' + wst.label);
    }
  }

  $('#walk-dist').textContent = (stop.walkMinutes * 80) + ' m';
  $('#walk-hint').textContent = SIM.walking.noGpsHint;
  $('#walk-eta').textContent = stop.walkMinutes + ' min';
  $('[data-action="arrived"]').textContent = "I've arrived";

  /* The whole route is drawn, with the star where the visitor started, the
     stops still numbered 1..N and the ones already done greyed out — so the
     walk to stop 1 is a visible leg rather than something implied. The path
     array includes the star at index 0, so leg n runs pathPts[n] -> [n+1]. */
  const legFrom = state.stopIndex;
  const pts = renderMap($('#walk-map'), state.route, {
    dimRoute: true,
    origin: originMapPoint(),
    activeLeg: [legFrom, legFrom + 1],
    walker: true,
    doneUpTo: state.stopIndex
  });
  show('walking');

  // animate the walker along the active leg
  if (state.walkTimer) clearInterval(state.walkTimer);
  const a = pts[legFrom], b = pts[legFrom + 1];
  if (!a || !b) return;           // no leg to animate; the screen still reads fine
  const walker = $('#walker');
  const t0 = Date.now();
  state.walkTimer = setInterval(() => {
    const r = Math.min(1, (Date.now() - t0) / WALK_ANIM_MS);
    if (walker) {
      walker.setAttribute('cx', a[0] + (b[0] - a[0]) * r);
      walker.setAttribute('cy', a[1] + (b[1] - a[1]) * r);
    }
    $('#walk-eta').textContent = r >= 1 ? 'Arriving' : Math.ceil(stop.walkMinutes * (1 - r)) + ' min';
    $('#walk-dist').textContent = Math.round(stop.walkMinutes * 80 * (1 - r)) + ' m';
    if (r >= 1) {
      clearInterval(state.walkTimer);
      state.walkTimer = null;
      logEvent('nav', '<b>Arrival detected</b> at ' + stop.name + ' (simulated GPS)');
      arrive(true);
    }
  }, 60);
}

function arrive(fromGps) {
  if (state.walkTimer) { clearInterval(state.walkTimer); state.walkTimer = null; }
  if (!fromGps) logEvent('nav', '<b>Arrival confirmed by user</b> at ' + state.route[state.stopIndex].name);
  state.variant = 'base';
  state.reviseFrom = '';
  state.mode = state.prefs.format === 'text' ? 'text' : 'audio';
  state.speed = 1;
  openStop();
}

/* =====================================================================
   Opening hours and open/closed status.

   The data comes from placesFeed in simulated_responses.json and is
   SIMULATED — illustrative hours, not verified ones. Two deliberate
   decisions live here:

   1. The AI never sees any of this. Hours go stale, and a stale fact
      spoken aloud in a confident voice is exactly the failure this
      feature exists to prevent. Keeping the feed out of the narration
      material means the model cannot repeat an opening time at all.
   2. Status is judged against the real clock by default, like a real
      app. Setting placesFeed.demoTime (e.g. "sun 20:00") pins it, so
      open and closed can both be shown on demand in a class.
   ===================================================================== */
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES = {
  sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday',
  thu: 'Thursday', fri: 'Friday', sat: 'Saturday'
};

function placesFeed() { return (SIM && SIM.placesFeed) || {}; }

function placesNow() {
  const pinned = placesFeed().demoTime;
  if (pinned) {
    const m = String(pinned).trim().toLowerCase()
      .match(/^(sun|mon|tue|wed|thu|fri|sat)\s+(\d{1,2}):(\d{2})$/);
    if (m) return { day: m[1], mins: Number(m[2]) * 60 + Number(m[3]), pinned: true };
  }
  const d = new Date();
  return { day: DAY_KEYS[d.getDay()], mins: d.getHours() * 60 + d.getMinutes(), pinned: false };
}

const toMins = (hhmm) => {
  const p = String(hhmm).split(':');
  return Number(p[0]) * 60 + Number(p[1]);
};

/* the feed stores 24h; people read 12h */
function clockLabel(hhmm) {
  const t = toMins(hhmm), h = Math.floor(t / 60), m = t % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm');
}

/* -> { state: 'open'|'closed'|'always'|'unknown', label, note, url, nudge } */
function stopStatus(stopId) {
  const feed = placesFeed();

  /* v8 — stops found live have no opening hours. The map database that
     carries them (OpenStreetMap's Overpass service) is unreachable from
     this network, so rather than guess, live stops use the honest
     "not known" state that already exists. The official-site link still
     appears wherever Wikidata records one, which is the part you can
     actually act on. */
  const live = state.liveStops[stopId];
  if (live) {
    return {
      state: 'unknown',
      label: feed.unknownLabel || 'Hours not known',
      note: 'We only have opening hours for stops we curated by hand',
      url: live.officialUrl || null,
      nudge: feed.unknownNudge || feed.nudge || null
    };
  }

  const rec = (feed.hours || {})[stopId];

  if (!rec || rec.type === 'unknown') {
    return {
      state: 'unknown',
      label: feed.unknownLabel || 'Hours not known',
      note: rec ? (rec.note || null) : null,
      url: rec ? (rec.officialUrl || null) : null,
      nudge: feed.unknownNudge || feed.nudge || null
    };
  }

  if (rec.type === 'always') {
    return {
      state: 'always',
      label: feed.alwaysLabel || 'Always open',
      note: rec.note || null,
      url: rec.officialUrl || null,
      nudge: null
    };
  }

  const now = placesNow();
  const week = rec.week || {};
  const today = week[now.day];
  const common = {
    note: rec.note || null,
    url: rec.officialUrl || null,
    nudge: feed.nudge || null
  };

  if (today) {
    const open = toMins(today[0]), close = toMins(today[1]);
    if (now.mins >= open && now.mins < close) {
      return Object.assign({ state: 'open',
        label: 'Open now · closes at ' + clockLabel(today[1]) }, common);
    }
    if (now.mins < open) {
      return Object.assign({ state: 'closed',
        label: 'Closed · opens today at ' + clockLabel(today[0]) }, common);
    }
  }

  // shut for the rest of today — say when it next opens
  for (let i = 1; i <= 7; i++) {
    const day = DAY_KEYS[(DAY_KEYS.indexOf(now.day) + i) % 7];
    const slot = week[day];
    if (slot) {
      return Object.assign({ state: 'closed',
        label: 'Closed · opens ' + (i === 1 ? 'tomorrow' : DAY_NAMES[day]) +
               ' at ' + clockLabel(slot[0]) }, common);
    }
  }
  return Object.assign({ state: 'closed', label: 'Closed' }, common);
}

/* compact pill, for the stop list and the walking screen */
function statusChip(stopId) {
  const st = stopStatus(stopId);
  return el('span', 'hours-chip is-' + st.state, st.label);
}

/* the full block on the narration screen */
function renderStopHours(stop) {
  const box = $('#stop-hours');
  const st = stopStatus(stop.id);
  box.className = 'hours-block is-' + st.state;
  box.innerHTML = '';
  box.hidden = false;

  box.appendChild(el('span', 'hours-dot'));
  const main = el('div', 'hours-main');
  main.appendChild(el('strong', '', st.label));
  if (st.note) main.appendChild(el('span', 'hours-note', st.note));

  /* v7: the "hours can change — check before you go" line is NOT repeated
     here. It now sits once on the route screen, where the person still has
     time to act on it. By the narration screen they have already walked to
     the door, so the warning is noise. The link stays — it is still the
     fastest way to settle the question. The "we hold no hours at all" line
     is a different statement and does stay. */
  const showNudge = st.state === 'unknown' && st.nudge;
  if (showNudge || st.url) {
    const n = el('span', 'hours-nudge', showNudge ? st.nudge + ' ' : '');
    if (st.url) {
      const a = document.createElement('a');
      a.href = st.url;
      a.target = '_blank';
      a.rel = 'noreferrer noopener';
      a.textContent = 'Official site';
      n.appendChild(a);
    }
    main.appendChild(n);
  }

  const now = placesNow();
  if (now.pinned) {
    main.appendChild(el('span', 'hours-note', 'Demo clock: ' + placesFeed().demoTime));
  }
  box.appendChild(main);
}

/* =====================================================================
   "Something seems off?" — reporting a problem with a stop or its story.

   The point is a report that can actually be acted on, so the stop, the
   exact words the person was given and the id of the AI call that wrote
   them are attached automatically. Nothing is stored in a database: it
   goes to the on-screen log and, when the server is running, to the same
   local file as every other event.
   ===================================================================== */
const REPORT_KINDS = [
  { key: 'wrong-fact',  label: 'Wrong fact' },
  { key: 'closed',      label: 'It was closed' },
  { key: 'directions',  label: 'Wrong directions' },
  { key: 'audio',       label: 'Audio problem' },
  { key: 'other',       label: 'Something else' }
];

/* =====================================================================
   v12 — ASK A QUESTION

   The visitor is standing in front of the place and wants to know
   something the story did not cover. The answer comes from the SAME
   verified material the story came from, and from nothing else.

   Three things this deliberately does not do:
   - It does not answer about opening hours, prices or tickets. Those are
     caught on the server and never reach the model. We do not hold that
     information and a confidently wrong opening time is the one mistake
     this product cannot afford.
   - It does not guess. No material, no answer — it says so and points at
     the official site.
   - It does not start talking over the story. Opening the box stops
     playback, and it stays stopped.
   ===================================================================== */

/* The link we can honestly send someone to for the things we won't answer.
   A live stop carries officialUrl from Wikidata; a curated stop has its
   sources. Either way the link is held on the client, so the sheet can
   render it without the server knowing anything about it. */
function officialLinkFor(stop) {
  if (!stop) return null;
  const live = state.liveStops[stop.id];
  if (live && live.officialUrl) return { url: live.officialUrl, label: 'Check the official site →' };
  const sim = SIM.narrations[stop.id];
  const src = (live && live.sources) || (sim && sim.sources) || [];
  if (src.length && src[0].url) return { url: src[0].url, label: 'Check the source →' };
  return null;
}

function askThread() {
  const stop = state.route[state.stopIndex];
  if (!stop) return [];
  if (!state.qa[stop.id]) state.qa[stop.id] = [];
  return state.qa[stop.id];
}

function refreshAskCta() {
  const q = $('#ask-input').value.trim();
  $('#btn-ask-send').disabled = state.askBusy || q.length < 3;
}

/* textContent, not el()'s html argument: a question is typed by the
   visitor and an answer comes back from a model, so neither is ours to
   trust as markup. Same reason receiptRow() does it for the note box. */
function askLine(tag, cls, text) {
  const n = document.createElement(tag);
  n.className = cls;
  n.textContent = text;
  return n;
}

/* v13 — starter questions.

   A blank box with a cursor in it is a bad invitation: most people cannot
   think of a question on the spot, and the ones they do think of are often
   the ones we refuse (opening times, tickets). Three chips solve both —
   they show what the box is for, and they steer towards what we can
   actually answer.

   Which three depends on the stop's category, because "How tall is it?" is
   a good question at a cathedral and a silly one in a park. The lists live
   in simulated_responses.json so the wording is editable without touching
   code, and every one of them asks for something an encyclopaedia's opening
   paragraphs normally carry. A suggestion that usually gets deflected would
   be worse than no suggestion at all. */
/* The category is not quite enough on its own, and testing said so. A
   museum and a painting hanging inside it are both "Culture", so American
   Gothic was being offered "What's inside?" and "How many visitors a year?"
   — museum questions asked of a canvas. Two keyword passes over the stop's
   own words settle it first, in the same spirit as classify() in
   discovery.js. Artwork is checked before museum, because a painting is
   almost always described by the gallery it hangs in. */
const ARTWORK_WORDS = ['painting', 'sculpture', 'mural', 'statue', 'portrait',
                       'canvas', 'fresco', 'installation'];
const MUSEUM_WORDS = ['museum', 'gallery of', 'art institute', 'collection',
                      'exhibition', 'archive', 'planetarium', 'aquarium'];

/* Categories that do not tell you what the thing physically is. Only these
   get the keyword passes. Architecture, Nature, Sports and the rest already
   describe something you walk into, and letting a keyword overrule them was
   its own bug: the Marquette Building — "mosaic lobby" — came out as a
   mosaic and was asked "What is it meant to be?". */
const VAGUE_CATEGORIES = ['', 'culture', 'history', 'fun facts',
                          'public art', 'point of interest'];

function askSuggestionsFor(stop) {
  const sets = SIM.askSuggestions || {};
  if (!stop) return (sets.default || []).slice(0, 3);

  let key = String(stop.category || '').toLowerCase().trim();

  if (VAGUE_CATEGORIES.indexOf(key) >= 0) {
    const hay = ((stop.name || '') + ' . ' + (stop.shortDescription || '')).toLowerCase();

    /* "Gallery 263 ·" is how the curated catalogue marks a work hanging in
       a room, as opposed to a gallery you walk into. Artwork is checked
       first, because a painting is nearly always described by where it
       hangs. */
    if (/\bgallery \d/.test(hay) || ARTWORK_WORDS.some((w) => hay.includes(w))) {
      key = 'public art';
    } else if (MUSEUM_WORDS.some((w) => hay.includes(w))) {
      key = 'museum';
    }
  }

  return (sets[key] || sets.default || []).slice(0, 3);
}

function renderAskSuggestions() {
  const wrap = $('#ask-suggest-wrap');
  const box = $('#ask-suggest');
  box.innerHTML = '';

  /* Only before the first question. Once there is an answer on screen the
     visitor knows what the box does, and the sheet's room is better spent
     on what they asked for than on prompting them again. */
  const stop = state.route[state.stopIndex];
  const list = (!askThread().length && !state.askBusy && stop) ? askSuggestionsFor(stop) : [];
  wrap.hidden = !list.length;
  if (!list.length) return;

  list.forEach((q) => {
    const b = el('button', 'chip');
    b.type = 'button';
    b.textContent = q;          // our copy, but the thread uses textContent too
    b.addEventListener('click', () => askSuggested(q));
    box.appendChild(b);
  });
}

/* A tap sends it. The alternative — filling the box and making them press
   Ask — is one more tap while walking for no gain: the question is right
   there in the thread a moment later, so nothing is hidden by going. */
function askSuggested(question) {
  if (state.askBusy) return;
  $('#ask-input').value = question;
  refreshAskCta();
  submitQuestion('suggestion');
}

function renderAskThread(thinking) {
  const box = $('#ask-thread');
  box.innerHTML = '';
  askThread().forEach((turn, index) => {
    const wrap = el('div', 'ask-turn');
    wrap.appendChild(askLine('p', 'ask-q', turn.q));
    /* 'hedged' is the visibly-not-confident voice: used for the
       hours/prices reply and for anything the material could not answer. */
    wrap.appendChild(askLine('p', 'ask-a' + (turn.answered ? '' : ' hedged'), turn.a));

    /* The answer's own play / pause. Listening is offered, never imposed —
       nothing is read out until this is pressed. Shown in text mode too:
       it is an offer either way, and someone reading may still want to
       hear it while they walk. */
    const meta = el('div', 'ask-meta');
    if (speech.supported && turn.a) {
      const play = el('button', 'ask-play', '▶');
      play.type = 'button';
      play.dataset.askPlay = String(index);
      play.setAttribute('aria-label', 'Listen to this answer');
      play.addEventListener('click', () => toggleAnswerAudio(index));
      meta.appendChild(play);
    }
    if (turn.words) {
      meta.appendChild(askLine('span', 'ask-words', turn.words + ' words' +
        (turn.requestId ? ' · ' + turn.requestId : '')));
    }
    if (meta.childNodes.length) wrap.appendChild(meta);

    box.appendChild(wrap);
  });
  if (thinking) {
    const wrap = el('div', 'ask-turn');
    wrap.appendChild(askLine('p', 'ask-q', thinking));
    wrap.appendChild(askLine('p', 'ask-thinking', 'Looking that up in what we hold…'));
    box.appendChild(wrap);
  }
  box.scrollTop = box.scrollHeight;
  paintAnswerAudio();   // the thread was rebuilt; restore any live glyph

  // the report link only makes sense once there is an answer to report
  const answered = askThread().filter((t) => t.answered).length > 0;
  $('#ask-report').hidden = !answered;

  renderAskSuggestions();   // v13 — hides itself once the thread has anything in it
}

function openAsk() {
  const stop = state.route[state.stopIndex];
  if (!stop) return;

  /* The story stops the moment they ask, and stays stopped. Chosen over
     auto-resuming: if it resumed by itself it would start talking over
     them the moment they went to type a second question. */
  stopPlayback();
  stopAnswerSpeech();
  state.playing = false;
  $('#play-btn').textContent = '▶';

  state.askBusy = false;
  $('#ask-title').textContent = 'Ask about ' + stop.name;
  $('#ask-input').value = '';
  renderAskThread(null);
  refreshAskCta();

  const link = officialLinkFor(stop);
  const a = $('#ask-official');
  if (link) { a.href = link.url; a.textContent = link.label; a.hidden = false; }
  else { a.hidden = true; }

  openSheet('sheet-ask');
  $('#ask-input').focus();
}

function submitQuestion(source) {
  const q = $('#ask-input').value.trim();
  const stop = state.route[state.stopIndex];
  if (!stop || q.length < 3 || state.askBusy) return;

  state.askBusy = true;
  state.askSource = source === 'suggestion' ? 'suggestion' : 'typed';   // v13
  $('#ask-input').value = '';
  refreshAskCta();
  renderAskThread(q);

  logEvent('feedback', '<b>Question asked</b> at ' + escapeHtml(stop.name) +
    (state.askSource === 'suggestion' ? ' (suggested)' : '') +
    '<br>“' + escapeHtml(q) + '”');

  /* The single-file share build has no server behind it, so there is
     nothing to ask. Say so rather than failing silently. */
  if (window.__SIM_INLINE__ || !aiAvailable()) {
    finishQuestion(q, 'Questions need the live AI, which isn\'t running here. ' +
      'This preview only has the pre-written stories.', false, null, 'unavailable');
    return;
  }

  const thread = askThread().slice(-3).map((t) => ({ q: t.q, a: t.a }));

  fetch('/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      question: q,
      stopId: stop.id,
      stopName: stop.name,
      story: state.narrationText || '',
      thread: thread
    })
  })
    .then((r) => r.json())
    .then((res) => {
      if (res.mode === 'live' && res.text) {
        state.ai.calls++;
        if (typeof res.costUsd === 'number') state.ai.costUsd += res.costUsd;
        finishQuestion(q, res.text, true, res, 'live');
      } else if (res.mode === 'deflected') {
        finishQuestion(q, res.text, false, res, 'deflected');
      } else if (res.mode === 'no_material') {
        finishQuestion(q, 'There is no verified material behind this stop, so there is ' +
          'nothing I could tell you without making it up.', false, res, 'no_material');
      } else {
        finishQuestion(q, 'I couldn\'t reach the AI just now, so I\'d rather say nothing ' +
          'than guess. Try again in a moment.', false, res, res.mode || 'error');
      }
    })
    .catch((e) => {
      finishQuestion(q, 'I couldn\'t reach the AI just now (' + e.message +
        '), so I\'d rather say nothing than guess.', false, null, 'error');
    });
}

function finishQuestion(q, answer, answered, res, kind) {
  const stop = state.route[state.stopIndex];
  const words = wordCount(answer);
  const requestId = res && res.requestId ? res.requestId : null;

  askThread().push({ q: q, a: answer, answered: answered, words: words,
                     requestId: requestId, mode: kind });
  state.askBusy = false;
  renderAskThread(null);
  refreshAskCta();

  logEvent('ai', '<b>' + (answered ? 'Answered' : 'Not answered') + ':</b> ' +
    escapeHtml(answer.slice(0, 140)) + (answer.length > 140 ? '…' : '') +
    '<br>' + words + ' words' +
    (kind === 'deflected' ? ' · hours/prices — never sent to the AI' : '') +
    (requestId ? ' · ' + requestId : ''));

  logToServer({
    action: 'question_result',
    stopId: stop ? stop.id : null,
    stopName: stop ? stop.name : null,
    question: q,
    answer: answer,
    answered: answered,
    words: words,
    resultKind: kind,
    askSource: state.askSource || 'typed',   // v13 — tapped a chip, or typed it
    requestId: requestId
  });

  renderProfile();

  /* Deliberately silent. The answer is not read out on arrival — each one
     has its own play button, so listening is the visitor's call. */
}

function refreshReportCta() {
  const text = $('#report-text').value.trim();
  $('#btn-submit-report').disabled = !(state.reportKind && text.length >= 3);
}

function openReport() {
  const stop = state.route[state.stopIndex];
  state.reportKind = null;
  $('#report-text').value = '';
  $('#report-form').hidden = false;
  $('#report-done').hidden = true;

  const row = $('#report-kinds');
  row.innerHTML = '';
  REPORT_KINDS.forEach((k) => {
    const b = el('button', 'chip', k.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      state.reportKind = k.key;
      $$('#report-kinds .chip').forEach((c) => c.classList.remove('on'));
      b.classList.add('on');
      refreshReportCta();
    });
    row.appendChild(b);
  });

  /* v12 — a report about an answer carries the question and the answer
     instead of the story, and says so, because otherwise the person
     reading the report has no idea which of the two was wrong. */
  const a = state.reportAnswer;
  $('#report-context').textContent = (state.reportAbout === 'answer' && a)
    ? 'Sent with your report: ' + stop.name + ', the question you asked, the answer you ' +
      'were given' + (a.requestId ? ' (' + a.requestId + ')' : '') +
      ', and the material it was answered from.'
    : 'Sent with your report: ' + stop.name + ', the ' +
      (state.narrationSource === 'live' ? 'AI-written' : 'pre-written') +
      ' story you were given' +
      (state.narrationRequestId ? ' (' + state.narrationRequestId + ')' : '') +
      ', and the preferences it was built from.';

  // property assignment, not addEventListener — this runs every time the
  // sheet opens and must not stack up duplicate handlers
  $('#report-text').oninput = refreshReportCta;

  refreshReportCta();
  openSheet('sheet-report');
  logEvent('feedback', '<b>Report form opened</b> at ' + stop.name);
}

function submitReport() {
  const stop = state.route[state.stopIndex];
  const text = $('#report-text').value.trim();
  const kind = REPORT_KINDS.filter((k) => k.key === state.reportKind)[0];
  const status = stopStatus(stop.id);

  logEvent('feedback',
    '<b>Problem reported:</b> ' + escapeHtml(stop.name) + ' — ' +
    escapeHtml(kind ? kind.label : 'unspecified') +
    '<br>“' + escapeHtml(text) + '”');

  const payload = {
    action: 'problem_report',
    about: state.reportAbout,          // v12 — 'story' or 'answer'
    kind: state.reportKind,
    kindLabel: kind ? kind.label : null,
    description: text,
    stopId: stop.id,
    stopName: stop.name,
    narrationSource: state.narrationSource,
    aiRequestId: state.narrationRequestId,
    narrationShown: state.narrationText,
    statusShown: status.label,
    statusState: status.state,
    prefs: {
      focus: state.prefs.focus,
      persona: state.prefs.persona,
      perStop: state.prefs.perStop,
      format: state.prefs.format
    }
  };

  /* v12 — when the complaint is about an answer, the question, the answer
     and the id of the call that produced it are what make the report
     actionable. The story is still attached, since the answer was written
     with the story in view. */
  if (state.reportAbout === 'answer' && state.reportAnswer) {
    payload.questionAsked = state.reportAnswer.q;
    payload.answerShown = state.reportAnswer.a;
    payload.askRequestId = state.reportAnswer.requestId;
    payload.answerKind = state.reportAnswer.mode;
  }

  logToServer(payload);

  $('#report-form').hidden = true;
  $('#report-done').hidden = false;
  renderProfile();
}

/* =====================================================================
   "What we used from your answers" — the receipt.
   Shown on the suggested-route screen and the suggested-trip screen, i.e.
   the two moments the person first sees a result. Every answer from the
   questionnaire is echoed back so the jump from questions to plan is
   visible rather than magic, and so the product is not read as having
   understood anything it did not. Answers left blank are shown as blank
   rather than quietly dropped — that honesty is the whole point.
   ===================================================================== */
function receiptRow(label, value, muted) {
  const row = el('div', 'receipt-row');
  row.appendChild(el('dt', 'receipt-k', label));
  const dd = el('dd', 'receipt-v' + (muted ? ' muted' : ''));
  dd.textContent = value;   // textContent, not innerHTML: the note box is free text
  row.appendChild(dd);
  return row;
}

function renderReceipt(sel, rows) {
  const box = $(sel);
  if (!box) return;
  box.innerHTML = '';
  rows.forEach((r) => box.appendChild(receiptRow(r[0], r[1], r[2])));
}

function personaLabel(key) {
  const p = PERSONAS.filter((x) => x.key === key)[0];
  return p ? p.label : '—';
}
/* Must match the words on the buttons the visitor actually pressed, which
   say Audio and Text — not "Listen" and "Read it". */
function formatLabel(key) { return key === 'text' ? 'Text' : 'Audio'; }

/* single tour — the seven questions on the preferences screen */
function renderTourReceipt() {
  const p = state.prefs;
  const type = TOUR_TYPE_CHOICES.filter((x) => x.key === p.tourType)[0];
  renderReceipt('#route-receipt', [
    ['What to do', type ? type.label : '—'],
    ['Interests', p.focus.length ? p.focus.map(titleCase).join(', ') : 'none picked', !p.focus.length],
    ['In your words', p.focusOther ? p.focusOther : 'nothing added', !p.focusOther],
    ['Time', minutesLabel(totalPrefMinutes())],
    ['Detail', p.perStop + ' min a stop'],
    ['Style', personaLabel(p.persona)],
    ['Format', formatLabel(p.format)],
    ['Your note', p.comments ? p.comments : 'left blank', !p.comments]
  ]);
}

/* planned trip — the eight questions on the plan-a-trip screen.
   Read from the trip's own preferences snapshot, not state.tripPrefs,
   so it stays correct however the screen is reached. */
function renderTripReceipt(trip) {
  const p = trip.preferences;
  renderReceipt('#trip-receipt', [
    ['City', trip.region],
    ['Days', plural(trip.days.length, 'day')],
    ['Time a day', p.hoursPerDay + ' h'],
    ['Interests', p.focus.length ? p.focus.map(titleCase).join(', ') : 'none picked', !p.focus.length],
    ['Detail', p.perStop + ' min a stop'],
    ['Style', personaLabel(p.persona)],
    ['Format', formatLabel(p.format)],
    ['Your note', p.comments ? p.comments : 'left blank', !p.comments]
  ]);
}

/* v13 — the same rows, but read from the ANSWERS rather than from a trip,
   because the confirm page runs before any trip exists. */
function renderTripRecapReceipt() {
  const p = state.tripPrefs;
  renderReceipt('#trip-recap-receipt', [
    ['City', p.cityLabel || 'not picked'],
    ['Days', plural(p.days, 'day')],
    ['Time a day', p.hoursPerDay + ' h'],
    ['Interests', p.focus.length ? p.focus.map(titleCase).join(', ') : 'none picked', !p.focus.length],
    ['In your words', p.focusOther ? p.focusOther : 'nothing added', !p.focusOther],   // v13
    ['Detail', p.perStop + ' min a stop'],
    ['Style', personaLabel(p.persona)],
    ['Format', formatLabel(p.format)],
    ['Your note', p.comments ? p.comments : 'left blank', !p.comments]
  ]);
}

/* The step between the questionnaire and the build, matching the single
   tour since v7. Nothing has been looked up or generated yet, which is the
   point: the answers can still be changed for free. */
function openTripRecap() {
  renderTripRecapReceipt();
  renderProfile();
  logEvent('nav', '<b>Trip answers ready to confirm</b> — ' +
    escapeHtml(state.tripPrefs.cityLabel || 'no city') + ', ' +
    plural(state.tripPrefs.days, 'day'));
  show('trip-recap');
}

function backToTripPrefs() {
  logEvent('nav', '<b>Went back to edit trip answers</b>');
  renderTripPrefsScreen();
  show('trip-prefs');
}

/* ===================== route screen ===================== */
function openRoute() {
  renderRoute();
  show('route');
  raiseFarStartWarning();   // v13 — after show(), which closes every sheet
}

/* v10 — drawn from state.route, and drawn again after every edit, so the map,
   the numbers, the totals and the walk to the first stop never show a stale
   route. Separating this from openRoute() is what makes editing in place
   possible. */
function renderRoute() {
  const t = routeTotals();
  projectRouteToMap();     // real geography, Chicago included
  renderMap($('#route-map'), state.route, { origin: originMapPoint() });
  $('#route-map-label').textContent = 'Maps · ' + state.planMeta.mapLabel;
  $('#route-duration').textContent = minutesLabel(t.total);
  $('#route-stopcount').textContent = state.route.length;
  $('#route-walk').textContent = t.walk + ' min';
  $('#route-summary').textContent = state.planMeta.summary;

  const personaNote = SIM.personaNotes[state.prefs.persona];
  let note = personaNote || '';
  const budget = totalPrefMinutes();
  if (state.planMeta.trimmed > 0) {
    note += ' We left out ' + state.planMeta.trimmed + ' stop' +
      (state.planMeta.trimmed > 1 ? 's' : '') + ' to stay inside your ' +
      minutesLabel(budget) + '.';
  } else if (budget - t.total >= 20) {
    /* Say so when the route is much shorter than the time they gave us,
       rather than letting "2 h" quietly become 57 minutes. */
    /* v12 — no longer "tap Edit stops": that screen went in v10 and the
       list on this page is editable in place. */
    note += ' It takes about ' + minutesLabel(t.total) + ' of your ' + minutesLabel(budget) +
      ', which leaves room for a coffee or an extra stop — feel free to edit or add stops below.';
  }
  // v8 — said out loud when the route had to be padded with stops that
  // did not match what the visitor asked for
  if (state.planMeta.extraNote) note += ' ' + state.planMeta.extraNote;
  $('#route-fit').textContent = note.trim();
  $('#route-fit').hidden = !note.trim();
  renderRouteStops();
  renderStartWalk();
  paintTierBadge();
}

/* =====================================================================
   How far the FIRST stop actually is.

   The estimated duration covers the tour, not getting to it, and until now
   nothing said so. Someone standing in Hyde Park was shown a 47-minute
   downtown tour whose first stop was a two-hour walk away, with no hint of
   it anywhere on screen. Walking distance to the start is exactly the kind
   of wasted-time cost this product is supposed to protect people from.
   ===================================================================== */
function metresBetween(a, b) {
  const R = 6371000, t = Math.PI / 180;
  const dLat = (b.lat - a.lat) * t, dLon = (b.lon - a.lon) * t;
  const h = Math.sin(dLat / 2) ** 2 +
            Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* Real position of a stop: live stops carry their own, curated ones are in
   the stopCoords block. The coords.x/y used for drawing are not positions. */
function stopPoint(stop) {
  const live = state.liveStops[stop.id];
  if (live && isFinite(live.lat)) return { lat: live.lat, lon: live.lon };
  const c = (SIM.stopCoords || {})[stop.id];
  return c && isFinite(c.lat) ? { lat: c.lat, lon: c.lon } : null;
}

function renderStartWalk() {
  const box = $('#route-start-walk');
  box.innerHTML = '';
  box.hidden = true;
  box.className = 'start-walk';

  /* v13 — userPosition first: a saved Chicago activity has no live origin
     (its stops are curated) but we now know where the visitor is, and the
     walk to the first stop is just as worth saying there. With neither,
     there is no real position and nothing honest to say. */
  if ((!state.userPosition && !state.origin) || !state.route.length) return;
  const target = stopPoint(state.route[0]);
  if (!target) return;

  /* v13 — measured from where the VISITOR is, not from where the tour is
     built. Those were the same thing until planned trips arrived: starting
     a planned day replaces state.origin with the neighbourhood centre, so
     measuring from it reported the walk from the neighbourhood and could
     understate the real one by up to half an hour. */
  const from = state.userPosition || state.origin;
  const m = Math.round(metresBetween(from, target));
  const mins = Math.max(1, Math.round(m / 80));
  const far = m > farFirstStopMetres();
  const dist = distanceLabel(m);

  box.hidden = false;
  if (far) box.classList.add('is-far');

  box.appendChild(el('strong', '',
    far ? 'The first stop is a long way from you'
        : 'Getting to the first stop'));
  box.appendChild(el('span', '',
    state.route[0].name + ' is ' + dist + ' away — about ' +
    minutesLabel(mins) + ' on foot. That is on top of the ' +
    minutesLabel(routeTotals().total) + ' above.'));

  if (far) {
    box.appendChild(el('span', '',
      'You may want to travel there first, or start the tour where you actually are.'));
    logEvent('nav', '<b>First stop is ' + dist + ' away</b> (' + minutesLabel(mins) +
      ' on foot) — said so on the route screen');
    /* The inline note stays as the record on screen; the popup is what
       actually interrupts, and only once per tour. */
    warnFarFirstStop(state.route[0].name, m, mins, from);
  }
}

const farFirstStopMetres = () =>
  (state.ai && state.ai.warnFirstStopM) || 2000;

/* =====================================================================
   v13 — "the first stop is a long way off"

   This used to be a note at the bottom of the route screen with one
   button, which is easy to scroll past on the screen you are least likely
   to read carefully. Now it interrupts.

   It WARNS rather than refuses, which is the difference between this and
   the two sheets it resembles. "Not enough about this neighbourhood" and
   "you're too far to start" are dead ends: there is nothing to offer. Here
   there is a perfectly good tour that simply begins a long way off, and
   walking half an hour to reach six stops is a trade a visitor is entitled
   to make. So the third button exists, and it is the honest one.
   ===================================================================== */
function warnFarFirstStop(stopName, metres, minutes, from) {
  if (state.farStartWarned) return;        // once per tour, not once per edit
  state.farStartWarned = true;

  /* Queued rather than opened. openRoute() renders and THEN calls show(),
     and show() closes every sheet — so a sheet opened from here would be
     dismissed a moment later. openRoute() raises it once the screen is up. */
  state.farStartPending = {
    body: stopName + ' is ' + distanceLabel(metres) + ' away — about ' +
      minutesLabel(minutes) + ' on foot' +
      (from && from.label ? ' from ' + from.label : '') +
      ', before the tour itself begins. Nothing is wrong with the tour; it just ' +
      'starts a way off from where you are.'
  };

  logToServer({ action: 'far_first_stop_warned', stopName: stopName,
                metresAway: metres, limitMetres: farFirstStopMetres(),
                from: (from && from.label) || null });
}

function raiseFarStartWarning() {
  if (!state.farStartPending) return;
  $('#far-start-title').textContent = 'It\'s a long walk to the first stop';
  $('#far-start-body').textContent = state.farStartPending.body;
  state.farStartPending = null;
  openSheet('sheet-far-start');
}

/* Back to the start, without destroying anything. Not restart(), which
   also resets saved trips to the demo ones. */
function goHomeFromTour() {
  closeSheet();
  stopPlayback();
  if (state.walkTimer) { clearInterval(state.walkTimer); state.walkTimer = null; }
  state.context = { kind: 'instant' };
  logEvent('nav', '<b>Left the tour</b> — first stop was too far');
  logToServer({ action: 'far_first_stop_left' });
  renderProfile();
  if (state.account && state.account !== 'guest') openHub();
  else show('welcome');
}

/* The stops, in the open on the route screen rather than behind a button.
   Opening hours belong here above all: this is the last screen where the
   route can still be changed, so a shut door is still avoidable. */
const MIN_STOPS = 2;

/* One row per stop, carrying everything needed to judge and change it:
   number, name, what kind of place it is, how far the walk is, what it is,
   whether it is open — and the controls to move or drop it. Nine things do
   not fit on one line at 390 px, so the row is four lines with the controls
   pinned top right, where they stay aligned however long a name runs.

   "min story" was dropped in v10: it is a setting the visitor chose, not
   something they need told back per stop. */
function renderRouteStops() {
  const list = $('#route-stops');
  list.innerHTML = '';
  let anyScheduled = false;
  const last = state.route.length - 1;

  state.route.forEach((s, i) => {
    const li = document.createElement('li');
    li.appendChild(el('span', 'stop-num', String(i + 1)));

    const d = el('div', 'route-stop-body');

    /* line 1 — name, then the controls */
    const head = el('div', 'route-stop-head');
    head.appendChild(el('b', '', escapeHtml(s.name)));

    const controls = el('span', 'stop-controls');
    controls.appendChild(stopControl('▲', 'Move ' + s.name + ' earlier', i === 0,
      () => moveStop(i, i - 1)));
    controls.appendChild(stopControl('▼', 'Move ' + s.name + ' later', i === last,
      () => moveStop(i, i + 1)));
    controls.appendChild(stopControl('−', 'Remove ' + s.name,
      state.route.length <= MIN_STOPS, () => removeStop(i), 'is-remove'));
    head.appendChild(controls);
    d.appendChild(head);

    /* line 2 — what kind of place, and the walk to it */
    d.appendChild(el('span', 'route-stop-meta',
      escapeHtml(s.category) + ' · ' + s.walkMinutes + ' min walk'));

    /* line 3 — what it is */
    d.appendChild(el('span', 'route-stop-desc', escapeHtml(s.shortDescription)));

    /* line 4 — whether it is open, and where to check */
    const st = stopStatus(s.id);
    const hours = el('span', 'route-stop-hours');
    hours.appendChild(statusChip(s.id));
    if (st.state === 'open' || st.state === 'closed') anyScheduled = true;
    if (st.url) {
      const a = document.createElement('a');
      a.href = st.url;
      a.target = '_blank';
      a.rel = 'noreferrer noopener';
      a.textContent = 'Official site';
      hours.appendChild(a);
    }
    d.appendChild(hours);

    li.appendChild(d);
    list.appendChild(li);
  });

  // no point warning about hours when nothing on the route has any
  $('#route-hours-note').hidden = !anyScheduled;
}

/* A disabled control says "not available here" more honestly than an alert
   that appears after the fact — the old edit screen popped up "a tour needs
   at least two stops" only once you had already tried. */
function stopControl(glyph, label, disabled, onClick, extraClass) {
  const b = el('button', 'stop-control' + (extraClass ? ' ' + extraClass : ''), glyph);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.disabled = !!disabled;
  if (!disabled) b.addEventListener('click', onClick);
  return b;
}

/* ===================== changing the route, in place ===================== */

function moveStop(from, to) {
  if (to < 0 || to >= state.route.length) return;
  const moved = state.route.splice(from, 1)[0];
  state.route.splice(to, 0, moved);
  logEvent('edit', '<b>Reordered:</b> ' + escapeHtml(moved.name) +
    ' moved to position ' + (to + 1));
  logToServer({ action: 'reorder_stop', stopId: moved.id, stopName: moved.name,
                from: from + 1, to: to + 1 });
  renderProfile();
  renderRoute();          // map, numbers, totals and the walk to the start
}

function removeStop(i) {
  if (state.route.length <= MIN_STOPS) return;
  const gone = state.route.splice(i, 1)[0];
  state.removedStops.push(gone.name);
  logEvent('edit', '<b>Stop removed:</b> ' + escapeHtml(gone.name));
  logToServer({ action: 'remove_stop', stopId: gone.id, stopName: gone.name,
                position: i + 1, stopsLeft: state.route.length });
  renderProfile();
  renderRoute();
}

/* renderEditList() and its drag handlers went with the Edit stops screen in
   v10. Reordering is now moveStop()/removeStop() above, driven by the arrows
   on the route screen itself. The trip planner keeps its own drag code —
   see renderTripPlan() — because days and activities work differently. */

/* =====================================================================
   Adding a stop (rebuilt in v10).

   Typing searches real places around the tour — any city, not a list of
   six. Whether we can actually NARRATE a place is a different question,
   and it is only asked when the visitor confirms: the search is generous,
   the check is strict, and a place we cannot source is refused with a
   reason rather than added as a stop with nothing to say.
   ===================================================================== */
let addSearchTimer = null;
let addSearchSeq = 0;

/* Curated Chicago stops first — they are hand-checked and carry real
   opening hours, which a map result never will.

   Only when the tour is actually in Chicago. Offering "Chicago History
   Museum" to someone walking around Lisbon because they typed "museu" is
   the very bug this whole change set out to fix. */
function curatedMatches(q) {
  if (currentTier() !== 'curated') return [];
  const taken = state.route.map((s) => s.id);
  return resolveStops(Object.keys(SIM.stops))
    .filter((s) => taken.indexOf(s.id) < 0 && s.name.toLowerCase().includes(q))
    .slice(0, 4);
}

/* A stop is added to the end of the route, so the walk it creates is from
   the stop before it. That is the distance worth judging — not the
   distance from where the tour began. */
function addReferencePoint() {
  if (state.route.length) {
    const p = stopPoint(state.route[state.route.length - 1]);
    if (p) return { point: p, label: state.route[state.route.length - 1].name };
  }
  if (state.origin && isFinite(state.origin.lat)) {
    return { point: { lat: state.origin.lat, lon: state.origin.lon },
             label: state.origin.label };
  }
  return null;
}

function distanceFromRoute(place) {
  const ref = addReferencePoint();
  if (!ref || !place || !isFinite(place.lat)) return null;
  return { metres: Math.round(metresBetween(ref.point, place)), from: ref.label };
}

/* A decimal is useful at walking distances and absurd at continental ones:
   "1.4 km" reads well, "6423.0 km" does not. */
const distanceLabel = (m) => {
  if (m < 1000) return m + ' m';
  const km = m / 1000;
  if (km < 100) return km.toFixed(1) + ' km';
  // "6,423 km" rather than "6423 km" — this is read, not parsed
  return Math.round(km).toLocaleString('en-GB') + ' km';
};

function addResultRow(title, sub, onPick) {
  const b = el('button', '', escapeHtml(title) +
    (sub ? '<small>' + escapeHtml(sub) + '</small>' : ''));
  b.type = 'button';
  b.addEventListener('click', onPick);
  return b;
}

function pickAdd(entry, label) {
  pendingAdd = entry;
  $('#add-input').value = entry.name;
  $('#add-suggest').innerHTML = '';
  $('#add-hint').textContent = label;
  $('#btn-confirm-add').disabled = false;
}

function renderAddSuggestions(query) {
  const box = $('#add-suggest');
  const q = String(query || '').trim().toLowerCase();
  pendingAdd = null;
  $('#btn-confirm-add').disabled = true;
  if (addSearchTimer) clearTimeout(addSearchTimer);

  if (q.length < 3) {
    box.innerHTML = '';
    $('#add-hint').textContent = 'Type at least three letters. We search around your tour.';
    return;
  }

  // curated matches are local, so show them at once
  box.innerHTML = '';
  const curated = curatedMatches(q);
  curated.forEach((s) => {
    box.appendChild(addResultRow(s.name, s.category + ' · checked material',
      () => pickAdd(s, 'Hand-checked stop, with opening hours.')));
  });

  if (!discoveryAvailable()) {
    if (!curated.length) box.appendChild(el('p', 'caption', 'No match in the stops we hold.'));
    return;
  }

  /* Nominatim asks for no more than one request a second and discourages
     type-ahead, so we search only once typing stops. */
  $('#add-hint').textContent = 'Searching…';
  const seq = ++addSearchSeq;
  addSearchTimer = setTimeout(() => {
    const origin = state.origin || (state.route.length ? stopPoint(state.route[0]) : null);
    fetch('/api/search-places', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: q, lat: origin ? origin.lat : null,
                             lon: origin ? origin.lon : null })
    })
      .then((r) => r.json())
      .then((res) => {
        if (seq !== addSearchSeq) return;              // a newer search already ran
        const places = (res.places || []).filter(
          (p) => !curated.some((c) => c.name.toLowerCase() === p.name.toLowerCase()));
        places.forEach((p) => {
          // show how far it is, so a refusal on confirm is never a surprise
          const d = distanceFromRoute(p);
          const sub = d ? p.address + ' · ' + distanceLabel(d.metres) : p.address;
          const tooFar = d && d.metres > state.ai.maxAddDistanceM;
          const row = addResultRow(p.name, sub,
            () => pickAdd({ name: p.name, lat: p.lat, lon: p.lon, fromSearch: true },
              tooFar ? 'That one looks too far to walk to — confirm to check.'
                     : 'We’ll check we can tell its story when you confirm.'));
          if (tooFar) row.classList.add('is-far');
          box.appendChild(row);
        });
        if (!curated.length && !places.length) {
          box.appendChild(el('p', 'caption', 'Nothing matching that near your tour.'));
          $('#add-hint').textContent = 'Try a landmark, museum or church.';
        } else {
          $('#add-hint').textContent = 'Pick one, then Confirm.';
        }
      })
      .catch(() => {
        if (seq !== addSearchSeq) return;
        $('#add-hint').textContent = 'The place search is unavailable right now.';
      });
  }, 700);
}

/* Confirm — where the strict half happens. */
function confirmAddStop() {
  if (!pendingAdd) return;

  /* Distance first: it is free to work out, and there is no point asking
     Wikipedia about a place we are going to refuse anyway. A tour is
     something you walk, so a stop more than a mile from the one before it
     is not a stop, it is a journey. */
  const d = distanceFromRoute(pendingAdd);
  if (d && d.metres > state.ai.maxAddDistanceM) {
    showAddTooFar(pendingAdd.name, d);
    return;
  }

  // a curated stop is already sourced; nothing to check
  if (!pendingAdd.fromSearch) {
    commitAddedStop(Object.assign({
      shortDescription: pendingAdd.category + ' · added by you'
    }, pendingAdd));
    return;
  }

  $('#btn-confirm-add').disabled = true;
  $('#add-hint').textContent = 'Checking we have something to tell you…';

  fetch('/api/add-place', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: pendingAdd.name, lat: pendingAdd.lat, lon: pendingAdd.lon,
      // v12 — look the place up in the same languages the tour was built from
      countryCode: (state.origin && state.origin.countryCode) || null })
  })
    .then((r) => r.json())
    .then((res) => {
      if (!res.ok) {
        // a busy lookup is not the same as a place with no story
        const couldNotCheck = res.reason === 'lookup_failed' ||
                              res.reason === 'lookup_unavailable';
        showAddRefused(pendingAdd.name, couldNotCheck);
        return;
      }
      state.liveStops[res.stop.id] = res.stop;
      commitAddedStop(res.stop);
    })
    .catch(() => showAddRefused(pendingAdd.name, true));
}

function commitAddedStop(stop) {
  /* a real walk time from the stop before it, now that every stop has real
     coordinates — the hand-written walkMinutes assumed the curated order */
  let walk = stop.walkMinutes;
  const prev = state.route.length ? stopPoint(state.route[state.route.length - 1]) : state.origin;
  const here = isFinite(stop.lat) ? { lat: stop.lat, lon: stop.lon } : null;
  if (prev && here) walk = Math.max(1, Math.round(metresBetween(prev, here) / 80));

  state.route.push(Object.assign({}, stop, {
    walkMinutes: walk || 5,
    storyMinutes: state.prefs.perStop
  }));
  state.addedStops.push(stop.name);
  logEvent('edit', '<b>Stop added:</b> ' + escapeHtml(stop.name) + ' (end of list)');
  logToServer({ action: 'add_stop', stopId: stop.id, stopName: stop.name,
                stopsNow: state.route.length });
  renderProfile();
  closeSheet();
  renderRoute();
}

/* Refused for distance rather than for sources — a different problem, so a
   different explanation. */
function showAddTooFar(name, d) {
  $('#add-form').hidden = true;
  $('#add-refused').hidden = false;
  $('#add-refused-title').textContent = 'That one is too far to walk';
  $('#add-refused-name').textContent = '“' + name + '” is ' + distanceLabel(d.metres) +
    ' from ' + d.from + ', the stop before it — about ' +
    minutesLabel(Math.max(1, Math.round(d.metres / 80))) + ' on foot.';
  $('#add-refused-why').textContent = 'We keep added stops within ' +
    distanceLabel(state.ai.maxAddDistanceM) + ' of the one before, so a tour stays a walk ' +
    'rather than turning into a journey across the city.';
  $('#add-refused-tip').textContent = 'Try somewhere closer, or start a new tour from over ' +
    'there instead.';
  logEvent('feedback', '<b>Stop not added:</b> ' + escapeHtml(name) + ' — ' +
    distanceLabel(d.metres) + ' from ' + escapeHtml(d.from) + ', too far to walk');
  logToServer({ action: 'add_stop_refused', reason: 'too_far', stopName: name,
                metresFromPrevious: d.metres, limitM: state.ai.maxAddDistanceM });
}

function showAddRefused(name, couldNotCheck) {
  $('#add-form').hidden = true;
  $('#add-refused').hidden = false;

  if (couldNotCheck) {
    $('#add-refused-title').textContent = 'We couldn’t check that one';
    $('#add-refused-name').textContent = '“' + name + '” may well be fine — we just could ' +
      'not reach the source we check against.';
    $('#add-refused-why').textContent = 'The services we use are free and shared, and they ' +
      'sometimes ask us to slow down. Nothing was added to your tour.';
    $('#add-refused-tip').textContent = 'Wait a few seconds and try the same place again.';
  } else {
    $('#add-refused-title').textContent = 'We can’t tell you about that one';
    $('#add-refused-name').textContent = 'We have no verified source for “' + name + '”.';
    $('#add-refused-why').textContent = 'Every stop’s story comes from a verified source. We ' +
      'couldn’t find one for this place, so adding it would give you a stop we’d have ' +
      'nothing to say about.';
    $('#add-refused-tip').textContent = 'Landmarks, museums, churches and monuments almost ' +
      'always work. Streets, shops and office buildings usually don’t.';
  }

  logEvent('feedback', '<b>Stop not added:</b> ' + escapeHtml(name) +
    (couldNotCheck ? ' — the source lookup was unavailable' : ' — nothing verified to tell'));
}

let pendingAdd = null;

/* ===================== sheets ===================== */
function openSheet(id) {
  $('#scrim').hidden = false;
  $('#' + id).hidden = false;
}
function closeSheet() {
  $('#scrim').hidden = true;
  $$('.sheet').forEach((s) => (s.hidden = true));
  /* v12 — an answer being read aloud goes quiet with the sheet that holds
     its pause button. Does nothing unless an answer actually has the
     voice, so the story player is never affected. */
  stopAnswerSpeech();
}

function openSources() {
  const stop = state.route[state.stopIndex];
  const n = getNarration(stop, state.variant);
  const list = $('#sources-list');
  list.innerHTML = '';
  if (!n.sources.length) {
    list.appendChild(el('li', '', '<span>No sources listed for this stop.</span>'));
  }
  n.sources.forEach((s) => {
    const li = document.createElement('li');
    li.appendChild(el('b', '', s.title));
    li.appendChild(el('span', '', s.publisher));
    const a = document.createElement('a');
    a.href = s.url; a.target = '_blank'; a.rel = 'noreferrer noopener';
    a.textContent = s.url;
    li.appendChild(a);
    list.appendChild(li);
  });
  openSheet('sheet-sources');
  logEvent('feedback', '<b>Sources opened</b> for ' + stop.name);
  logToServer({ action: 'open_sources', stopId: stop.id, stopName: stop.name });
}

/* The "See details" sheet is gone in v7. The stop list it used to hide now
   sits on the route screen itself — see renderRouteStops(). */

/* ===================== finish ===================== */

/* v13 — one sentence naming what the walk actually was.

   The stats line above it is numbers, and numbers are not what anyone
   remembers an hour later: "three of five stops" tells you nothing about
   your afternoon, while "Cloud Gate, the Art Institute and Buckingham
   Fountain" is the afternoon itself.

   Only stops actually visited are counted and named. Including a skipped
   stop here would be claiming credit for somewhere they walked past, which
   is the same mistake the stats line already had to be fixed for. */
const SMALL_NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six',
                       'seven', 'eight', 'nine', 'ten'];

function spokenCount(n) {
  return n <= 10 ? SMALL_NUMBERS[n] : String(n);
}

/* A lead line and the stops themselves. Every stop visited is named — the
   first version named three and counted the rest, which kept the recap to
   one sentence but meant the recap of a six-stop walk left half of it out.
   A bulleted list has no such ceiling, and the names are the whole point. */
function walkRecap() {
  /* Route order, not the order they were ticked off, so the list reads as
     the walk they took. */
  const names = state.route
    .filter((s) => state.visited.indexOf(s.name) >= 0)
    .map((s) => s.name);

  if (!names.length) {
    return {
      lead: state.route.length
        ? 'You skipped every stop this time, so there is nothing to look back on.'
        : '',
      names: []
    };
  }
  return {
    lead: 'You explored ' + spokenCount(names.length) +
          (names.length === 1 ? ' spot:' : ' spots:'),
    names: names
  };
}

function openFinish() {
  stopPlayback();
  /* Stop the walk animation as well. It calls arrive() when it completes,
     and arrive() reads state.route[state.stopIndex] — which no longer
     exists once the tour has ended. Left running, it threw seven seconds
     after the rating screen appeared. */
  if (state.walkTimer) { clearInterval(state.walkTimer); state.walkTimer = null; }
  $('#finish-title').textContent =
    (state.context.kind === 'activity' || state.context.kind === 'trip-area')
      ? state.planMeta.title + ' done!'
      : SIM.rating.title;

  /* Count only the stops actually done. This used to add up the whole planned
     route, so skipping four of five stops still claimed "about 57 minutes" —
     the time the tour would have taken if you hadn't skipped anything. */
  const done = state.route.filter((s) => state.visited.indexOf(s.name) >= 0);
  const doneMins = done.reduce(
    (a, s) => a + s.walkMinutes + (s.storyMinutes || state.prefs.perStop || 0), 0);

  $('#finish-stats').textContent = state.visited.length + ' of ' + state.route.length +
    ' stops · ' + (doneMins ? 'about ' + minutesLabel(doneMins) + ' · ' : '') +
    (state.skipped.length ? state.skipped.length + ' skipped' : 'nothing skipped');

  /* v13 — the same walk in words, then every stop by name. askLine() for
     the names because on a live tour they come from Wikipedia, and those
     are not ours to trust as markup. */
  const recap = walkRecap();
  const list = $('#finish-recap-list');
  $('#finish-recap-lead').textContent = recap.lead;
  list.innerHTML = '';
  recap.names.forEach((n) => list.appendChild(askLine('li', '', n)));
  list.hidden = !recap.names.length;
  $('#finish-recap').hidden = !recap.lead;
  $$('#stars .star').forEach((s) => { s.classList.remove('on'); s.setAttribute('aria-checked', 'false'); });
  $('#btn-submit').disabled = true;
  show('finish');
  logEvent('nav', '<b>Tour completed</b> — rating screen shown');
}

function submitRating() {
  state.comments = $('#finish-comments').value.trim();
  logEvent('rate', '<b>Tour rated:</b> ' + state.rating + '/5' +
    (state.comments ? ' — “' + escapeHtml(state.comments) + '”' : ''));
  logToServer({ action: 'rate_tour', value: state.rating, comments: state.comments,
                stopsVisited: state.visited, stopsSkipped: state.skipped,
                narrationEdits: state.narrationEdits, aiCalls: state.ai.calls,
                aiCostUsd: Number(state.ai.costUsd.toFixed(6)) });

  // launched from a saved trip: tick the activity off and go back to the trip
  // v13 — a planned day ticks off the same way a curated activity does
  if (state.context.kind === 'activity' || state.context.kind === 'trip-area') {
    completeActivity();
    return;
  }

  renderProfile();
  $('#thanks-line').textContent = SIM.rating.thanks[String(state.rating)] || 'Thank you.';
  const box = $('#thanks-summary');
  box.innerHTML = '';
  const t = routeTotals();
  const lines = [
    ['Tour', state.planMeta.title],
    ['Stops completed', state.visited.length + ' of ' + state.route.length],
    ['Planned length', t.total + ' min'],
    ['Narration edits', state.narrationEdits],
    ['Rating', state.rating + ' / 5']
  ];
  if (state.comments) lines.push(['Comments', state.comments]);
  lines.forEach(([k, v]) => {
    // the last row is the visitor's own comment
    box.appendChild(el('div', '', '<b>' + k + ':</b> ' + escapeHtml(String(v))));
  });
  box.appendChild(el('div', '', '<b>Stored:</b> nothing — this prototype keeps no database.'));
  show('thanks');
}

/* =====================================================================
   TRIP PLANNING — steps 1.1, 7, 8 and 8.1
   Only reachable when logged in. A trip holds days; a day holds
   activities; an activity is one tour, built only when it is launched.
   ===================================================================== */

/* ---------- shared "the AI is thinking" animation ---------- */
function runGenerating(screenId, msgSel, waveSel, messages, done) {
  show(screenId);
  buildWave($(waveSel), 40);
  let i = 0;
  $(msgSel).textContent = messages[0];
  const iv = setInterval(() => {
    i++;
    if (i < messages.length) {
      $(msgSel).textContent = messages[i];
      const bars = $(waveSel).children;
      for (let b = 0; b < bars.length; b++) {
        bars[b].classList.toggle('played', b < bars.length * ((i + 1) / messages.length));
      }
    } else {
      clearInterval(iv);
      done();
    }
  }, 700);
}

/* ---------- small trip helpers ---------- */
function tripById(id) { return state.trips.filter((t) => t.id === id)[0]; }

function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

/* v13 — a curated day is a list of activity ids, a live day is a list of
   neighbourhoods. Both are "things to do on this day", so everything that
   counts progress asks for the ids through here and does not care which. */
/* "2 of 3 neighbourhoods" for a planned trip, "2 of 3 activities" for a
   curated Chicago one. Same count, honest noun. */
function tripItemLabel(trip, n) {
  return trip.live ? plural(n, 'neighbourhood') : plural(n, 'activity', 'activities');
}

function dayItemIds(day) {
  if (day.areas) return day.areas.map((a) => a.id);
  return day.activityIds || [];
}

function tripCounts(trip) {
  let total = 0, done = 0;
  trip.days.forEach((d) => {
    const ids = dayItemIds(d);
    total += ids.length;
    done += ids.filter((a) => d.completed.indexOf(a) >= 0).length;
  });
  return { total: total, done: done };
}

function daysCompleted(trip) {
  return trip.days.filter((d) => {
    const ids = dayItemIds(d);
    return ids.length > 0 && ids.every((a) => d.completed.indexOf(a) >= 0);
  }).length;
}

function tripName(cityLabel, days) {
  const shortCity = cityLabel.split(',')[0].trim();
  const pattern = SIM.tripNaming[String(days)] || SIM.tripNaming.default;
  return pattern.replace('{city}', shortCity).replace('{days}', days);
}

/* ---------- step 1.1: the hub ---------- */
function openHub() {
  $('#hub-greeting').textContent = 'Hi ' + titleCase(state.account.split('@')[0]);
  const n = state.trips.length;
  const pending = state.trips.filter((t) => {
    const c = tripCounts(t);
    return c.done < c.total;
  }).length;
  $('#hub-trips-sub').textContent = n
    ? n + ' saved · ' + (pending ? pending + ' still in progress' : 'all complete')
    : 'Nothing saved yet';
  show('hub');
}

/* Where the location-confirm screen leads depends on who sent the user there. */
function afterLocationConfirmed() {
  // v13 — a planned day: check the visitor is close enough before building
  if (state.context.kind === 'trip-area') { startPlannedArea(); return; }
  // v13 — a saved Chicago activity, now measured from the real position too
  if (state.context.kind === 'activity') { startSavedActivity(); return; }
  renderPrefsScreen();
  show('prefs');
}

/* ---------- step 7: saved trips ---------- */
function renderTrips() {
  const box = $('#trips-list');
  box.innerHTML = '';
  if (!state.trips.length) {
    box.appendChild(el('p', 'body-sm', 'No saved trips yet. Plan one and it will show up here.'));
    return;
  }
  state.trips.forEach((trip) => {
    const c = tripCounts(trip);
    const done = c.total > 0 && c.done === c.total;
    const card = el('button', 'trip-card' + (done ? ' done' : ''));
    card.type = 'button';
    card.appendChild(el('b', '', escapeHtml(trip.name) +
      (done ? '<span class="trip-badge">complete</span>' : '')));
    card.appendChild(el('span', 'trip-meta',
      trip.region + ' · ' + trip.days.length + ' day' + (trip.days.length === 1 ? '' : 's')));
    const bar = el('div', 'trip-bar');
    const fill = document.createElement('i');
    fill.style.width = (c.total ? (c.done / c.total) * 100 : 0) + '%';
    bar.appendChild(fill);
    card.appendChild(bar);
    card.appendChild(el('span', 'trip-count',
      daysCompleted(trip) + ' of ' + plural(trip.days.length, 'day') + ' complete · ' +
      c.done + ' of ' + tripItemLabel(trip, c.total) + ' done'));
    card.addEventListener('click', () => openTripDetail(trip.id));
    box.appendChild(card);
  });
}

function openTripDetail(id) {
  const trip = tripById(id);
  if (!trip) return;
  state.currentTripId = id;

  $('#trip-name').textContent = trip.name;
  $('#trip-region').textContent = trip.region;
  const c = tripCounts(trip);
  $('#trip-progress').style.width = (c.total ? (c.done / c.total) * 100 : 0) + '%';
  $('#trip-progress-label').textContent =
    daysCompleted(trip) + ' of ' + plural(trip.days.length, 'day') + ' complete · ' +
    c.done + ' of ' + tripItemLabel(trip, c.total) + ' done';

  const box = $('#trip-days');
  box.innerHTML = '';
  trip.days.forEach((day, di) => {
    const block = el('div', 'day-block');
    const head = el('div', 'day-head');
    head.appendChild(el('b', '', 'Day ' + (di + 1)));
    const ids = dayItemIds(day);
    const dayDone = ids.length > 0 && ids.every((a) => day.completed.indexOf(a) >= 0);
    head.appendChild(el('span', '', dayDone
      ? 'complete'
      : day.completed.length + ' of ' + ids.length + ' done'));
    block.appendChild(head);

    /* v13 — a live day lists neighbourhoods; a curated Chicago day lists
       hand-written activities. Both are tapped to start. */
    if (day.areas) {
      day.areas.forEach((area) => {
        const complete = day.completed.indexOf(area.id) >= 0;
        const b = el('button', 'activity' + (complete ? ' complete' : ''));
        b.type = 'button';
        b.appendChild(el('span', 'act-check', '✓'));
        const body = el('div', 'act-body');
        body.appendChild(askLine('span', 'act-name', area.name));
        body.appendChild(askLine('span', 'act-sub', area.placesNearby
          ? 'About ' + area.placesNearby + ' places nearby · stops chosen when you start'
          : 'Stops chosen when you start'));
        b.appendChild(body);
        b.appendChild(el('span', 'act-go', complete ? '↺' : '›'));
        b.addEventListener('click', () => launchArea(trip.id, di, area.id));
        block.appendChild(b);
      });
    } else {
      day.activityIds.forEach((aid) => {
        const act = SIM.activities[aid];
        if (!act) return;
        const complete = day.completed.indexOf(aid) >= 0;
        const b = el('button', 'activity' + (complete ? ' complete' : ''));
        b.type = 'button';
        b.appendChild(el('span', 'act-check', '✓'));
        const body = el('div', 'act-body');
        body.appendChild(el('span', 'act-name', act.name));
        body.appendChild(el('span', 'act-sub',
          act.blurb + ' · about ' + activityMinutes(act, trip.preferences) + ' min'));
        b.appendChild(body);
        b.appendChild(el('span', 'act-go', complete ? '↺' : '›'));
        b.addEventListener('click', () => launchActivity(trip.id, di, aid));
        block.appendChild(b);
      });
    }
    box.appendChild(block);
  });

  const allDone = c.total > 0 && c.done === c.total;
  const rated = !!state.tripRatings[trip.id];
  $('#trip-done-note').hidden = !allDone;
  if (allDone) {
    $('#trip-done-note').textContent = rated
      ? 'You rated this trip ' + state.tripRatings[trip.id].rating + '/5. Thanks.'
      : 'Every activity is done. Tell us how the planning went.';
  }
  $('#btn-trip-rate').hidden = !allDone || rated;
  show('trip-detail');
}

/* ---------- launching one activity as a tour ---------- */
function launchActivity(tripId, dayIndex, activityId) {
  const trip = tripById(tripId);
  const act = SIM.activities[activityId];
  if (!trip || !act) return;

  state.context = { kind: 'activity', tripId: tripId, dayIndex: dayIndex, activityId: activityId };
  state.currentTripId = tripId;

  // the trip's saved preferences drive this tour
  state.prefs = Object.assign({}, state.prefs, {
    tourType: 'neighborhood',
    hours: trip.preferences.hoursPerDay,
    minutes: 0,
    focus: trip.preferences.focus.slice(),
    perStop: trip.preferences.perStop,
    persona: trip.preferences.persona,
    format: trip.preferences.format,
    comments: trip.preferences.comments || ''
  });

  // fresh counters for this tour
  stopPlayback();
  if (state.walkTimer) { clearInterval(state.walkTimer); state.walkTimer = null; }
  state.route = []; state.stopIndex = 0; state.visited = []; state.skipped = [];
  state.removedStops = []; state.addedStops = []; state.narrationEdits = 0;
  state.rating = null; state.comments = ''; state.variant = 'base'; state.speed = 1; state.reviseFrom = '';
  state.qa = {}; state.askBusy = false;   // v12 — questions belong to one tour
  state.mode = trip.preferences.format === 'text' ? 'text' : 'audio';
  $('#finish-comments').value = '';

  /* The curated stops are Chicago-only, so no live position is wanted for
     the route itself — but we still need to know where the VISITOR is. */
  state.originCoords = null;
  state.liveStops = {};

  logEvent('nav', '<b>Activity launched:</b> ' + escapeHtml(act.name) +
    ' (' + escapeHtml(trip.name) + ')' +
    ' — finding where you are first');
  renderProfile();

  /* v13 — ask, don't assert. This used to paint "This activity starts at
     The Art Institute of Chicago" and show a confirm button, which told
     the visitor where the tour begins rather than finding out where THEY
     are. A saved activity is opened days after it was planned, possibly
     from another city, so the one thing the app cannot assume is that the
     visitor is standing at the start of it. */
  startLocation();
}

/* The real position of a curated activity: its first stop. The hand-written
   startLocation is only a label and a point on the drawn map, but the stops
   themselves were geocoded in v8, so there IS something real to measure
   against — which is what makes the distance check below possible. */
function activityPoint(act) {
  const stops = resolveStops(act.stopIds);
  for (const s of stops) {
    const p = stopPoint(s);
    if (p) return p;
  }
  return null;
}

/* Called from afterLocationConfirmed() for a saved Chicago activity. Same
   bar as a planned day: close enough to walk, or not started. */
function startSavedActivity() {
  const act = SIM.activities[state.context.activityId];
  const trip = tripById(state.context.tripId);
  if (!act || !trip) { openHub(); return; }

  const pos = state.userPosition;
  const target = activityPoint(act);
  const limit = maxStartMetres();
  const metres = (pos && target) ? Math.round(metresBetween(pos, target)) : null;

  if (metres !== null && metres > limit) {
    $('#too-far-title').textContent = 'You\'re too far from ' + act.name;
    $('#too-far-body').textContent =
      act.name + ' starts about ' + distanceLabel(metres) + ' away' +
      (metres / 80 >= 60 ? '' : ', roughly ' + Math.round(metres / 80) + ' minutes on foot') +
      '. We only start a tour when you\'re within ' + Math.round(limit / 80) +
      ' minutes\' walk of it' + (pos.label ? ', and you\'re at ' + pos.label : '') + '.';
    logEvent('nav', '<b>Too far to start:</b> ' + escapeHtml(act.name) + ' is ' +
      distanceLabel(metres) + ' away — refused');
    logToServer({ action: 'start_refused_too_far', activity: act.name, tripId: trip.id,
                  day: state.context.dayIndex + 1, metresAway: metres,
                  limitMetres: limit, from: pos.label || null });
    renderProfile();
    openTripDetail(trip.id);
    openSheet('sheet-too-far');
    return;
  }

  runGenerating('generating', '#gen-message', '#gen-wave', SIM.generationMessages, () => {
    buildActivityRoute(act, trip.preferences);
    logEvent('nav', '<b>Route generated:</b> ' + act.name + ' — ' +
      state.route.length + ' stops, ' + routeTotals().total + ' min' +
      (metres === null ? '' : ' · ' + distanceLabel(metres) + ' from you'));
    logToServer({ action: 'start_saved_activity', activity: act.name, tripId: trip.id,
                  day: state.context.dayIndex + 1, metresAway: metres });
    renderProfile();
    openRoute();
  });
}

function completeActivity() {
  const ctx = state.context;
  const trip = tripById(ctx.tripId);
  // v13 — a planned day is ticked off by its area id, a curated one by activity id
  const doneId = ctx.kind === 'trip-area' ? ctx.areaId : ctx.activityId;
  const label = ctx.kind === 'trip-area'
    ? ctx.area
    : (SIM.activities[ctx.activityId] || {}).name;
  if (trip) {
    const day = trip.days[ctx.dayIndex];
    if (day && doneId && day.completed.indexOf(doneId) < 0) day.completed.push(doneId);
    logEvent('feedback', '<b>Day ticked off:</b> ' + escapeHtml(String(label)) +
      ' in ' + escapeHtml(trip.name));
  }
  state.context = { kind: 'instant' };
  renderProfile();
  if (trip) openTripDetail(trip.id); else show('trips');
}

/* ---------- rating the trip planning itself ---------- */
function openTripRating() {
  const trip = tripById(state.currentTripId);
  if (!trip) return;
  const c = tripCounts(trip);
  $('#trip-rating-title').textContent = SIM.tripRating.title;
  $('#trip-rating-subtitle').textContent = SIM.tripRating.subtitle;
  $('#trip-rating-prompt').textContent = SIM.tripRating.prompt;
  $('#trip-rating-stats').textContent =
    trip.name + ' · ' + trip.days.length + ' days · ' + c.total + ' tours';
  $$('#trip-stars .star').forEach((s) => {
    s.classList.remove('on');
    s.setAttribute('aria-checked', 'false');
  });
  state.pendingTripRating = null;
  $('#btn-trip-submit').disabled = true;
  show('trip-rating');
}

function submitTripRating() {
  const trip = tripById(state.currentTripId);
  const comments = $('#trip-comments').value.trim();
  state.tripRatings[trip.id] = { rating: state.pendingTripRating, comments: comments };
  logEvent('rate', '<b>Trip planning rated:</b> ' + state.pendingTripRating + '/5 for ' +
    escapeHtml(trip.name) + (comments ? ' — “' + escapeHtml(comments) + '”' : ''));
  renderProfile();
  $('#trip-comments').value = '';
  renderTrips();
  show('trips');
}

/* =====================================================================
   Step 8 — trip preferences, all on one scrollable screen.
   Same questions and options as before; only the layout changed.
   ===================================================================== */
function cityPicker() {
  const wrap = el('div');
  const f = el('label', 'field');
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Start typing a city…';
  input.autocomplete = 'off';
  input.value = state.tripPrefs.cityLabel || '';
  f.appendChild(input);
  wrap.appendChild(f);

  const list = el('div', 'autocomplete');
  wrap.appendChild(list);

  function draw(q) {
    list.innerHTML = '';
    if (state.tripPrefs.cityId || state.tripPrefs.coords) return;  // already chosen

    /* Chicago keeps its shortcut because it has hand-written material no
       lookup can match. The other four used to go to a waitlist screen;
       from v13 they are planned live like anywhere else. */
    const canPlanLive = discoveryAvailable();
    const hits = SIM.cities.filter((c) => !q || c.label.toLowerCase().includes(q));
    hits.forEach((c) => {
      const b = el('button', '', escapeHtml(c.label) + '<small>' +
        (c.live ? 'Hand-checked stops'
                : (canPlanLive ? 'Planned live from sources' : 'Needs the live app')) +
        '</small>');
      b.type = 'button';
      b.addEventListener('click', () => {
        /* The single-file build has no server behind it, so there is
           nothing to look a city up with. Say so rather than letting the
           fetch fail with a network error. */
        if (!c.live && !canPlanLive) {
          list.innerHTML = '';
          list.appendChild(el('p', 'caption',
            'Planning ' + escapeHtml(c.label) + ' needs the live app — this preview only has ' +
            'the hand-written Chicago trip. Pick Chicago to see how a plan works.'));
          return;
        }
        if (c.live) {
          state.tripPrefs.cityId = c.id;
          state.tripPrefs.cityLabel = c.label;
          state.tripPrefs.coords = null;
          input.value = c.label;
          list.innerHTML = '';
          logEvent('pref', '<b>City</b> ' + c.label + ' — hand-checked material');
          renderProfile();
          updateSectionValues('#trip-prefs-sections', TRIP_SECTIONS);
          refreshTripCta();
        } else {
          lookUpCity(c.label);      // one of the five, but planned live
        }
      });
      list.appendChild(b);
    });

    /* v13 — anywhere else. Same "Search anywhere" the tour screen has had
       since v8, so a trip is no longer limited to a list of five. */
    if (q.length >= 3 && discoveryAvailable()) {
      const b = el('button', '', '<b>Search anywhere:</b> ' + escapeHtml(input.value.trim()) +
        '<small>Look this city up and plan a trip there</small>');
      b.type = 'button';
      b.addEventListener('click', () => lookUpCity(input.value.trim()));
      list.appendChild(b);
    } else if (!hits.length) {
      list.appendChild(el('p', 'caption', q.length < 3
        ? 'Type at least three letters to search anywhere.'
        : 'No city by that name.'));
    }
  }

  function lookUpCity(query) {
    list.innerHTML = '';
    list.appendChild(el('p', 'caption', 'Looking up “' + escapeHtml(query) + '”…'));
    fetch('/api/locate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: query })
    })
      .then((r) => r.json())
      .then((res) => {
        if (!res.ok) {
          list.innerHTML = '';
          list.appendChild(el('p', 'caption', res.reason === 'not_found'
            ? 'We could not find that city. Try its name on its own.'
            : 'The place lookup is unavailable right now.'));
          return;
        }
        state.tripPrefs.cityId = null;
        state.tripPrefs.cityLabel = res.label;
        state.tripPrefs.coords = { lat: res.lat, lon: res.lon,
                                   country: res.country || null,
                                   countryCode: res.countryCode || null };
        input.value = res.label;
        list.innerHTML = '';
        logEvent('pref', '<b>City</b> ' + escapeHtml(res.label) +
          ' — planned live from sources');
        renderProfile();
        updateSectionValues('#trip-prefs-sections', TRIP_SECTIONS);
        refreshTripCta();
      })
      .catch(() => {
        list.innerHTML = '';
        list.appendChild(el('p', 'caption', 'Could not reach the local server.'));
      });
  }

  input.addEventListener('input', () => {
    // typing clears the selection — a city has to be picked or looked up
    state.tripPrefs.cityId = null;
    state.tripPrefs.coords = null;
    state.tripPrefs.cityLabel = input.value;
    updateSectionValues('#trip-prefs-sections', TRIP_SECTIONS);
    refreshTripCta();
    draw(input.value.trim().toLowerCase());
  });

  draw('');
  return wrap;
}

const TRIP_SECTIONS = [
  {
    id: 'city',
    title: 'Which city?',
    help: 'Choose from the list — we only plan cities our guides have verified.',
    value: () => state.tripPrefs.cityId ? '✓' : 'required',
    render: () => cityPicker()
  },
  {
    id: 'days',
    title: 'How many days?',
    help: 'We spread the city across them rather than cramming.',
    value: () => plural(state.tripPrefs.days, 'day'),
    // 1-4 then 5-7, so no button is left alone stretching the full width
    render: () => tapRow(DAY_CHOICES,
      () => state.tripPrefs.days,
      (k) => { state.tripPrefs.days = k; },
      () => tripPrefChanged(1),
      [4, 3])
  },
  {
    id: 'hoursPerDay',
    title: 'How much time per day?',
    help: 'For touring. We leave the rest of your day alone.',
    value: () => state.tripPrefs.hoursPerDay + ' h a day',
    // 2-4 then 5-6; before this "6 h" sat alone across the whole screen
    render: () => tapRow(HOURS_PER_DAY_CHOICES,
      () => state.tripPrefs.hoursPerDay,
      (k) => { state.tripPrefs.hoursPerDay = k; },
      () => tripPrefChanged(2),
      [3, 2])
  },
  {
    id: 'focus',
    title: 'Your interests',
    help: 'Tap as many as you like. This decides which areas we pick.',
    value: () => state.tripPrefs.focus.length + ' selected',
    /* v13 — the trip questionnaire had no "Other" box, so the one interest
       field a visitor can write in their own words existed on the tour side
       only. Same control, same 100 characters, now reaching the planner. */
    render: () => focusChips(() => state.tripPrefs.focus, () => tripPrefChanged(3), {
      get: () => state.tripPrefs.focusOther,
      set: (v) => { state.tripPrefs.focusOther = v; }
    })
  },
  {
    id: 'perStop',
    title: 'How detailed should explanations be?',
    help: 'Average time per stop. You can stretch or trim any single story later.',
    value: () => state.tripPrefs.perStop + ' min a stop',
    render: () => segmented(PER_STOP_CHOICES,
      () => state.tripPrefs.perStop,
      (k) => { state.tripPrefs.perStop = k; },
      () => tripPrefChanged(4))
  },
  {
    id: 'persona',
    title: 'Your storytelling style',
    help: 'This sets pace and depth across the whole trip.',
    value: () => '',
    render: () => optionList(PERSONAS.map((p) => ({ key: p.key, label: p.label })),
      () => state.tripPrefs.persona,
      (k) => { state.tripPrefs.persona = k; },
      () => tripPrefChanged(5))
  },
  {
    id: 'format',
    title: 'Listen or read?',
    help: 'You can switch at any stop.',
    value: () => titleCase(state.tripPrefs.format),
    render: () => segmented(FORMAT_CHOICES,
      () => state.tripPrefs.format,
      (k) => { state.tripPrefs.format = k; },
      () => tripPrefChanged(6))
  },
  {
    id: 'comments',
    title: 'Anything else?',
    help: 'Optional. Everything above is tap-only; this is the one box you can type in.',
    value: () => state.tripPrefs.comments ? 'added' : 'optional',
    render: () => noteBox('e.g. arriving late on day one, travelling with kids…',
      () => state.tripPrefs.comments,
      (v) => { state.tripPrefs.comments = v; },
      () => tripPrefChanged(7))
  }
];

function tripPrefChanged(index) {
  const s = TRIP_SECTIONS[index];
  updateSectionValues('#trip-prefs-sections', TRIP_SECTIONS);
  logEvent('pref', '<b>' + s.title + '</b> ' + tripPrefSummary(s));
  renderProfile();
  refreshTripCta();
}

function tripPrefSummary(s) {
  if (s.id === 'focus') return state.tripPrefs.focus.map(titleCase).join(', ') || '(none)';
  if (s.id === 'persona') return PERSONAS.filter((p) => p.key === state.tripPrefs.persona)[0].label;
  if (s.id === 'comments') return escapeHtml(state.tripPrefs.comments) || '(cleared)';
  return s.value();
}

function refreshTripCta() {
  // v13 — either a curated city, or any city we have looked up and geocoded
  const ok = !!state.tripPrefs && (!!state.tripPrefs.cityId || !!state.tripPrefs.coords);
  $('#btn-build-my-trip').disabled = !ok;
  $('#trip-prefs-hint').hidden = ok;
}

const TRIP_PREF_DEFAULTS = {
  days: 2, hoursPerDay: 4, focus: ['history', 'architecture'],
  perStop: 5, persona: 'must-sees', format: 'audio'
};

function startTripWizard() {
  state.tripPrefs = {
    cityId: null, cityLabel: '',
    coords: null,                 // v13 — set for any city planned live
    focusOther: '',               // v13 — the typed interest, as on the tour side
    days: TRIP_PREF_DEFAULTS.days,
    hoursPerDay: TRIP_PREF_DEFAULTS.hoursPerDay,
    focus: TRIP_PREF_DEFAULTS.focus.slice(),
    perStop: TRIP_PREF_DEFAULTS.perStop,
    persona: TRIP_PREF_DEFAULTS.persona,
    format: TRIP_PREF_DEFAULTS.format,
    comments: ''
  };
  logEvent('nav', '<b>Trip planning started</b>');
  renderTripPrefsScreen();
  show('trip-prefs');
}

function renderTripPrefsScreen() {
  renderSections('#trip-prefs-sections', TRIP_SECTIONS);
  refreshTripCta();
  renderProfile();
}

/* ---------- a city we haven't verified ---------- */
function showWaitlist() {
  const label = state.tripPrefs.cityLabel;
  $('#waitlist-title').textContent = SIM.waitlist.title.replace('{city}', label.split(',')[0]);
  $('#waitlist-body').textContent = SIM.waitlist.body;
  $('#btn-waitlist').textContent = SIM.waitlist.cta;
  $('#btn-waitlist').disabled = false;
  $('#waitlist-confirm').hidden = true;
  logEvent('feedback', '<b>City not available:</b> ' + label + ' — waitlist shown');
  show('waitlist');
}

/* ---------- step 8.1: build and edit the trip ---------- */
function buildTrip() {
  const p = state.tripPrefs;
  const budget = p.hoursPerDay * 60;

  const all = Object.keys(SIM.activities)
    .map((id) => Object.assign({ id: id }, SIM.activities[id]))
    .filter((a) => a.city === p.cityId);

  // rank by how many of the user's interests the area covers
  all.forEach((a) => { a._score = a.tags.filter((t) => p.focus.indexOf(t) >= 0).length; });
  all.sort((a, b) => b._score - a._score);

  const perDay = Math.max(1, Math.ceil(all.length / p.days));
  const pool = all.slice();
  const days = [];

  for (let d = 0; d < p.days; d++) {
    const day = { activityIds: [], completed: [] };
    let used = 0;
    while (pool.length && day.activityIds.length < perDay) {
      const mins = activityMinutes(pool[0], p);
      if (day.activityIds.length && used + mins > budget) break;
      const a = pool.shift();
      day.activityIds.push(a.id);
      used += mins;
    }
    days.push(day);
  }

  const city = SIM.cities.filter((c) => c.id === p.cityId)[0];
  state.draftTrip = {
    id: 'trip-' + Date.now(),
    name: tripName(city.label, p.days),
    city: p.cityId,
    region: city.label,
    preferences: {
      hoursPerDay: p.hoursPerDay, focus: p.focus.slice(), perStop: p.perStop,
      persona: p.persona, format: p.format, comments: p.comments
    },
    days: days
  };
}

/* =====================================================================
   v13 — BUILDING A TRIP IN ANY CITY

   Until v13 this was buildTrip() above: eight hand-written Chicago areas,
   filtered by tag overlap and dealt evenly across the days. Chicago still
   uses exactly that (it has material nobody else has), but any other city
   now goes to /api/plan-trip, where:

     - the places come from real lookups and the honesty gate,
     - the model names the neighbourhoods and says why each suits you,
     - and ARITHMETIC decides which place belongs to which day, so the
       model cannot put the right museum in the wrong neighbourhood.
   ===================================================================== */

/* Chicago keeps the curated catalogue; everywhere else is planned live. */
function tripTierFor(prefs) {
  if (!discoveryAvailable()) return 'curated';
  if (prefs.cityId === 'chicago') return 'curated';
  return prefs.coords ? 'live' : 'curated';
}

function generateTrip() {
  const p = state.tripPrefs;
  state.tripBlocked = null;

  show('trip-generating');
  buildWave($('#trip-gen-wave'), 40);
  const msgs = SIM.tripGenerationMessages;
  let i = 0;
  $('#trip-gen-message').textContent = msgs[0];
  const ticker = setInterval(() => {
    i++;
    if (i >= msgs.length) return;
    $('#trip-gen-message').textContent = msgs[i];
    const bars = $('#trip-gen-wave').children;
    for (let b = 0; b < bars.length; b++) {
      bars[b].classList.toggle('played', b < bars.length * ((i + 1) / msgs.length));
    }
  }, 700);

  /* Same race as the tour: the animation and the real work run together
     and whichever finishes last wins, so a slow lookup never shows an
     empty screen and a fast one never cuts the animation off mid-sentence.
     A city-wide plan is the slowest thing in the app — a dozen Wikipedia
     requests plus a model call — so this matters more here than anywhere. */
  const animation = new Promise((done) => setTimeout(done, msgs.length * 700));
  const work = tripTierFor(p) === 'live'
    ? buildLiveTrip()
    : Promise.resolve(buildTrip());

  Promise.all([work, animation]).then(() => {
    clearInterval(ticker);
    renderProfile();
    if (state.tripBlocked) { showTripBlocked(); return; }
    const c = tripCounts(state.draftTrip);
    logEvent('nav', '<b>Trip built:</b> ' + state.draftTrip.name + ' — ' +
      state.draftTrip.days.length + ' days, ' + c.total + ' places');
    renderTripPlan();
    show('trip-plan');
  });
}

function buildLiveTrip() {
  const p = state.tripPrefs;
  return fetch('/api/plan-trip', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      lat: p.coords.lat, lon: p.coords.lon,
      city: p.cityLabel,
      country: p.coords.country || null,
      countryCode: p.coords.countryCode || null,
      days: p.days,
      hoursPerDay: p.hoursPerDay,
      perStop: p.perStop,
      prefs: {
        focus: p.focus.slice(),
        focusOther: p.focusOther || '',        // v13
        personaLabel: personaLabel(p.persona),
        tourType: 'neighborhood',
        perStop: p.perStop,
        format: p.format,
        comments: p.comments
      }
    })
  })
    .then((r) => r.json())
    .then((res) => {
      if (!res.ok || !res.days || !res.days.length) {
        blockTrip((res && res.reason) || 'unknown', tripFailureText(res && res.reason));
        return;
      }
      applyLiveTrip(res);
    })
    .catch((e) => blockTrip('server_unreachable',
      'we could not reach the local server (' + e.message + ')'));
}

/* The live plan, in the same shape the saved-trip screens already read —
   so renderTrips, openTripDetail and the ratings flow need no changes. The
   difference is that a day carries an `area` with coordinates and its own
   places, instead of pointing at a hand-written activity id. */
function applyLiveTrip(res) {
  const p = state.tripPrefs;
  state.draftTrip = {
    id: 'trip-' + Date.now(),
    name: tripName(p.cityLabel, res.days.length),
    city: null,                       // not one of the curated cities
    cityLabel: p.cityLabel,
    region: p.cityLabel,
    live: true,
    coords: { lat: p.coords.lat, lon: p.coords.lon,
              country: p.coords.country || null,
              countryCode: p.coords.countryCode || null },
    planMeta: {
      areasRejected: res.areasRejected || [],
      areasTooThin: res.areasTooThin || [],
      askedForDays: res.askedForDays,
      areasPerDay: res.areasPerDay || 1,
      areasAsked: res.areasAsked || 0,
      lookupTrouble: !!res.lookupTrouble,
      requestId: res.requestId || null
    },
    preferences: {
      hoursPerDay: p.hoursPerDay, focus: p.focus.slice(),
      focusOther: p.focusOther || '',        // v13 — carried into each day's walk
      perStop: p.perStop,
      persona: p.persona, format: p.format, comments: p.comments
    },
    /* A day holds a LIST of neighbourhoods — however many the visitor's
       time budget bought, which is where areasPerDay comes from — and the
       visitor can move them between days afterwards, so the shape has to
       allow a day with three, or none. */
    days: res.days.map((d) => ({
      areas: (d.areas || []).map((a) => ({
        id: 'area-' + areaSlug(a.area),
        name: a.area,
        why: a.why || null,
        lat: a.lat, lon: a.lon,
        placesNearby: a.placesNearby || 0,
        placesAtLeast: !!a.placesAtLeast
      })),
      completed: []
    }))
  };

  const allAreas = res.days.reduce((n, d) => n + (d.areas || []).length, 0);
  logEvent('nav', '<b>Trip planned:</b> ' + escapeHtml(p.cityLabel) + ' — ' +
    res.days.length + ' day' + (res.days.length === 1 ? '' : 's') + ', ' +
    allAreas + ' neighbourhood' + (allAreas === 1 ? '' : 's') +
    ' (' + res.areasPerDay + ' a day from your ' + p.hoursPerDay + ' h at ' +
    p.perStop + ' min a stop): ' +
    escapeHtml(res.days.map((d) => (d.areas || []).map((a) => a.area).join(' + ')).join(' · ')));
  logToServer({ action: 'trip_planned', city: p.cityLabel, days: res.days.length,
                areasPerDay: res.areasPerDay, areasTotal: allAreas,
                areas: res.days.map((d) => (d.areas || []).map((a) => a.area)),
                requestId: res.requestId || null });
}

/* =====================================================================
   v13 — STARTING A PLANNED DAY

   You cannot start from the planning screen. A plan is made at a desk;
   a tour is walked. So starting happens from a SAVED trip, and it goes
   through the location screen first, because the app has to know where
   you actually are before it can tell you whether you can walk this.

   The check that follows is the point: a trip planned in Lisbon must not
   start from Chicago. If you are further than a half-hour walk from the
   neighbourhood, the tour is refused and you are told to get closer.
   ===================================================================== */
function launchArea(tripId, dayIndex, areaId) {
  const trip = tripById(tripId);
  if (!trip) return;
  const day = trip.days[dayIndex];
  const area = day && day.areas && day.areas.filter((a) => a.id === areaId)[0];
  if (!area) return;

  state.currentTripId = tripId;
  state.context = { kind: 'trip-area', tripId: tripId, dayIndex: dayIndex,
                    areaId: areaId, area: area.name };

  const tp = trip.preferences;
  state.prefs = {
    tourType: 'neighborhood',
    hours: Math.max(1, Math.floor(tp.hoursPerDay)), minutes: 0,
    focus: (tp.focus || []).slice(),
    focusOther: tp.focusOther || '',   // v13 — the typed interest reaches the walk too
    perStop: tp.perStop,
    persona: tp.persona,
    format: tp.format,
    comments: tp.comments || ''
  };
  state.mode = tp.format === 'text' ? 'text' : 'audio';

  // fresh counters, as launchActivity does for a curated day
  stopPlayback();
  if (state.walkTimer) { clearInterval(state.walkTimer); state.walkTimer = null; }
  state.route = []; state.stopIndex = 0; state.visited = []; state.skipped = [];
  state.removedStops = []; state.addedStops = []; state.narrationEdits = 0;
  state.rating = null; state.comments = ''; state.variant = 'base'; state.speed = 1;
  state.reviseFrom = ''; state.qa = {}; state.askBusy = false;
  state.liveStops = {};
  $('#finish-comments').value = '';

  logEvent('nav', '<b>Starting ' + escapeHtml(area.name) + '</b> — finding where you are first');
  renderProfile();
  startLocation();          // the real position; the check happens after it
}

/* How far from a planned neighbourhood you may be and still start it.
   Falls back to a half-hour walk at the 80 m a minute used everywhere. */
function maxStartMetres() {
  const m = state.ai && state.ai.maxStartDistanceM;
  return m || 2400;
}

/* Called from afterLocationConfirmed() once we know where the visitor is. */
function startPlannedArea() {
  const trip = tripById(state.context.tripId);
  const day = trip && trip.days[state.context.dayIndex];
  const area = day && day.areas && day.areas.filter((a) => a.id === state.context.areaId)[0];
  if (!area) { openHub(); return; }

  // the visitor's own position, which the location screen has just set
  const pos = state.userPosition || state.origin;
  const here = pos && isFinite(pos.lat) ? pos : null;
  const limit = maxStartMetres();
  const metres = here ? Math.round(metresBetween(here, area)) : null;
  const minutes = metres === null ? null : Math.max(1, Math.round(metres / 80));

  if (metres !== null && metres > limit) {
    /* Refused, and told why in distances rather than in an apology. This
       is the check that stops someone in Chicago starting a Lisbon day. */
    $('#too-far-title').textContent = 'You\'re too far from ' + area.name;
    $('#too-far-body').textContent =
      area.name + ' is about ' + distanceLabel(metres) + ' away' +
      (minutes >= 60 ? '' : ', roughly ' + minutes + ' minutes on foot') +
      '. We only start a day when you\'re within ' +
      Math.round(limit / 80) + ' minutes\' walk of it' +
      (here.label ? ', and you\'re at ' + here.label : '') + '.';
    logEvent('nav', '<b>Too far to start:</b> ' + escapeHtml(area.name) + ' is ' +
      distanceLabel(metres) + ' away — refused');
    logToServer({ action: 'start_refused_too_far', area: area.name,
                  tripId: trip.id, day: state.context.dayIndex + 1,
                  metresAway: metres, limitMetres: limit,
                  from: here.label || null });
    renderProfile();
    openTripDetail(trip.id);        // back to the trip, then explain over it
    openSheet('sheet-too-far');
    return;
  }

  /* Close enough. The tour is built around the NEIGHBOURHOOD, not around
     the visitor, so the stops are the ones they planned to see — they
     just have to be near enough to walk to them. */
  state.origin = {
    lat: area.lat, lon: area.lon,
    label: area.name + ', ' + (trip.cityLabel || trip.region),
    tier: 'live',
    country: (trip.coords && trip.coords.country) || null,
    countryCode: (trip.coords && trip.coords.countryCode) || null
  };
  state.originCoords = null;
  state.location = { label: state.origin.label,
                     detail: metres === null ? 'From your trip plan'
                                             : distanceLabel(metres) + ' from you',
                     coords: SIM.location.detected.coords };

  logEvent('nav', '<b>Starting ' + escapeHtml(area.name) + '</b>' +
    (metres === null ? '' : ' — ' + distanceLabel(metres) + ' from you, close enough to walk'));
  logToServer({ action: 'start_planned_area', area: area.name, tripId: trip.id,
                day: state.context.dayIndex + 1, metresAway: metres });
  renderProfile();
  generateTour();
}

const areaSlug = (s) => String(s).toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function blockTrip(reason, why) {
  state.tripBlocked = { reason: reason, why: why, city: state.tripPrefs.cityLabel };
  logEvent('nav', '<b>No trip built</b> — ' + escapeHtml(why));
  logToServer({ action: 'trip_blocked', reason: reason, why: why,
                city: state.tripPrefs.cityLabel });
}

function tripFailureText(reason) {
  switch (reason) {
    case 'nothing_nearby':
      return 'we could not find documented places around this city';
    case 'no_areas_usable':
      return 'none of the areas we found have enough around them to fill a day';
    case 'no_plan_from_model':
      return 'the planner could not give us a usable answer, twice';
    case 'ai_unavailable':
      return 'the AI is not running, and planning a new city needs it';
    case 'lookup_failed':
      return 'Wikipedia would not answer us just now — this is us, not the city';
    case 'discovery_off':
      return 'live discovery is switched off in config.json';
    case 'no_position':
      return 'we do not have coordinates for this city';
    default:
      return reason || 'the lookup failed';
  }
}

/* Reuses the waitlist screen, which until v13 existed only to block four
   cities we had no material for. Saying "we could not plan this one, and
   here is why" is a better use of it than a list of cities. */
function showTripBlocked() {
  const b = state.tripBlocked || {};
  const retryable = b.reason === 'lookup_failed' || b.reason === 'server_unreachable';
  $('#waitlist-title').textContent = retryable
    ? "We couldn't check just now"
    : "We can't plan " + (b.city || 'this city') + ' yet';
  $('#waitlist-body').textContent = 'We couldn\'t build a trip because ' +
    (b.why || 'the lookup failed') + '. ' + (retryable
      ? 'Nothing is wrong with the city — try again in a moment.'
      : 'Rather than invent places to fill the days, we\'d rather say so. ' +
        'Big cities almost always work; small towns often do not.');
  $('#btn-waitlist').hidden = !!retryable;
  $('#waitlist-confirm').hidden = true;
  show('waitlist');
}

function dayMinutes(day) {
  return day.activityIds.reduce((a, id) =>
    a + activityMinutes(SIM.activities[id], state.draftTrip.preferences), 0);
}

let dragFromTrip = null;

/* v13 — a live plan is areas and verified places, not hand-written
   activities, so it gets its own layout. Chicago still renders below. */
function renderLiveTripPlan(trip) {
  const m = trip.planMeta || {};
  $('#trip-plan-name').textContent = trip.name;
  $('#trip-plan-sub').textContent = trip.region + ' · ' + trip.days.length +
    (trip.days.length === 1 ? ' day · ' : ' days · ') +
    trip.preferences.hoursPerDay + 'h of touring a day';

  /* Say what the plan could not do, on the plan itself. A short day is us
     holding less about that part of the city, and the visitor should be
     told that rather than left to assume we looked everywhere. */
  const notes = [];
  if (m.askedForDays && trip.days.length < m.askedForDays) {
    notes.push('You asked for ' + m.askedForDays + ' days and we could fill ' +
      trip.days.length + '.');
  }
  if (m.areasRejected && m.areasRejected.length) {
    notes.push('We dropped ' + m.areasRejected.join(', ') +
      ' — we could not find ' + (m.areasRejected.length > 1 ? 'them' : 'it') + ' on the map.');
  }
  if (m.areasTooThin && m.areasTooThin.length) {
    notes.push('We also dropped ' + m.areasTooThin.join(', ') +
      ' — real place' + (m.areasTooThin.length > 1 ? 's' : '') +
      ', but we hold too little around ' + (m.areasTooThin.length > 1 ? 'them' : 'it') +
      ' to fill a day.');
  }
  $('#trip-plan-honesty').textContent = notes.join(' ');
  $('#trip-plan-honesty').hidden = !notes.length;
  $('#trip-plan-hint').textContent =
    'The stops for each day are chosen when you walk it, from sources we can show you.';
  $('#btn-add-to-day').textContent = '+ Add a neighbourhood';

  const box = $('#trip-plan-days');
  box.innerHTML = '';

  const lastDay = trip.days.length - 1;

  trip.days.forEach((day, di) => {
    const card = el('div', 'day-card');
    card.appendChild(askLine('p', 'day-no', 'Day ' + (di + 1)));

    if (!day.areas.length) {
      card.appendChild(askLine('p', 'day-empty',
        'Nothing planned. Move a neighbourhood up or down into this day, or add one.'));
      box.appendChild(card);
      return;
    }

    day.areas.forEach((area, ai) => {
      const row = el('div', 'area-row');

      const info = el('div', 'area-info');
      info.appendChild(askLine('h3', 'day-area', area.name));
      if (area.why) info.appendChild(askLine('p', 'day-why', area.why));
      /* A count, not a list of names. We know how many articles sit around
         this area, but not yet whether each one has enough behind it to be
         narrated — that gate runs when the day is walked. Naming a place
         before it has passed it is the one thing this app does not do. */
      if (area.placesNearby) {
        info.appendChild(askLine('p', 'day-count',
          (area.placesAtLeast ? 'At least ' : 'About ') + area.placesNearby +
          ' place' + (area.placesNearby === 1 ? '' : 's') +
          ' around here we may be able to tell you about.'));
      }
      row.appendChild(info);

      /* Same arrows as the stops on the route screen, and they cross day
         boundaries: up from the first of a day moves it to the end of the
         day before, down from the last moves it to the start of the next. */
      const controls = el('div', 'area-controls');
      const up = el('button', 'icon-btn', '▲');
      up.type = 'button';
      up.setAttribute('aria-label', 'Move ' + area.name + ' earlier');
      up.disabled = (di === 0 && ai === 0);
      up.addEventListener('click', () => moveArea(di, ai, -1));
      controls.appendChild(up);

      const down = el('button', 'icon-btn', '▼');
      down.type = 'button';
      down.setAttribute('aria-label', 'Move ' + area.name + ' later');
      down.disabled = (di === lastDay && ai === day.areas.length - 1);
      down.addEventListener('click', () => moveArea(di, ai, 1));
      controls.appendChild(down);

      const rm = el('button', 'remove', '−');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'Remove ' + area.name);
      rm.addEventListener('click', () => removeArea(di, ai));
      controls.appendChild(rm);

      row.appendChild(controls);
      card.appendChild(row);
    });

    box.appendChild(card);
  });
}

/* Reordering a plan. Moving past the top or bottom of a day moves the
   neighbourhood into the neighbouring day, which is what makes the arrows
   able to change WHICH day something falls on, not just its order. */
function moveArea(dayIndex, areaIndex, direction) {
  const trip = state.draftTrip;
  if (!trip) return;
  const days = trip.days;
  const from = days[dayIndex];
  const area = from.areas[areaIndex];
  if (!area) return;

  let toDay = dayIndex;
  let toIndex = areaIndex + direction;

  if (toIndex < 0) {
    if (dayIndex === 0) return;
    toDay = dayIndex - 1;
    toIndex = days[toDay].areas.length;        // on to the end of the day before
  } else if (toIndex > from.areas.length - 1) {
    if (dayIndex === days.length - 1) return;
    toDay = dayIndex + 1;
    toIndex = 0;                                // on to the start of the next day
  }

  from.areas.splice(areaIndex, 1);
  days[toDay].areas.splice(toIndex, 0, area);

  logEvent('edit', '<b>Reordered:</b> ' + escapeHtml(area.name) +
    (toDay === dayIndex ? ' within day ' + (dayIndex + 1)
                        : ' moved to day ' + (toDay + 1)));
  logToServer({ action: 'reorder_area', area: area.name,
                fromDay: dayIndex + 1, toDay: toDay + 1 });
  renderProfile();
  renderTripPlan();
}

/* =====================================================================
   v13 — adding a neighbourhood by hand.

   Held to the same two checks the model's own suggestions face: the
   geocoder must find it inside this city, and there must be something
   around it worth a visit. A name that fails either is refused with the
   reason, the way Add a stop refuses a place with no source.
   ===================================================================== */
function openAddArea() {
  const trip = state.draftTrip;
  if (!trip) return;
  $('#add-area-input').value = '';
  $('#add-area-form').hidden = false;
  $('#add-area-refused').hidden = true;
  $('#btn-confirm-add-area').disabled = true;
  $('#add-area-hint').textContent =
    'We\'ll check it exists and that there\'s something there to tell you about.';

  const sel = $('#add-area-day');
  sel.innerHTML = '';
  trip.days.forEach((d, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = 'Day ' + (i + 1) + (d.areas.length ? '' : ' (empty)');
    sel.appendChild(o);
  });

  openSheet('sheet-add-area');
  $('#add-area-input').focus();
}

function confirmAddArea() {
  const trip = state.draftTrip;
  const name = $('#add-area-input').value.trim();
  const di = Number($('#add-area-day').value) || 0;
  if (!trip || name.length < 2) return;

  $('#btn-confirm-add-area').disabled = true;
  $('#add-area-hint').textContent = 'Checking “' + name + '”…';

  fetch('/api/check-area', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      area: name,
      city: trip.cityLabel || trip.region,
      countryCode: (trip.coords && trip.coords.countryCode) || null,
      // v13 — so the server can check the match is actually in this city
      cityLat: (trip.coords && trip.coords.lat) || null,
      cityLon: (trip.coords && trip.coords.lon) || null
    })
  })
    .then((r) => r.json())
    .then((res) => {
      if (!res.ok) {
        showAddAreaRefused(name, res.reason, res);
        return;
      }
      const area = {
        id: 'area-' + areaSlug(res.area),
        name: res.area,
        why: null,                       // the visitor chose it; no reason to invent one
        lat: res.lat, lon: res.lon,
        placesNearby: res.placesNearby || 0,
        placesAtLeast: !!res.placesAtLeast,
        addedByHand: true
      };
      trip.days[di].areas.push(area);
      logEvent('edit', '<b>Neighbourhood added:</b> ' + escapeHtml(res.area) +
        ' to day ' + (di + 1) + ' — about ' + area.placesNearby + ' places nearby');
      logToServer({ action: 'add_area', area: res.area, day: di + 1,
                    placesNearby: area.placesNearby });
      renderProfile();
      closeSheet();
      renderTripPlan();
    })
    .catch((e) => showAddAreaRefused(name, 'server_unreachable', { message: e.message }));
}

function showAddAreaRefused(name, reason, res) {
  $('#add-area-form').hidden = true;
  $('#add-area-refused').hidden = false;
  $('#add-area-refused-title').textContent = reason === 'lookup_failed'
    ? "We couldn't check that one"
    : "We can't add " + name;
  const why = {
    not_found: 'We could not find a neighbourhood by that name in this city. Try the name a ' +
               'local would use, without the city after it.',
    stray: 'We found somewhere by that name, but not in this city — neighbourhood names ' +
           'repeat around the world. Try the name as it appears on a map here.',
    too_thin: 'That is a real place, but we hold too little around it to fill a day — ' +
              (res && res.placesNearby !== undefined
                ? 'about ' + res.placesNearby + ' nearby, and we need at least ' +
                  (res.needed || 3) + '.'
                : 'there is almost nothing nearby we could tell you about.'),
    lookup_failed: 'The lookup would not answer us just now. This is us, not the place — ' +
                   'try again in a moment.',
    server_unreachable: 'We could not reach the local server' +
                        (res && res.message ? ' (' + res.message + ')' : '') + '.'
  }[reason] || 'We could not add that one.';
  $('#add-area-refused-why').textContent = why;
  logEvent('edit', '<b>Neighbourhood refused:</b> ' + escapeHtml(name) + ' — ' + reason);
  logToServer({ action: 'add_area_refused', area: name, reason: reason });
}

function removeArea(dayIndex, areaIndex) {
  const trip = state.draftTrip;
  if (!trip) return;
  const gone = trip.days[dayIndex].areas.splice(areaIndex, 1)[0];
  if (!gone) return;
  logEvent('edit', '<b>Neighbourhood removed:</b> ' + escapeHtml(gone.name) +
    ' from day ' + (dayIndex + 1));
  logToServer({ action: 'remove_area', area: gone.name, day: dayIndex + 1 });
  renderProfile();
  renderTripPlan();
}

function renderTripPlan() {
  const trip = state.draftTrip;
  if (trip.live) { renderLiveTripPlan(trip); return; }   // v13
  const budget = trip.preferences.hoursPerDay * 60;
  $('#trip-plan-name').textContent = trip.name;
  $('#trip-plan-sub').textContent = trip.region + ' · ' + trip.days.length + ' days · ' +
    trip.preferences.hoursPerDay + 'h of touring a day';
  $('#trip-plan-honesty').hidden = true;
  $('#trip-plan-hint').textContent =
    'Drag ⠿ to reorder or move between days · tap − to remove';
  $('#btn-add-to-day').textContent = '+ Add an activity';   // the curated Chicago wording

  const box = $('#trip-plan-days');
  box.innerHTML = '';

  trip.days.forEach((day, di) => {
    const block = el('div', 'plan-day');
    block.dataset.day = di;

    const head = el('div', 'plan-day-head');
    head.appendChild(el('b', '', 'Day ' + (di + 1)));
    const mins = dayMinutes(day);
    const over = mins > budget;
    head.appendChild(el('span', over ? 'plan-over-budget' : '',
      minutesLabel(mins) + (over ? ' · over your ' + trip.preferences.hoursPerDay + ' h' : '')));
    block.appendChild(head);

    const ul = document.createElement('ul');
    if (!day.activityIds.length) {
      ul.appendChild(el('li', 'plan-empty', 'Nothing here yet — use + to add an activity.'));
    }
    day.activityIds.forEach((aid, ai) => {
      const act = SIM.activities[aid];
      const li = document.createElement('li');
      li.draggable = true;
      li.dataset.day = di;
      li.dataset.index = ai;

      li.appendChild(el('span', 'grip', '⠿'));
      const info = el('div', 'stop-info');
      info.appendChild(el('b', '', act.name));
      info.appendChild(el('span', '', act.blurb + ' · ' +
        activityMinutes(act, trip.preferences) + ' min'));
      li.appendChild(info);

      const rm = el('button', 'remove', '−');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'Remove ' + act.name);
      rm.addEventListener('click', (e) => {
        e.stopPropagation();
        day.activityIds.splice(ai, 1);
        logEvent('edit', '<b>Activity removed:</b> ' + act.name + ' from day ' + (di + 1));
        renderTripPlan();
      });
      li.appendChild(rm);

      li.addEventListener('dragstart', (e) => {
        dragFromTrip = { day: di, index: ai };
        li.classList.add('dragging');
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      });
      li.addEventListener('dragend', () => {
        dragFromTrip = null;
        li.classList.remove('dragging');
        $$('#trip-plan-days li, #trip-plan-days .plan-day').forEach((x) => x.classList.remove('over'));
      });
      li.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
        li.classList.add('over');
      });
      li.addEventListener('dragleave', () => li.classList.remove('over'));
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        moveActivity(dragFromTrip, di, ai);
      });

      ul.appendChild(li);
    });
    block.appendChild(ul);

    block.addEventListener('dragover', (e) => { e.preventDefault(); block.classList.add('over'); });
    block.addEventListener('dragleave', () => block.classList.remove('over'));
    block.addEventListener('drop', (e) => {
      e.preventDefault();
      moveActivity(dragFromTrip, di, day.activityIds.length);
    });

    box.appendChild(block);
  });

  const empty = trip.days.filter((d) => !d.activityIds.length).length;
  $('#trip-plan-note').hidden = !empty;
  if (empty) {
    $('#trip-plan-note').textContent = 'We only have ' +
      Object.keys(SIM.activities).filter((k) => SIM.activities[k].city === trip.city).length +
      ' verified areas in ' + trip.region.split(',')[0] +
      ', so ' + empty + ' day' + (empty === 1 ? ' has' : 's have') +
      ' nothing yet. Add your own with +, or drag activities across.';
  }
}

function moveActivity(from, toDay, toIndex) {
  if (!from) return;
  const days = state.draftTrip.days;
  const id = days[from.day].activityIds.splice(from.index, 1)[0];
  if (id === undefined) { renderTripPlan(); return; }
  let idx = toIndex;
  if (from.day === toDay && from.index < toIndex) idx--;
  if (idx < 0) idx = 0;
  if (idx > days[toDay].activityIds.length) idx = days[toDay].activityIds.length;
  days[toDay].activityIds.splice(idx, 0, id);
  dragFromTrip = null;
  logEvent('edit', '<b>Activity moved:</b> ' + SIM.activities[id].name +
    ' to day ' + (toDay + 1) + ', position ' + (idx + 1));
  renderTripPlan();
}

/* ---------- adding an activity to a day ---------- */
let pendingActivity = null;

function openAddActivity() {
  pendingActivity = null;
  const sel = $('#add-activity-day');
  sel.innerHTML = '';
  state.draftTrip.days.forEach((d, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = 'Day ' + (i + 1);
    sel.appendChild(o);
  });
  $('#add-activity-input').value = '';
  $('#add-activity-suggest').innerHTML = '';
  $('#btn-confirm-add-activity').disabled = true;
  openSheet('sheet-add-activity');
}

function renderActivitySuggestions(query) {
  const box = $('#add-activity-suggest');
  box.innerHTML = '';
  const q = query.trim().toLowerCase();
  if (!q) { $('#btn-confirm-add-activity').disabled = true; return; }
  const used = [];
  state.draftTrip.days.forEach((d) => d.activityIds.forEach((a) => used.push(a)));
  const hits = Object.keys(SIM.activities)
    .filter((id) => SIM.activities[id].city === state.draftTrip.city)
    .filter((id) => used.indexOf(id) < 0)
    .filter((id) => SIM.activities[id].name.toLowerCase().includes(q))
    .map((id) => Object.assign({ id: id }, SIM.activities[id]));

  if (!hits.length) {
    box.appendChild(el('p', 'caption', 'No match — it may already be in the trip.'));
    $('#btn-confirm-add-activity').disabled = true;
    return;
  }
  hits.forEach((a) => {
    const b = el('button', '', a.name + '<small>' + a.blurb + ' · ' +
      activityMinutes(a, state.draftTrip.preferences) + ' min</small>');
    b.type = 'button';
    b.addEventListener('click', () => {
      pendingActivity = a;
      $('#add-activity-input').value = a.name;
      $('#btn-confirm-add-activity').disabled = false;
      box.innerHTML = '';
    });
    box.appendChild(b);
  });
}

/* ---------- saving ---------- */
function finishPlanning() {
  const total = state.draftTrip.days.reduce((a, d) => a + dayItemIds(d).length, 0);
  if (!total) {
    $('#trip-plan-note').hidden = false;
    $('#trip-plan-note').textContent = state.draftTrip.live
      ? 'Add at least one neighbourhood before saving.'
      : 'Add at least one activity before saving.';
    return;
  }
  openSheet('sheet-confirm-finish');
}

/* v13 — renaming the trip.

   The name we generate ("New York weekend") describes the plan; it does not
   describe the reason for it. A month later, in a list of saved trips, the
   one a person recognises is "Mum's 60th". So the generated name is a
   starting point and this lets them replace it.

   Two small decisions worth recording:
   - The name is free text the visitor typed, so it goes in with textContent,
     never innerHTML. `askLine()` exists for the same reason elsewhere.
   - Renaming sets `nameEdited`, which confirmFinishPlanning() checks before
     it regenerates the name. Without that flag, pressing Finish planning
     would quietly undo the rename. */
function openRenameTrip() {
  const trip = state.draftTrip;
  if (!trip) return;
  const input = $('#rename-trip-input');
  input.value = trip.name || '';
  $('#rename-trip-hint').textContent =
    'Up to 60 characters. Leave it as it is and we\'ll keep the name we suggested.';
  $('#btn-save-trip-name').disabled = !input.value.trim();
  openSheet('sheet-rename-trip');
  input.focus();
  input.select();
}

function saveTripName() {
  const trip = state.draftTrip;
  if (!trip) return;
  const name = $('#rename-trip-input').value.trim().replace(/\s+/g, ' ').slice(0, 60);

  /* An empty name would leave a blank heading and an unfindable saved trip.
     Say so and keep the sheet open rather than silently keeping the old one. */
  if (!name) {
    $('#rename-trip-hint').textContent = 'A trip needs a name — type something to call it.';
    return;
  }
  if (name === trip.name) { closeSheet(); return; }

  const was = trip.name;
  trip.name = name;
  trip.nameEdited = true;

  logEvent('edit', '<b>Trip renamed:</b> ' + escapeHtml(was) + ' → ' + escapeHtml(name));
  logToServer({ action: 'trip_renamed', from: was, to: name, live: !!trip.live });

  closeSheet();
  renderTripPlan();
}

function confirmFinishPlanning() {
  const trip = state.draftTrip;

  /* v13 — moving the only neighbourhood out of a day leaves it empty.
     That is fine while planning, so it can be moved back; it is not fine
     in a saved trip, so empty days are dropped here and the rest
     renumber. The visitor is told if that happened. */
  if (trip.live) {
    const before = trip.days.length;
    trip.days = trip.days.filter((d) => d.areas.length > 0);
    if (trip.days.length !== before) {
      logEvent('edit', '<b>Dropped ' + (before - trip.days.length) +
        ' empty day' + (before - trip.days.length > 1 ? 's' : '') + '</b> when saving');
    }
    /* The generated name carries the day count, so it is regenerated here
       in case dropping empty days changed it. A name the visitor typed
       themselves is theirs, though, and survives saving untouched. */
    if (!trip.nameEdited) {
      trip.name = tripName(trip.cityLabel || trip.region, trip.days.length);
    }
  }

  state.trips.push(trip);
  const c = tripCounts(trip);
  logEvent('nav', '<b>Trip saved:</b> ' + escapeHtml(trip.name) + ' — ' +
    trip.days.length + ' days, ' + c.total +
    (trip.live ? ' neighbourhoods' : ' activities') + ' (locked for editing)');
  state.draftTrip = null;
  state.tripPrefs = null;
  renderProfile();
  closeSheet();
  openHub();
}

/* ===================== reset ===================== */
function restart() {
  stopPlayback();
  if (state.walkTimer) { clearInterval(state.walkTimer); state.walkTimer = null; }
  Object.assign(state, {
    account: 'guest', location: null,
    prefs: { tourType: null, hours: 2, minutes: 0, focus: [], perStop: null, persona: null, format: null, comments: '', focusOther: '' },
    route: [], removedStops: [], addedStops: [], stopIndex: 0, visited: [], skipped: [],
    narrationEdits: 0, rating: null, comments: '', variant: 'base', mode: 'audio',
    speed: 1, elapsed: 0, duration: 0,
    narrationText: '', liveBase: {}, reviseFrom: '',
    qa: {}, askBusy: false, askSource: 'typed',                         // v12/v13
    reportAbout: 'story', reportAnswer: null,                           // v12
    routeBlocked: null, tripBlocked: null,                              // v12/v13
    userPosition: null, farStartWarned: false, farStartPending: null,   // v13
    origin: null, originCoords: null, liveStops: {},
    context: { kind: 'instant' }, currentTripId: null, tripPrefs: null,
    draftTrip: null, tripRatings: {},
    trips: JSON.parse(JSON.stringify(SIM.trips || []))
  });
  $('#finish-comments').value = '';
  $('#trip-comments').value = '';
  $('#login-note').hidden = true;
  renderProfile();
  logEvent('nav', '<b>Journey restarted</b> — demo trips reset');
  show('welcome');
}

/* ===================== wiring ===================== */
function wire() {
  // generic navigation + actions
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-go],[data-action],[data-variant],[data-rate],[data-trip-rate]');
    if (!t) return;

    if (t.dataset.go) {
      if (t.dataset.go === 'trips') { renderTrips(); }
      if (t.dataset.go === 'hub') { openHub(); return; }
      show(t.dataset.go);
      return;
    }

    if (t.dataset.tripRate) {
      state.pendingTripRating = Number(t.dataset.tripRate);
      $$('#trip-stars .star').forEach((s) => {
        const on = Number(s.dataset.tripRate) <= state.pendingTripRating;
        s.classList.toggle('on', on);
        s.setAttribute('aria-checked', String(Number(s.dataset.tripRate) === state.pendingTripRating));
      });
      $('#btn-trip-submit').disabled = false;
      return;
    }

    if (t.dataset.variant) {
      /* Every press is a fresh revision of whatever is on screen. It used
         to toggle — pressing Shorter twice turned it off and regenerated
         the original, which is why the buttons appeared to work only once. */
      const v = t.dataset.variant;
      state.variant = v;
      state.narrationEdits++;
      const stop = state.route[state.stopIndex];
      /* Grab the text to revise NOW. openStop() below shows the "writing"
         state, which clears state.narrationText — so by the time the
         request is built there would be nothing left to revise. */
      state.reviseFrom = state.narrationText || state.liveBase[stop.id] || '';
      const before = wordCount(state.reviseFrom);
      logEvent('edit', '<b>' + variantLabel(v) + '</b> pressed at ' + escapeHtml(stop.name) +
        ' — revising the ' + before + '-word version on screen');
      logToServer({ action: 'narration_feedback', value: v,
                    stopId: stop.id, stopName: stop.name,
                    wordsBefore: before,
                    targetWords: targetWordsFor(v, before),
                    pressNumber: state.narrationEdits });
      renderProfile();
      openStop();
      return;
    }

    if (t.dataset.rate) {
      state.rating = Number(t.dataset.rate);
      $$('#stars .star').forEach((s) => {
        const on = Number(s.dataset.rate) <= state.rating;
        s.classList.toggle('on', on);
        s.setAttribute('aria-checked', String(Number(s.dataset.rate) === state.rating));
      });
      $('#btn-submit').disabled = false;
      return;
    }

    switch (t.dataset.action) {
      case 'guest':
        state.account = 'guest';
        logEvent('nav', '<b>Continued as guest</b> — no profile loaded');
        renderProfile();
        startLocation();
        break;

      case 'login': {
        const email = $('#login-email').value.trim();
        if (!email) { $('#login-note').hidden = false; $('#login-note').textContent = 'Enter an email to continue.'; return; }
        state.account = email;
        $('#login-note').hidden = true;
        logEvent('nav', '<b>Logged in</b> as ' + email + ' — previous preferences reloaded');
        // a returning user gets their last preferences pre-filled
        state.prefs.focus = ['architecture', 'history'];
        state.prefs.perStop = 10;
        state.prefs.persona = 'must-sees';
        state.prefs.format = 'audio';
        renderProfile();
        openHub();
        break;
      }

      case 'loc-yes':
        logEvent('feedback', '<b>Location confirmed:</b> ' + state.location.label);
        renderProfile();
        afterLocationConfirmed();
        break;

      case 'loc-no':
        logEvent('feedback', '<b>Location rejected</b> — manual entry opened');
        renderManualSuggestions('');
        show('location-manual');
        break;

      case 'confirm-prefs':
        logEvent('nav', '<b>Answers confirmed</b> — building the tour');
        generateTour();
        break;

      case 'open-add':
        pendingAdd = null;
        $('#add-input').value = '';
        $('#add-suggest').innerHTML = '';
        $('#add-hint').textContent = 'Type at least three letters. We search around your tour.';
        $('#add-form').hidden = false;
        $('#add-refused').hidden = true;
        $('#btn-confirm-add').disabled = true;
        openSheet('sheet-add');
        break;

      case 'confirm-add': confirmAddStop(); break;

      /* back from the "we can't tell you about that one" notice, into the
         search box, so the visitor can try something else */
      case 'add-refused-ok':
        $('#add-refused').hidden = true;
        $('#add-form').hidden = false;
        $('#add-input').value = '';
        $('#add-suggest').innerHTML = '';
        $('#add-hint').textContent = 'Try a landmark, museum or church.';
        pendingAdd = null;
        $('#btn-confirm-add').disabled = true;
        $('#add-input').focus();
        break;

      case 'close-sheet': closeSheet(); break;

      case 'start-tour':
        state.stopIndex = 0;
        logEvent('nav', '<b>Tour started</b> — ' + state.planMeta.title);
        openWalking();
        break;

      case 'arrived': arrive(false); break;

      case 'skip-stop': {
        const s = state.route[state.stopIndex];
        state.skipped.push(s.name);
        logEvent('feedback', '<b>Stop skipped:</b> ' + s.name);
        logToServer({ action: 'skip_stop', stopId: s.id, stopName: s.name });
        renderProfile();
        if (state.walkTimer) { clearInterval(state.walkTimer); state.walkTimer = null; }
        state.stopIndex++;
        if (state.stopIndex >= state.route.length) openFinish(); else openWalking();
        break;
      }

      case 'toggle-play':
        if (state.playing) {
          pausePlayback();
          logEvent('feedback', '<b>Audio paused</b> at ' + mmss(state.elapsed));
          logToServer({ action: 'pause_audio', stopId: state.route[state.stopIndex].id,
                        atSeconds: Math.round(state.elapsed) });
        } else {
          resumePlayback();
          logEvent('feedback', '<b>Audio playing</b> — ' + state.route[state.stopIndex].name);
          logToServer({ action: 'play_audio', stopId: state.route[state.stopIndex].id });
        }
        break;

      case 'speed-up':
      case 'speed-down': {
        const steps = [0.5, 0.75, 1, 1.5, 2];
        let i = steps.indexOf(state.speed);
        if (i < 0) i = 2;
        i += t.dataset.action === 'speed-up' ? 1 : -1;
        state.speed = steps[Math.max(0, Math.min(steps.length - 1, i))];
        $('#speed-label').textContent = speedLabel();
        state.narrationEdits++;
        logEvent('edit', '<b>Playback speed:</b> ' + state.speed + '×');
        logToServer({ action: 'change_speed', value: state.speed,
                      stopId: state.route[state.stopIndex].id });
        renderProfile();
        if (speech.supported && state.narrationText) {
          const ratio = state.duration ? state.elapsed / state.duration : 0;
          state.duration = estimateSecs(state.narrationText);
          state.elapsed = ratio * state.duration;
          paintPlayer();
          // a voice already speaking keeps its old rate, so restart this sentence
          if (state.playing && speech.active) speechStart(state.narrationText, speech.index);
        }
        break;
      }

      case 'toggle-mode':
        state.mode = state.mode === 'audio' ? 'text' : 'audio';
        state.narrationEdits++;
        logEvent('edit', '<b>Format switched to ' + state.mode + '</b> at ' + state.route[state.stopIndex].name);
        logToServer({ action: 'switch_format', value: state.mode,
                      stopId: state.route[state.stopIndex].id });
        renderProfile();
        applyMode();
        /* Switching to audio shows the player ready and silent, like
           arriving at a stop does. It must not start talking by itself,
           and must not start a progress bar over a story that is still
           being written. */
        stopPlayback();
        state.playing = false;
        $('#play-btn').textContent = '▶';
        paintPlayer();
        break;

      case 'sources': openSources(); break;

      /* v12 — nothing sourceable where the visitor is. Straight to the
         type-a-place screen, the same one "No, set it manually" opens. */
      case 'nostops-elsewhere':
        closeSheet();
        state.routeBlocked = null;
        renderManualSuggestions('');
        show('location-manual');
        break;
      case 'nostops-chicago': useChicagoDemo(); break;

      /* v13 — the first stop is a long way off */
      case 'far-change-location':
        closeSheet();
        logEvent('feedback', '<b>Chose to start somewhere else</b> — first stop was too far');
        logToServer({ action: 'far_first_stop_relocate' });
        renderManualSuggestions('');
        $('#manual-input').value = '';
        show('location-manual');
        break;
      case 'far-home': goHomeFromTour(); break;
      case 'far-start-anyway':
        closeSheet();
        logEvent('feedback', '<b>Starting anyway</b> — the long first walk was accepted');
        logToServer({ action: 'far_first_stop_accepted' });
        break;

      /* v13 — adding a neighbourhood to a plan */
      case 'confirm-add-area': confirmAddArea(); break;
      case 'add-area-refused-ok':
        $('#add-area-refused').hidden = true;
        $('#add-area-form').hidden = false;
        $('#add-area-input').value = '';
        $('#btn-confirm-add-area').disabled = true;
        $('#add-area-input').focus();
        break;

      /* v13 — the trip answers were confirmed; now build it */
      case 'confirm-trip-prefs': generateTrip(); break;

      /* v12 — Ask a question */
      case 'open-ask': openAsk(); break;
      case 'submit-question': submitQuestion(); break;
      case 'report-answer': {
        /* Reporting the answer, not the story. The sheet machinery shows
           one sheet at a time, so this replaces the ask sheet; the thread
           is kept in state.qa, so reopening Ask shows it again. */
        const turns = askThread().filter((t) => t.answered);
        state.reportAbout = 'answer';
        state.reportAnswer = turns[turns.length - 1] || null;
        openReport();
        break;
      }

      case 'open-report':
        state.reportAbout = 'story';
        state.reportAnswer = null;
        openReport();
        break;
      case 'submit-report': submitReport(); break;

      case 'next-stop': {
        const s = state.route[state.stopIndex];
        state.visited.push(s.name);
        logEvent('feedback', '<b>Stop completed:</b> ' + s.name);
        logToServer({ action: 'complete_stop', stopId: s.id, stopName: s.name });
        renderProfile();
        stopPlayback();
        state.stopIndex++;
        if (state.stopIndex >= state.route.length) openFinish(); else openWalking();
        break;
      }

      case 'submit-rating': submitRating(); break;
      case 'restart': restart(); break;

      /* ---- trip planning ---- */
      case 'hub-trips':
        logEvent('nav', '<b>Opened saved trips</b>');
        renderTrips();
        show('trips');
        break;

      case 'hub-plan':
        startTripWizard();
        break;

      case 'hub-now':
        state.context = { kind: 'instant' };
        logEvent('nav', '<b>Starting a tour right now</b>');
        startLocation();
        break;

      case 'sign-out':
        logEvent('nav', '<b>Signed out</b>');
        restart();
        break;

      case 'open-trip-rating': openTripRating(); break;
      case 'submit-trip-rating': submitTripRating(); break;

      case 'waitlist-back':
        // clear the unavailable city so the form doesn't bounce straight back here
        state.tripPrefs.cityId = null;
        state.tripPrefs.cityLabel = '';
        renderTripPrefsScreen();
        show('trip-prefs');
        break;

      case 'join-waitlist':
        $('#btn-waitlist').disabled = true;
        $('#waitlist-confirm').hidden = false;
        $('#waitlist-confirm').textContent =
          SIM.waitlist.confirmation.replace('{city}', state.tripPrefs.cityLabel.split(',')[0]);
        logEvent('feedback', '<b>Waitlist joined:</b> ' + state.tripPrefs.cityLabel);
        break;

      case 'trip-plan-back':
        renderTripPrefsScreen();
        show('trip-prefs');
        break;

      case 'open-rename-trip': openRenameTrip(); break;
      case 'save-trip-name': saveTripName(); break;

      /* v13 — the + on the planning screen adds a neighbourhood to a live
         plan, or a hand-written activity to a curated Chicago one. */
      case 'open-add-activity':
        if (state.draftTrip && state.draftTrip.live) openAddArea();
        else openAddActivity();
        break;

      case 'confirm-add-activity': {
        if (!pendingActivity) return;
        const di = Number($('#add-activity-day').value) || 0;
        state.draftTrip.days[di].activityIds.push(pendingActivity.id);
        logEvent('edit', '<b>Activity added:</b> ' + pendingActivity.name + ' to day ' + (di + 1));
        pendingActivity = null;
        closeSheet();
        renderTripPlan();
        break;
      }

      case 'finish-planning': finishPlanning(); break;
      case 'confirm-finish': confirmFinishPlanning(); break;
    }
  });

  // tour preferences — one screen, one sticky button
  // v7: the questionnaire no longer builds anything. It hands over to a
  // recap screen, where the answers are confirmed before a route exists.
  $('#btn-start-my-tour').addEventListener('click', () => {
    applyPrefDefaults();
    openPrefsRecap();
  });

  $('#prefs-back').addEventListener('click', () => show('location'));
  $('#recap-back').addEventListener('click', backToPrefs);
  $('#recap-edit').addEventListener('click', backToPrefs);

  // trip preferences — one screen, one sticky button
  /* v13 — the answers get their own confirm page before anything is built,
     the same step the single tour has had since v7. */
  $('#btn-build-my-trip').addEventListener('click', () => {
    if (!state.tripPrefs) return;
    if (!state.tripPrefs.cityId && !state.tripPrefs.coords) return;
    openTripRecap();
  });

  $('#trip-prefs-back').addEventListener('click', () => openHub());
  $('#trip-recap-back').addEventListener('click', backToTripPrefs);
  $('#trip-recap-edit').addEventListener('click', backToTripPrefs);

  $('#add-activity-input').addEventListener('input', (e) => {
    pendingActivity = null;
    $('#btn-confirm-add-activity').disabled = true;
    renderActivitySuggestions(e.target.value);
  });

  $('#manual-input').addEventListener('input', (e) => renderManualSuggestions(e.target.value));
  $('#add-input').addEventListener('input', (e) => {
    pendingAdd = null;
    $('#btn-confirm-add').disabled = true;
    renderAddSuggestions(e.target.value);
  });
  /* v12 — the Ask box. Enter sends, so the visitor never has to reach for
     the button, and the button stays dead until there is a real question. */
  /* v13 — adding a neighbourhood by hand */
  $('#add-area-input').addEventListener('input', (e) => {
    $('#btn-confirm-add-area').disabled = e.target.value.trim().length < 2;
  });

  /* v13 — renaming. Enter saves, so the keyboard alone is enough. */
  $('#rename-trip-input').addEventListener('input', (e) => {
    $('#btn-save-trip-name').disabled = !e.target.value.trim();
  });
  $('#rename-trip-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !$('#btn-save-trip-name').disabled) {
      e.preventDefault();
      saveTripName();
    }
  });

  $('#ask-input').addEventListener('input', refreshAskCta);
  $('#ask-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !$('#btn-ask-send').disabled) {
      e.preventDefault();
      submitQuestion();
    }
  });

  $('#scrim').addEventListener('click', closeSheet);
  $('#btn-restart').addEventListener('click', restart);
}

function renderManualSuggestions(query) {
  const box = $('#manual-suggest');
  box.innerHTML = '';
  const q = query.trim().toLowerCase();

  // the five Chicago shortcuts, as before
  const list = SIM.location.manualSuggestions.filter((s) => !q || s.toLowerCase().includes(q));
  list.forEach((name) => {
    const b = el('button', '', name);
    b.type = 'button';
    b.addEventListener('click', () => {
      state.origin = null;
      state.liveStops = {};
      state.location = { label: name, detail: 'Set manually', coords: SIM.location.detected.coords };
      logEvent('feedback', '<b>Location set manually:</b> ' + name);
      renderProfile();
      startLocation(true);
      paintTierBadge();
    });
    box.appendChild(b);
  });

  /* v8 — anything else you type is looked up for real, so you can start a
     tour in a city we have never heard of. This is also the fallback when
     the device location is refused or unavailable. */
  if (q.length >= 3 && discoveryAvailable()) {
    const b = el('button', '', '<b>Search anywhere:</b> ' + escapeHtml(query.trim()) +
      '<small>Look this place up and build a tour there</small>');
    b.type = 'button';
    b.addEventListener('click', () => {
      box.innerHTML = '';
      box.appendChild(el('p', 'caption', 'Looking up “' + escapeHtml(query.trim()) + '”…'));
      fetch('/api/locate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: query.trim() })
      })
        .then((r) => r.json())
        .then((res) => {
          if (!res.ok) {
            box.innerHTML = '';
            box.appendChild(el('p', 'caption',
              res.reason === 'not_found'
                ? 'We could not find that place. Try a city or a street name.'
                : 'The place lookup is unavailable right now.'));
            return;
          }
          setOrigin(res, 'set by you');
          startLocation(true);
        })
        .catch(() => {
          box.innerHTML = '';
          box.appendChild(el('p', 'caption', 'Could not reach the local server.'));
        });
    });
    box.appendChild(b);
  }

  if (!list.length && q.length < 3) {
    box.appendChild(el('p', 'caption', 'Type at least three letters to search anywhere.'));
  }
}

/* The simulated Chicago start, used when we cannot ask the device. */
function simulatedLocation() {
  return {
    label: SIM.location.detected.label,
    detail: SIM.location.detected.detail,
    coords: SIM.location.detected.coords
  };
}

/* Waiting for the device. Showing Millennium Park here was misleading —
   people read it as "the app thinks I am in Chicago" when in fact it had
   not asked yet. */
function showLocating() {
  $('#loc-prompt').textContent = 'Getting your location…';
  $('#loc-detail').textContent = 'Your browser may ask for permission.';
  $('#loc-question').hidden = true;
  $('#btn-loc-yes').disabled = true;
  /* the streets, but no pin yet — a pulsing ring where the pin will land,
     so the card reads as "looking" rather than as a card that failed */
  $('#loc-map').innerHTML =
    `<svg viewBox="0 0 ${MAP_W} ${MAP_H}" xmlns="http://www.w3.org/2000/svg">` +
    gridMarkup() +
    `<circle class="loc-ping" cx="${MAP_W / 2}" cy="${MAP_H / 2}" r="14"
       fill="none" stroke="#DF6630" stroke-width="3" opacity=".5"/>` +
    '</svg>';
  $('#loc-map').classList.add('locating');
}

/* We know where they are (or have given up and chosen a start for them). */
function paintLocation(prompt, detail) {
  $('#loc-map').classList.remove('locating');
  $('#loc-prompt').textContent = prompt;
  $('#loc-detail').textContent = detail || (state.location && state.location.detail) || '';
  $('#loc-question').hidden = false;
  $('#btn-loc-yes').disabled = false;
  if (state.location) {
    renderSinglePin($('#loc-map'), state.location.coords, state.location.label);
  }
}

/* Could not get a real position: say why, and fall back to the simulated
   Chicago start so the prototype still runs. */
function locationFallback(why) {
  state.location = simulatedLocation();
  state.origin = null;
  state.originCoords = null;
  state.userPosition = null;     // v13 — no real position, so nothing to measure from
  paintLocation('We couldn\'t get your location, so we\'ve set it to ' +
    state.location.label + '.',
    why + ' Tap “No, set it manually” to start somewhere else.');
  paintTierBadge();
  logEvent('nav', '<b>Using the simulated location</b> — ' + escapeHtml(why));
  renderProfile();
}

function startLocation(skipReset) {
  $('#loc-greeting').textContent = state.account === 'guest'
    ? 'Hi there' : 'Hi ' + titleCase(state.account.split('@')[0]);

  // the visitor typed or picked it themselves: nothing to wait for
  if (skipReset) {
    paintLocation('You set your location to ' + state.location.label + '.');
    show('location');
    return;
  }

  // no server behind us (the single-file build) or discovery switched off:
  // there is nobody to ask, so use the simulated start straight away
  if (!discoveryAvailable()) {
    state.location = simulatedLocation();
    paintLocation(SIM.location.confirmPrompt);
    show('location');
    return;
  }

  state.location = null;
  showLocating();
  show('location');
  askRealLocation();
}

/* =====================================================================
   v8 — real location.

   The browser's own geolocation, then the server turns the coordinates
   into a readable name. Everything here is best-effort: if the permission
   is refused, the device has no fix, or the geocoder is unreachable, the
   app carries on with simulated Chicago exactly as v7 did, and says so.
   ===================================================================== */
function askRealLocation() {
  if (!discoveryAvailable()) return;               // no server, or discovery switched off
  if (!navigator.geolocation) {
    locationFallback('This browser has no location service.');
    return;
  }

  logEvent('nav', '<b>Asking your device for its location…</b>');

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      applyRealLocation({ lat: pos.coords.latitude, lon: pos.coords.longitude },
                        Math.round(pos.coords.accuracy));
    },
    (err) => {
      locationFallback(
        err.code === 1 ? 'You declined the location permission.'
      : err.code === 2 ? 'Your device could not get a fix.'
      : 'The location request timed out.');
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }
  );
}

function applyRealLocation(point, accuracyM) {
  fetch('/api/locate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(point)
  })
    .then((r) => r.json())
    .then((res) => {
      if (!res.ok) {
        locationFallback('The place lookup was unavailable.');
        return;
      }
      setOrigin(res, accuracyM ? 'accuracy ±' + accuracyM + ' m' : 'from your device');
    })
    .catch(() => {
      locationFallback('The local server could not be reached.');
    });
}

/* Shared by real geolocation and by typing a place name. */
function setOrigin(place, detailSuffix) {
  state.origin = { lat: place.lat, lon: place.lon, label: place.label, tier: place.tier,
                   // v12 — decides which Wikipedia the stops come from
                   country: place.country || null, countryCode: place.countryCode || null };
  /* v13 — remembered separately, because startPlannedArea() replaces
     state.origin with the neighbourhood and this must keep pointing at the
     visitor. */
  state.userPosition = { lat: place.lat, lon: place.lon, label: place.label };
  state.location = {
    label: place.label,
    detail: (place.detail ? place.detail.split(',').slice(0, 3).join(',') : place.label) +
            (detailSuffix ? ' · ' + detailSuffix : ''),
    coords: SIM.location.detected.coords     // placeholder pin until a route exists
  };

  paintLocation('We see that you are at ' + place.label + '.');
  paintTierBadge();
  logEvent('nav', '<b>Location found:</b> ' + place.label +
    ' — ' + (place.tier === 'curated'
      ? 'we have checked material here'
      : 'no checked material here, so stops will be gathered live'));
  renderProfile();
}

function currentTier() {
  if (!discoveryAvailable()) return 'curated';
  return (state.origin && state.origin.tier) || 'curated';
}

function paintTierBadge() {
  const badges = $$('.tier-badge');
  const live = currentTier() === 'live';
  badges.forEach((b) => {
    b.textContent = live ? 'Gathered automatically' : 'Checked material';
    b.className = 'tier-badge' + (live ? ' is-live' : '');
    b.title = live
      ? 'Stops and facts here were found automatically from Wikipedia. Quality varies.'
      : 'Stops and facts here were written and checked by hand.';
    b.hidden = false;
  });
}

/* v7 — step between the questionnaire and the build. Nothing is generated
   yet: the point is that the answers can still be corrected cheaply, before
   a route exists to be attached to. */
function openPrefsRecap() {
  renderTourReceipt();
  renderProfile();
  logEvent('nav', '<b>Answers ready to confirm</b> — ' + state.prefs.focus.length +
    ' interests, ' + minutesLabel(totalPrefMinutes()));
  show('prefs-recap');
}

function backToPrefs() {
  logEvent('nav', '<b>Went back to edit preferences</b>');
  renderPrefsScreen();
  show('prefs');
}

/* =====================================================================
   Building the tour.

   v8 splits this in two. In Chicago it is unchanged — buildRoute() picks
   from the hand-written catalogue exactly as before. Anywhere else the
   server goes and finds real places. Either way the generating screen
   runs for its usual couple of seconds, and whichever finishes last wins,
   so the animation never cuts off mid-sentence and a slow lookup never
   shows an empty screen.

   v12: a failure no longer ends in the Chicago route. It ends back on the
   location screen with the reason on screen — see blockRoute().
   ===================================================================== */
function generateTour() {
  state.originCoords = null;      // set again only if a live route is built
  state.routeBlocked = null;      // v12 — a fresh attempt starts unblocked
  state.farStartWarned = false;   // v13 — a new tour may warn about its first stop again
  state.farStartPending = null;
  show('generating');
  buildWave($('#gen-wave'), 40);

  const msgs = SIM.generationMessages;
  let i = 0;
  $('#gen-message').textContent = msgs[0];
  const ticker = setInterval(() => {
    i++;
    if (i >= msgs.length) return;
    $('#gen-message').textContent = msgs[i];
    const bars = $('#gen-wave').children;
    for (let b = 0; b < bars.length; b++) {
      bars[b].classList.toggle('played', b < bars.length * ((i + 1) / msgs.length));
    }
  }, 700);

  const animation = new Promise((done) => setTimeout(done, msgs.length * 700));
  const work = currentTier() === 'live'
    ? buildLiveRoute()
    : Promise.resolve(buildRoute());

  Promise.all([work, animation]).then(() => {
    clearInterval(ticker);
    renderProfile();
    /* v12 — nothing was built, so there is no route to open. Without this
       the next lines would read state.planMeta.title off an empty plan and
       openRoute() would drag the visitor to a blank route screen. */
    if (state.routeBlocked) { showNoStops(); return; }
    logEvent('nav', '<b>Tour generated:</b> ' + state.planMeta.title + ' — ' +
      state.route.length + ' stops, ' + routeTotals().total + ' min');
    openRoute();
  });
}

/* =====================================================================
   v12 — nothing here we can honestly talk about.

   Until v12 this quietly built the Chicago tour instead, writing the real
   reason only to the log panel beside the phone. On the phone you saw
   your own neighbourhood confirmed and then a tour of Chicago, with
   nothing joining the two. Reported from Curitiba, where the search found
   two nearby articles and the honesty gate dropped both.

   Now the tour simply does not get built. The visitor is put back on the
   location screen with the reason on screen, where choosing somewhere
   else is the obvious next move. Chicago is still reachable, but only
   because they picked it.
   ===================================================================== */
function blockRoute(reason, why) {
  state.routeBlocked = { reason: reason, why: why, where: state.origin ? state.origin.label : null };
  logEvent('nav', '<b>No tour built</b> — ' + escapeHtml(why));
  logToServer({ action: 'route_blocked', reason: reason, why: why,
                where: state.origin ? state.origin.label : null });
}

/* Shown once the generating animation has finished, so there is only ever
   one screen change. show() closes every sheet, so the screen has to move
   BEFORE the sheet opens or the sheet would be closed on arrival. */
function showNoStops() {
  const b = state.routeBlocked || {};
  show('location');

  $('#nostops-title').textContent =
    b.reason === 'lookup_rate_limited'
      ? 'Wikipedia would not answer us just now'
      : (b.reason === 'nothing_sourceable' || b.reason === 'nothing_nearby')
        ? 'Not enough about this neighbourhood'
        : "We couldn't build a tour here";
  $('#nostops-where').textContent = b.where
    ? 'You\'re at ' + b.where + '.'
    : 'We have your position.';
  $('#nostops-why').textContent = 'We couldn\'t build a tour because ' + (b.why || 'the lookup failed') +
    '. Rather than make something up, or hand you a tour of a city you\'re not in, we\'d rather stop here.';
  $('#nostops-tip').hidden = !(b.reason === 'nothing_sourceable' || b.reason === 'nothing_nearby');

  openSheet('sheet-nostops');
}

/* The Chicago demo, taken deliberately rather than given automatically. */
function useChicagoDemo() {
  closeSheet();
  state.routeBlocked = null;
  state.origin = null;
  state.originCoords = null;
  state.liveStops = {};
  logEvent('nav', '<b>Chicago demo chosen</b> — the hand-written tour, not where you are');
  logToServer({ action: 'chicago_demo_chosen' });
  buildRoute();
  renderProfile();
  openRoute();
}

function buildLiveRoute() {
  const p = state.prefs;
  return fetch('/api/build-tour', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      lat: state.origin.lat,
      lon: state.origin.lon,
      label: state.origin.label,
      country: state.origin.country || null,          // v12
      countryCode: state.origin.countryCode || null,  // v12 — picks the Wikipedia
      minutes: totalPrefMinutes(),
      perStop: p.perStop,
      prefs: { focus: p.focus, persona: p.persona, tourType: p.tourType }
    })
  })
    .then((r) => r.json())
    .then((res) => {
      if (!res.ok || !res.stops || !res.stops.length) {
        /* v13 — a refused lookup is not an empty neighbourhood. Both come
           back as 'nothing_nearby', and saying "there is nothing here" when
           Wikipedia simply would not answer has the app making a claim about
           the world on the strength of its own bad luck. Found on deploy
           night: a shared cloud IP gets rate-limited, and the app reported
           an empty downtown Chicago. */
        const throttled = res && res.lookupErrors && Object.keys(res.lookupErrors).some(
          (k) => /\b429\b|too many requests/i.test(String(res.lookupErrors[k])));
        const reason = throttled ? 'lookup_rate_limited' : ((res && res.reason) || 'unknown');
        blockRoute(reason, liveFailureText(reason));
        return;
      }
      applyLiveRoute(res);
    })
    .catch((e) => blockRoute('server_unreachable',
      'we could not reach the local server (' + e.message + ')'));
}

function liveFailureText(reason) {
  switch (reason) {
    case 'nothing_nearby':
      return 'there are no documented places within walking distance of you';
    case 'lookup_rate_limited':
      return 'Wikipedia is limiting how often we can ask it right now — this is us, ' +
             'not the neighbourhood. Wait a minute and try again';
    case 'nothing_sourceable':
      return 'nothing nearby has material we could tell you about honestly';
    case 'discovery_off':
      return 'live discovery is switched off in config.json';
    case 'no_position':
      return 'we do not have your position';
    case 'discovery_unavailable':
      return 'the lookup services could not be reached';
    default:
      return reason || 'the lookup failed';
  }
}

function applyLiveRoute(res) {
  state.liveStops = {};
  res.stops.forEach((s) => { state.liveStops[s.id] = s; });
  state.qa = {};            // v12 — see buildRoute
  state.askBusy = false;

  // the server projected the real position alongside the real stops, so the
  // star on the map sits where the visitor actually is relative to them
  state.originCoords = (res.origin && res.origin.coords) || null;

  state.route = res.stops.map((s) => ({
    id: s.id,
    name: s.name,
    category: s.category,
    shortDescription: s.shortDescription,
    walkMinutes: s.walkMinutes,
    storyMinutes: s.storyMinutes,
    coords: s.coords,
    live: true
  }));

  const interests = state.prefs.focus.map(titleCase).join(' and ');
  state.planMeta = {
    title: 'Around ' + res.origin.label,
    summary: plural(res.stops.length, 'place') + ' within walking distance of ' +
      res.origin.label + (interests ? ', chosen for ' + interests.toLowerCase() : '') + '.',
    mapLabel: res.origin.label,
    trimmed: 0,
    extraNote: res.paddedWith > 0
      ? 'Only ' + plural(res.stops.length - res.paddedWith, 'place') +
        ' nearby matched your interests, so we added ' +
        plural(res.paddedWith, 'other') + ' worth seeing.'
      : null
  };

  logEvent('nav', '<b>Found ' + res.stops.length + ' real stops</b> near ' +
    res.origin.label + ' — ' + res.sourceableCount + ' of ' + res.consideredCount +
    ' nearby places had material we could use');
}

/* ===================== boot ===================== */
function tickClock() {
  const d = new Date();
  $('#status-clock').textContent = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
}

function boot(data, sourceLabel) {
  SIM = data;
  // demo trips are copied so the session can tick activities off without editing the source
  state.trips = JSON.parse(JSON.stringify(SIM.trips || []));
  buildAngleRow();
  wire();

  // real speech uses the browser's own voices, which load asynchronously
  if (speech.supported) {
    pickVoice();
    window.speechSynthesis.onvoiceschanged = pickVoice;
  }
  paintAiBadge();
  loadAiStatus();
  tickClock();
  setInterval(tickClock, 20000);
  renderProfile();
  logEvent('nav', '<b>App opened</b> — ' + APP_VERSION.number + ', ' + sourceLabel);
  show('welcome');
}

/* Two ways in:
   1. the single-file share build (build-single-file.ps1) bakes the JSON into the
      page as window.__SIM_INLINE__, so it opens straight from disk; or
   2. the normal folder, where the JSON is fetched and stays editable on its own. */
if (window.__SIM_INLINE__) {
  boot(window.__SIM_INLINE__, 'single-file build, simulated responses inlined');
} else {
  fetch('simulated_responses.json')
    .then((r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then((data) => boot(data, 'simulated_responses.json loaded'))
    .catch((err) => {
      document.body.innerHTML =
        '<div style="padding:48px;font-family:Poppins,sans-serif;max-width:620px">' +
        '<h1 style="color:#436A7D">Serve this folder over http</h1>' +
        '<p>The prototype reads <code>simulated_responses.json</code>, which browsers block on <code>file://</code>.</p>' +
        '<p>Run <code>powershell -ExecutionPolicy Bypass -File serve.ps1</code> in this folder, then open ' +
        '<a href="http://localhost:8765/">http://localhost:8765/</a>.</p>' +
        '<p>Or open <code>Tour-de-me-prototype.html</code>, the single-file build, which needs no server.</p>' +
        '<p style="color:#A9481B">' + err.message + '</p></div>';
    });
}
