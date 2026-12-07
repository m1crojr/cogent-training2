/* ==========================================================================
   Cogent — shared runtime
   Local record keeping (browser-only) and the "Your record" rail panel.
   ========================================================================== */
(function () {
  'use strict';

  var PREFIX = 'cogent:v2:';
  var HISTORY_LIMIT = 30;

  function read(id) {
    try {
      var raw = localStorage.getItem(PREFIX + id);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* storage unavailable or corrupt */ }

    // Migrate the single-number best score from v1.
    var legacy = null;
    try { legacy = localStorage.getItem('cogent_' + id); } catch (e) {}
    var n = legacy ? parseInt(legacy, 10) : NaN;
    if (!isNaN(n) && n > 0) {
      return { best: n, sessions: 0, history: [], last: null };
    }
    return { best: null, sessions: 0, history: [], last: null };
  }

  function write(id, data) {
    try { localStorage.setItem(PREFIX + id, JSON.stringify(data)); } catch (e) {}
  }

  /** Record a finished session. Returns { isBest, prevBest, data }.
      opts.lower: a smaller score is better (milliseconds). */
  function record(id, score, opts) {
    var data = read(id);
    var lower = !!(opts && opts.lower);
    data.lower = lower;
    var prevBest = data.best;
    var isBest = prevBest === null || (lower ? score < prevBest : score > prevBest);
    if (isBest) data.best = score;
    data.sessions += 1;
    data.last = Date.now();
    data.history.push(score);
    if (data.history.length > HISTORY_LIMIT) data.history = data.history.slice(-HISTORY_LIMIT);
    write(id, data);
    logSession(id, score);
    advanceRun(id);
    renderRecords();
    return { isBest: isBest && prevBest !== null, prevBest: prevBest, data: data };
  }

  function resetAll() {
    try {
      Object.keys(localStorage).forEach(function (k) {
        if (k.indexOf(PREFIX) === 0 || k.indexOf('cogent_') === 0) localStorage.removeItem(k);
      });
      sessionStorage.removeItem(RUN_KEY);
    } catch (e) {}
  }

  function relTime(ts) {
    if (!ts) return '';
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    var m = Math.round(s / 60); if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60); if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    var d = Math.round(h / 24); if (d < 30) return d + (d === 1 ? ' day ago' : ' days ago');
    return new Date(ts).toLocaleDateString();
  }

  function sparkline(values) {
    if (!values || values.length < 2) return '';
    var w = 260, h = 40, pad = 3;
    var min = Math.min.apply(null, values), max = Math.max.apply(null, values);
    var span = max - min || 1;
    var pts = values.map(function (v, i) {
      var x = pad + (i / (values.length - 1)) * (w - pad * 2);
      var y = h - pad - ((v - min) / span) * (h - pad * 2);
      return x.toFixed(1) + ',' + y.toFixed(1);
    });
    var last = pts[pts.length - 1].split(',');
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<polyline points="' + pts.join(' ') + '" fill="none" stroke="currentColor" stroke-width="1.5" ' +
      'stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>' +
      '<circle cx="' + last[0] + '" cy="' + last[1] + '" r="2.5" fill="currentColor"/></svg>';
  }

  /** Fill every [data-record="game-id"] element with that game's record. */
  function renderRecords() {
    var nodes = document.querySelectorAll('[data-record]');
    Array.prototype.forEach.call(nodes, function (el) {
      var id = el.getAttribute('data-record');
      var unit = el.getAttribute('data-unit') || 'pts';
      var data = read(id);
      var body = el.querySelector('.record-body') || el;
      if (data.best === null) {
        body.innerHTML = '<p class="record-empty">No sessions yet. Your best result and recent trend will appear here.</p>';
        return;
      }
      var sub = data.sessions
        ? data.sessions + (data.sessions === 1 ? ' session' : ' sessions') + (data.last ? ' · last ' + relTime(data.last) : '')
        : 'Carried over from an earlier version';
      body.innerHTML =
        '<div class="record-best">' + data.best + '<small>' + unit + ' best</small></div>' +
        '<p class="record-sub">' + sub + '</p>' + sparkline(data.history);
    });
  }

  /** Small helpers shared by games. */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function median(xs) {
    if (!xs.length) return 0;
    var s = xs.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }
  /** Animated 3-2-1 countdown over a container. */
  function countdown(container) {
    var el = document.createElement('div');
    el.className = 'countdown';
    container.appendChild(el);
    var n = 3;
    return new Promise(function (resolve) {
      (function step() {
        if (n === 0) { el.remove(); resolve(); return; }
        el.innerHTML = '<span>' + n + '</span>';
        n -= 1;
        setTimeout(step, 700);
      })();
    });
  }


  /* ==========================================================================
     Catalogue, session log, programmes and stats
     ========================================================================== */

  /** id, name, area, unit, lower is better, typical seconds */
  var EXERCISES = [
    { id: 'spatial-span',    name: 'Spatial Span',    area: 'memory',    unit: 'span', secs: 180 },
    { id: 'word-recall',     name: 'Word Recall',     area: 'memory',    unit: 'pts',  secs: 300 },
    { id: 'catch-nuggets',   name: 'Target Filter',   area: 'attention', unit: 'pts',  secs: 40 },
    { id: 'spot-odd',        name: 'Odd One Out',     area: 'attention', unit: 'pts',  secs: 120 },
    { id: 'reaction-time',   name: 'Reaction Time',   area: 'speed',     unit: 'ms',   secs: 60, lower: true },
    { id: 'aim-trainer',     name: 'Aim Trainer',     area: 'speed',     unit: 'pts',  secs: 60 },
    { id: 'number-patterns', name: 'Number Patterns', area: 'problem',   unit: 'pts',  secs: 240 },
    { id: 'shape-logic',     name: 'Shape Logic',     area: 'problem',   unit: 'pts',  secs: 240 },
    { id: 'colour-word',     name: 'Colour–Word',     area: 'flex',      unit: 'pts',  secs: 120 },
    { id: 'rule-switch',     name: 'Rule Switch',     area: 'flex',      unit: 'pts',  secs: 120 }
  ];
  var AREAS = [
    { id: 'memory', name: 'Memory' }, { id: 'attention', name: 'Attention' }, { id: 'speed', name: 'Speed' },
    { id: 'problem', name: 'Reasoning' }, { id: 'flex', name: 'Flexibility' }
  ];
  var BY_ID = {};
  EXERCISES.forEach(function (e) { BY_ID[e.id] = e; });

  /* Daily training rotates through three sets so every exercise comes round. */
  var DAILY_SETS = [
    ['spatial-span', 'spot-odd', 'reaction-time', 'number-patterns'],
    ['word-recall', 'catch-nuggets', 'aim-trainer', 'rule-switch'],
    ['shape-logic', 'colour-word', 'reaction-time', 'spatial-span']
  ];
  function dayNumber(ts) {
    var d = new Date(ts === undefined ? Date.now() : ts);
    return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  }
  var PROGRAMMES = [
    { key: 'quick', name: 'Quick training', what: 'Four fast exercises for a short break.',
      ids: ['reaction-time', 'catch-nuggets', 'aim-trainer', 'colour-word'] },
    { key: 'daily', name: 'Daily training', what: 'Four exercises across the areas, changing each day.',
      ids: function () { return DAILY_SETS[dayNumber() % DAILY_SETS.length]; } },
    { key: 'full', name: 'Complete training', what: 'All ten exercises, one from each task in turn.',
      ids: EXERCISES.map(function (e) { return e.id; }) },
    { key: 'memory', name: 'Memory focus', what: 'The two memory exercises, blocks then words.',
      ids: ['spatial-span', 'word-recall'] },
    { key: 'speed', name: 'Speed and attention', what: 'Reaction, aim and visual search.',
      ids: ['reaction-time', 'aim-trainer', 'catch-nuggets', 'spot-odd'] }
  ];
  function programme(key) {
    for (var i = 0; i < PROGRAMMES.length; i++) {
      var p = PROGRAMMES[i];
      if (p.key === key) {
        var ids = typeof p.ids === 'function' ? p.ids() : p.ids;
        var secs = ids.reduce(function (a, id) { return a + BY_ID[id].secs; }, 0);
        return { key: p.key, name: p.name, what: p.what, ids: ids, minutes: Math.max(1, Math.round(secs / 60)) };
      }
    }
    return null;
  }

  /* ---------- session log: one entry per finished exercise ---------- */
  var LOG_KEY = PREFIX + 'log', RUNS_KEY = PREFIX + 'runs', LOG_LIMIT = 2000;
  function readList(key) {
    try { var v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function writeList(key, list, limit) {
    try { localStorage.setItem(key, JSON.stringify(list.slice(-limit))); } catch (e) {}
  }
  function logSession(id, score) {
    var log = readList(LOG_KEY);
    var run = getRun();
    var entry = { id: id, s: score, t: Date.now() };
    if (run && run.ids[run.i] === id) entry.p = run.key;
    log.push(entry);
    writeList(LOG_KEY, log, LOG_LIMIT);
  }

  /* ---------- the programme run in this tab ---------- */
  var RUN_KEY = 'cogent:run';
  function getRun() {
    try { var r = JSON.parse(sessionStorage.getItem(RUN_KEY) || 'null'); return r && r.ids ? r : null; } catch (e) { return null; }
  }
  function setRun(r) {
    try { r ? sessionStorage.setItem(RUN_KEY, JSON.stringify(r)) : sessionStorage.removeItem(RUN_KEY); } catch (e) {}
  }
  function startRun(key) {
    var p = programme(key);
    if (!p) return null;
    var r = { key: p.key, name: p.name, ids: p.ids, i: 0, t: Date.now() };
    setRun(r);
    return r;
  }
  function advanceRun(id) {
    var r = getRun();
    if (!r || r.ids[r.i] !== id) return;
    r.i += 1;
    if (r.i >= r.ids.length) {
      var runs = readList(RUNS_KEY);
      runs.push({ key: r.key, t: Date.now(), n: r.ids.length });
      writeList(RUNS_KEY, runs, 500);
      r.finished = Date.now();
    }
    setRun(r);
    runResultActions(r);
  }
  function pageId() {
    var m = location.pathname.match(/([\w-]+)\.html$/);
    return m && BY_ID[m[1]] ? m[1] : null;
  }
  function runLink(id, fromGame) { return (fromGame ? '' : 'games/') + id + '.html'; }

  /* The bar under the top bar on an exercise page while a programme runs. */
  function runBar() {
    var id = pageId(); if (!id) return;
    var params = new URLSearchParams(location.search);
    var key = params.get('run');
    var r = getRun();
    if (key && (!r || r.key !== key || r.ids[r.i] !== id || r.finished)) {
      r = startRun(key);
      if (r && r.ids[0] !== id) { setRun(null); r = null; }
    }
    if (key) { params.delete('run'); history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash); }
    if (!r || r.finished || r.ids[r.i] !== id) return;
    var bar = document.createElement('div');
    bar.className = 'run-bar';
    bar.innerHTML = '<span class="run-bar__name">' + r.name + '</span>' +
      '<span class="run-bar__steps" aria-hidden="true">' + r.ids.map(function (x, k) {
        return '<i class="' + (k < r.i ? 'is-done' : k === r.i ? 'is-now' : '') + '"></i>';
      }).join('') + '</span>' +
      '<span class="run-bar__pos">Exercise ' + (r.i + 1) + ' of ' + r.ids.length + '</span>' +
      '<button type="button" class="run-bar__leave">Leave programme</button>';
    bar.querySelector('.run-bar__leave').addEventListener('click', function () {
      setRun(null); bar.remove();
      var extra = document.querySelector('[data-run-next]'); if (extra) extra.remove();
    });
    var top = document.querySelector('.topbar');
    if (top) top.insertAdjacentElement('afterend', bar);
  }
  /* After an exercise in a programme: the next step leads the result card. */
  function runResultActions(r) {
    var actions = document.querySelector('.result-actions');
    if (!actions) return;
    var old = actions.querySelector('[data-run-next]'); if (old) old.remove();
    var a = document.createElement('a');
    a.className = 'btn btn-accent';
    a.setAttribute('data-run-next', '');
    var arrow = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6h8M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (r.finished) {
      a.href = '../index.html#today';
      a.innerHTML = 'Finish ' + r.name.toLowerCase() + arrow;
    } else {
      var next = BY_ID[r.ids[r.i]];
      a.href = runLink(next.id, true);
      a.innerHTML = 'Next: ' + next.name + arrow;
    }
    actions.insertBefore(a, actions.firstChild);
    var again = actions.querySelector('[data-action="start"]');
    if (again) again.classList.add('btn-ghost');
    var bar = document.querySelector('.run-bar');
    if (bar) {
      bar.querySelectorAll('.run-bar__steps i').forEach(function (i, k) { i.className = k < r.i ? 'is-done' : ''; });
      bar.querySelector('.run-bar__pos').textContent = r.finished ? 'All ' + r.ids.length + ' done' : r.i + ' of ' + r.ids.length + ' done';
    }
  }

  /* ---------- numbers for the dashboard ---------- */
  function stats() {
    var log = readList(LOG_KEY), runs = readList(RUNS_KEY);
    var today = dayNumber(), days = {};
    log.forEach(function (e) { var d = dayNumber(e.t); days[d] = (days[d] || 0) + 1; });

    var streak = 0, d = days[today] ? today : today - 1;
    while (days[d]) { streak++; d--; }

    // this week, Monday first
    var now = new Date(), dow = (now.getDay() + 6) % 7, week = [];
    for (var k = 0; k < 7; k++) {
      var n = today - dow + k;
      week.push({ day: n, count: days[n] || 0, future: n > today, today: n === today });
    }

    var sessions = 0, tried = 0, perEx = {};
    EXERCISES.forEach(function (e) {
      var data = read(e.id);
      var n = data.sessions || (data.best !== null ? 1 : 0);
      sessions += n;
      if (n) tried++;
      perEx[e.id] = { data: data, sessions: n, change: change(data.history, e.lower) };
    });

    var areas = AREAS.map(function (a) {
      var ex = EXERCISES.filter(function (e) { return e.area === a.id; });
      var n = 0, ch = [], played = 0;
      ex.forEach(function (e) { var p = perEx[e.id]; n += p.sessions; if (p.sessions) played++; if (p.change !== null) ch.push(p.change); });
      return { id: a.id, name: a.name, sessions: n, played: played, total: ex.length,
        change: ch.length ? Math.round(ch.reduce(function (x, y) { return x + y; }, 0) / ch.length) : null };
    });

    return {
      sessions: sessions, tried: tried, streak: streak, playedToday: !!days[today],
      activeDays: week.filter(function (w) { return w.count; }).length,
      week: week, areas: areas, perEx: perEx,
      programmes: runs.length, lastRun: runs[runs.length - 1] || null
    };
  }
  /** Percentage change from the first score to the median of the last three, + is better. */
  function change(history, lower) {
    if (!history || history.length < 2) return null;
    var first = history[0];
    var recent = median(history.slice(-Math.min(3, history.length - 1)));
    if (!first) return null;
    var pct = (recent - first) / first * 100;
    return Math.round(lower ? -pct : pct);
  }

  window.Cogent = {
    read: read, record: record, resetAll: resetAll, renderRecords: renderRecords,
    relTime: relTime, $: $, wait: wait, shuffle: shuffle, median: median, countdown: countdown,
    EXERCISES: EXERCISES, AREAS: AREAS, byId: BY_ID, programmes: function () {
      return PROGRAMMES.map(function (p) { return programme(p.key); });
    },
    programme: programme, getRun: getRun, setRun: setRun, stats: stats
  };

  function boot() { renderRecords(); runBar(); }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
