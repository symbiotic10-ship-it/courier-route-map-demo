(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RouteLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var RANK = { P: 1, VIP: 2, EX: 3, SC: 4, F: 4 };
  var ROAD_FACTOR = 1.3;
  var PAY_CODES = ['SC', 'SH', 'EX', 'EC', 'ESW', 'EH', 'VC', 'E1V', 'SHT', 'SHV', 'S1T', 'S1V', 'EHT', 'EHV', 'E1T'];

  function hasCoords(s) {
    return s.lat != null && s.lon != null;
  }

  function haversineKm(a, b) {
    var R = 6371;
    var dLat = (b.lat - a.lat) * Math.PI / 180;
    var dLon = (b.lon - a.lon) * Math.PI / 180;
    var la1 = a.lat * Math.PI / 180;
    var la2 = b.lat * Math.PI / 180;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function travelMs(a, b, speedKmh) {
    return roadKm(a, b) / speedKmh * 3600000;
  }

  function roadKm(a, b) {
    return haversineKm(a, b) * ROAD_FACTOR;
  }

  function quantity(value, items) {
    var text = String(value == null ? '' : value).trim();
    if (!text) return '';
    if (!(items ? /^\d+$/ : /^\d+(?:\.\d+)?$/).test(text)) {
      throw new Error(items ? 'Enter a whole number of items, or leave blank.' : 'Enter kg as a positive number or zero, or leave blank.');
    }
    return text;
  }

  function routeStops(data) {
    if (!data || data.format !== 'cdma-route' || data.version !== 1 || !Array.isArray(data.stops)) {
      throw new Error('Choose a supported CDMA route file (.cdma.json).');
    }
    if (!data.stops.length) throw new Error('This route file has no stops.');
    var ids = new Set();
    var pickups = new Set();
    var homes = 0;
    var stops = data.stops.map(function (s, i) {
      function invalid() { throw new Error('Invalid route stop ' + (i + 1) + '. No stops were imported.'); }
      if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id || ids.has(s.id) ||
          ['SC', 'EX', 'VIP', 'P', 'R', 'F', 'H'].indexOf(s.tag) < 0 ||
          typeof s.label !== 'string' || !s.label.trim() ||
          !Number.isFinite(s.est) || s.est < 0) invalid();
      ids.add(s.id);
      if (s.tag === 'H' && ++homes > 1) invalid();
      var out = { id: s.id, tag: s.tag, label: s.label, est: s.est };
      if (s.tag !== 'R' && s.kind !== 'P' && s.kind !== 'D') invalid();
      if (s.kind != null) {
        if (s.kind !== 'P' && s.kind !== 'D') invalid();
        out.kind = s.kind;
      }
      if (s.tag !== 'R' || s.lat != null || s.lon != null) {
        if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon) ||
            Math.abs(s.lat) > 90 || Math.abs(s.lon) > 180) invalid();
        out.lat = s.lat;
        out.lon = s.lon;
      }
      ['weightKg', 'items'].forEach(function (key) {
        if (s[key] != null && typeof s[key] !== 'string') invalid();
        out[key] = quantity(s[key], key === 'items');
      });
      if (s.weightEstimated != null) {
        if (typeof s.weightEstimated !== 'boolean') invalid();
        out.weightEstimated = s.weightEstimated;
      }
      if (s.companyPrice != null) {
        if (typeof s.companyPrice !== 'string' || (s.companyPrice && (!/^\d+(?:\.\d{1,2})?$/.test(s.companyPrice) || Number(s.companyPrice) > Number.MAX_SAFE_INTEGER / 100))) invalid();
        out.companyPrice = s.companyPrice;
      }
      if (s.payCode != null) {
        if (typeof s.payCode !== 'string' || (s.payCode && PAY_CODES.indexOf(s.payCode) < 0)) invalid();
        out.payCode = s.payCode;
      }
      ['phone', 'jobName', 'companyJobNumber'].forEach(function (key) {
        if (s[key] == null) return;
        if (typeof s[key] !== 'string') invalid();
        out[key] = s[key];
      });
      if (s.jobId != null) {
        if (typeof s.jobId !== 'string' || !s.jobId || s.tag === 'R' || s.tag === 'H') invalid();
        if (s.kind === 'P') {
          if (pickups.has(s.jobId)) invalid();
          pickups.add(s.jobId);
        }
        out.jobId = s.jobId;
      }
      ['lock', 'last'].forEach(function (key) {
        if (s[key] == null) return;
        if (typeof s[key] !== 'boolean') invalid();
        out[key] = s[key];
      });
      if (s.adj != null) {
        if (!Number.isFinite(s.adj) || s.adj < -600 || s.adj > 600) invalid();
        out.adj = s.adj;
      }
      return out;
    });
    return pickupOrder(stops);
  }

  function routeFile(stops) {
    return JSON.stringify({ format: 'cdma-route', version: 1,
      stops: routeStops({ format: 'cdma-route', version: 1, stops: stops }) }, null, 2);
  }

  function mergeRoute(current, imported, makeId) {
    var incoming = routeStops({ format: 'cdma-route', version: 1, stops: imported });
    if (current.some(function (s) { return s.tag === 'H'; }) &&
        incoming.some(function (s) { return s.tag === 'H'; })) {
      throw new Error('Both routes have a Home stop. Remove one Home first, or open as a fresh route.');
    }
    var jobs = new Map();
    incoming.forEach(function (s) {
      s.id = makeId();
      if (s.jobId) {
        if (!jobs.has(s.jobId)) jobs.set(s.jobId, makeId());
        s.jobId = jobs.get(s.jobId);
      }
    });
    var homeAt = current.findIndex(function (s) { return s.tag === 'H'; });
    var at = homeAt < 0 ? current.length : homeAt;
    return pickupOrder(current.slice(0, at).concat(incoming, current.slice(at)));
  }

  // Keep rest slots fixed; linked pickups take precedence over conflicting manual delivery positions.
  function pickupOrder(stops) {
    var pickups = new Map();
    stops.forEach(function (s) {
      if (s.jobId && s.kind === 'P') pickups.set(s.jobId, s);
    });
    var ordered = [];
    var emitted = new Set();
    stops.forEach(function (s) {
      if (s.tag === 'R') return;
      var pickup = pickups.get(s.jobId);
      if (s.jobId && s.kind === 'D' && pickup && !emitted.has(pickup.id)) {
        ordered.push(pickup);
        emitted.add(pickup.id);
      }
      if (!emitted.has(s.id)) { ordered.push(s); emitted.add(s.id); }
    });
    var index = 0;
    return stops.map(function (s) { return s.tag === 'R' ? s : ordered[index++]; });
  }

  function moveMarker(stops, markerNums, markerNumber, target) {
    var group = stops.filter(function (s) { return markerNums[s.id] === markerNumber; });
    if (!group.length || group.some(function (s) { return s.tag === 'H'; })) return null;
    var rest = stops.filter(function (s) { return markerNums[s.id] !== markerNumber; });
    var numbers = [];
    rest.forEach(function (s) {
      var n = markerNums[s.id];
      if (n != null && numbers.indexOf(n) < 0) numbers.push(n);
    });
    var next = numbers[target - 1];
    var at = next == null ? rest.length : rest.findIndex(function (s) { return markerNums[s.id] === next; });
    var home = rest.findIndex(function (s) { return s.tag === 'H'; });
    if (home >= 0) at = Math.min(at, home);
    var ordered = pickupOrder(rest.slice(0, at).concat(group, rest.slice(at)));
    var first = ordered.indexOf(group[0]);
    if (!group.every(function (s, i) { return ordered[first + i] === s; })) return null;
    return ordered;
  }

  function jobKm(stops) {
    var points = stops.filter(hasCoords);
    var km = 0;
    for (var i = 1; i < points.length; i++) km += roadKm(points[i - 1], points[i]);
    return km;
  }

  function syncJobPlans(entries, stops) {
    var active = {};
    var logged = {};
    var distances = {};
    stops.forEach(function (s) { active[s.id] = s; });
    entries.forEach(function (e) {
      logged[e.stopId] = e;
      if (!e.outAt) e.cancelled = !active[e.stopId];
    });
    entries.forEach(function (e) {
      if (!e.jobPlan) return;
      e.jobPlan.forEach(function (p) {
        var s = active[p.stopId];
        if (logged[p.stopId]) {
          p.cancelled = !!logged[p.stopId].cancelled;
          // A stop still on site can change type or pay code before it is finished; keep the plan in step.
          if (s && !logged[p.stopId].outAt) { p.tag = s.tag; p.payCode = s.payCode; }
        } else if (s) {
          ['label', 'kind', 'tag', 'lat', 'lon', 'weightKg', 'weightEstimated', 'items', 'companyJobNumber', 'companyPrice', 'payCode'].forEach(function (key) { p[key] = s[key]; });
          p.cancelled = false;
        } else {
          p.cancelled = true;
        }
      });
      distances[e.jobId] = jobKm(e.jobPlan.filter(function (p) { return !p.cancelled; }));
    });
    entries.forEach(function (e) {
      if (distances[e.jobId] != null) e.jobKm = distances[e.jobId];
    });
  }

  // Hourly = rate x time on site/route; fixed = one amount per shift;
  // manual = fare per trip (flag fall + per-km) x your share.
  function estimateTimed(stops, entries, day, settings, plannedMs, speedKmh) {
    function num(v) { var n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= 0 ? n : null; }
    function work(s) { return s.tag !== 'R' && s.tag !== 'H' && s.tag !== 'F'; }
    var rate = num(settings.base);
    var dist = num(settings.distance) || 0;
    var share = settings['contractor-share'] === '' || settings['contractor-share'] == null ? 100 : num(settings['contractor-share']);
    var mode = settings.mode;
    if (mode !== 'manual' && rate === null) throw new Error('Save a ' + (mode === 'hourly' ? 'rate per hour' : 'shift amount') + ' in Pay.');
    if (mode === 'manual' && (rate === null && !dist)) throw new Error('Save a flag fall and per-km rate in Pay.');
    if (share === null) throw new Error('The contractor share is invalid.');
    var todays = entries.filter(function (e) { return work(e) && e.day === day && e.inAt; });
    var active = stops.filter(work);
    var out = { completedCents: 0, dayCents: 0, completedKnown: 0, dayKnown: 0, completedMissing: 0, dayMissing: 0 };
    function add(cents, done) {
      out.dayCents += cents; out.dayKnown++;
      if (done) { out.completedCents += cents; out.completedKnown++; }
    }
    if (mode === 'hourly' || mode === 'fixed') {
      if (!todays.length && !active.length) return out;
      var done = todays.filter(function (e) { return e.outAt && !e.cancelled; });
      if (mode === 'fixed') {
        // The shift amount is earned as drop-offs are done (all stops count when there are no drop-offs).
        var units = {};
        active.forEach(function (s) { units[s.id] = { kind: s.kind, done: false }; });
        done.forEach(function (e) { units[e.stopId] = { kind: e.kind, done: true }; });
        var ids = Object.keys(units);
        var drops = ids.filter(function (id) { return units[id].kind === 'D'; });
        var counted = drops.length ? drops : ids;
        var doneCount = counted.filter(function (id) { return units[id].done; }).length;
        var fullCents = Math.round(rate * 100);
        out.dayCents += fullCents; out.dayKnown++;
        if (doneCount > 0) { out.completedCents += Math.round(fullCents * doneCount / counted.length); out.completedKnown++; }
        return out;
      }
      if (!todays.length) {
        // No check-in yet: estimate from the planned route time until the first check-in.
        if (plannedMs > 0 && active.length) { add(Math.round(plannedMs / 3600000 * rate * 100), false); out.planned = true; }
        return out;
      }
      var start = Math.min.apply(null, todays.map(function (e) { return e.inAt; }));
      var end = Math.max.apply(null, todays.map(function (e) { return e.outAt || e.inAt; }));
      // Count from the route start: the drive to the first stop is paid time too.
      var first = todays.filter(function (e) { return e.inAt === start; })[0];
      var leadMs = first && first.distanceKm > 0 ? first.distanceKm / (speedKmh > 0 ? speedKmh : 40) * 3600000 : 0;
      add(Math.round((leadMs + end - start) / 3600000 * rate * 100), done.length > 0);
      // Stops still to do: add the planned remaining route time so the day total is not just the time worked so far.
      if (plannedMs > 0 && active.length) { out.dayCents += Math.round(plannedMs / 3600000 * rate * 100); out.planned = true; }
      return out;
    }
    var groups = new Map();
    function grp(k) { if (!groups.has(k)) groups.set(k, { a: [], e: [] }); return groups.get(k); }
    active.forEach(function (s) { grp(s.jobId ? 'job:' + s.jobId : 'stop:' + s.id).a.push(s); });
    todays.forEach(function (e) { grp(e.jobId ? 'job:' + e.jobId : 'stop:' + e.stopId).e.push(e); });
    groups.forEach(function (g) {
      var withKm = g.e.find(function (e) { return e.jobKm != null; });
      var km = withKm ? withKm.jobKm : g.a.length > 1 ? jobKm(g.a) : null;
      var finished = !g.a.length && g.e.some(function (e) { return e.outAt && !e.cancelled; });
      if (mode === 'per_km') { add(Math.round(rate * (km || 0) * 100), finished); return; }
      var fare = (rate || 0) + dist * (km || 0);
      add(Math.round(fare * share), finished);
    });
    return out;
  }

  function reckoned(settings, code, km) {
    var t = settings.reckoner;
    if (!t || settings['use-reckoner'] !== 'yes' || !t.codes || !t.codes[code] || !(km > 0)) return null;
    var row = t.codes[code];
    var n = row.length;
    var i = Math.max(1, Math.ceil(km - 1e-9));
    // Past the last row the sheet's final per-km step carries on.
    return i <= n ? row[i - 1] : row[n - 1] + (i - n) * (row[n - 1] - row[n - 2]);
  }

  function estimateDay(stops, entries, day, settings, plannedMs, speedKmh) {
    if (!Array.isArray(stops) || !Array.isArray(entries) || !settings) throw new Error('Estimate data is unavailable.');
    if (settings.mode === 'hourly' || settings.mode === 'fixed' || settings.mode === 'manual' || settings.mode === 'per_km') {
      return estimateTimed(stops, entries, day, settings, plannedMs, speedKmh);
    }
    var baseText = settings['estimate-base'] || (settings.mode === 'job' ? settings.base : '');
    if (baseText == null || baseText === '') throw new Error('Save an approximate per-job base rate in pay settings.');
    function number(value) {
      if (typeof value !== 'string' || !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return null;
      var n = Number(value);
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
    var base = number(baseText);
    if (base === null) throw new Error('The approximate per-job base rate is invalid.');
    var groups = new Map();
    function getGroup(key) {
      if (!groups.has(key)) groups.set(key, { active: [], entries: [] });
      return groups.get(key);
    }
    function work(s) { return s.tag !== 'R' && s.tag !== 'H' && s.tag !== 'F'; }
    stops.forEach(function (s) {
      if (work(s)) getGroup((s.jobId ? 'job:' + s.jobId : 'stop:' + s.id)).active.push(s);
    });
    entries.forEach(function (e) {
      if (work(e)) getGroup((e.jobId ? 'job:' + e.jobId : 'stop:' + e.stopId)).entries.push(e);
    });
    var totals = { completedCents: 0, dayCents: 0, completedKnown: 0, dayKnown: 0, completedMissing: 0, dayMissing: 0, reviewNotes: [], byStop: {} };
    groups.forEach(function (group, key) {
      var linked = key.indexOf('job:') === 0;
      var planEntry = group.entries.find(function (e) { return Array.isArray(e.jobPlan); });
      var plan = planEntry ? planEntry.jobPlan : [];
      var drops = linked ? plan.filter(function (p) {
        // A drop that was removed from the route without ever being logged no longer counts.
        return p.kind === 'D' && work(p) && (p.cancelled || group.active.some(function (a) { return a.id === p.stopId; }) ||
          group.entries.some(function (e) { return e.stopId === p.stopId; }));
      }) : [];
      var completed = !group.active.length && (linked ? drops.length > 0 && drops.every(function (p) {
        return !p.cancelled && group.entries.some(function (e) { return e.stopId === p.stopId && e.outAt && !e.cancelled; });
      }) : group.entries.some(function (e) { return e.outAt && !e.cancelled; }));
      var hasCancellation = linked && plan.some(function (p) { return work(p) && p.cancelled; });
      var lastDrop = linked ? group.entries.filter(function (e) { return e.kind === 'D' && e.outAt && !e.cancelled; })
        .sort(function (a, b) { return b.outAt - a.outAt; })[0] :
        group.entries.filter(function (e) { return e.outAt && !e.cancelled; }).sort(function (a, b) { return b.outAt - a.outAt; })[0];
      var relevant = group.active.length || (lastDrop && lastDrop.day === day);
      if (!relevant) return;
      var codes = [];
      var liveById = {};
      group.active.forEach(function (a) { liveById[a.id] = a; });
      group.active.concat(group.entries, plan).forEach(function (s0) {
        // A stop still on the route uses its current code, not the copy saved in the log when it was visited.
        var s = liveById[s0.stopId] || s0;
        var c = s.payCode || (PAY_CODES.indexOf(s.tag) >= 0 ? s.tag : s.tag === 'VIP' ? 'VC' : '');
        if (c && codes.indexOf(c) < 0) codes.push(c);
      });
      var code = codes.length === 1 && PAY_CODES.indexOf(codes[0]) >= 0 ? codes[0] : '';
      // A job mixing codes (e.g. SC pickup, VIP drop) is paid at its highest-rate code.
      if (codes.length > 1 && codes.every(function (c) { return PAY_CODES.indexOf(c) >= 0 && number(settings['rate-percent-' + c]) !== null; })) {
        codes.forEach(function (c) {
          if (!code || number(settings['rate-percent-' + c]) > number(settings['rate-percent-' + code])) code = c;
        });
      }
      // A stop with no pay code or code-bearing tag is standard work.
      if (!codes.length && number(settings['rate-percent-SC']) !== null) code = 'SC';
      var percent = code ? number(settings['rate-percent-' + code]) : null;
      // A code with no rate saved is priced at the standard (SC) rate rather than left blank.
      if (percent === null && number(settings['rate-percent-SC']) !== null) percent = number(settings['rate-percent-SC']);
      var raw = percent === null ? null : base * percent;
      var amount = raw === null ? null : Math.round(raw + Number.EPSILON * Math.max(1, Math.abs(raw)) * 2);
      // One pickup with several drop-offs is paid per drop-off.
      var activeDrops = group.active.filter(function (s) { return s.kind === 'D'; }).length;
      var partDone = null;
      var perDropMap = null;
      var dropCount = linked ? Math.max(1, drops.filter(function (p) { return !p.cancelled; }).length, activeDrops) : 1;
      if (amount !== null) amount *= dropCount;
      // Distance-sheet pricing (Capital): pickup-to-drop km looked up per code. Needs coordinates; otherwise the percent rate stands.
      var reckUsed = false;
      var pickupPt = null;
      group.active.concat(group.entries, plan).forEach(function (s0) {
        var sp = liveById[s0.stopId] || s0;
        if (!pickupPt && sp.kind === 'P' && hasCoords(sp)) pickupPt = sp;
      });
      var reckFor = function (c, d0) {
        var d = liveById[d0.stopId || d0.id] || d0;
        return pickupPt && hasCoords(d) ? reckoned(settings, c, roadKm(pickupPt, d)) : null;
      };
      if (amount !== null && linked && dropCount === 1 && settings.reckoner) {
        var only = group.active.filter(function (s) { return s.kind === 'D'; })[0] || drops.filter(function (p) { return !p.cancelled; })[0];
        var rk = only ? reckFor(code, only) : null;
        if (rk !== null) { amount = rk; reckUsed = true; }
      }
      // Each drop-off is paid at its own code (the pickup's code counts too, whichever is higher).
      if (amount !== null && linked && dropCount > 1) {
        var codeOf = function (s0) {
          var s = liveById[s0.stopId] || liveById[s0.id] || s0;
          return s.payCode || (PAY_CODES.indexOf(s.tag) >= 0 ? s.tag : s.tag === 'VIP' ? 'VC' : '');
        };
        var rateOf = function (c) { return c ? number(settings['rate-percent-' + c]) : null; };
        var higher = function (a, b) {
          if (!a) return b;
          if (!b) return a;
          var ra = rateOf(a), rb = rateOf(b);
          return ra === null || rb === null || ra >= rb ? a : b;
        };
        var pickupCode = '';
        group.active.concat(group.entries, plan).forEach(function (s0) {
          if (s0.kind === 'P') pickupCode = higher(pickupCode, codeOf(s0));
        });
        var dropItems = {};
        drops.filter(function (p) { return !p.cancelled; }).forEach(function (p) { dropItems[p.stopId] = p; });
        group.active.forEach(function (s) { if (s.kind === 'D') dropItems[s.id] = s; });
        var dropIds = Object.keys(dropItems);
        var perDrop = dropIds.map(function (id) {
          var c = higher(pickupCode, codeOf(dropItems[id])) || 'SC';
          var pct = rateOf(c);
          if (pct === null) pct = number(settings['rate-percent-SC']);
          var rkd = reckFor(c, dropItems[id]);
          if (rkd !== null) { reckUsed = true; return rkd; }
          return pct === null ? null : Math.round(base * pct + Number.EPSILON * Math.max(1, Math.abs(base * pct)) * 2);
        });
        if (perDrop.length === dropCount && perDrop.every(function (v) { return v !== null; })) {
          amount = perDrop.reduce(function (sum, v) { return sum + v; }, 0);
          perDropMap = {};
          dropIds.forEach(function (id, i) { perDropMap[id] = perDrop[i]; });
          // Drops already finished count as earned before the whole job is done.
          partDone = 0;
          dropIds.forEach(function (id, i) {
            var dn = group.entries.some(function (e) { return e.stopId === id && e.outAt && !e.cancelled && e.day === day; });
            if (dn) partDone += perDrop[i];
          });
        }
      }
      // Long runs: the country rate (A$ per km) is added for the run distance beyond 30 km.
      var perKm = number(settings.distance);
      if (amount !== null && perKm && !reckUsed) {
        var withKm = group.entries.find(function (e) { return e.jobKm != null; });
        var runKm = withKm ? withKm.jobKm : group.active.length > 1 ? jobKm(group.active) : 0;
        if (runKm > 30) amount += Math.round((runKm - 30) * perKm * 100);
      }
      if (amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) throw new Error('The estimate is too large.');
      // Estimates never block on cancelled, removed or auto-out stops: they price what is left.
      if (!completed && !group.active.length) return;
      if (amount !== null) {
        if (perDropMap) Object.keys(perDropMap).forEach(function (id) { totals.byStop[id] = perDropMap[id]; });
        else {
          var one = group.active.find(function (s) { return s.kind === 'D'; }) || drops.find(function (p) { return !p.cancelled; }) ||
            (linked ? null : group.active[0] || group.entries[0]);
          var oneId = one ? (one.stopId || one.id) : null;
          if (oneId) totals.byStop[oneId] = amount;
        }
      }
      if (amount === null) {
        totals.dayMissing++;
        var first = group.active[0] || group.entries[0] || {};
        totals.reviewNotes.push((first.jobName || first.label || 'A stop') + ': ' +
          (code ? 'no rate set for ' + code + ' in Pay settings' : 'no pay code set'));
      }
      else { totals.dayCents += amount; totals.dayKnown++; }
      if (completed && lastDrop.day === day) {
        if (amount === null) totals.completedMissing++;
        else { totals.completedCents += amount; totals.completedKnown++; }
      } else if (!completed && partDone) {
        totals.completedCents += partDone; totals.completedKnown++;
      }
      if (!Number.isSafeInteger(totals.dayCents) || !Number.isSafeInteger(totals.completedCents)) {
        throw new Error('The estimate is too large.');
      }
    });
    return totals;
  }

  function logRecords(entries) {
    var out = [];
    var seen = {};
    entries.forEach(function (entry) {
      if (!entry.jobId) { out.push(entry); return; }
      if (seen[entry.jobId]) return;
      seen[entry.jobId] = true;
      var job = entries.filter(function (e) { return e.jobId === entry.jobId; });
      var first = job.find(function (e) { return e.jobPlan; }) || entry;
      var plan = first.jobPlan || [];
      plan.forEach(function (stop) {
        var logged = job.filter(function (e) { return e.stopId === stop.stopId; });
        if (logged.length) out = out.concat(logged);
        else {
          var pending = {};
          Object.keys(stop).forEach(function (key) { pending[key] = stop[key]; });
          pending.day = first.day;
          pending.jobId = entry.jobId;
          pending.jobName = entry.jobName;
          pending.jobKm = first.jobKm;
          pending.pending = true;
          out.push(pending);
        }
      });
      job.forEach(function (e) {
        if (!plan.some(function (s) { return s.stopId === e.stopId; })) out.push(e);
      });
    });
    return out;
  }

  function logTable(entries, formatTime) {
    var seq = {};
    var shownDistance = {};
    return [['Date', 'Stop', 'Address', 'Type', 'Job', 'In', 'Out', 'Minutes', 'Job ID', 'Job name', 'Company job number', 'Weight kg', 'Items', 'Estimated job km', 'Status', 'Estimated leg km']]
      .concat(logRecords(entries).map(function (e) {
        seq[e.day] = (seq[e.day] || 0) + 1;
        var minutes = e.outAt ? Math.max(0, Math.round((e.outAt - e.inAt) / 60000)) : '';
        var distance = e.jobKm == null || shownDistance[e.jobId] ? '' : e.jobKm.toFixed(1);
        if (e.jobId) shownDistance[e.jobId] = true;
        return [e.day, seq[e.day], e.label, e.kind === 'P' ? 'Pickup' : 'Dropoff', e.tag,
          e.inAt ? formatTime(e.inAt) : '', e.outAt ? formatTime(e.outAt) : '', minutes,
          e.jobId || '', e.jobName || '', e.companyJobNumber || '', e.weightKg == null || e.weightKg === '' ? '' : (e.weightEstimated ? '~' + e.weightKg : e.weightKg),
          e.items == null ? '' : e.items, distance,
          e.cancelled ? 'Cancelled' : e.pending ? 'Pending' : e.outAt ? 'Completed' : 'Arrived',
          e.distanceKm == null ? '' : e.distanceKm.toFixed(1)];
      }));
  }

  function nearestOrder(pool, from, greedy) {
    var rest = pool.slice();
    var out = [];
    var cur = from;
    // Big runs follow pure closest distance; the small-job tie-break only applies to short lists.
    var tol = pool.length > 20 ? 0 : 0.3;
    while (rest.length) {
      var pendingPickups = new Set(rest.filter(function (s) {
        return s.jobId && s.kind === 'P';
      }).map(function (s) { return s.jobId; }));
      var idx = -1;
      var best = Infinity;
      for (var i = 0; i < rest.length; i++) {
        if (rest[i].jobId && rest[i].kind === 'D' && pendingPickups.has(rest[i].jobId)) continue;
        if (idx < 0) idx = i;
        if (cur) {
          var d = haversineKm(cur, rest[i]);
          if (d < best - tol || (d <= best + tol && (rest[i].est || 0) < (rest[idx].est || 0))) { best = Math.min(best, d); idx = i; }
        }
      }
      var next = rest.splice(idx, 1)[0];
      out.push(next);
      cur = next;
    }
    return greedy ? out : twoOpt(out, from);
  }

  // Untangles crossing legs of an open path that starts at `from`, so the order follows one sweep instead of zigzagging.
  function twoOpt(path, from) {
    if (path.length < 3 || !path.every(hasCoords)) return path;
    var d = haversineKm;
    var improved = true;
    var guard = 0;
    while (improved && guard++ < 50) {
      improved = false;
      for (var i = 0; i < path.length - 1; i++) {
        for (var j = i + 1; j < path.length; j++) {
          var before = i > 0 ? path[i - 1] : from;
          var after = j + 1 < path.length ? path[j + 1] : null;
          var oldLen = (before ? d(before, path[i]) : 0) + (after ? d(path[j], after) : 0);
          var newLen = (before ? d(before, path[j]) : 0) + (after ? d(path[i], after) : 0);
          if (newLen < oldLen - 0.05) {
            path = path.slice(0, i).concat(path.slice(i, j + 1).reverse(), path.slice(j + 1));
            improved = true;
          }
        }
      }
    }
    return path;
  }

  // Tier order first (P, VIP, EX, then SC/F), nearest-neighbour inside each tier, home last; rest breaks and locked stops keep their list slot.
  function sortByTiers(stops, from, flat) {
    var rk = function () { return 1; };
    var breaks = [];
    function fixed(s) { return s.tag === 'R' || (s.lock && !s.last && s.tag !== 'H'); }
    stops.forEach(function (s, i) {
      if (fixed(s)) breaks.push({ stop: s, index: i });
    });
    function isLast(s) { return s.last && s.tag !== 'H' && s.tag !== 'R'; }
    var lasts = stops.filter(isLast);
    var movable = stops.filter(function (s) { return !fixed(s) && s.tag !== 'H' && !isLast(s); });
    var home = stops.filter(function (s) { return s.tag === 'H'; });
    var out = [];
    var cur = from || null;
    if (stops.length && stops[0].lock && hasCoords(stops[0])) cur = stops[0];
    var lastRank = 0;
    [1, 2, 3, 4].forEach(function (rank) {
      if (movable.some(function (s) { return rk(s) === rank; })) lastRank = rank;
    });
    [1, 2, 3, 4].forEach(function (rank) {
      var pool = movable.filter(function (s) { return rk(s) === rank; });
      // Furthest from the start goes last in the final tier so the run ends out the far side.
      var far = null;
      if (!flat && rank === lastRank && from && pool.length > 1 && pool.every(hasCoords)) {
        far = pool.reduce(function (a, b) { return haversineKm(from, b) >= haversineKm(from, a) ? b : a; });
        pool = pool.filter(function (s) { return s !== far; });
      }
      var ordered = nearestOrder(pool, cur, true);
      if (far) ordered.push(far);
      if (ordered.length) cur = ordered[ordered.length - 1];
      out = out.concat(ordered);
    });
    out = out.concat(lasts).concat(home);
    breaks.forEach(function (b) {
      out.splice(Math.min(b.index, out.length), 0, b.stop);
    });
    // Stops after the last hand-placed stop are re-ordered from it, so the route continues from there instead of zigzagging back.
    var L = -1;
    out.forEach(function (s, i) { if (s.lock && !s.last && s.tag !== 'H' && s.tag !== 'R' && hasCoords(s)) L = i; });
    if (L >= 0) {
      var tail = out.slice(L + 1);
      var inTail = tail.filter(function (s) { return movable.indexOf(s) >= 0; });
      var c2 = out[L];
      var re = [];
      [1, 2, 3, 4].forEach(function (rank) {
        var o = nearestOrder(inTail.filter(function (s) { return rk(s) === rank; }), c2, true);
        if (o.length) c2 = o[o.length - 1];
        re = re.concat(o);
      });
      var k = 0;
      out = out.slice(0, L + 1).concat(tail.map(function (s) { return movable.indexOf(s) >= 0 ? re[k++] : s; }));
    }
    return pickupOrder(out);
  }

  // Numbers 1..n in route order, including rest breaks. Returns the next free number.
  function renumber(stops) {
    var n = 1;
    stops.forEach(function (s) {
      s.num = n++;
    });
    return n;
  }

  // Arrival/departure per item: drive time + time on site (EST plus the driver's +/- adjustment) + rest breaks.
  function schedule(stops, startPoint, nowMs, speedKmh) {
    var t = nowMs;
    var prev = startPoint || null;
    var items = stops.map(function (s) {
      if (hasCoords(s) && prev) t += travelMs(prev, s, speedKmh);
      var arrive = t;
      t += Math.max(0, (s.est || 0) + (s.adj || 0)) * 60000;
      if (hasCoords(s)) prev = s;
      return { arrive: arrive, depart: t };
    });
    return { items: items, end: t };
  }

  return {
    hasCoords: hasCoords,
    haversineKm: haversineKm,
    travelMs: travelMs,
    roadKm: roadKm,
    quantity: quantity,
    routeStops: routeStops,
    routeFile: routeFile,
    mergeRoute: mergeRoute,
    pickupOrder: pickupOrder,
    moveMarker: moveMarker,
    jobKm: jobKm,
    syncJobPlans: syncJobPlans,
    estimateDay: estimateDay,
    PAY_CODES: PAY_CODES,
    logRecords: logRecords,
    logTable: logTable,
    sortByTiers: sortByTiers,
    renumber: renumber,
    schedule: schedule
  };
});
