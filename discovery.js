/* =====================================================================
   Tour-de-me — finding real stops in a real city
   ---------------------------------------------------------------------
   This is the part of v8 that did not exist before. Everything here runs
   on your laptop, uses only free services that need no account, and uses
   NO AI MODEL. It is data plus arithmetic.

   The chain, for one tour:

     1. where am I       Nominatim            coordinates -> a place name
     2. what is near me  Wikipedia geosearch  -> articles with coordinates
     3. what can I say   Wikipedia extracts   -> the material to narrate
     4. who is it for    keyword scoring      -> ranked by the visitor's
                                                 chosen interests
     5. in what order    haversine + nearest  -> a walkable sequence
                         neighbour
     6. draw it          bounding box         -> x/y for the drawn map

   WHY WIKIPEDIA AND NOT A MAP DATABASE.
   The original plan used OpenStreetMap's Overpass service to list places
   and then checked which had sources. Overpass turned out to be
   unreachable from this network (verified against three mirrors and from
   outside the sandbox), so the chain was inverted: ask Wikipedia what it
   has near here, which GUARANTEES every candidate has a citable source
   instead of discovering later that it doesn't. That is a stricter
   honesty gate than the original design, not a weaker one.

   What was lost with Overpass: real opening hours and official-site tags
   for live cities. Hours fall back to the honest "not known" state that
   already exists, and official sites come from Wikidata where recorded.
   ===================================================================== */

'use strict';

/* Nominatim asks callers to identify themselves. This is deliberately a
   generic product string with no personal details in it — this folder is
   shared with teammates and zipped up, so an email address here would
   travel with it. */
const USER_AGENT = 'Tour-de-me-prototype/8.0 (educational walking-tour prototype)';

/* =====================================================================
   v12 — WHICH WIKIPEDIA.

   Until v12 this searched en.wikipedia.org and nothing else, which made
   every non-English-speaking city look emptier than it is. Measured
   around one test location in Curitiba, Brazil, within 3 km:

       English Wikipedia     11 geotagged articles
       Portuguese Wikipedia  28

   and the two English ones within the old search radius were stubs, so
   the honesty gate correctly dropped both and no tour could be built at
   all. The place was not short of material; we were looking for it in the
   wrong language.

   So the local Wikipedia is now searched ALONGSIDE English, and the two
   sets are merged. English is always included: it is usually the fullest
   article for anywhere famous, and it keeps Chicago and London behaving
   exactly as before.
   ===================================================================== */
const wikiApi = (lang) => `https://${lang || 'en'}.wikipedia.org/w/api.php`;
const WIKI_API = wikiApi('en');

/* English plus the local language, when there is one and it is not
   English. Country codes come from Nominatim, the table from config.json
   so a language can be added without touching code. */
function languagesFor(countryCode, dcfg) {
  const table = (dcfg && dcfg.countryLanguage) || {};
  const local = table[String(countryCode || '').toLowerCase()];
  return (local && local !== 'en') ? ['en', local] : ['en'];
}

function languageName(lang, dcfg) {
  const names = (dcfg && dcfg.languageNames) || {};
  return names[lang] || lang;
}
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const NOMINATIM = 'https://nominatim.openstreetmap.org';

/* ===================== small helpers ===================== */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function haversineMetres(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const la1 = toRad(a.lat), la2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 +
            Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const slug = (s) => String(s).toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

/* For comparing a place name against an article title: lower case, no
   punctuation, no leading article, single spaces. Lets "The Art Institute
   of Chicago" match "Art Institute of Chicago" exactly. */
const normaliseTitle = (s) => String(s)
  .toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')   // strip accents
  .replace(/[^a-z0-9\s]/g, ' ')
  .replace(/\s+/g, ' ')
  .replace(/^(the|a|an|o|a|os|as|el|la|le|les|il) /, '')
  .trim();

/* ===================== one place that makes a web call ===================== */
/* Every outbound request goes through here so that every one of them is
   timed, logged and unable to hang the app. Mirrors how callClaude() is
   the only place that talks to a model. */
/* v13 — waits between retries after a 429. Deliberately patient: on a shared
   cloud IP the throttle is other people's traffic as much as ours, so it
   clears on its own if you give it a moment rather than hammering.
   Roughly 1.2s, 3s, 6s — about ten seconds of patience in the worst case,
   spent underneath a loading animation that was already running. */
const RATE_LIMIT_BACKOFF_MS = [1200, 3000, 6000];

async function getJson(url, { timeoutMs, log, step, body }) {
  let lastErr = null;

  for (let attempt = 0; attempt <= RATE_LIMIT_BACKOFF_MS.length; attempt++) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 8000);

    try {
      const res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: Object.assign(
          { 'user-agent': USER_AGENT, accept: 'application/json' },
          body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}
        ),
        body: body || undefined,
        signal: controller.signal
      });
      const text = await res.text();

      /* 429 (throttled) and 503 (briefly unavailable) are the two that are
         worth asking again for. Everything else is a real answer: a 404 will
         still be a 404 in three seconds. */
      const worthRetrying = res.status === 429 || res.status === 503;
      if (!res.ok) throw Object.assign(
        new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`),
        { httpStatus: res.status, worthRetrying });

      const data = JSON.parse(text);
      if (log) {
        log({
          type: 'tool_call', step,
          url: url.length > 300 ? url.slice(0, 300) + '…' : url,
          httpStatus: res.status, latencyMs: Date.now() - started, ok: true,
          attempt: attempt + 1
        });
      }
      return data;
    } catch (err) {
      lastErr = err;
      const canRetry = err.worthRetrying && attempt < RATE_LIMIT_BACKOFF_MS.length;
      if (log) {
        log({
          type: 'tool_error', step,
          url: url.length > 300 ? url.slice(0, 300) + '…' : url,
          message: err.name === 'AbortError'
            ? `timed out after ${timeoutMs || 8000} ms` : err.message,
          latencyMs: Date.now() - started,
          attempt: attempt + 1,
          retrying: !!canRetry
        });
      }
      if (!canRetry) throw err;
      await sleep(RATE_LIMIT_BACKOFF_MS[attempt]);
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr;   /* unreachable: the loop either returns or throws */
}

/* ===================== step 1 — where am I ===================== */

function placeLabel(addr, fallback) {
  if (!addr) return fallback;
  const near = addr.neighbourhood || addr.suburb || addr.quarter ||
               addr.city_district || addr.road || addr.hamlet;
  const town = addr.city || addr.town || addr.village || addr.municipality ||
               addr.county || addr.state;
  if (near && town) return `${near}, ${town}`;
  return town || near || fallback;
}

async function reverseGeocode(lat, lon, opts) {
  const url = `${NOMINATIM}/reverse?format=jsonv2&zoom=16&addressdetails=1` +
              `&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;
  const d = await getJson(url, Object.assign({ step: 'reverse_geocode' }, opts));
  return {
    lat: Number(lat),
    lon: Number(lon),
    label: placeLabel(d.address, d.display_name || 'Where you are'),
    country: (d.address && d.address.country) || null,
    // v12 — the ISO code is what picks which Wikipedia to search
    countryCode: (d.address && d.address.country_code) || null,
    detail: d.display_name || null
  };
}

async function forwardGeocode(query, opts) {
  const url = `${NOMINATIM}/search?format=jsonv2&addressdetails=1&limit=1` +
              `&q=${encodeURIComponent(query)}`;
  const list = await getJson(url, Object.assign({ step: 'forward_geocode' }, opts));
  if (!Array.isArray(list) || !list.length) return null;
  const d = list[0];
  return {
    lat: Number(d.lat),
    lon: Number(d.lon),
    label: placeLabel(d.address, d.display_name || query),
    country: (d.address && d.address.country) || null,
    countryCode: (d.address && d.address.country_code) || null,   // v12
    detail: d.display_name || null
  };
}

/* ===================== step 2 — what is near me ===================== */
/* Wikipedia geosearch returns articles that have coordinates. Because the
   list IS articles, every candidate is sourceable by construction. */
async function nearbyArticles(lat, lon, radiusM, limit, opts, lang) {
  const L = lang || 'en';
  const url = `${wikiApi(L)}?action=query&list=geosearch&format=json&origin=*` +
              `&gscoord=${lat}%7C${lon}&gsradius=${Math.round(radiusM)}&gslimit=${limit}`;
  const d = await getJson(url, Object.assign({ step: 'wikipedia_geosearch_' + L }, opts));
  const hits = (d.query && d.query.geosearch) || [];
  return hits.map((h) => ({
    pageid: h.pageid, title: h.title, lang: L,
    lat: h.lat, lon: h.lon, distM: Math.round(h.dist)
  }));
}

/* ===================== step 3 — what can we honestly say ===================== */
/* Batched: extracts are limited to 20 pages per request, so titles are
   fetched in groups of 20 rather than one call each. */
async function fetchExtracts(titles, opts, stats, lang) {
  const L = lang || 'en';
  const out = {};
  let batchNo = 0;
  for (const group of chunk(titles, 20)) {
    if (stats) stats.batches = (stats.batches || 0) + 1;
    /* v13 — breathe between batches. A tour needs one or two of these and
       never noticed, but a city-wide trip plan fires ten per language, and
       Wikipedia starts refusing them. A whole batch failing costs those
       places silently (see the catch below), which showed up as a Lisbon
       plan built from 112 places one minute and 225 the next. */
    if (batchNo++ > 0) await sleep(180);
    const url = `${wikiApi(L)}?action=query&format=json&redirects=1` +
                `&prop=extracts%7Cdescription%7Cinfo%7Cpageprops` +
                `&exintro=1&explaintext=1&exlimit=20&inprop=url` +
                `&titles=${group.map(encodeURIComponent).join('%7C')}`;
    let d;
    try {
      d = await getJson(url, Object.assign({ step: 'wikipedia_extracts_' + L }, opts));
    } catch (err) {
      /* v13 — back off once on a refusal rather than losing the batch.
         Wikipedia answers 429 "You are making too many requests" to an
         anonymous client doing a city-wide plan, and a lost batch costs
         those places silently: one Lisbon plan came back with 0 usable
         places out of 281 found because every batch was refused. */
      if (/429|too many requests/i.test(String(err && err.message))) {
        await sleep(1200);
        try {
          d = await getJson(url, Object.assign({ step: 'wikipedia_extracts_' + L + '_retry' }, opts));
        } catch (err2) {
          if (stats) stats.failed = (stats.failed || 0) + 1;
          continue;
        }
      } else {
        if (stats) stats.failed = (stats.failed || 0) + 1;
        continue;   // a failed batch costs those stops, not the tour
      }
    }
    const pages = (d.query && d.query.pages) || {};
    for (const key of Object.keys(pages)) {
      const p = pages[key];
      if (!p || p.missing !== undefined) continue;
      out[p.title] = {
        title: p.title,
        lang: L,
        extract: (p.extract || '').trim(),
        description: (p.description || '').trim(),
        url: p.fullurl || `https://${L}.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
        wikidataId: (p.pageprops && p.pageprops.wikibase_item) || null,
        /* Wikipedia flags these itself. Worth trusting: a disambiguation
           page reads like an article but is a list of unrelated places,
           and its description ("Topics referred to by the same term")
           never mentions the word "disambiguation". */
        isDisambiguation: !!(p.pageprops && p.pageprops.disambiguation !== undefined)
      };
    }
  }
  return out;
}

/* Official website, where Wikidata records one (property P856). Absent far
   more often than not, which is fine — the UI already copes with having no
   link rather than inventing one. */
async function fetchOfficialSites(ids, opts) {
  const out = {};
  for (const group of chunk(ids.filter(Boolean), 40)) {
    const url = `${WIKIDATA_API}?action=wbgetentities&format=json&props=claims` +
                `&ids=${group.join('%7C')}`;
    let d;
    try {
      d = await getJson(url, Object.assign({ step: 'wikidata_official_site' }, opts));
    } catch (err) {
      continue;
    }
    const ents = d.entities || {};
    for (const id of Object.keys(ents)) {
      const claims = ents[id].claims || {};
      const p856 = claims.P856;
      if (p856 && p856[0] && p856[0].mainsnak && p856[0].mainsnak.datavalue) {
        out[id] = p856[0].mainsnak.datavalue.value;
      }
    }
  }
  return out;
}

/* ===================== step 4 — who is it for ===================== */
/* The visitor's interest chips, matched against what Wikipedia says the
   place IS. The short description ("Café in Lisbon", "Portuguese book
   retailer") does most of the work; the article intro backs it up. */
const INTEREST_WORDS = {
  history: ['history', 'historic', 'historical', 'monument', 'memorial', 'ruin',
            'castle', 'battle', 'war ', 'ancient', 'medieval', 'archaeolog',
            'tomb', 'palace', 'fortress', 'fort ', 'century'],
  architecture: ['architect', 'cathedral', 'basilica', 'church', 'chapel',
                 'monastery', 'convent', 'tower', 'skyscraper', 'bridge',
                 'facade', 'baroque', 'gothic', 'romanesque', 'modernist',
                 'art nouveau', 'art deco', 'building designed'],
  culture: ['museum', 'gallery', 'art ', 'artist', 'theatre', 'theater', 'opera',
            'concert', 'library', 'literary', 'writer', 'poet', 'novelist',
            'sculpture', 'statue', 'exhibition', 'cultural', 'cinema', 'bookshop',
            'book retailer', 'music'],
  'food scene': ['café', 'cafe', 'restaurant', 'market', 'bakery', 'brewery',
                 'pastry', 'patisserie', 'confectioner', 'food', 'culinary',
                 'wine', 'coffee', 'tavern', 'bar ', 'gastronom'],
  sports: ['stadium', 'football', 'soccer', 'sport', 'arena', 'athletic',
           'velodrome', 'racecourse', 'bullring'],
  community: ['neighbourhood', 'neighborhood', 'district', 'quarter', 'community',
              'mural', 'street art', 'square', 'plaza', 'praça', 'public space',
              'marketplace'],
  nature: ['park', 'garden', 'botanical', 'river', 'viewpoint', 'belvedere',
           'hill', 'lake', 'forest', 'beach', 'nature', 'arboretum', 'zoo']
};

/* Things a walking tour should not send someone to, however well
   documented they are. Wikipedia geosearch is happy to return metro
   stations and hospitals. */
const EXCLUDE_WORDS = [
  'metro station', 'railway station', 'underground station', 'train station',
  'subway station', 'bus station', 'bus terminal', 'airport', 'hospital',
  'parking', 'car park', 'power station', 'water tower', 'cemetery plot',
  'list of', 'disambiguation', 'school district', 'office building',
  'shopping mall', 'shopping centre', 'shopping center',
  /* v13 — working government buildings. The first Lisbon trip plan offered
     the Ministry of Justice, the Supreme Court and the National Institute
     of Industrial Property as things to go and see. They have articles and
     they are downtown, so nothing else was going to stop them. "ministry
     of" rather than "ministry" so a church's ministry is not caught. */
  'ministry of', 'government ministry', 'government agency',
  'supreme court', 'court of justice', 'embassy of', 'consulate of',
  'industrial property'
];

/* A science museum matches none of the eight chips on purpose. There is no
   "science" interest, so for a visitor who picked food + culture it scores
   zero and never appears while anything matching is available. */
const NEUTRAL_WORDS = ['science museum', 'science centre', 'science center',
                       'technology museum', 'planetarium', 'natural history'];

function classify(place) {
  const hay = ((place.description || '') + ' . ' + (place.extract || ''))
    .toLowerCase().slice(0, 700);

  if (EXCLUDE_WORDS.some((w) => hay.includes(w))) return { excluded: true, interests: [] };

  const neutral = NEUTRAL_WORDS.some((w) => hay.includes(w));
  const interests = [];
  for (const [interest, words] of Object.entries(INTEREST_WORDS)) {
    // a science museum is not "culture" just because it says museum
    if (neutral && (interest === 'culture' || interest === 'history')) continue;
    if (words.some((w) => hay.includes(w))) interests.push(interest);
  }
  return { excluded: false, interests, neutral };
}

/* The visitor's own words, matched to the interests the chips already use.
   Nothing new is invented: a word that matches no interest is simply
   ignored, exactly as it is today. */
function interestsFromText(text) {
  const hay = String(text || '').toLowerCase();
  if (hay.length < 3) return [];
  const found = [];
  for (const [interest, words] of Object.entries(INTEREST_WORDS)) {
    if (words.some((w) => hay.includes(w.trim()))) found.push(interest);
  }
  return found;
}

/* What each kind of tour leans towards. Neighborhood deliberately has no
   bias — it is the "show me this place" answer and should stay broad. */
const TOUR_TYPE_BIAS = {
  museum: { interests: ['culture'], weight: 6,
            note: 'A museum tour leans towards museums and galleries.' },
  street: { interests: ['architecture', 'history'], weight: 3,
            note: 'A street tour leans towards what you can see from the pavement.' }
};

function scorePlace(place, focus, bias) {
  const matched = place.interests.filter((i) => focus.indexOf(i) >= 0);
  let score = matched.length * 3;
  if (place.extract.length > 900) score += 2;
  else if (place.extract.length > 400) score += 1;
  score -= place.distM / 600;          // mild pull towards what is close
  /* v13 — what kind of tour they asked for. A bias, not a filter: a museum
     tour still shows you the cathedral next door if nothing else is near,
     rather than coming back empty because the word did not match. */
  if (bias && place.interests.some((i) => bias.interests.indexOf(i) >= 0)) {
    score += bias.weight;
  }
  return { score, matchedCount: matched.length, matched };
}

/* ===================== step 5 — order and trim ===================== */

function nearestNeighbour(origin, places) {
  const left = places.slice();
  const out = [];
  let cursor = origin;
  while (left.length) {
    let bestIdx = 0, bestD = Infinity;
    for (let i = 0; i < left.length; i++) {
      const d = haversineMetres(cursor, left[i]);
      if (d < bestD) { bestD = d; bestIdx = i; }
    }
    const next = left.splice(bestIdx, 1)[0];
    next.walkMetres = Math.round(bestD);
    next.walkMinutes = Math.max(1, Math.round(bestD / 80));   // 80 m a minute
    out.push(next);
    cursor = next;
  }
  return out;
}

/* ===================== step 6 — put it on the drawn map ===================== */
/* The SVG map works in a 0-100 x/y space and is not changed in v8. Real
   latitude and longitude are projected into that space, so the drawing
   becomes geographically true while renderMap() stays exactly as it was. */
function projectToCanvas(origin, stops) {
  const pts = [origin].concat(stops);
  const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
  let minLat = Math.min(...lats), maxLat = Math.max(...lats);
  let minLon = Math.min(...lons), maxLon = Math.max(...lons);

  // longitude degrees are shorter than latitude degrees away from the equator
  const latScale = Math.cos((origin.lat * Math.PI) / 180) || 1;
  let spanLat = maxLat - minLat;
  let spanLon = (maxLon - minLon) * latScale;
  const span = Math.max(spanLat, spanLon, 0.0008);   // keep tight routes readable

  const midLat = (minLat + maxLat) / 2, midLon = (minLon + maxLon) / 2;
  const put = (p) => ({
    x: Math.round(50 + ((p.lon - midLon) * latScale / span) * 68),
    y: Math.round(50 - ((p.lat - midLat) / span) * 68)   // north is up
  });

  origin.coords = put(origin);
  stops.forEach((s) => { s.coords = put(s); });
}

/* ===================== the whole chain ===================== */

async function buildTour({ origin, prefs, minutes, perStop, config, log }) {
  const dcfg = (config && config.discovery) || {};
  const opts = { timeoutMs: dcfg.timeoutMs || 8000, log };

  /* Every interest the visitor expressed, in one list.

     focus is the eight chips. focusOther is what they typed under "Other",
     which until now only reached the narration prompt — so someone who
     typed "street food" got their stories angled that way but no food stops
     chosen for them. Their own words are matched against the same interest
     vocabulary the chips use, which adds no new facts and no new
     categories: it only lets a typed interest count in the scoring the way
     a tapped one does. */
  const focus = (prefs.focus || []).map((f) => String(f).toLowerCase());
  const typed = interestsFromText(prefs.focusOther);
  typed.forEach((i) => { if (focus.indexOf(i) < 0) focus.push(i); });
  if (typed.length && log) {
    log({ type: 'interests_from_text', typed: String(prefs.focusOther || '').slice(0, 100),
          matched: typed,
          note: 'What the visitor typed under Other, matched to the interest list and counted in scoring.' });
  }

  /* tourType was sent to the narration prompt and nowhere else, so choosing
     Museum outside Chicago produced exactly the same tour as Neighborhood.
     It now biases what gets picked. */
  const typeBias = TOUR_TYPE_BIAS[String(prefs.tourType || '').toLowerCase()] || null;
  if (log) {
    log({ type: 'selection_inputs', tourType: prefs.tourType || null,
          bias: typeBias ? typeBias.note : 'No bias — a neighbourhood tour stays broad.',
          interests: focus, fromTypedText: typed,
          minutes: minutes, perStop: perStop,
          note: 'Everything the visitor answered that affects WHICH stops are chosen.' });
  }

  /* Radius grows with the time available, within sane bounds. The
     constants live in config.json: before v12 they were hard-coded at
     300 + minutes x 7, which gave a 2 hour tour only 1140 m to work with. */
  const radius = Math.min(dcfg.maxRadiusM || 3000,
                   Math.max(dcfg.minRadiusM || 400,
                     Math.round((dcfg.radiusBaseM || 600) +
                                minutes * (dcfg.radiusPerMinuteM || 15))));

  /* v12 — English plus the local language. Both are searched; the results
     are merged below. */
  const langs = languagesFor(origin.countryCode, dcfg);
  log({ type: 'wikipedia_languages', languages: langs, country: origin.country || null,
        countryCode: origin.countryCode || null,
        note: langs.length > 1
          ? 'Searching the local Wikipedia as well as English.'
          : 'English only — no other language is mapped to this country in config.json.' });

  const found = [];
  const perLang = {};
  /* Why a language came back with nothing. This used to be thrown away, and
     the result was that "no articles here" and "Wikipedia refused us" looked
     identical from outside — which cost an hour on deploy night, when the
     app reported an empty Chicago. Keep the reason. */
  const lookupErrors = {};
  for (const lang of langs) {
    let hits = [];
    try {
      hits = await nearbyArticles(origin.lat, origin.lon, radius,
                                  dcfg.candidateLimit || 50, opts, lang);
    } catch (e) {
      hits = [];                      // one language failing must not lose the other
      lookupErrors[lang] = e.message;
    }
    perLang[lang] = hits.length;
    hits.forEach((h) => found.push(h));
  }
  if (!found.length) {
    return { ok: false, reason: 'nothing_nearby', radius, languages: langs,
             lookupErrors: Object.keys(lookupErrors).length ? lookupErrors : null };
  }

  // extracts are per-language, so one batch of lookups per language
  const extracts = {};
  for (const lang of langs) {
    const titles = found.filter((f) => f.lang === lang).map((f) => f.title);
    if (!titles.length) continue;
    extracts[lang] = await fetchExtracts(titles, opts, null, lang);
  }

  // THE HONESTY GATE: no usable article, no stop.
  const minChars = dcfg.minExtractChars || 200;
  const candidates = [];
  for (const f of found) {
    const e = (extracts[f.lang] || {})[f.title];
    if (!e || e.extract.length < minChars) continue;
    const c = classify(e);
    if (c.excluded) continue;
    candidates.push(Object.assign({}, f, e, { interests: c.interests, neutral: !!c.neutral }));
  }

  /* MERGE. The same place has an article in both languages more often than
     not, and they share a Wikidata item — which is what makes a reliable
     key, since the titles differ ("Barigui Park" / "Parque Barigui"). Where
     both exist, keep whichever has more to say: more material means a
     better narration, and the model writes English either way. Places with
     no Wikidata item fall back to a language-and-title key, so at worst
     they survive as themselves rather than silently colliding. */
  const byPlace = new Map();
  for (const c of candidates) {
    const key = c.wikidataId || (c.lang + ':' + c.title);
    const seen = byPlace.get(key);
    if (!seen) { byPlace.set(key, c); continue; }
    if (c.extract.length > seen.extract.length) {
      byPlace.set(key, Object.assign({}, c, { alsoIn: seen.lang }));
    } else {
      byPlace.set(key, Object.assign({}, seen, { alsoIn: c.lang }));
    }
  }
  const merged = Array.from(byPlace.values());

  log({
    type: 'discovery_filter',
    languages: langs,
    nearbyFoundPerLanguage: perLang,
    nearbyFound: found.length,
    withUsableArticle: candidates.length,
    afterMergingLanguages: merged.length,
    droppedForNoSource: found.length - candidates.length,
    note: 'Places without a usable Wikipedia article are dropped, never narrated. ' +
          'A place found in both languages is counted once, keeping the fuller article.'
  });

  if (!merged.length) return { ok: false, reason: 'nothing_sourceable', radius, languages: langs };

  // score, then take the best matches first
  merged.forEach((c) => Object.assign(c, scorePlace(c, focus, typeBias)));
  merged.sort((a, b) => b.score - a.score);

  const matching = merged.filter((c) => c.matchedCount > 0);
  const padding = merged.filter((c) => c.matchedCount === 0);

  // how many stops fit in the time budget
  const story = perStop || 5;
  let cap = Math.max(1, Math.floor(minutes / (story + 6)));
  if (prefs.persona === 'three-properly') cap = Math.min(cap, 3);
  if (prefs.persona === 'take-it-easy') cap = Math.min(cap, 4);
  cap = Math.min(cap, dcfg.maxStops || 6);

  let chosen = matching.slice(0, cap);
  const paddedWith = Math.max(0, Math.min(cap - chosen.length, padding.length));
  if (paddedWith > 0) chosen = chosen.concat(padding.slice(0, paddedWith));

  const ordered = nearestNeighbour(origin, chosen);
  projectToCanvas(origin, ordered);

  // official websites, best effort
  const sites = await fetchOfficialSites(ordered.map((s) => s.wikidataId), opts)
    .catch(() => ({}));

  const stops = ordered.map((s) => ({
    id: 'live-' + slug(s.title),
    name: s.title,
    category: prettyCategory(s),
    shortDescription: s.description || firstSentence(s.extract),
    walkMinutes: s.walkMinutes,
    storyMinutes: story,
    coords: s.coords,
    lat: s.lat, lon: s.lon,
    live: true,
    matchedInterests: s.matched,
    officialUrl: (s.wikidataId && sites[s.wikidataId]) || null,
    material: s.extract,
    /* Name the Wikipedia, not just "Wikipedia" — a stop sourced from the
       Portuguese article should say so on the Sources screen, both because
       it is true and because it is the reason the tour exists at all. */
    sources: [{ title: s.title,
                publisher: 'Wikipedia (' + languageName(s.lang || 'en', dcfg) + ')',
                url: s.url }]
  }));

  return {
    ok: true,
    origin,
    radius,
    stops,
    paddedWith,
    consideredCount: found.length,
    sourceableCount: candidates.length
  };
}

/* Most interests overlap — a historic restaurant is food, history AND
   culture. Label it with the most specific thing it is, not the first chip
   that happened to match, or every stop ends up reading "Culture". */
const CATEGORY_ORDER = ['food scene', 'sports', 'nature', 'community',
                        'architecture', 'history', 'culture'];

function prettyCategory(place) {
  const pool = (place.matched && place.matched.length) ? place.matched : (place.interests || []);
  if (!pool.length) return 'Point of interest';
  const pick = CATEGORY_ORDER.filter((c) => pool.indexOf(c) >= 0)[0] || pool[0];
  return pick.replace(/\b\w/g, (c) => c.toUpperCase());
}

function firstSentence(text) {
  const m = String(text || '').match(/^.{20,180}?[.!?](\s|$)/);
  return (m ? m[0] : String(text || '').slice(0, 140)).trim();
}

/* =====================================================================
   Adding a stop by name — "search anywhere, then check we can tell its
   story".

   Two steps on purpose, because a place existing on a map does not mean
   there is anything to say about it. Nominatim knows every street corner
   and office courtyard; Wikipedia knows the ones worth stopping at. The
   search is generous, the check is strict, and the visitor is told which
   is which before the stop joins their tour.
   ===================================================================== */

/* Free-text search, biased to the area the tour is in — so "museum" means
   Lisbon museums on a Lisbon tour and Chicago museums on a Chicago one. */
async function searchPlaces({ query, lat, lon, limit, radiusKm, opts }) {
  const q = String(query || '').trim();
  if (q.length < 3) return [];

  let url = `${NOMINATIM}/search?format=jsonv2&addressdetails=1` +
            `&limit=${limit || 8}&q=${encodeURIComponent(q)}`;

  // roughly radiusKm around the tour. 1 degree of latitude is ~111 km;
  // longitude shrinks towards the poles, hence the cos().
  if (isFinite(lat) && isFinite(lon)) {
    const dLat = (radiusKm || 8) / 111;
    const dLon = dLat / (Math.cos((lat * Math.PI) / 180) || 1);
    url += `&viewbox=${lon - dLon},${lat + dLat},${lon + dLon},${lat - dLat}&bounded=1`;
  }

  const list = await getJson(url, Object.assign({ step: 'place_search' }, opts));
  if (!Array.isArray(list)) return [];

  return list.map((d) => {
    const a = d.address || {};
    const where = [a.road, a.neighbourhood || a.suburb || a.quarter, a.city || a.town || a.village]
      .filter(Boolean);
    // de-duplicate ("Largo do Carmo, Largo do Carmo")
    const seen = [];
    where.forEach((w) => { if (seen.indexOf(w) < 0) seen.push(w); });
    return {
      name: d.name || (d.display_name || '').split(',')[0],
      address: seen.slice(0, 2).join(', ') || (d.display_name || '').split(',').slice(1, 3).join(',').trim(),
      lat: Number(d.lat),
      lon: Number(d.lon),
      kind: d.type || null
    };
  }).filter((p) => p.name);
}

/* Can we honestly narrate this place? Looks for a Wikipedia article about
   the thing standing at those coordinates — by position first, because a
   title match alone happily returns an article about somewhere else with a
   similar name. Returns the material, or why not. */
async function materialForPlace({ name, lat, lon, countryCode, config, opts }) {
  const dcfg = (config && config.discovery) || {};
  const minChars = dcfg.minExtractChars || 200;

  /* v12 — the same languages the tour is built from. Without this, Add a
     stop would refuse every place in a city whose tour had just been built
     from the local Wikipedia, which would be absurd. */
  const langs = languagesFor(countryCode, dcfg);

  let geoFailed = false;
  const titlesByLang = {};
  langs.forEach((l) => { titlesByLang[l] = []; });

  // 1. what Wikipedia has at this spot, in each language
  for (const lang of langs) {
    try {
      const near = await nearbyArticles(lat, lon, 300, 12, opts, lang);
      near.forEach((n) => titlesByLang[lang].push(n.title));
    } catch (e) { geoFailed = true; }   // fall through to the title lookup
  }

  /* 2. the name itself, in case the article carries no coordinates. The
     visitor typed it, so it goes to every language — the title may well
     match the local article rather than the English one. */
  langs.forEach((l) => {
    if (titlesByLang[l].indexOf(name) < 0) titlesByLang[l].push(name);
  });

  const stats = { batches: 0, failed: 0 };
  const extracts = {};
  for (const lang of langs) {
    const found = await fetchExtracts(titlesByLang[lang].slice(0, 13), opts, stats, lang);
    // one flat set, each page remembering which Wikipedia it came from
    Object.keys(found).forEach((t) => {
      const page = found[t];
      const existing = extracts[t];
      if (!existing || page.extract.length > existing.extract.length) extracts[t] = page;
    });
  }

  /* "We could not check" is not the same as "there is nothing", and telling
     someone their landmark has no source when Wikipedia was simply busy
     would be a lie. Wikipedia answers 429 when it is being hammered. */
  if (!Object.keys(extracts).length && (geoFailed || stats.failed >= stats.batches)) {
    return { ok: false, reason: 'lookup_failed' };
  }

  /* Prefer the article whose title is closest to the name the visitor
     picked; a geosearch at 300 m can easily return the square opposite.
     Extra words are penalised, because "School of the Art Institute of
     Chicago" contains "Art Institute of Chicago" and is a different
     institution entirely — that exact mix-up happened in testing. */
  const want = normaliseTitle(name);
  const scored = Object.keys(extracts).map((title) => {
    const t = normaliseTitle(title);
    let score;
    if (t === want) score = 100;
    else if (t.indexOf(want) >= 0) score = 70 - Math.min(40, t.length - want.length);
    else if (want.indexOf(t) >= 0) score = 68 - Math.min(40, want.length - t.length);
    else {
      const words = want.split(' ').filter((w) => w.length > 3);
      score = words.length
        ? Math.round((words.filter((w) => t.indexOf(w) >= 0).length / words.length) * 45)
        : 0;
    }
    return { title: title, score: score, page: extracts[title] };
  }).sort((a, b) => b.score - a.score);

  for (const c of scored) {
    if (c.score < 25) continue;                       // nothing much to do with this place
    const page = c.page;
    if (page.isDisambiguation) continue;              // a list of places, not a place
    if (!page.extract || page.extract.length < minChars) continue;
    const cls = classify(page);                        // drops stations, hospitals, lists…
    if (cls.excluded) continue;

    /* Label it from Wikipedia's one-line description ("Art museum in
       Illinois") rather than the whole article. Classifying the full text
       labelled the Art Institute of Chicago as "Nature", because the
       article mentions Grant Park and the lake. */
    const byLine = classify({ description: page.description, extract: '' });
    const interests = byLine.interests.length ? byLine.interests : cls.interests;
    return {
      ok: true,
      title: page.title,
      description: page.description || firstSentence(page.extract),
      material: page.extract,
      interests: interests,
      category: prettyCategory({ interests: interests }),
      wikidataId: page.wikidataId,
      sources: [{ title: page.title,
                  publisher: 'Wikipedia (' + languageName(page.lang || 'en', dcfg) + ')',
                  url: page.url }]
    };
  }

  return { ok: false, reason: 'no_material' };
}

/* =====================================================================
   v13 — PLANNING A TRIP

   A plan is a shape, not a route: which neighbourhood on which day, and
   why. The places inside a day are not decided here — they are decided
   when the visitor actually walks that day, by buildTour(), with the full
   honesty gate applied, exactly as for any other tour.

   That division is the whole design. Planning stays cheap and fast
   because it asks almost nothing of Wikipedia; the expensive, careful
   work happens once, for the one area the visitor is standing in.
   ===================================================================== */

/* How much is there to tell in this one area? A geosearch and nothing
   else: no extracts, no honesty gate, no material. Just "are there
   articles here, and roughly how many".

   This replaced a city-wide gather that gathered every place in the city,
   applied the full honesty gate to all of them, and attached them to days
   by distance. It worked, and it was the wrong shape:

     - It cost about 22 Wikipedia requests per plan, of which 10-14 were
       extract batches. Measured across one afternoon's testing, geosearch
       failed 2 times in 62 and extracts failed 158 times in 85. Extracts
       are what Wikipedia refuses, and extracts exist only to measure
       article length for the gate.
     - It did the work twice. Tapping "Walk Alfama" sends buildTour() off
       to fetch Alfama's places again, properly, with the gate applied.
     - A plan does not need the museums. It needs the neighbourhoods.

   So the places are now chosen when the visitor actually walks the day,
   and planning asks one cheap question per day instead: is this area worth
   a day at all? An area with nothing in it is dropped before anyone is
   promised it. */
async function countPlacesNear({ lat, lon, countryCode, config, opts }) {
  const dcfg = (config && config.discovery) || {};
  const radius = Math.min(5000, dcfg.areaProbeRadiusM || 1500);
  const langs = languagesFor(countryCode, dcfg);

  const PER_LANG = 50;
  let tried = 0;
  let failed = 0;
  let cappedOut = false;
  const titles = new Set();

  for (const lang of langs) {
    tried++;
    if (tried > 1) await sleep(180);
    try {
      const hits = await nearbyArticles(lat, lon, radius, PER_LANG, opts, lang);
      /* The search returns at most PER_LANG, so hitting it exactly means
         "this many or more", not "this many". Saying "about 50" when the
         truth is "at least 50" is a small lie in an app that does not tell
         them. */
      if (hits.length >= PER_LANG) cappedOut = true;
      hits.forEach((h) => titles.add(normaliseTitle(h.title)));
    } catch (e) { failed++; }
  }

  /* Same distinction as everywhere else: a refused lookup is not an empty
     neighbourhood, and must never be reported as one. */
  if (failed >= tried) return { ok: false, reason: 'lookup_failed' };
  return { ok: true, count: titles.size, atLeast: cappedOut,
           radius: radius, languages: langs };
}

/* "New York, United States" is a fine thing to show someone and a poor
   thing to put in a geocoder query after a neighbourhood name. Nominatim
   also hands back labels like "Paris, Paris", which produced the query
   "Le Marais, Paris, Paris". Keep the first segment and drop repeats. */
function cityForQuery(cityLabel) {
  const parts = String(cityLabel || '').split(',').map((s) => s.trim()).filter(Boolean);
  const seen = [];
  parts.forEach((p) => { if (seen.indexOf(p) < 0) seen.push(p); });
  return seen[0] || '';
}

/* The model is told to give one neighbourhood per day, and mostly does.
   When it does not, it joins two with "and" — "Midtown and the Upper East
   Side", "Île de la Cité and Saint-Germain-l'Auxerrois" — and no geocoder
   will ever match that, so the day used to be dropped whole. A visitor
   asking for three days in New York got one.

   Splitting on the join word and taking the first half turns a thrown-away
   day into a real one. */
function areaNameCandidates(name) {
  const raw = String(name).trim();
  const out = [raw];
  const split = raw.split(/\s+(?:and|&|\/|\+)\s+|\s*\/\s*/i)
                   .map((s) => s.trim())
                   .filter((s) => s.length > 2);
  if (split.length > 1) out.push(split[0]);
  // "the Upper East Side" geocodes better as "Upper East Side"
  out.forEach((c) => {
    const trimmed = c.replace(/^the\s+/i, '').trim();
    if (trimmed !== c && trimmed.length > 2) out.push(trimmed);
  });
  return out.filter((c, i) => out.indexOf(c) === i);
}

/* Is this a real place, and where is its middle? A neighbourhood the model
   invented fails here and is dropped — which is the only check standing
   between its knowledge and the visitor.

   Tries the name as given first, then the salvage candidates above, then
   the bare name without the city. Reports which form actually matched, so
   the log shows when a day only survived because it was rewritten. */
async function verifyArea(name, cityLabel, opts) {
  const city = cityForQuery(cityLabel);
  if (!city) return null;

  /* ALWAYS qualified by the city, never the bare neighbourhood name. "Midtown"
     on its own geocodes happily to Midtown, Atlanta, and a New York day
     centred in Georgia would be worse than no day at all.

     Capped at three attempts because Nominatim asks for one request a
     second: the normal case matches on the first, and only a compound name
     pays for the rest. */
  const queries = areaNameCandidates(name).slice(0, 3)
    .map((c) => ({ area: c, q: c + ', ' + city }));

  for (let i = 0; i < queries.length; i++) {
    if (i > 0) await sleep(1100);          // Nominatim's published rate limit
    let hit = null;
    try { hit = await forwardGeocode(queries[i].q, opts); } catch (e) { hit = null; }
    if (hit && isFinite(hit.lat) && isFinite(hit.lon)) {
      return { name: queries[i].area, asked: String(name).trim(),
               rewritten: queries[i].area !== String(name).trim(),
               lat: hit.lat, lon: hit.lon,
               label: hit.label, detail: hit.detail || null };
    }
  }
  return null;
}

module.exports = {
  buildTour, reverseGeocode, forwardGeocode, searchPlaces, materialForPlace,
  haversineMetres, projectToCanvas, classify, prettyCategory, scorePlace,
  countPlacesNear, verifyArea,
  languagesFor, languageName, USER_AGENT,
  // exported so the preference wiring can be checked without a server
  interestsFromText, TOUR_TYPE_BIAS
};
