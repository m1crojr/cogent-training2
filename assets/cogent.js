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
    renderRecords();
    return { isBest: isBest && prevBest !== null, prevBest: prevBest, data: data };
  }

  function resetAll() {
    try {
      Object.keys(localStorage).forEach(function (k) {
        if (k.indexOf(PREFIX) === 0 || k.indexOf('cogent_') === 0) localStorage.removeItem(k);
      });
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

  window.Cogent = {
    read: read, record: record, resetAll: resetAll, renderRecords: renderRecords,
    relTime: relTime, $: $, wait: wait, shuffle: shuffle, median: median, countdown: countdown
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderRecords);
  } else {
    renderRecords();
  }
})();
