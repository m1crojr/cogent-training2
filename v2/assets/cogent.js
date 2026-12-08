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
    var key = id; id = baseId(key);
    var variant = key.indexOf('~') > 0 ? key.split('~')[1] : '';
    var data = read(key);
    var lower = !!(opts && opts.lower);
    var detail = (opts && opts.detail) || {};
    var prevPlay = data.plays && data.plays.length ? data.plays[data.plays.length - 1] : null;
    if (!prevPlay && data.history && data.history.length) prevPlay = { s: data.history[data.history.length - 1], d: {} };
    var pbs = measureBests(id, data, score, detail);
    var prevHistory = (data.history || []).slice();
    var before = goals();
    data.lower = lower;
    var prevBest = data.best;
    var isBest = prevBest === null || (lower ? score < prevBest : score > prevBest);
    if (isBest) data.best = score;
    data.sessions += 1;
    data.last = Date.now();
    data.history.push(score);
    if (data.history.length > HISTORY_LIMIT) data.history = data.history.slice(-HISTORY_LIMIT);
    data.plays = (data.plays || []).concat([{ t: data.last, s: score, d: detail }]).slice(-HISTORY_LIMIT);
    write(key, data);
    logSession(id, score, detail, variant);
    var challengeMsg = variant ? null : checkChallenge(id, score, prevHistory);
    renderGoals(goalMessages(before, goals(), challengeMsg));
    renderCompare(id, { s: score, d: detail }, prevPlay, pbs);
    advanceRun(id);
    renderRecords();
    return { isBest: isBest && prevBest !== null, prevBest: prevBest, data: data, prev: prevPlay, pbs: pbs };
  }

  function resetAll() {
    try {
      Object.keys(localStorage).forEach(function (k) {
        if (k.indexOf(PREFIX) === 0 || k.indexOf('cogent_') === 0) localStorage.removeItem(k);
      });
      sessionStorage.removeItem(RUN_KEY);
      localStorage.removeItem('cogent:v2:target');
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
        body.innerHTML = '<p class="record-empty">No sessions yet. Your best, your average and a chart of recent sessions will appear here.</p>';
        return;
      }
      var h = data.history || [];
      var last = h.length ? h[h.length - 1] : data.best;
      var recent = h.slice(-10);
      var avg = recent.length ? Math.round(recent.reduce(function (a, b) { return a + b; }, 0) / recent.length) : data.best;
      var html = '<div class="record-best">' + data.best + '<small>' + unit + ' best</small></div>' +
        '<dl class="record-figs"><div><dt>Last</dt><dd>' + last + '</dd></div><div><dt>Average' + (recent.length > 1 ? ' of ' + recent.length : '') + '</dt><dd>' + avg + '</dd></div>' +
        '<div><dt>Sessions</dt><dd>' + (data.sessions || 1) + '</dd></div></dl>';
      var bid = baseId(id);
      html += bars(h.slice(-12), BY_ID[bid] && BY_ID[bid].lower, unit);
      var ms = BY_ID[bid] ? measures(bid).slice(1).filter(function (m) { return m[3] !== null && data.bests && data.bests[m[0]] !== undefined && data.bests[m[0]] !== null; }) : [];
      if (ms.length) {
        html += '<p class="record-h">Best on each measure</p><dl class="record-pbs">' + ms.map(function (m) {
          return '<div><dt>' + m[1] + '</dt><dd>' + fmt(data.bests[m[0]], m[2]) + '</dd></div>';
        }).join('') + '</dl>';
      }
      html += '<p class="record-sub">' + (data.last ? 'Last played ' + relTime(data.last) + '. ' : '') +
        'Gains here show practice on this task, not a change in general ability.</p>';
      body.innerHTML = html;
    });
  }

  /** Bar chart of recent scores: the best bar in the accent, the latest outlined. */
  function bars(values, lower, unit) {
    if (!values || values.length < 2) return '<p class="record-sub">Play again to start a chart of your sessions.</p>';
    var max = Math.max.apply(null, values), min = Math.min.apply(null, values);
    var best = lower ? min : max;
    var floor = Math.max(0, min - (max - min) * 0.6);
    var span = max - floor || 1;
    var cells = values.map(function (v, k) {
      var hgt = Math.max(8, Math.round((v - floor) / span * 100));
      var cls = (v === best ? 'is-best' : '') + (k === values.length - 1 ? ' is-last' : '');
      return '<i class="' + cls + '" style="height:' + hgt + '%" title="' + v + ' ' + unit + '"></i>';
    }).join('');
    return '<div class="record-chart" role="img" aria-label="Your last ' + values.length + ' sessions: ' + values.join(', ') + ' ' + unit + '">' + cells + '</div>' +
      '<p class="record-axis"><span>' + values.length + ' sessions ago</span><span>' + (lower ? 'Lower is better' : 'Latest') + '</span></p>';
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
  var BY_ID = {};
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
  /* The measures each exercise saves beside its score: key, label, unit, lower is better. */
  var MEASURES = {
    'spatial-span':    [['correct', 'Sequences recalled', ''], ['trials', 'Sequences shown', '', null]],
    'word-recall':     [['hit', 'Words recognised', '%'], ['fa', 'False picks', '', true], ['len', 'Longest list', ' words'], ['del', 'Delayed check', '%']],
    'catch-nuggets':   [['acc', 'Accuracy', '%'], ['hits', 'Targets hit', ''], ['miss', 'Missed', '', true], ['fa', 'False alarms', '', true]],
    'spot-odd':        [['found', 'Found', '/20'], ['med', 'Median time', ' s', true], ['fast', 'Fastest', ' s', true], ['streak', 'Longest streak', '']],
    'reaction-time':   [['avg', 'Average', ' ms', true], ['fast', 'Fastest', ' ms', true], ['slow', 'Slowest', ' ms', true], ['early', 'Too soon', '', true]],
    'aim-trainer':     [['avg', 'Per target', ' ms', true], ['fast', 'Fastest', ' ms', true], ['acc', 'Accuracy', '%'], ['miss', 'Misses', '', true]],
    'number-patterns': [['ok', 'Correct', '/12'], ['l3', 'Level 3 correct', '/4'], ['med', 'Median time', ' s', true]],
    'shape-logic':     [['ok', 'Correct', '/10'], ['l3', 'Three-rule correct', '/3'], ['med', 'Median time', ' s', true]],
    'colour-word':     [['acc', 'Accuracy', '%'], ['con', 'Matching words', ' ms', true], ['inc', 'Clashing words', ' ms', true], ['cost', 'Clash cost', ' ms', true]],
    'rule-switch':     [['acc', 'Accuracy', '%'], ['rep', 'Same rule', ' ms', true], ['swi', 'After a switch', ' ms', true], ['cost', 'Switch cost', ' ms', true]]
  };
  function measures(id) {
    var e = BY_ID[id];
    var main = [['s', id === 'spatial-span' ? 'Longest span' : id === 'reaction-time' ? 'Median' : 'Score',
      id === 'spatial-span' ? '' : e.unit === 'ms' ? ' ms' : ' pts', !!e.lower]];
    return main.concat((MEASURES[id] || []).map(function (m) {
      return [m[0], m[1], m[2], m[3] === undefined ? false : m[3]];
    }));
  }
  function fmt(v, unit) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return (Math.round(v * 100) / 100) + unit;
  }

  EXERCISES.forEach(function (e) { BY_ID[e.id] = e; });
  var AREAS = [
    { id: 'memory', name: 'Memory' }, { id: 'attention', name: 'Attention' }, { id: 'speed', name: 'Speed' },
    { id: 'problem', name: 'Reasoning' }, { id: 'flex', name: 'Flexibility' }
  ];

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
  function logSession(id, score, detail, variant) {
    var log = readList(LOG_KEY);
    var run = getRun();
    var entry = { id: id, s: score, t: Date.now() };
    if (detail && Object.keys(detail).length) entry.d = detail;
    if (variant) entry.v = variant;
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
      modeKeys(e.id).forEach(function (k) { var v = read(k); n += v.sessions || 0; });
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

  /* ==========================================================================
     Goals: weekly target, streaks, today's challenge
     ========================================================================== */
  var TARGET_KEY = 'cogent:v2:target', CHAL_KEY = PREFIX + 'challenges';
  function getTarget() {
    var n = 3;
    try { n = parseInt(localStorage.getItem(TARGET_KEY), 10); } catch (e) {}
    return n >= 1 && n <= 7 ? n : 3;
  }
  function setTarget(n) { try { localStorage.setItem(TARGET_KEY, String(n)); } catch (e) {} }

  function weekStart(day) { var dow = (new Date(day * 864e5).getUTCDay() + 6) % 7; return day - dow; }

  /** Streaks and the weekly target, from the session log. */
  function goals() {
    var log = readList(LOG_KEY), today = dayNumber(), days = {}, target = getTarget();
    log.forEach(function (e) { days[dayNumber(e.t)] = 1; });
    var streak = 0, d = days[today] ? today : today - 1;
    while (days[d]) { streak++; d--; }
    var longest = 0, run = 0, prev = null;
    Object.keys(days).map(Number).sort(function (a, b) { return a - b; }).forEach(function (x) {
      run = prev !== null && x === prev + 1 ? run + 1 : 1; prev = x; if (run > longest) longest = run;
    });
    var ws = weekStart(today), weekDays = 0;
    for (var k = 0; k < 7; k++) if (days[ws + k]) weekDays++;
    // weeks in a row with the target met; this week counts once it is met
    var weeks = 0, w = weekDays >= target ? ws : ws - 7;
    for (;;) {
      var n = 0; for (var j = 0; j < 7; j++) if (days[w + j]) n++;
      if (n < target) break;
      weeks++; w -= 7;
    }
    return { streak: streak, longest: longest, playedToday: !!days[today], target: target,
      weekDays: weekDays, met: weekDays >= target, weeks: weeks };
  }

  /* Today's challenge: one exercise a day, beat your own average on it. Stepping by 3 visits all ten in turn. */
  function challengeId(day) { return EXERCISES[((day === undefined ? dayNumber() : day) * 3) % EXERCISES.length].id; }
  function average(xs) { return xs.length ? Math.round(xs.reduce(function (a, b) { return a + b; }, 0) / xs.length) : null; }
  function challenge() {
    var today = dayNumber(), id = challengeId(today), e = BY_ID[id], data = read(id);
    var done = readList(CHAL_KEY).filter(function (c) { return c.day === today && c.id === id; })[0] || null;
    var avg = average((data.history || []).slice(-10));
    return { id: id, name: e.name, unit: e.unit, lower: !!e.lower, average: avg, done: done,
      completed: readList(CHAL_KEY).length };
  }
  function checkChallenge(id, score, prevHistory) {
    var today = dayNumber();
    if (id !== challengeId(today)) return null;
    var list = readList(CHAL_KEY);
    if (list.some(function (c) { return c.day === today; })) return null;
    var avg = average(prevHistory.slice(-10)), low = !!BY_ID[id].lower;
    var beat = avg === null || (low ? score < avg : score > avg);
    if (!beat) return { done: false, avg: avg };
    list.push({ day: today, id: id, s: score, avg: avg });
    writeList(CHAL_KEY, list, 400);
    return { done: true, avg: avg, score: score };
  }
  function goalMessages(before, after, ch) {
    var out = [];
    if (ch && ch.done) out.push(ch.avg === null ? 'Today’s challenge done: your first session on this exercise.'
      : 'Today’s challenge done: ' + ch.score + ' beats your average of ' + ch.avg + '.');
    else if (ch && !ch.done) out.push('Today’s challenge: your average is ' + ch.avg + '. Play again to beat it.');
    if (!before.met && after.met) out.push('Weekly target met: ' + after.weekDays + ' of ' + after.target + ' days' +
      (after.weeks > 1 ? ', ' + after.weeks + ' weeks running.' : '.'));
    if (!before.playedToday) out.push(after.streak > 1 ? 'Day ' + after.streak + ' of your streak.' : 'Day 1 of a new streak.');
    return out;
  }
  function renderGoals(msgs) {
    var card = document.querySelector('.result');
    if (!card) return;
    var old = card.querySelector('.result-goals'); if (old) old.remove();
    if (!msgs.length) return;
    var box = document.createElement('ul');
    box.className = 'result-goals';
    box.innerHTML = msgs.map(function (m) { return '<li>' + m + '</li>'; }).join('');
    card.insertBefore(box, card.querySelector('.result-actions'));
  }

  /* ==========================================================================
     Modes: levels and options inside an exercise. The first mode is the
     standard one and keeps the exercise's own record; every other mode keeps
     a record of its own under "<id>~<mode>", since its scores are not comparable.
     ========================================================================== */
  var MODES = {
    'number-patterns': { label: 'Level', opts: [['', 'Mixed'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']] },
    'spot-odd':        { label: 'Level', opts: [['', 'Standard'], ['easy', 'Easy'], ['hard', 'Hard']] },
    'spatial-span':    { label: 'Grid',  opts: [['', '4 × 4'], ['5', '5 × 5'], ['6', '6 × 6']] },
    'word-recall':     { label: 'Lists', opts: [['', 'Mixed words'], ['category', 'One category'], ['delayed', 'Delayed check']] },
    'rule-switch':     { label: 'Pace',  opts: [['', 'Standard'], ['fast', 'Fast switching']] }
  };
  function baseId(key) { return String(key).split('~')[0]; }
  function modeKeys(id) { return (MODES[id] ? MODES[id].opts.slice(1) : []).map(function (o) { return id + '~' + o[0]; }); }
  function getMode(id) {
    var m = MODES[id]; if (!m) return '';
    var v = ''; try { v = localStorage.getItem('cogent:v2:mode:' + id) || ''; } catch (e) {}
    return m.opts.some(function (o) { return o[0] === v; }) ? v : '';
  }
  function modeKey(id) { var v = getMode(id); return v ? id + '~' + v : id; }
  function modeName(id) { var v = getMode(id), m = MODES[id]; return m ? m.opts.filter(function (o) { return o[0] === v; })[0][1] : ''; }

  /** A segmented control in the stage head. onChange runs after a change; isLive() blocks changes mid-session. */
  function modePicker(id, onChange, isLive) {
    var m = MODES[id], head = document.querySelector('.stage-head');
    if (!m || !head) return;
    var wrap = document.createElement('div');
    wrap.className = 'modes';
    wrap.setAttribute('role', 'radiogroup');
    wrap.setAttribute('aria-label', m.label);
    wrap.innerHTML = '<span class="modes__label">' + m.label + '</span><span class="modes__seg">' + m.opts.map(function (o) {
      return '<button type="button" role="radio" data-mode="' + o[0] + '">' + o[1] + '</button>';
    }).join('') + '</span>';
    function paint() {
      var cur = getMode(id);
      wrap.querySelectorAll('button').forEach(function (b) {
        var on = b.getAttribute('data-mode') === cur;
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
      });
      var rec = document.querySelector('[data-record]');
      if (rec) {
        rec.setAttribute('data-record', modeKey(id));
        var h = rec.querySelector('h2'); if (h) h.textContent = 'Your record' + (getMode(id) ? ' · ' + modeName(id) : '');
      }
      renderRecords();
    }
    function choose(v) {
      if (isLive && isLive()) return;
      try { v ? localStorage.setItem('cogent:v2:mode:' + id, v) : localStorage.removeItem('cogent:v2:mode:' + id); } catch (e) {}
      paint();
      if (onChange) onChange(v);
    }
    wrap.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) choose(b.getAttribute('data-mode')); });
    wrap.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var bs = Array.prototype.slice.call(wrap.querySelectorAll('button'));
      var i = bs.findIndex(function (b) { return b.getAttribute('aria-checked') === 'true'; });
      var j = (i + (e.key === 'ArrowRight' ? 1 : -1) + bs.length) % bs.length;
      e.preventDefault(); choose(bs[j].getAttribute('data-mode')); bs[j].focus();
    });
    head.appendChild(wrap);
    paint();
    return { lock: function (on) { wrap.classList.toggle('is-locked', !!on); wrap.querySelectorAll('button').forEach(function (b) { b.disabled = !!on; }); } };
  }

  /* ---------- personal bests per measure ---------- */
  /** Updates data.bests; returns the keys beaten this play (not on the first play). */
  function measureBests(id, data, score, detail) {
    var first = !data.sessions && data.best === null;
    data.bests = data.bests || {};
    if (data.bests.s === undefined && data.best !== null) data.bests.s = data.best;
    var out = [];
    measures(id).forEach(function (m) {
      if (m[3] === null) return;
      var v = m[0] === 's' ? score : detail[m[0]];
      if (v === null || v === undefined || isNaN(v)) return;
      var b = data.bests[m[0]];
      if (b === undefined || b === null) { data.bests[m[0]] = v; return; }
      if (m[3] ? v < b : v > b) { data.bests[m[0]] = v; out.push(m[0]); }
    });
    var low = !!BY_ID[id].lower;
    if (!first && data.best !== null && (low ? score < data.best : score > data.best) && out.indexOf('s') < 0) out.push('s');
    return out;
  }

  /* ---------- result card: this session beside the last one ---------- */
  function renderCompare(id, now, prev, pbs) {
    var card = document.querySelector('.result');
    if (!card) return;
    var old = card.querySelector('.compare'); if (old) old.remove();
    var box = document.createElement('div');
    box.className = 'compare';
    var rows = measures(id).filter(function (m) { return m[3] !== null; });
    if (!prev) {
      box.innerHTML = '<p class="compare__head">First session on this device. Next time each measure is compared with this one.</p>';
    } else {
      box.innerHTML = '<p class="compare__head">Since your last session</p><ul class="compare__list">' + rows.map(function (m) {
        var v = m[0] === 's' ? now.s : now.d[m[0]];
        var p = m[0] === 's' ? prev.s : (prev.d || {})[m[0]];
        var delta = '', cls = 'same';
        if (v === undefined || v === null) return '';
        if (p === undefined || p === null) { delta = 'new'; cls = 'same'; }
        else {
          var diff = Math.round((v - p) * 100) / 100;
          if (diff === 0) delta = 'same';
          else {
            var better = m[3] ? diff < 0 : diff > 0;
            cls = better ? 'up' : 'down';
            var u = m[2].charAt(0) === '/' ? '' : m[2];
            delta = (diff > 0 ? '+' : '−') + Math.abs(diff) + u;
          }
        }
        var pb = pbs.indexOf(m[0]) >= 0 ? '<em>Best</em>' : '';
        return '<li><span>' + m[1] + '</span><b>' + fmt(v, m[2]) + '</b><i class="' + cls + '">' + delta + '</i>' + pb + '</li>';
      }).join('') + '</ul>';
    }
    var actions = card.querySelector('.result-actions');
    card.insertBefore(box, actions);
  }

  window.Cogent = {
    read: read, record: record, resetAll: resetAll, renderRecords: renderRecords,
    relTime: relTime, $: $, wait: wait, shuffle: shuffle, median: median, countdown: countdown,
    EXERCISES: EXERCISES, AREAS: AREAS, byId: BY_ID, programmes: function () {
      return PROGRAMMES.map(function (p) { return programme(p.key); });
    },
    programme: programme, getRun: getRun, setRun: setRun, stats: stats,
    measures: measures, fmt: fmt, sparkline: sparkline,
    goals: goals, challenge: challenge, getTarget: getTarget, setTarget: setTarget,
    MODES: MODES, getMode: getMode, modeKey: modeKey, modeName: modeName, modePicker: modePicker, modeKeys: modeKeys
  };

  function boot() { renderRecords(); runBar(); }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
