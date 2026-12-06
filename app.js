'use strict';

(function () {
  var RL = window.RouteLogic;
  var LogPhotoBackup = window.LogPhotoBackup;

  // Manager demo: ?demo=30 (30 sample stops) or ?demo=0 (empty). Uses its own storage so driver data is never touched.
  var DEMO = (/[?&]demo=(\d+)/.exec(location.search) || [])[1];
  var STORE_KEY = DEMO !== undefined ? (DEMO === '30' ? 'crm.demo9.' : 'crm.demo5.') + DEMO : 'crm.state.v1';
  var TRIAL_KEY = 'crm.trialStart';
  var LICENSE_KEY = 'crm.license';
  var BANNER_KEY = 'crm.iosBannerDismissed';
  var TRIAL_MS = 14 * 24 * 60 * 60 * 1000;
  var BUY_URL = ''; // Paddle checkout link goes here once created.
  var PHOTON = 'https://photon.komoot.io';
  var OFM_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
  var AU_BBOX = '112.9,-43.7,153.7,-10.6';

  var TAGS = {
    SC: { label: 'Standard', color: '#2f7fff', hint: 'Standard: sorted by nearest distance.' },
    EX: { label: 'Express', color: '#f4c20d', dark: true, hint: 'Express: a label only. Set its place with the number box.' },
    VIP: { label: 'VIP', color: '#ff8a1f', dark: true, hint: 'VIP: a label only. Set its place with the number box.' },
    P: { label: 'Priority', color: '#e5322d', hint: 'Priority: a label only. Set its place with the number box.' },
    R: { label: 'Rest break', color: '#b07cff', hint: 'Rest break: no address needed. EST is the break length. It keeps its place in the list.' },
    F: { label: 'Fuel stop', color: '#06b6d4', dark: true, hint: 'Fuel stop: needs an address.' },
    H: { label: 'Home', color: '#2ecc71', dark: true, hint: 'Home: always the last stop. Only one.' }
  };

  var state = load();
  var timesOn = true;
  var expenseStore = window.ExpenseLedger.create();
  var tag = 'SC';
  var kind = 'P';
  var pending = null;
  var gps = state.demoStart || null;
  var gpsRequestSeq = 0;
  var lastRequest = 0;
  var markers = L.layerGroup();
  var routeLine = null;
  var tempMarker = null;
  var gpsMarker = null;
  var markerById = {};
  var addJobFromPickup;
  var arrivalPending = null;
  var photoStopId = null;
  var singleGoods = { weightKg: '', items: '' };
  var refreshPayEstimate = function () {};
  var payDaySummary = function () { return ''; };
  var payJobSummary = function () { return ''; };
  var payStopMap = function () { return {}; };
  var collapsePayBox = function () {};

  function $(id) { return document.getElementById(id); }
  // Group the setup dropdowns together under the contacts menu.
  (function () {
    var contacts = $('contact-menu');
    if (contacts) ['notes-settings', 'pay-settings', 'settings'].forEach(function (id, i, ids) {
      var el = $(id);
      var anchor = i === 0 ? contacts : $(ids[i - 1]);
      if (el && anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
    });
  })();

  function load() {
    var base = { stops: [], nextNum: 1, nextJobNum: 1, calculated: false, speed: 40, logOn: false, log: [], logDate: dayKey(Date.now()), logPeriod: 'all' };
    try {
      var saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (saved && Array.isArray(saved.stops)) {
        base.logOn = !!saved.logOn;
        base.log = Array.isArray(saved.log) ? saved.log : [];
        if (validDayKey(saved.logDate)) base.logDate = saved.logDate;
        if (saved.logPeriod === 'selected' || saved.logPeriod === 'week') base.logPeriod = saved.logPeriod;
        base.stops = saved.stops;
        base.nextNum = saved.nextNum || 1;
        base.nextJobNum = saved.nextJobNum || 1;
        base.calculated = !!saved.calculated;
        base.speed = saved.speed || 40;
        if (DEMO !== undefined && saved.demoStart &&
            typeof saved.demoStart.lat === 'number' && isFinite(saved.demoStart.lat) && Math.abs(saved.demoStart.lat) <= 90 &&
            typeof saved.demoStart.lon === 'number' && isFinite(saved.demoStart.lon) && Math.abs(saved.demoStart.lon) <= 180) {
          base.demoStart = { lat: saved.demoStart.lat, lon: saved.demoStart.lon };
        }
        if (DEMO !== undefined) {
          var correctedDemoStops = false;
          base.stops.forEach(function (stop) {
            if ((stop.id === 'demo27' && stop.label === 'Drop-off 14, Dawesville WA' ||
                 stop.id === 'demo29' && stop.label === 'Drop-off 15, Dawesville WA') &&
                stop.lat === -32.600 && stop.lon === 115.740) {
              stop.lat = -32.63433;
              stop.lon = 115.63798;
              correctedDemoStops = true;
            }
          });
          if (correctedDemoStops) {
            try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); }
            catch (error) {
              console.error('Could not save corrected demo locations:', error);
              setTimeout(function () { toast('Could not save the corrected demo locations. Check device storage.'); }, 0);
            }
          }
        }
      }
    } catch (e) { /* ignore corrupt data */ }
    if (DEMO !== undefined && !base.stops.length && !localStorage.getItem(STORE_KEY)) {
      // Land points from Osborne Park south to Mandurah.
      var pts = [['Osborne Park', -31.899, 115.810], ['Innaloo', -31.892, 115.795], ['Wembley', -31.935, 115.800], ['Leederville', -31.935, 115.841], ['Subiaco', -31.949, 115.826], ['Nedlands', -31.982, 115.806], ['Claremont', -31.980, 115.780], ['Cottesloe', -31.999, 115.760], ['Applecross', -32.015, 115.840], ['Booragoon', -32.036, 115.834], ['Fremantle', -32.056, 115.748], ['Willetton', -32.057, 115.884], ['Bibra Lake', -32.093, 115.826], ['Spearwood', -32.100, 115.770], ['Jandakot', -32.100, 115.870], ['Success', -32.145, 115.852], ['Hamilton Hill', -32.080, 115.780], ['Kwinana', -32.240, 115.800], ['Medina', -32.225, 115.805], ['Rockingham', -32.277, 115.730], ['Baldivis', -32.340, 115.790], ['Warnbro', -32.340, 115.770], ['Secret Harbour', -32.405, 115.760], ['Karnup', -32.400, 115.800], ['Singleton', -32.450, 115.760], ['Lakelands', -32.490, 115.770], ['Greenfields', -32.520, 115.760], ['Halls Head', -32.520, 115.700], ['Mandurah', -32.530, 115.745], ['Dawesville', -32.600, 115.740]]; pts.sort(function (a, b) { return b[1] - a[1]; });
      for (var i = 0; i < Math.min(+DEMO, 60); i++) {
        var job = Math.floor(i / 2);
        var isPickup = i % 2 === 0;
        var pt = isPickup ? pts[job * 2] : pts[Math.min(pts.length - 1, job * 2 + 2 + job % 3)];
        // Shared pickup sites demonstrate MP3 at Innaloo/Fremantle and MP2 at Kwinana.
        if (DEMO === '30' && isPickup) {
          if (job === 1 || job === 2) pt = pts[0];
          else if (job === 6 || job === 7) pt = pts[10];
          else if (job === 10) pt = pts[18];
        }
        if (DEMO === '30' && !isPickup && job === 4) pt = ['Spearwood', -32.100, 115.770];
        if (pt[0] === 'Dawesville') pt = ['Dawesville', -32.63433, 115.63798];
        // Demo 30 stays north of Rockingham so the day is about 8 hours: far-south stops are pulled in and renamed.
        if (DEMO === '30' && pt[1] < -32.28) pt = [pt[0] === 'Mandurah' ? 'Safety Bay' : pt[0] === 'Dawesville' ? 'Port Kennedy' : pt[0], -32.28 + (pt[1] + 32.28) * 0.15, 115.76 + (pt[2] - 115.76) * 0.15];
        var codes = ['SC', 'SHT', 'SHV', 'S1T', 'S1V', 'EHT', 'EHV', 'E1T', 'SC', 'EC'];
        base.stops.push({ id: 'demo' + i, tag: 'SC', payCode: codes[job % codes.length], jobId: 'demojob' + job, jobName: 'Job ' + (job + 1), kind: isPickup ? 'P' : 'D', label: (isPickup ? 'Pickup ' : 'Drop-off ') + (job + 1) + ', ' + pt[0] + ' WA', lat: pt[1], lon: pt[2], est: 5, num: i + 1 });
      }
      base.nextJobNum = Math.ceil(base.stops.length / 2) + 1;
      base.nextNum = base.stops.length + 1;
    }
    if (base.stops.some(function (s) { return s.tag === 'R' && (typeof s.num !== 'number' || s.num < 1); })) {
      base.nextNum = RL.renumber(base.stops);
    }
    return base;
  }

  // Every change to the stop list is snapshotted, so Undo and Redo cover edits, sorts, adds and deletes.
  var undoStack = [];
  var redoStack = [];
  var restoring = false;
  var baseSnap = null;
  var baseSig = '';
  function snapNow() { return JSON.stringify({ stops: state.stops, nextNum: state.nextNum, calculated: state.calculated }); }
  function logSig() { return state.log.length + ':' + state.log.filter(function (e) { return e.outAt; }).length; }
  function trackUndo() {
    var cur = snapNow();
    var sig = logSig();
    if (baseSnap === null) { baseSnap = cur; baseSig = sig; }
    if (!restoring) {
      // Arrive and Out are finished jobs, so they reset the history instead of being undoable.
      if (sig !== baseSig) { undoStack = []; redoStack = []; }
      else if (cur !== baseSnap) {
        undoStack.push(baseSnap);
        if (undoStack.length > 30) undoStack.shift();
        redoStack = [];
      }
    }
    baseSnap = cur;
    baseSig = sig;
    var u = document.getElementById('btn-undo');
    var r = document.getElementById('btn-redo');
    if (u) u.hidden = !undoStack.length;
    if (r) r.hidden = !redoStack.length;
  }

  if (DEMO !== undefined) trackUndo();

  function save() {
    var ordered = RL.pickupOrder(state.stops);
    if (ordered.some(function (s, i) { return s !== state.stops[i]; })) {
      state.stops = ordered;
      state.nextNum = RL.renumber(state.stops);
      toast('Pickup kept before its linked drop-offs.');
    }
    trackUndo();
    state.log.forEach(function (entry) {
      if (entry.outAt) return;
      var stop = state.stops.find(function (s) { return s.id === entry.stopId; });
      if (stop) { entry.weightKg = stop.weightKg || ''; entry.weightEstimated = !!stop.weightEstimated; entry.items = stop.items || ''; entry.companyPrice = stop.companyPrice || ''; entry.payCode = stop.payCode || ''; entry.tag = stop.tag; }
    });
    RL.syncJobPlans(state.log, state.stops);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {
      toast('Changes could not be saved. Storage may be full or blocked. Save / Share your log before deleting old entries.');
    }
    refreshPayEstimate();
  }

  function toast(msg) {
    var el = $('toast');
    var logDialog = $('log-dialog');
    var host = logDialog && logDialog.open ? logDialog : document.body;
    if (el.parentElement !== host) host.appendChild(el);
    el.textContent = msg;
    el.hidden = false;
    var style = window.getComputedStyle(el);
    var singleLineHeight = parseFloat(style.lineHeight) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { el.hidden = true; }, el.scrollHeight > singleLineHeight + 1 ? 8000 : 3500);
  }

  function newId() {
    return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function fmtTime(ms) {
    return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function updateMapClock() {
    $('map-clock-time').textContent = fmtTime(Date.now());
  }

  function fmtDuration(ms) {
    var mins = Math.round(ms / 60000);
    var h = Math.floor(mins / 60);
    var m = mins % 60;
    return h ? h + 'h ' + m + 'm' : m + 'm';
  }

  async function saveJsonFile(name, data, overwrite) {
    var cap = window.Capacitor;
    if (cap && cap.isNativePlatform && cap.isNativePlatform()) {
      if (!cap.Plugins || !cap.Plugins.RouteFiles) throw new Error('Update the CDMA app to save files.');
      var result = await cap.Plugins.RouteFiles.save({ name: name, data: data, overwrite: !!overwrite });
      return result.cancelled ? 'cancelled' : 'saved';
    }
    if (overwrite && typeof window.showOpenFilePicker === 'function') {
      try {
        var handles = await window.showOpenFilePicker({ multiple: false, startIn: 'downloads',
          types: [{ description: 'JSON backup', accept: { 'application/json': ['.json'] } }] });
        var handle = handles[0];
        var previous = JSON.parse(await (await handle.getFile()).text());
        if (!previous || previous.format !== JSON.parse(data).format) throw new Error('Choose a matching CDMA notes backup. That file was not changed.');
        var writable = await handle.createWritable();
        await writable.write(data);
        await writable.close();
        return 'saved';
      } catch (error) {
        if (error.name === 'AbortError') return 'cancelled';
        throw error;
      }
    }
    if (overwrite) throw new Error('This browser cannot update files in place. Use Save new notes backup to download a new copy.');
    var url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    var link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    return 'download';
  }

  async function shareHtmlReport(name, data, mimeType) {
    var cap = window.Capacitor;
    if (cap && cap.isNativePlatform && cap.isNativePlatform()) {
      if (cap.Plugins && cap.Plugins.RouteFiles) {
        var saveResult = await cap.Plugins.RouteFiles.save({ name: name, data: data, overwrite: false });
        return saveResult.cancelled ? 'cancelled' : 'saved';
      }
      if (!cap.Plugins || !cap.Plugins.Filesystem || !cap.Plugins.Share) {
        throw new Error('File sharing is not available in this app.');
      }
      var result = await cap.Plugins.Filesystem.writeFile({
        path: name, data: data, directory: 'CACHE', encoding: 'utf8'
      });
      await cap.Plugins.Share.share({ title: name, files: [result.uri] });
      return 'shared';
    }
    var file = new File([data], name, { type: mimeType || 'text/html' });
    var url = URL.createObjectURL(file);
    var link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    return 'download';
  }

  var addressNotes = window.AddressNotes.create({ toast: toast, saveFile: saveJsonFile,
    openSettings: function () {
      if (!$('app').classList.contains('open') || $('app').classList.contains('quick') ||
          $('app').classList.contains('batch-fullscreen')) openPanel();
      setTimeout(function () {
        $('notes-settings').open = true;
        $('notes-settings').scrollIntoView({ block: 'start' });
      }, 200);
    }
  });
  addressNotes.bindControls();
  window.addEventListener('pagehide', addressNotes.flush);
  document.addEventListener('visibilitychange', function () { if (document.hidden) addressNotes.flush(); });

  async function openMessageDraft(method, recipient, body, subject) {
    var cap = window.Capacitor;
    if (cap && cap.isNativePlatform && cap.isNativePlatform() && (!cap.getPlatform || cap.getPlatform() === 'android')) {
      if (!cap.Plugins || !cap.Plugins.MessageComposer) throw new Error('Update the CDMA app to open email and SMS drafts.');
      await cap.Plugins.MessageComposer.compose({ method: method, recipient: recipient, body: body || '', subject: subject || '' });
      return;
    }
    if (method === 'email') {
      window.location.href = 'mailto:' + encodeURIComponent(recipient) + '?subject=' + encodeURIComponent(subject || '') +
        '&body=' + encodeURIComponent(body || '');
    } else {
      var ios = /iPhone|iPad|iPod/.test(navigator.userAgent || '');
      window.location.href = 'sms:' + recipient + (body ? (ios ? '&' : '?') + 'body=' + encodeURIComponent(body) : '');
    }
  }

  /* ---------- driver and pay settings ---------- */
  (function paySettings() {
    var key = 'crm.paySettings.v1';
    var rateDefaults = { 'rate-percent-SC': '100', 'rate-percent-SH': '135.14', 'rate-percent-EX': '', 'rate-percent-EC': '124.92',
      'rate-percent-ESW': '129.28', 'rate-percent-EH': '168.92', 'rate-percent-VC': '175.08', 'rate-percent-E1V': '328.38',
            'rate-percent-SHT': '136.64', 'rate-percent-SHV': '135.14', 'rate-percent-S1T': '292.79', 'rate-percent-S1V': '262.76',
            'rate-percent-EHT': '170.72', 'rate-percent-EHV': '168.92', 'rate-percent-E1T': '365.92' };
    var truckRateCodes = ['2T', '2T-EX', '4T', '4T-TG', '6T', '8T', '12T', 'HIAB', 'SEMI', 'AH'];
    var truckFields = truckRateCodes.map(function (code) { return 'rate-percent-' + code; }).concat(['free-load', 'wait-rate', 'wait-increment']);
    var addedFields = Object.keys(rateDefaults).concat(truckFields, ['estimate-base', 'base-gst', 'detention-gst', 'deduction-admin',
      'deduction-insurance', 'deduction-comms', 'deduction-other', 'deductions-gst', 'use-reckoner', 'sheet']);
    var fields = ['mode', 'base', 'contractor-share', 'heavy-type', 'heavy', 'distance', 'surcharge-type', 'surcharge', 'weekly-cap', 'cap-gst', 'gst', 'fuel-price', 'fuel-use', 'company-email', 'company-phone'].concat(addedFields);
    var choices = {
      mode: ['', 'job', 'fixed', 'hourly', 'manual', 'per_km'],
      'heavy-type': ['', 'flat', 'per_kg'],
      'surcharge-type': ['', 'none', 'percent', 'per_km'],
      'cap-gst': ['', 'before', 'after'],
      gst: ['', 'yes', 'no'],
      'base-gst': ['', 'inclusive', 'exclusive'],
      'detention-gst': ['', 'inclusive', 'exclusive'],
      'deductions-gst': ['', 'inclusive', 'exclusive'],
      'use-reckoner': ['', 'yes', 'no']
    };
    var status = $('pay-settings-status');
    var savedEstimateSettings = null;
    $('btn-pay-rates').addEventListener('click', function () {
      var details = $('pay-settings');
      details.open = true;
      details.scrollIntoView({ block: 'start' });
    });
    $('pay-settings-close').addEventListener('click', function () {
      var details = $('pay-settings');
      details.open = false;
      details.querySelector('summary').focus();
      details.scrollIntoView({ block: 'start' });
    });
    $('btn-map-pay').addEventListener('click', function () {
      if (!$('app').classList.contains('open')) {
        $('app').classList.add('open');
        $('btn-wide').textContent = 'Hide panel';
      }
      $('btn-pay-rates').click();
    });
    var payVisible = false;
    try { payVisible = localStorage.getItem('crm.payVisible') === '1'; }
    catch (error) { toast('Could not read the pay display preference.'); }
    function renderPayDisplay() {
      $('btn-pay-display').textContent = payVisible ? 'Pay on' : 'Pay off';
      $('btn-pay-display').setAttribute('aria-pressed', String(payVisible));
      $('map-pay-status').hidden = !payVisible;
      var quick = $('map-pay-quick');
      if (quick) quick.hidden = !payVisible;
    }
    $('btn-pay-display').addEventListener('click', function () {
      payVisible = !payVisible;
      renderPayDisplay();
      if (payVisible) {
        refreshPayEstimate();
        var shown = $('map-pay-status');
        if (savedEstimateSettings) toast('Pay on\n' + (shown.dataset.full || shown.textContent).replace(/ \u25B2| \u25BC/g, ''));
        else toast('Pay on (sample rates)\nChoose your driver type (Courier Van / Ute etc.) in Driver / pay rates, then Save.');
      } else {
        toast('Pay off');
      }
      try { localStorage.setItem('crm.payVisible', payVisible ? '1' : '0'); }
      catch (error) { toast('Pay display changed, but the preference could not be saved.'); }
    });
    renderPayDisplay();
    (function () {
      var fatigueControl = $('driver-fatigue');
      var fatigueToggle = $('btn-driver-fatigue');
      var fatiguePopup = $('driver-fatigue-popup');
      var fatigueButtons = fatigueControl.querySelectorAll('button[data-fatigue-level]');
      fatigueToggle.addEventListener('click', function () {
        var open = this.getAttribute('aria-expanded') === 'true';
        this.setAttribute('aria-expanded', String(!open));
        fatiguePopup.hidden = open;
      });
      fatigueControl.addEventListener('click', function (event) {
        var button = event.target;
        if (!button || button.tagName !== 'BUTTON' || button.getAttribute('data-fatigue-level') === null) return;
        for (var i = 0; i < fatigueButtons.length; i++) {
          fatigueButtons[i].setAttribute('aria-pressed', String(fatigueButtons[i] === button));
        }
        $('driver-fatigue-current').setAttribute('data-level', button.getAttribute('data-fatigue-level'));
        $('driver-fatigue-status').textContent = 'Current rating: ' + button.getAttribute('data-fatigue-label');
        fatigueToggle.setAttribute('aria-expanded', 'false');
        fatiguePopup.hidden = true;
      });
    })();
    function validEmail(value) {
      return value === '' || (value.length <= 254 && /^[^\s@?&#/]+@[^\s@?&#/]+$/.test(value));
    }
    function validPhone(value) {
      return value === '' || (value.length <= 40 && /^\+?[\d ()-]+$/.test(value) && /\d/.test(value));
    }
    (function companyContacts() {
      var contactKey = 'crm.companyContacts.v1';
      var nameInput = $('contact-company-name');
      var input = $('contact-company-number');
      var saveButton = $('contact-company-save');
      var cancelButton = $('contact-company-cancel');
      var list = $('contact-list');
      var message = $('contact-status');
      var contacts = [];
      var editing = -1;
      $('contact-emergency-call').addEventListener('click', function () {
        if (!window.confirm('Call 000 Emergency Services?')) return;
        try { window.location.href = 'tel:000'; }
        catch (error) { message.textContent = 'Could not open the phone dialler. Dial 000 directly.'; }
      });
      function resetForm() {
        editing = -1;
        nameInput.value = '';
        input.value = '';
        cancelButton.hidden = true;
      }
      function emergencyNumber(number) {
        return ['000', '112', '106'].indexOf(number.replace(/[ ()-]/g, '')) !== -1;
      }
      function render() {
        list.textContent = '';
        if (!contacts.length) {
          list.textContent = 'No contacts saved yet.';
          return;
        }
        contacts.forEach(function (contact, index) {
          var row = document.createElement('div');
          row.className = 'contact-entry';
          var call = document.createElement('button');
          call.type = 'button';
          call.className = 'contact-call';
          call.textContent = 'Call ' + contact.name + ' - ' + contact.number;
          call.addEventListener('click', function () {
            if (emergencyNumber(contact.number)) {
              message.textContent = 'Use the Call 000 button or dial emergency numbers directly.';
              return;
            }
            var number = contact.number.replace(/[ ()-]/g, '');
            try { window.location.href = 'tel:' + number; }
            catch (error) { message.textContent = 'Could not open the phone dialler.'; }
          });
          var sms = document.createElement('button');
          sms.type = 'button';
          sms.textContent = 'SMS';
          sms.setAttribute('aria-label', 'SMS ' + contact.name);
          sms.addEventListener('click', async function () {
            if (emergencyNumber(contact.number)) {
              message.textContent = 'Use the Call 000 button or contact emergency services directly.';
              return;
            }
            try { await openMessageDraft('sms', contact.number.replace(/[ ()-]/g, ''), ''); }
            catch (error) { message.textContent = 'Could not open the messaging app: ' + error.message; }
          });
          var edit = document.createElement('button');
          edit.type = 'button';
          edit.textContent = 'Edit';
          edit.setAttribute('aria-label', 'Edit ' + contact.name);
          edit.addEventListener('click', function () {
            editing = index;
            nameInput.value = contact.name;
            input.value = contact.number;
            cancelButton.hidden = false;
            message.textContent = 'Editing ' + contact.name + '. Save changes or cancel.';
            nameInput.focus();
          });
          var remove = document.createElement('button');
          remove.type = 'button';
          remove.textContent = 'Remove';
          remove.setAttribute('aria-label', 'Remove ' + contact.name);
          remove.addEventListener('click', function () {
            if (!window.confirm('Remove ' + contact.name + ' from saved contacts?')) return;
            var next = contacts.slice();
            next.splice(index, 1);
            try {
              localStorage.setItem(contactKey, JSON.stringify(next));
              contacts = next;
              resetForm();
              render();
              message.textContent = 'Contact removed.';
            } catch (error) {
              message.textContent = 'Could not remove the contact. Please try again.';
            }
          });
          row.appendChild(call);
          row.appendChild(sms);
          row.appendChild(edit);
          row.appendChild(remove);
          list.appendChild(row);
        });
      }
      try {
        var storedContacts = localStorage.getItem(contactKey);
        if (storedContacts !== null) {
          var parsed = JSON.parse(storedContacts);
          if (!Array.isArray(parsed) || !parsed.every(function (contact) {
            return contact && typeof contact.name === 'string' && contact.name.trim() === contact.name &&
              contact.name.length > 0 && contact.name.length <= 80 && typeof contact.number === 'string' &&
              contact.number.trim() === contact.number && contact.number !== '' && validPhone(contact.number);
          })) throw new Error('Invalid saved contacts.');
          contacts = parsed.map(function (contact) {
            return { name: contact.name, number: contact.number };
          });
        } else {
          var oldNumber = localStorage.getItem('crm.companyCallNumber.v1');
          if (oldNumber !== null && !validPhone(oldNumber)) throw new Error('Invalid saved number.');
          if (oldNumber) contacts = [{ name: 'Company', number: oldNumber }];
        }
        render();
      } catch (error) {
        nameInput.disabled = true;
        input.disabled = true;
        saveButton.disabled = true;
        message.textContent = 'Could not read saved company contacts. They have not been changed.';
        return;
      }
      cancelButton.addEventListener('click', function () {
        resetForm();
        message.textContent = 'Edit cancelled.';
      });
      saveButton.addEventListener('click', function () {
        var name = nameInput.value.trim();
        var number = input.value.trim();
        if (!name || name.length > 80 || !number || !validPhone(number)) {
          message.textContent = 'Enter a contact name and a valid phone number.';
          return;
        }
        if (emergencyNumber(number)) {
          message.textContent = 'Use the Call 000 button or dial emergency numbers directly.';
          return;
        }
        var next = contacts.slice();
        var contact = { name: name, number: number };
        if (editing < 0) next.push(contact);
        else next[editing] = contact;
        try {
          localStorage.setItem(contactKey, JSON.stringify(next));
          contacts = next;
          resetForm();
          render();
          message.textContent = 'Contact saved on this device, separately from pay settings.';
        } catch (error) {
          message.textContent = 'Could not save the contact. Please try again.';
        }
      });
    })();
    function parseSheet(text) {
      var found = {};
      var max = 0;
      var lines = String(text).split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line) continue;
        var m = /^(\d{1,3})\s*[,;:=\s]\s*(?:A?\$)?\s*(\d+(?:\.\d{1,2})?)$/.exec(line);
        if (!m || +m[1] < 1) return null;
        found[+m[1]] = Math.round(parseFloat(m[2]) * 100);
        if (+m[1] > max) max = +m[1];
      }
      if (!max) return [];
      if (found[1] === undefined || max < 2) return null;
      var rows = [];
      var last = 0;
      for (var k = 1; k <= max; k++) {
        if (found[k] !== undefined) last = found[k];
        rows.push(last);
      }
      return rows;
    }
    function valid(data) {
      return data && data.version === 1 && fields.every(function (name) {
        var value = data[name];
        if (typeof value !== 'string') return false;
        if (name === 'sheet') return parseSheet(value) !== null;
        if (choices[name]) return choices[name].indexOf(value) !== -1;
        if (name === 'company-email') return validEmail(value);
        if (name === 'company-phone') return validPhone(value);
        return value === '' || (/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) &&
          isFinite(Number(value)) && (name !== 'contractor-share' || Number(value) <= 100));
      });
    }
    try {
      var stored = localStorage.getItem(key);
      if (stored !== null) {
        var data = JSON.parse(stored);
        if (data && data.version === 1) {
          ['contractor-share', 'weekly-cap', 'cap-gst', 'company-email', 'company-phone'].concat(addedFields).forEach(function (name) {
            if (data[name] === undefined) {
              var legacyRate = name.replace('rate-percent-', 'rate-');
              if (Object.prototype.hasOwnProperty.call(rateDefaults, name) &&
                  typeof data[legacyRate] === 'string') {
                data[name] = data[legacyRate] === '' ? '' :
                  String(Math.round(Number(data[legacyRate]) * 1000000) / 10000);
              } else data[name] = rateDefaults[name] || '';
            }
          });
        }
        if (!valid(data)) throw new Error('Invalid saved pay settings.');
        fields.forEach(function (name) { $('pay-' + name).value = data[name]; });
        savedEstimateSettings = data;
        sampleRates = data.sample === true;
        if (data.preset) $('pay-preset').value = data.preset;
      }
    } catch (error) {
      status.textContent = 'Could not read pay settings. They have not been changed; saving is disabled.';
      $('pay-settings-save').disabled = true;
    }
    $('pay-settings-form').addEventListener('submit', function (event) {
      event.preventDefault();
      if ($('pay-settings-save').disabled) return;
      var data = { version: 1 };
      fields.forEach(function (name) {
        data[name] = name === 'company-email' || name === 'company-phone' ? $('pay-' + name).value.trim() : $('pay-' + name).value;
      });
      if (!valid(data)) {
        status.textContent = 'Check the rates and optional company contact details.';
        return;
      }
      if (sampleRates) data.sample = true;
      if ($('pay-preset').value) data.preset = $('pay-preset').value;
      try {
        localStorage.setItem(key, JSON.stringify(data));
        savedEstimateSettings = data;
        refreshPayEstimate();
        status.textContent = 'Pay settings saved. The rough per-job estimate is not confirmed pay.';
      } catch (error) {
        status.textContent = 'Could not save pay settings. Storage may be full or blocked.';
      }
    });
    var payBoxOpen = false;
    collapsePayBox = function () {
      if (!payBoxOpen) return;
      payBoxOpen = false;
      refreshPayEstimate();
    };
    $('map-pay-status').addEventListener('click', function () {
      if (!this.dataset.full) return;
      payBoxOpen = !payBoxOpen;
      refreshPayEstimate();
    });
    var PRESET_TAGS = { courier: 'Courier', truck: 'Truck % of job', truck2: 'Light 2-4T', truckheavy: 'Heavy 8-12T', truckhourly: 'Hourly Truck', truckemployee: 'Company Truck', trucklinehaul: 'Linehaul km', truckday: 'Day Rate', truckhiab: 'HIAB Hourly', parcel: 'Parcel', company: 'Company Driver', amazon: 'Amazon Flex', uber: 'Uber Eats', pizza: 'Pizza', taxi: 'Rideshare', supermarket: 'Coles / Woolworths' };
    refreshPayEstimate = function () {
      var display = $('map-pay-status');
      delete display.dataset.collapsed;
      if ($('pay-settings-save').disabled) {
        display.textContent = 'Estimate unavailable: check pay settings.';
        return;
      }
      var settingsUsed = withReckoner(savedEstimateSettings);
      // Nothing saved yet: use the Courier sample rates so the estimate still works, marked as a sample.
      if (!settingsUsed && typeof PAY_PRESETS !== 'undefined' && PAY_PRESETS.courier) {
        settingsUsed = withReckoner(Object.assign({ version: 1, sample: true }, PAY_PRESETS.courier.v));
      }
      if (!settingsUsed) {
        display.textContent = 'Estimate unavailable: save an approximate base in Pay.';
        return;
      }
      try {
        var day = resolveLogDay(state.logDate, Date.now());
        var plannedMs = 0;
        if (settingsUsed.mode === 'hourly' && day === dayKey(Date.now())) {
          plannedMs = Math.max(0, RL.schedule(state.stops, startPoint(), Date.now(), effSpeed()).end - Date.now());
        }
        var total = RL.estimateDay(state.stops, state.log, day, settingsUsed, plannedMs, effSpeed());
        var presetTag = PRESET_TAGS[settingsUsed.preset];
        function amount(cents, known, missing) {
          var text = known || !missing ? 'A$' + (cents / 100).toFixed(2) : 'unavailable';
          return missing ? text + ' (' + missing + ' need review)' : text;
        }
        var lines = 'Estimate' + (day !== dayKey(Date.now()) ? ' (' + day + ')' : '') + (settingsUsed.mode === 'job' ? ' - base only' : '') +
          (presetTag ? ' (' + presetTag + ')' : settingsUsed.sample === true ? ' (Sample estimate)' : '') +
          '\nCompleted: ' + amount(total.completedCents, total.completedKnown, total.completedMissing) +
          (total.planned ? '\nEst. day total (planned route time): ' : '\nDay total: ') + amount(total.dayCents, total.dayKnown, total.dayMissing) +
          (total.reviewNotes && total.reviewNotes.length ? '\nReview: ' + total.reviewNotes.slice(0, 3).join('; ') : '') +
          (savedEstimateSettings ? '' : '\nUsing your chosen driver type. Change the rates in Pay, then Save.');
        display.dataset.full = lines;
        if (!payBoxOpen) display.dataset.collapsed = '1';
        display.textContent = payBoxOpen ? lines + ' \u25B2' : lines.split('\n')[2] + (savedEstimateSettings ? '' : ' - tap here to set pay') + ' \u25BC';
      } catch (error) {
        display.textContent = 'Estimate unavailable: ' + error.message;
      }
    };
    function demoSheet() {
      var sc = window.PayReckoner && window.PayReckoner.codes && window.PayReckoner.codes.SC;
      return sc ? sc.map(function (c, i) { return (i + 1) + ', ' + (c / 100).toFixed(2); }).join('\n') : '';
    }
    if (DEMO !== undefined && $('pay-sheet') && !$('pay-sheet').value) $('pay-sheet').value = demoSheet();
    function withReckoner(s) {
      if (!s) return s;
      var text = s.sheet || (DEMO !== undefined ? demoSheet() : '');
      var rows = parseSheet(text);
      if (!rows || rows.length < 2) return s;
      var codes = {};
      Object.keys(rateDefaults).forEach(function (name) {
        var code = name.replace('rate-percent-', '');
        var pct = Number(s[name]);
        if (code === 'SC' && !(pct > 0)) pct = 100;
        if (pct > 0) codes[code] = rows.map(function (c) { return Math.round(c * pct / 100); });
      });
      return Object.assign({}, s, { reckoner: { label: 'Driver distance sheet', codes: codes } },
        DEMO !== undefined && s.preset !== 'parcel' && s.preset !== 'uber' &&
        (!s.preset || s.preset.indexOf('truck') !== 0) ? { 'use-reckoner': 'yes' } : {});
    }
    function payUsed() {
      if (savedEstimateSettings) return withReckoner(savedEstimateSettings);
      return typeof PAY_PRESETS !== 'undefined' && PAY_PRESETS.courier ? withReckoner(Object.assign({ version: 1, sample: true }, PAY_PRESETS.courier.v)) : null;
    }
    payJobSummary = function (jobId, day) {
      var used = payUsed();
      if (!used || !jobId) return '';
      try {
        var t = RL.estimateDay(state.stops.filter(function (s) { return s.jobId === jobId; }),
          state.log.filter(function (e) { return e.jobId === jobId; }), day, used);
        if (!t.dayKnown) return '';
        return 'Est. pay A$' + (t.dayCents / 100).toFixed(2) + (t.completedCents && t.completedCents !== t.dayCents ? ' (done A$' + (t.completedCents / 100).toFixed(2) + ')' : '');
      } catch (error) {
        return '';
      }
    };
    payStopMap = function (day) {
      var used = payUsed();
      if (!used) return {};
      try { return RL.estimateDay(state.stops, state.log, day, used).byStop || {}; } catch (error) { return {}; }
    };
    payDaySummary = function (day, km) {
      var used = payUsed();
      if (!used) return '';
      try {
        var t = RL.estimateDay(state.stops, state.log, day, used, 0, effSpeed());
        if (!t.dayKnown) return '';
        var pay = t.dayCents / 100;
        var price = Number(used['fuel-price']);
        var use = Number(used['fuel-use']);
        var text = 'Estimated pay A$' + pay.toFixed(2) + (t.dayMissing ? ' (' + t.dayMissing + ' need review)' : '');
        if (km > 0 && price > 0 && use > 0) {
          var fuel = km * use / 100 * price;
          text += ' | Fuel about A$' + fuel.toFixed(2) + ' (' + km.toFixed(0) + ' km) | After fuel A$' + (pay - fuel).toFixed(2);
        }
        return text + (used.sample === true ? ' (sample rates)' : '');
      } catch (error) {
        return '';
      }
    };
    refreshPayEstimate();
    var sampleRates = false;
    $('pay-settings-form').addEventListener('input', function (event) {
      if (event.target && event.target.id !== 'pay-preset') sampleRates = false;
    });
    var presetSelect = $('pay-preset');
    var presetToggle = $('pay-preset-toggle');
    var presetMenu = $('pay-preset-menu');
    function syncPresetLabel() {
      if (!presetToggle || !presetMenu) return;
      var selectedText = 'Choose the closest match';
      Array.prototype.forEach.call(presetSelect.options, function (option) {
        if (option.value === presetSelect.value) selectedText = option.textContent;
      });
      $('pay-preset-label').textContent = selectedText;
    }
    function closePresetMenu() {
      if (!presetToggle || !presetMenu) return;
      presetMenu.hidden = true;
      presetToggle.setAttribute('aria-expanded', 'false');
    }
    if (presetToggle && presetMenu) {
      Array.prototype.forEach.call(presetSelect.options, function (option) {
        if (!option.value) return;
        var choice = document.createElement('button');
        choice.type = 'button';
        choice.setAttribute('role', 'option');
        choice.setAttribute('data-pay-preset', option.value);
        choice.textContent = option.textContent;
        choice.addEventListener('click', function () {
          presetSelect.value = option.value;
          presetSelect.dispatchEvent(new Event('change', { bubbles: true }));
          closePresetMenu();
          presetToggle.focus();
        });
        presetMenu.appendChild(choice);
      });
      presetToggle.addEventListener('click', function () {
        var opening = presetMenu.hidden;
        presetMenu.hidden = !opening;
        presetToggle.setAttribute('aria-expanded', String(opening));
      });
      document.addEventListener('click', function (event) {
        if (!$('pay-preset-picker').contains(event.target)) closePresetMenu();
      });
      syncPresetLabel();
    }
    var PAY_PRESETS = {
      courier: {
        note: 'For subcontractors at courier companies or local fleets. You pay your own fuel.',
        v: { mode: 'job', base: '15.00', 'estimate-base': '15.00', 'base-gst': 'exclusive', 'contractor-share': '70', 'heavy-type': 'flat', heavy: '10.00', distance: '1.10', 'surcharge-type': 'percent', surcharge: '13.5', 'cap-gst': '', gst: 'yes', 'fuel-price': '2.08', 'fuel-use': '10.5',
          'rate-percent-SC': '100', 'rate-percent-SH': '135.14', 'rate-percent-EX': '115', 'rate-percent-EC': '124.92', 'rate-percent-ESW': '129.28', 'rate-percent-EH': '168.92', 'rate-percent-VC': '175.08', 'rate-percent-E1V': '328.38',
                    'rate-percent-SHT': '136.64', 'rate-percent-SHV': '135.14', 'rate-percent-S1T': '292.79', 'rate-percent-S1V': '262.76', 'rate-percent-EHT': '170.72', 'rate-percent-EHV': '168.92', 'rate-percent-E1T': '365.92', 'use-reckoner': 'yes',
          'detention-gst': 'exclusive', 'deduction-admin': '35.00', 'deduction-insurance': '45.00', 'deduction-comms': '15.00', 'deductions-gst': 'inclusive' }
      },
      parcel: {
        note: 'Paid per parcel delivered on a multi-drop run (AusPost contractors, Aramex, Sendle).',
        v: { mode: 'job', base: '5.00', 'estimate-base': '5.00', 'base-gst': 'exclusive', 'contractor-share': '100', 'heavy-type': 'flat', heavy: '5.00', 'surcharge-type': 'percent', surcharge: '10', gst: 'yes', 'fuel-price': '2.58', 'fuel-use': '10.5', 'rate-percent-SC': '100', 'deduction-admin': '25.00', 'deduction-insurance': '40.00', 'deductions-gst': 'inclusive' }
      },
      truck: {
        note: 'Owner-driver truck paid per job, often as a share of the job price. Sample is a mid-size rigid (about 4-6t). Small trucks pay less and 8t+ trucks pay much more, so enter your own per-job rate.',
        v: { mode: 'job', base: '80.00', 'estimate-base': '80.00', 'base-gst': 'exclusive', 'contractor-share': '75', 'heavy-type': 'flat', heavy: '25.00', distance: '2.40', 'surcharge-type': 'percent', surcharge: '18.5', gst: 'yes', 'fuel-price': '2.58', 'fuel-use': '22.0', 'detention-gst': 'exclusive', 'deduction-admin': '55.00', 'deduction-insurance': '115.00', 'deduction-comms': '15.00', 'deductions-gst': 'inclusive',
          'rate-percent-SC': '100', 'rate-percent-2T': '100', 'rate-percent-2T-EX': '125', 'rate-percent-4T': '120', 'rate-percent-4T-TG': '135', 'rate-percent-6T': '140', 'rate-percent-8T': '160', 'rate-percent-12T': '185', 'rate-percent-HIAB': '215', 'rate-percent-SEMI': '245', 'rate-percent-AH': '150',
          'free-load': '20', 'wait-rate': '1.35', 'wait-increment': '1' }
      },
      truck2: {
        note: 'Light rigid or 2T-4T tray/pantech doing metro point-to-point and tail-lift jobs.',
        v: { mode: 'job', base: '55.00', 'estimate-base': '55.00', 'base-gst': 'exclusive', 'contractor-share': '72', 'heavy-type': 'flat', heavy: '15.00', distance: '1.85', 'surcharge-type': 'percent', surcharge: '15.5', gst: 'yes', 'fuel-price': '2.15', 'fuel-use': '14.5', 'detention-gst': 'exclusive', 'deduction-admin': '45.00', 'deduction-insurance': '90.00', 'deduction-comms': '15.00', 'deductions-gst': 'inclusive',
          'rate-percent-SC': '100', 'rate-percent-2T': '100', 'rate-percent-2T-EX': '125', 'rate-percent-4T': '120', 'rate-percent-4T-TG': '135', 'rate-percent-6T': '140', 'rate-percent-8T': '160', 'rate-percent-12T': '185', 'rate-percent-HIAB': '215', 'rate-percent-SEMI': '245', 'rate-percent-AH': '150',
          'free-load': '15', 'wait-rate': '1.10', 'wait-increment': '1' }
      },
      truckheavy: {
        note: 'Heavy rigid 8T-12T (10-12 pallet) truck paid per job for commercial freight and tailgate deliveries.',
        v: { mode: 'job', base: '140.00', 'estimate-base': '140.00', 'base-gst': 'exclusive', 'contractor-share': '78', 'heavy-type': 'flat', heavy: '30.00', distance: '2.80', 'surcharge-type': 'percent', surcharge: '20.0', gst: 'yes', 'fuel-price': '2.15', 'fuel-use': '30.0', 'detention-gst': 'exclusive', 'deduction-admin': '60.00', 'deduction-insurance': '160.00', 'deduction-comms': '15.00', 'deductions-gst': 'inclusive',
          'rate-percent-SC': '100', 'rate-percent-2T': '100', 'rate-percent-2T-EX': '125', 'rate-percent-4T': '120', 'rate-percent-4T-TG': '135', 'rate-percent-6T': '140', 'rate-percent-8T': '160', 'rate-percent-12T': '185', 'rate-percent-HIAB': '215', 'rate-percent-SEMI': '245', 'rate-percent-AH': '150',
          'free-load': '30', 'wait-rate': '1.60', 'wait-increment': '1' }
      },
      truckhourly: {
        note: 'Owner-driver truck paid by the hour, common for dedicated metro runs, multi-stop routes and site work. Sample is a mid-size rigid (4-6t).',
        v: { mode: 'hourly', base: '95.00', 'estimate-base': '95.00', 'base-gst': 'exclusive', 'contractor-share': '100', 'heavy-type': 'flat', heavy: '0.00', distance: '2.40', 'surcharge-type': 'percent', surcharge: '18.5', gst: 'yes', 'fuel-price': '2.15', 'fuel-use': '22.0', 'detention-gst': 'exclusive', 'deduction-admin': '55.00', 'deduction-insurance': '115.00', 'deduction-comms': '15.00', 'deductions-gst': 'inclusive',
          'rate-percent-SC': '100', 'rate-percent-2T': '100', 'rate-percent-2T-EX': '125', 'rate-percent-4T': '120', 'rate-percent-4T-TG': '135', 'rate-percent-6T': '140', 'rate-percent-8T': '160', 'rate-percent-12T': '185', 'rate-percent-HIAB': '215', 'rate-percent-SEMI': '245', 'rate-percent-AH': '150',
          'free-load': '0', 'wait-rate': '0.00', 'wait-increment': '15' }
      },
      truckemployee: {
        note: 'PAYG employee driving a company-owned truck (MR/HR). Fuel, insurance and maintenance are covered by the employer.',
        v: { mode: 'hourly', base: '38.50', 'estimate-base': '0.00', 'base-gst': 'exclusive', 'contractor-share': '100', 'heavy-type': 'flat', heavy: '0.00', distance: '0.00', 'surcharge-type': 'percent', surcharge: '0.0', gst: 'no', 'fuel-price': '2.15', 'fuel-use': '0.0', 'detention-gst': 'exclusive', 'deduction-admin': '0.00', 'deduction-insurance': '0.00', 'deduction-comms': '0.00', 'deductions-gst': 'inclusive',
          'rate-percent-SC': '100', 'rate-percent-2T': '100', 'rate-percent-2T-EX': '100', 'rate-percent-4T': '100', 'rate-percent-4T-TG': '100', 'rate-percent-6T': '100', 'rate-percent-8T': '105', 'rate-percent-12T': '110', 'rate-percent-HIAB': '115', 'rate-percent-SEMI': '120', 'rate-percent-AH': '150',
          'free-load': '0', 'wait-rate': '0.00', 'wait-increment': '15' }
      },
      trucklinehaul: {
        note: 'Owner-driver prime mover / semi-trailer paid per kilometre for regional and interstate runs.',
        v: { mode: 'per_km', base: '2.85', 'estimate-base': '250.00', 'base-gst': 'exclusive', 'contractor-share': '82', 'heavy-type': 'flat', heavy: '50.00', distance: '2.85', 'surcharge-type': 'percent', surcharge: '24.0', gst: 'yes', 'fuel-price': '2.15', 'fuel-use': '44.0', 'detention-gst': 'exclusive', 'deduction-admin': '75.00', 'deduction-insurance': '240.00', 'deduction-comms': '20.00', 'deductions-gst': 'inclusive',
          'rate-percent-SC': '100', 'rate-percent-2T': '100', 'rate-percent-2T-EX': '125', 'rate-percent-4T': '120', 'rate-percent-4T-TG': '135', 'rate-percent-6T': '140', 'rate-percent-8T': '160', 'rate-percent-12T': '185', 'rate-percent-HIAB': '215', 'rate-percent-SEMI': '245', 'rate-percent-AH': '150',
          'free-load': '60', 'wait-rate': '1.85', 'wait-increment': '15' }
      },
      truckday: {
        note: 'Owner-driver truck paid a guaranteed daily shift rate for permanent multi-drop runs or dedicated client contracts. Sample is a mid-size rigid (4-6t).',
        v: { mode: 'fixed', base: '620.00', 'estimate-base': '620.00', 'base-gst': 'exclusive', 'contractor-share': '100', 'heavy-type': 'flat', heavy: '0.00', distance: '2.10', 'surcharge-type': 'percent', surcharge: '18.5', gst: 'yes', 'fuel-price': '2.15', 'fuel-use': '22.0', 'detention-gst': 'exclusive', 'deduction-admin': '55.00', 'deduction-insurance': '115.00', 'deduction-comms': '15.00', 'deductions-gst': 'inclusive',
          'rate-percent-SC': '100', 'rate-percent-2T': '100', 'rate-percent-2T-EX': '125', 'rate-percent-4T': '120', 'rate-percent-4T-TG': '135', 'rate-percent-6T': '140', 'rate-percent-8T': '160', 'rate-percent-12T': '185', 'rate-percent-HIAB': '215', 'rate-percent-SEMI': '245', 'rate-percent-AH': '150',
          'free-load': '30', 'wait-rate': '1.35', 'wait-increment': '15' }
      },
      truckhiab: {
        note: 'Owner-driver truck-mounted crane (HIAB) paid hourly from depot to depot for building materials, machinery and site lifts.',
        v: { mode: 'hourly', base: '145.00', 'estimate-base': '145.00', 'base-gst': 'exclusive', 'contractor-share': '80', 'heavy-type': 'flat', heavy: '0.00', distance: '3.20', 'surcharge-type': 'percent', surcharge: '22.0', gst: 'yes', 'fuel-price': '2.15', 'fuel-use': '32.0', 'detention-gst': 'exclusive', 'deduction-admin': '65.00', 'deduction-insurance': '185.00', 'deduction-comms': '15.00', 'deductions-gst': 'inclusive',
          'rate-percent-SC': '100', 'rate-percent-2T': '100', 'rate-percent-2T-EX': '125', 'rate-percent-4T': '120', 'rate-percent-4T-TG': '135', 'rate-percent-6T': '140', 'rate-percent-8T': '160', 'rate-percent-12T': '185', 'rate-percent-HIAB': '215', 'rate-percent-SEMI': '245', 'rate-percent-AH': '150',
          'free-load': '0', 'wait-rate': '0.00', 'wait-increment': '15' }
      },
      company: {
        note: 'Paid by the hour in a company van or truck. The company usually pays for fuel.',
        v: { mode: 'hourly', base: '32.00', gst: 'no' }
      },
      amazon: {
        note: 'Paid per delivery block (A$128 for 4 hours). Two blocks make an 8-hour day. You pay your own fuel.',
        v: { mode: 'fixed', base: '128.00', gst: 'no', 'fuel-price': '2.08', 'fuel-use': '8.0' }
      },
      uber: {
        note: 'Paid per delivery with an active-time minimum. You pay your own fuel.',
        v: { mode: 'job', base: '10.00', 'base-gst': 'inclusive', gst: 'no', 'fuel-price': '2.08', 'fuel-use': '7.5' }
      },
      pizza: {
        note: 'Paid hourly plus per-delivery car allowance (Domino\'s, Pizza Hut & local pizzerias). You pay your own fuel.',
        v: { mode: 'hourly', base: '26.00', gst: 'no', 'fuel-price': '2.08', 'fuel-use': '8.0' }
      },
      supermarket: {
        note: 'Employed supermarket delivery driver (Coles / Woolworths EA wages, pre-tax). Company supplies refrigerated truck & fuel.',
        v: { mode: 'hourly', base: '33.50', gst: 'no' }
      },
      taxi: {
        note: 'Gross driver share after Uber/DiDi commission or 50/50 cab split (A$33/hr avg, pre-tax). You pay your own fuel.',
        v: { mode: 'hourly', base: '33.00', gst: 'no', 'fuel-price': '2.08', 'fuel-use': '6.5' }
      }
    };
    $('pay-ask-jump').addEventListener('click', function () {
      $('pay-ask-heading').scrollIntoView({ block: 'start', behavior: 'smooth' });
      var emailBox = $('pay-company-email');
      if (emailBox && emailBox.focus) emailBox.focus({ preventScroll: true });
    });
    function applyPreset(id) {
      var preset = PAY_PRESETS[id];
      var presetNote = $('pay-preset-note');
      if (!preset) {
        presetNote.textContent = 'Pick the closest match to test the app. You can change any number later.';
        return false;
      }
      var form = $('pay-settings-form');
      var hasNumbers = Array.prototype.some.call(form.querySelectorAll('.expense-fields input, .expense-fields select'), function (field) {
        return field.id && field.id.indexOf('pay-company-') !== 0 && field.id.indexOf('pay-rate-percent-') !== 0 && field.value !== '';
      });
      if (hasNumbers && !window.confirm('This will replace the numbers already in the boxes with sample rates. Continue?')) return false;
      form.querySelectorAll('.expense-fields input, .expense-fields select').forEach(function (field) {
        if (!field.id || field.id.indexOf('pay-company-') === 0) return;
        var key = field.id.slice(4);
        field.value = preset.v && Object.prototype.hasOwnProperty.call(preset.v, key) ? preset.v[key] : '';
      });
      if (preset.blank) {
        $('pay-preset').value = id;
        syncPresetLabel();
        sampleRates = false;
        presetNote.textContent = 'No sample rates loaded. ' + preset.note;
        return true;
      }
      var defaultPercents = { SC: '100', SH: '135.14', EX: '115', EC: '124.92', ESW: '129.28', EH: '168.92', VC: '175.08', E1V: '328.38', SHT: '136.64', SHV: '135.14', S1T: '292.79', S1V: '262.76', EHT: '170.72', EHV: '168.92', E1T: '365.92' };
      Object.keys(defaultPercents).forEach(function (code) {
        var box = $('pay-rate-percent-' + code);
        if (id.indexOf('truck') !== 0 && box.value === '') box.value = defaultPercents[code];
      });
      if ($('pay-estimate-base').value === '') $('pay-estimate-base').value = $('pay-base').value || '20.00';
      if ($('pay-surcharge-type').value === '') $('pay-surcharge-type').value = 'none';
      $('pay-preset').value = id;
      syncPresetLabel();
      sampleRates = true;
      presetNote.textContent = 'Sample rates loaded (unverified examples, not your pay). ' + preset.note + ' Change any box to match your company, then tap Save pay settings.';
      return true;
    }
    function syncPayGroups() {
      var preset = $('pay-preset').value;
      var truck = preset.indexOf('truck') === 0 || (preset === '' && truckFields.some(function (name) { return $('pay-' + name).value !== ''; }));
      $('pay-truck-rates').hidden = !truck;
      $('pay-courier-rates').hidden = truck || ['company', 'amazon', 'uber', 'pizza', 'taxi', 'supermarket'].indexOf(preset) !== -1;
    }
    $('pay-preset').addEventListener('change', function () {
      if (!applyPreset(this.value)) this.value = '';
      syncPresetLabel();
      syncPayGroups();
    });
    syncPayGroups();
    var quickList = $('map-pay-quick-list');
    if (quickList) {
      Array.prototype.forEach.call($('pay-preset').options, function (option) {
        if (!option.value) return;
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'quick-pay-btn';
        button.textContent = option.textContent;
        button.addEventListener('click', function () {
          if (!applyPreset(option.value)) return;
          $('pay-settings-form').dispatchEvent(new Event('submit', { cancelable: true }));
          $('map-pay-quick').open = false;
        });
        quickList.appendChild(button);
      });
      var later = document.createElement('button');
      later.type = 'button';
      later.className = 'quick-pay-btn quick-pay-later';
      later.textContent = 'Set later at home';
      later.addEventListener('click', function () { $('map-pay-quick').open = false; });
      quickList.appendChild(later);
    }
    function payRequestText(short) {
      var descriptions = {
        mode: { job: 'Per job', fixed: 'Fixed run / shift', hourly: 'Hourly', per_km: 'Per km', manual: 'Manual fares / block payout' },
        'heavy-type': { flat: 'Flat amount', per_kg: 'Per kg over 25 kg' },
        'surcharge-type': { none: 'None', percent: 'Percent of pay', per_km: 'A$ per km' },
        'cap-gst': { before: 'Before GST', after: 'Including GST' },
        gst: { yes: 'Yes', no: 'No' },
        'base-gst': { inclusive: 'Includes GST', exclusive: 'Before GST' },
        'detention-gst': { inclusive: 'Includes GST', exclusive: 'Before GST' },
        'deductions-gst': { inclusive: 'Includes GST', exclusive: 'Before GST' }
      };
      var labels = {
        mode: 'Pay mode', base: 'Base rate (A$)', 'base-gst': 'Base rate GST treatment', 'contractor-share': 'Contractor share (%)',
        'heavy-type': 'Heavy bonus type', heavy: 'Heavy bonus (A$)', distance: 'Country rate (A$/km)',
        'surcharge-type': 'Fuel surcharge type', surcharge: 'Fuel surcharge value',
        'weekly-cap': 'Weekly fuel surcharge cap (A$)', 'cap-gst': 'Cap GST treatment', gst: 'GST registered',
        'fuel-price': 'Fuel price (A$/L)', 'fuel-use': 'Vehicle fuel use (L/100km)',
        'estimate-base': 'Temporary approximate SC base (A$, unconfirmed)',
        'detention-gst': 'Detention GST treatment', 'deduction-admin': 'Weekly admin fees (A$)',
        'deduction-insurance': 'Weekly insurance (A$)', 'deduction-comms': 'Weekly communications (A$)',
        'deduction-other': 'Other weekly deductions (A$)', 'deductions-gst': 'Weekly deductions GST treatment'
      };
      var noCodes = ['company', 'amazon', 'uber', 'pizza', 'taxi', 'supermarket'].indexOf($('pay-preset').value) !== -1;
      var entered = Object.keys(labels).filter(function (name) { return $('pay-' + name).value !== '' && !(noCodes && name === 'estimate-base'); }).map(function (name) {
        var value = $('pay-' + name).value;
        return labels[name] + ': ' + (descriptions[name] ? descriptions[name][value] : value);
      });
      var codeNames = { SC: 'SC (standard)', SH: 'SH', EX: 'EX (express)', EC: 'EC', ESW: 'ESW', EH: 'EH', VC: 'VC (VIP)', E1V: 'E1V', SHT: 'SHT', SHV: 'SHV', S1T: 'S1T', S1V: 'S1V', EHT: 'EHT', EHV: 'EHV', E1T: 'E1T' };
      var codeLines = noCodes ? [] : Object.keys(codeNames).filter(function (code) { return $('pay-rate-percent-' + code).value !== ''; }).map(function (code) {
        return codeNames[code] + ': ' + $('pay-rate-percent-' + code).value + '% of base';
      });
      entered = entered.concat(codeLines);
      var questions = short ? [
        'Hi, please confirm my pay rates for my driver log. Reply next to each number:',
        '1. Pay type & base rate ($ or % share):',
        '2. Are job prices inc. or ex. GST?:',
        '3. Heavy bonus (>25kg):',
        '4. Country km rate ($/km):',
        '5. Fuel surcharge (% or $/km) & any weekly cap ($):',
        '6. Different rates for job types (e.g. standard, express, VIP, other codes)? List each type/code and its rate:'
      ] : [
        'Hi,',
        'Could you please confirm my current pay rate details so I can set up my driver log? Please reply next to each number:',
        '1. Pay type (Per job, % share of job price, Fixed daily run, or Hourly):',
        '2. Base rate ($ per job/shift/hour) OR Contractor share (%):',
        '3. Are job prices quoted including GST or excluding GST?:',
        '4. Heavy freight bonus for items over 25 kg (flat $ or $ per kg):',
        '5. Country / long-distance rate ($ per km, if any):',
        '6. Current fuel surcharge / levy (% of job OR $ per km) and any weekly cap ($):',
        '7. Different rates for job types (e.g. standard, express, VIP, other codes)? List each type/code and its rate (% of base or $):'
      ];
      if (noCodes) questions = questions.filter(function (q) { return q.indexOf('job types') === -1; });
      return questions.concat([
        '',
        entered.length ? 'What I have in my app now (tell me if anything is wrong):\n- ' + entered.join('\n- ') : 'I have no rates entered in my app yet.',
        '',
        'Thanks!'
      ]).join('\n');
    }
    async function requestPayInfo(method) {
      if ($('pay-settings-save').disabled) {
        status.textContent = 'Saved pay settings could not be read, so a request cannot be prepared.';
        return;
      }
      var email = $('pay-company-email').value.trim();
      var phone = $('pay-company-phone').value.trim();
      if ((method === 'email' && !validEmail(email)) || (method === 'sms' && !validPhone(phone))) {
        status.textContent = 'Check the company ' + (method === 'email' ? 'email' : 'mobile number') + ', or leave it blank.';
        return;
      }
      // Some mail/SMS apps cut the body at the first blank line, so send it without blank lines (CRLF for email).
      var body = payRequestText(method === 'sms').replace(/\n{2,}/g, '\n');
      if (method === 'email') body = body.replace(/\n/g, '\r\n');
      var cap = window.Capacitor;
      var native = cap && cap.isNativePlatform && cap.isNativePlatform();
      var nativeClipboard = native && cap.Plugins && cap.Plugins.Clipboard;
      $('pay-request-copy-text').value = payRequestText(false);
      $('pay-request-copy-label').hidden = false;
      try {
        if (nativeClipboard) await nativeClipboard.write({ string: payRequestText(false) });
        else if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(payRequestText(false));
        else throw new Error('Clipboard unavailable.');
        status.textContent = 'Request also copied. If the message looks empty or short, long-press and Paste.';
      } catch (error) {
        status.textContent = 'Could not copy automatically. The full request is shown below for manual copying.';
      }
      try {
        await openMessageDraft(method, method === 'email' ? email : phone.replace(/[ ()-]/g, ''), body,
          'Driver pay and rate details request');
      } catch (error) {
        status.textContent = 'Could not open the ' + (method === 'email' ? 'email' : 'SMS') + ' draft: ' +
          error.message + ' The full request is shown below.';
      }
    }
    $('pay-request-email').addEventListener('click', function () { return requestPayInfo('email'); });
    $('pay-request-sms').addEventListener('click', function () { return requestPayInfo('sms'); });
    function clearManualRequest() {
      if (!$('pay-request-copy-label').hidden) {
        $('pay-request-copy-label').hidden = true;
        status.textContent = 'Settings changed. Tap Copy request again for updated text.';
      }
    }
    $('pay-settings-form').addEventListener('input', clearManualRequest);
    $('pay-settings-form').addEventListener('change', clearManualRequest);
    $('pay-request-copy').addEventListener('click', async function () {
      if ($('pay-settings-save').disabled) {
        status.textContent = 'Saved pay settings could not be read, so a request cannot be prepared.';
        return;
      }
      var body = payRequestText();
      var cap = window.Capacitor;
      var nativeClipboard = cap && cap.isNativePlatform && cap.isNativePlatform() && cap.Plugins && cap.Plugins.Clipboard;
      var text = $('pay-request-copy-text');
      text.value = body;
      $('pay-request-copy-label').hidden = false;
      try {
        if (nativeClipboard) await nativeClipboard.write({ string: body });
        else if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(body);
        else throw new Error('Clipboard unavailable.');
        status.textContent = 'Full request copied (shown below). If a paste looks short, use Share request instead.';
      } catch (error) {
        text.focus();
        text.select();
        status.textContent = 'Could not copy automatically. Copy the selected request manually.';
      }
    });
    $('pay-request-share').addEventListener('click', async function () {
      if ($('pay-settings-save').disabled) {
        status.textContent = 'Saved pay settings could not be read, so a request cannot be prepared.';
        return;
      }
      var body = payRequestText();
      var cap = window.Capacitor;
      var share = cap && cap.Plugins && cap.Plugins.Share;
      try {
        if (share) await share.share({ title: 'Driver pay and rate details request', text: body, dialogTitle: 'Send pay request' });
        else if (navigator.share) await navigator.share({ title: 'Driver pay and rate details request', text: body });
        else throw new Error('Share unavailable.');
      } catch (error) {
        if (error && /cancel|abort/i.test(String(error.message || error.name || error))) return;
        $('pay-request-copy-text').value = body;
        $('pay-request-copy-label').hidden = false;
        status.textContent = 'Sharing is unavailable. Copy the request shown below manually.';
      }
    });
  })();

  /* ---------- fuel and expenses ---------- */

  (function expenseLedgerUi() {
    var dialog = $('expense-dialog');
    var fuelForm = $('fuel-expense-form');
    var otherForm = $('other-expense-form');
    var fileInput = $('expense-file');
    var categoryLabels = { service: 'Oil / service', tyres: 'Tyres', repairs: 'Repairs', other: 'Other' };
    var reportSharing = false;

    function todayKey() {
      var d = new Date();
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    }

    function dateLabel(value) {
      return new Date(value + 'T00:00:00').toLocaleDateString('en-AU');
    }

    function money(cents) {
      return 'A$' + (cents / 100).toFixed(2);
    }

    var quickResult = null;
    function renderQuick() {
      quickResult = null;
      var text = $('expense-calc-input').value.trim();
      $('expense-calc-fuel').disabled = true;
      $('expense-calc-other').disabled = true;
      if (!text) {
        $('expense-calc-result').textContent = 'Enter amounts to calculate.';
        return;
      }
      try {
        quickResult = window.ExpenseLedger.calculateQuick(text, $('expense-calc-mode').value);
        $('expense-calc-result').textContent = 'Total: ' + money(quickResult.totalCents) +
          ' | GST: ' + money(quickResult.gstCents) + ' | Before GST: ' + money(quickResult.exGstCents);
        $('expense-calc-fuel').disabled = quickResult.totalCents <= 0;
        $('expense-calc-other').disabled = quickResult.totalCents <= 0;
      } catch (error) {
        $('expense-calc-result').textContent = error.message;
      }
    }
    $('expense-calc-input').addEventListener('input', renderQuick);
    $('expense-calc-mode').addEventListener('change', renderQuick);
    function useQuickAmount(id, label) {
      if (!quickResult || quickResult.totalCents <= 0) {
        $('expense-calc-result').textContent = 'Enter valid amounts greater than zero first.';
        return;
      }
      var target = $(id);
      var value = (quickResult.totalCents / 100).toFixed(2);
      if (target.value && target.value !== value &&
          !window.confirm('Replace the amount already entered for ' + label + '?')) return;
      target.value = value;
      target.focus();
      target.scrollIntoView({ block: 'nearest' });
      $('expense-status').textContent = 'Total added to the ' + label + ' amount box. Review the details before saving.';
    }
    $('expense-calc-fuel').addEventListener('click', function () { useQuickAmount('fuel-amount', 'fuel'); });
    $('expense-calc-other').addEventListener('click', function () { useQuickAmount('other-amount', 'other expense'); });

    function renderPeriods(ledger) {
      if (expenseStore.getLoadError()) {
        $('expense-summary-periods').textContent = 'Expense totals are unavailable until the saved records are restored.';
        return;
      }
      var day = $('expense-summary-date').value;
      if (!day) {
        $('expense-summary-periods').textContent = 'Choose a date to view its month and financial year.';
        return;
      }
      try {
        var periods = window.ExpenseLedger.periodTotals(ledger, day);
        function summary(values) {
          return 'Fuel ' + money(values.fuelCents) + ' | Other ' + money(values.otherCents) +
            ' | Total ' + money(values.allCents);
        }
        $('expense-summary-periods').textContent =
          'Month ' + day.slice(0, 7) + ': ' + summary(periods.month) + '\n' +
          'Financial year ' + periods.financialYearStart + ' to ' + periods.financialYearEnd +
          ': ' + summary(periods.financialYear);
      } catch (error) {
        $('expense-summary-periods').textContent = error.message;
      }
    }
    $('expense-summary-date').addEventListener('change', function () { renderPeriods(expenseStore.getLedger()); });

    var taxSelection = null;
    var taxDirty = false;
    var taxFields = ['registered', 'income', 'collected', 'credits', 'paid', 'deductions'];

    function taxDraft() {
      var record = {};
      taxFields.forEach(function (name) { record[name] = $('tax-' + name).value.trim(); });
      return record;
    }

    function taxProfile() {
      return {
        driverName: $('tax-driver-name').value.trim(),
        abn: $('tax-abn').value.trim(),
        accountantEmail: $('tax-accountant-email').value.trim()
      };
    }

    function loadTaxEntry() {
      var year = $('tax-year').value;
      var period = $('tax-period').value;
      var guide = expenseStore.getLedger().taxGuide || { rate: '20', periods: {} };
      var entry = guide.periods[year + '-' + period];
      $('tax-rate').value = guide.rate;
      taxFields.forEach(function (name) { $('tax-' + name).value = entry ? entry[name] : ''; });
      $('tax-driver-name').value = guide.driverName || '';
      $('tax-abn').value = guide.abn || '';
      $('tax-accountant-email').value = guide.accountantEmail || '';
      $('tax-entry-fields').hidden = period === 'quarters';
      taxSelection = { year: year, period: period };
      taxDirty = false;
      $('tax-guide-status').textContent = period === 'quarters' ?
        'Annual totals use the four saved quarterly entries.' : 'Enter details and save for this period.';
      renderTaxGuide();
    }

    function renderTaxGuide() {
      if (!taxSelection) return;
      var loadError = expenseStore.getLoadError();
      $('tax-save').disabled = !!loadError;
      $('tax-collected').disabled = $('tax-registered').value !== 'yes';
      $('tax-credits').disabled = $('tax-registered').value !== 'yes';
      if (loadError) {
        $('tax-guide-status').textContent = 'Tax guide unavailable: ' + loadError;
        $('tax-gst-result').textContent = 'Unavailable until the expense backup is restored.';
        $('tax-income-result').textContent = 'Unavailable until the expense backup is restored.';
        return;
      }
      try {
        var ledger = expenseStore.getLedger();
        var guide = ledger.taxGuide || { rate: '20', periods: {} };
        guide.rate = $('tax-rate').value.trim();
        if (taxSelection.period !== 'quarters') {
          guide.periods[taxSelection.year + '-' + taxSelection.period] = taxDraft();
        }
        ledger.version = 2;
        ledger.taxGuide = guide;
        var result = window.ExpenseLedger.taxGuideResult(ledger, taxSelection.year, taxSelection.period, guide.rate);
        var missing = taxSelection.period === 'quarters' ?
          'Save the missing information in all four quarters.' : 'Enter the missing information above.';
        if (!result.gstAvailable) {
          $('tax-gst-result').textContent = 'GST estimate unavailable. ' + missing;
        } else if (!result.registered) {
          $('tax-gst-result').textContent = 'Not GST registered in this period.';
        } else {
          $('tax-gst-result').textContent = 'GST collected: ' + money(result.collectedCents) +
            '\nEligible GST credits: ' + money(result.creditsCents) +
            '\nEstimated net GST: ' + money(result.netGstCents) +
            (result.netGstCents < 0 ? ' (credit estimate)' : ' (payable estimate)');
        }
        $('tax-income-result').textContent = result.start + ' to ' + result.end +
          '\nLogged expenses: ' + money(result.expenseCents) +
          (result.profitAvailable ? '\nEstimated profit / loss before company deductions: ' + money(result.profitCents) +
            '\nTarget reserve before company deductions: ' + money(result.reserveCents) : '\nProfit and reserve unavailable. ' + missing) +
          (result.deductionsAvailable ? '\nCompany deductions entered separately: ' + money(result.deductionsCents) :
            '\nCompany deductions unavailable. ' + missing) +
          (result.profitAfterDeductionsCents !== undefined ?
            '\nEstimated profit / loss after company deductions: ' + money(result.profitAfterDeductionsCents) : '') +
          (result.paidAvailable ? '\nPAYG instalments paid: ' + money(result.paidCents) :
            '\nPAYG paid unavailable. ' + missing) +
          (result.remainingCents !== undefined ? '\nRemaining to set aside: ' + money(result.remainingCents) :
            '\nRemaining to set aside unavailable.');
      } catch (error) {
        $('tax-gst-result').textContent = 'Guide unavailable: ' + error.message;
        $('tax-income-result').textContent = 'Guide unavailable: ' + error.message;
      }
    }

    function changeTaxPeriod() {
      if (taxDirty && !window.confirm('Discard unsaved tax guide changes for the current period?')) {
        $('tax-year').value = taxSelection.year;
        $('tax-period').value = taxSelection.period;
        return;
      }
      try {
        window.ExpenseLedger.taxPeriod($('tax-year').value + '-' +
          ($('tax-period').value === 'quarters' ? 'annual' : $('tax-period').value));
        loadTaxEntry();
      } catch (error) {
        $('tax-year').value = taxSelection.year;
        $('tax-period').value = taxSelection.period;
        $('tax-guide-status').textContent = error.message;
      }
    }
    $('tax-year').addEventListener('change', changeTaxPeriod);
    $('tax-period').addEventListener('change', changeTaxPeriod);
    $('tax-week-add').addEventListener('click', function () {
      var add = Number($('tax-week-amount').value);
      var status = $('tax-guide-status');
      if (!$('tax-week-amount').value || !Number.isFinite(add) || add <= 0) {
        status.textContent = 'Enter the payslip total first.';
        return;
      }
      var income = $('tax-income');
      var cents = Math.round((Number(income.value) || 0) * 100) + Math.round(add * 100);
      income.value = (cents / 100).toFixed(2);
      $('tax-week-amount').value = '';
      income.dispatchEvent(new Event('input', { bubbles: true }));
    });
    $('tax-guide-form').addEventListener('input', function () {
      taxDirty = true;
      $('tax-guide-status').textContent = 'Changes are not saved yet.';
      renderTaxGuide();
    });
    $('tax-guide-form').addEventListener('change', function () {
      taxDirty = true;
      $('tax-guide-status').textContent = 'Changes are not saved yet.';
      renderTaxGuide();
    });
    $('tax-guide-form').addEventListener('submit', function (event) {
      event.preventDefault();
      try {
        var key = taxSelection.period === 'quarters' ? null : taxSelection.year + '-' + taxSelection.period;
        var ledger = expenseStore.getLedger();
        var guide = ledger.taxGuide || { rate: '20', periods: {} };
        guide.rate = $('tax-rate').value.trim();
        if (key) guide.periods[key] = taxDraft();
        ledger.version = 2;
        ledger.taxGuide = guide;
        window.ExpenseLedger.taxGuideResult(ledger, taxSelection.year, taxSelection.period, guide.rate);
        expenseStore.saveTaxGuide(guide.rate, key, key ? taxDraft() : null, taxProfile());
        taxDirty = false;
        $('tax-guide-status').textContent = 'Tax guide saved on this device. Include it in your expense backup.';
        renderTaxGuide();
      } catch (error) {
        $('tax-guide-status').textContent = error.message + ' The tax guide was not saved.';
      }
    });

    async function shareAccountantReport(csv) {
      if (expenseStore.getLoadError()) {
        $('tax-guide-status').textContent = 'Restore the expense backup before sharing the tax guide.';
        return;
      }
      if (taxDirty) {
        $('tax-guide-status').textContent = 'Save your tax guide changes before sharing.';
        return;
      }
      try {
        var data = expenseStore.getLedger();
        var content = csv ? window.HtmlReport.accountantCsv(data, taxSelection.year, taxSelection.period) :
          window.HtmlReport.accountant(data, taxSelection.year, taxSelection.period);
        var name = 'cdma-accountant-' + taxSelection.year + '-' + taxSelection.period + '-' +
          Date.now().toString(36) + (csv ? '.csv' : '.html');
        var result = await shareHtmlReport(name, content, csv ? 'text/csv' : 'text/html');
        if (result !== 'cancelled') $('tax-guide-status').textContent = result === 'saved' ?
          'Report saved. Attach it to your email; open the HTML report in a browser to print.' :
          'Report downloaded. Attach it to your email; open the HTML report in a browser to print.';
      } catch (error) {
        if (error.name !== 'AbortError' && !/cancel/i.test(String(error.message || ''))) {
          $('tax-guide-status').textContent = 'Could not share accountant report: ' + error.message;
        }
      }
    }
    $('tax-report').addEventListener('click', function () { shareAccountantReport(false); });
    $('tax-csv').addEventListener('click', function () { shareAccountantReport(true); });
    $('tax-copy-email').addEventListener('click', async function () {
      var field = $('tax-accountant-email');
      var email = field.value.trim();
      if (!email || !field.validity.valid) {
        $('tax-guide-status').textContent = 'Enter a valid accountant email first.';
        return;
      }
      var cap = window.Capacitor;
      var clipboard = cap && cap.isNativePlatform && cap.isNativePlatform() && cap.Plugins && cap.Plugins.Clipboard;
      try {
        if (clipboard) await clipboard.write({ string: email });
        else if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(email);
        else throw new Error('Clipboard unavailable.');
        $('tax-guide-status').textContent = 'Accountant email copied. Paste it into your email app.';
      } catch (error) {
        field.focus();
        field.select();
        $('tax-guide-status').textContent = 'Could not copy automatically. Copy the selected email manually.';
      }
    });

    function entryId() {
      return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }

    function renderList(id, type, entries) {
      var list = $(id);
      list.textContent = '';
      var ordered = window.ExpenseLedger.sort(entries);
      if (!ordered.length) {
        var emptyRow = document.createElement('li');
        emptyRow.className = 'expense-empty';
        emptyRow.textContent = type === 'fuel' ? 'No fuel receipts recorded.' : 'No other expenses recorded.';
        list.appendChild(emptyRow);
        return;
      }
      ordered.forEach(function (entry) {
        var row = document.createElement('li');
        row.className = 'expense-entry';
        var details = document.createElement('div');
        details.className = 'expense-entry-details';
        var heading = document.createElement('strong');
        heading.textContent = dateLabel(entry.date) + ' | ' + money(window.ExpenseLedger.amountCents(entry.amount));
        details.appendChild(heading);
        var summary = document.createElement('span');
        if (type === 'fuel') {
          summary.textContent = (entry.station || 'Fuel purchase') +
            (entry.litres ? ' | ' + entry.litres + ' L' : '') +
            (entry.notes ? ' | ' + entry.notes : '');
        } else {
          summary.textContent = categoryLabels[entry.category] + ' | ' + entry.description +
            (entry.notes ? ' | ' + entry.notes : '');
        }
        details.appendChild(summary);
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'expense-delete';
        remove.textContent = 'Delete';
        remove.setAttribute('aria-label', 'Delete expense dated ' + dateLabel(entry.date));
        remove.addEventListener('click', function () {
          if (!window.confirm('Delete this expense record? This cannot be undone.')) return;
          try {
            expenseStore.remove(type, entry.id);
            render();
          } catch (error) {
            toast(error.message);
          }
        });
        row.appendChild(details);
        row.appendChild(remove);
        list.appendChild(row);
      });
    }

    function render() {
      var ledger = expenseStore.getLedger();
      var totals = window.ExpenseLedger.totals(ledger);
      $('fuel-total').textContent = money(totals.fuelCents);
      $('other-total').textContent = money(totals.otherCents);
      $('expense-grand-total').textContent = money(totals.allCents);
      renderPeriods(ledger);
      renderList('fuel-list', 'fuel', ledger.fuel);
      renderList('other-list', 'other', ledger.other);
      var loadError = expenseStore.getLoadError();
      $('expense-status').textContent = loadError ?
        loadError + ' Restore a valid backup before adding or deleting records.' : 'Records save on this device.';
      $('fuel-expense-add').disabled = !!loadError;
      $('other-expense-add').disabled = !!loadError;
      $('expense-backup').disabled = !!loadError;
      $('expense-html').disabled = !!loadError;
      renderTaxGuide();
    }

    function recordError(error) {
      $('expense-status').textContent = error.message + ' The attempted change was not saved.';
      toast(error.message);
    }

    fuelForm.addEventListener('submit', function (event) {
      event.preventDefault();
      try {
        expenseStore.addFuel({
          id: entryId(),
          date: $('fuel-date').value,
          station: $('fuel-station').value,
          litres: $('fuel-litres').value,
          amount: $('fuel-amount').value,
          notes: $('fuel-notes').value,
          createdAt: Date.now()
        });
        fuelForm.reset();
        $('fuel-date').value = todayKey();
        render();
        toast('Fuel receipt added.');
      } catch (error) {
        recordError(error);
      }
    });

    otherForm.addEventListener('submit', function (event) {
      event.preventDefault();
      try {
        expenseStore.addOther({
          id: entryId(),
          date: $('other-date').value,
          category: $('other-category').value,
          description: $('other-description').value,
          amount: $('other-amount').value,
          notes: $('other-notes').value,
          createdAt: Date.now()
        });
        otherForm.reset();
        $('other-date').value = todayKey();
        render();
        toast('Other expense added.');
      } catch (error) {
        recordError(error);
      }
    });

    $('expense-backup').addEventListener('click', async function () {
      try {
        var name = 'cdma-fuel-expenses-' + todayKey() + '.json';
        var result = await saveJsonFile(name, expenseStore.backupText(), false);
        if (result === 'cancelled') return;
        toast(result === 'download' ? 'Expense backup downloaded.' : 'Expense backup saved.');
      } catch (error) {
        toast('Could not save expense backup: ' + error.message);
      }
    });

    $('expense-html').addEventListener('click', async function () {
      if (reportSharing) return;
      reportSharing = true;
      try {
        if (expenseStore.getLoadError()) throw new Error(expenseStore.getLoadError());
        var ledger = expenseStore.getLedger();
        if (!ledger.fuel.length && !ledger.other.length) { toast('No fuel or expense records yet.'); return; }
        var result = await shareHtmlReport('cdma-fuel-expenses-' + todayKey() + '-' + Date.now().toString(36) + '.html',
          window.HtmlReport.expenses(ledger));
        if (result === 'download') toast('Expense HTML report downloaded.');
        else if (result === 'saved') toast('Expense HTML report saved.');
      } catch (error) {
        if (error.name !== 'AbortError' && !/cancel/i.test(String(error.message || ''))) {
          toast('Could not share expense report: ' + error.message);
        }
      } finally {
        reportSharing = false;
      }
    });

    $('expense-restore').addEventListener('click', function () {
      fileInput.value = '';
      fileInput.click();
    });

    fileInput.addEventListener('change', async function () {
      var file = fileInput.files[0];
      if (!file) return;
      try {
        var text = await file.text();
        var imported = window.ExpenseLedger.parse(text);
        var count = imported.fuel.length + imported.other.length;
        if (!window.confirm('Replace all saved fuel and expense records and tax guide entries with ' + count +
            ' expense records and any tax guide entries from this backup? This cannot be undone.')) return;
        expenseStore.restore(text);
        if (taxSelection) loadTaxEntry();
        render();
        toast('Fuel and expense backup restored.');
      } catch (error) {
        toast('Could not restore fuel and expenses: ' + error.message);
      } finally {
        fileInput.value = '';
      }
    });

    $('btn-expenses').addEventListener('click', function () {
      if (!$('fuel-date').value) $('fuel-date').value = todayKey();
      if (!$('other-date').value) $('other-date').value = todayKey();
      if (!$('expense-summary-date').value) $('expense-summary-date').value = todayKey();
      if (!taxSelection) {
        var today = todayKey();
        var month = Number(today.slice(5, 7));
        $('tax-year').value = String(Number(today.slice(0, 4)) - (month < 7 ? 1 : 0));
        $('tax-period').value = 'Q' + (Math.floor(((month + 5) % 12) / 3) + 1);
        loadTaxEntry();
      }
      render();
      if (dialog.parentElement !== document.body) document.body.appendChild(dialog);
      dialog.showModal();
    });
    $('expense-close').addEventListener('click', function () { dialog.close(); });
  })();

  /* ---------- portable route files ---------- */

  (function routeFiles() {
    var imported = null;
    var dialog = $('route-open-dialog');
    var input = $('route-file');
    var saving = false;

    function routeFilename() {
      return 'courier-route-' + dayKey(Date.now()) + '-' + Date.now().toString(36) + '.cdma.json';
    }

    async function saveRoute() {
      if (saving) return;
      saving = true;
      try {
        var data = RL.routeFile(state.stops);
        var name = routeFilename();
        var result = await saveJsonFile(name, data);
        if (result !== 'cancelled') toast(result === 'download' ? 'Route download started. Check your Downloads folder.' :
          'Route saved. You can send this file to another device.');
      } catch (error) {
        toast('Could not save route: ' + error.message);
      } finally {
        saving = false;
      }
    }

    async function shareRoute() {
      if (saving) return;
      saving = true;
      try {
        var data = RL.routeFile(state.stops);
        var name = routeFilename();
        var instructions = 'Open CDMA on your desktop, choose Open route and select the attached .cdma.json file. Save the attachment from your email first.';
        var cap = window.Capacitor;
        if (cap && cap.isNativePlatform && cap.isNativePlatform()) {
          if (!cap.Plugins || !cap.Plugins.Filesystem || !cap.Plugins.Share) {
            throw new Error('Update the CDMA app to share attachments, or use Save route and attach the saved file to an email.');
          }
          var result = await cap.Plugins.Filesystem.writeFile({
            path: name, data: data, directory: 'CACHE', encoding: 'utf8'
          });
          await cap.Plugins.Share.share({
            title: 'CDMA route', text: instructions, files: [result.uri], dialogTitle: 'Choose your email app'
          });
        } else {
          var file = new File([data], name, { type: 'application/json' });
          var shared = false;
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try {
              await navigator.share({ title: 'CDMA route', text: instructions, files: [file] });
              shared = true;
            } catch (shareError) {
              if (shareError.name !== 'NotAllowedError') throw shareError;
            }
          }
          if (!shared) {
            var saved = await saveJsonFile(name, data);
            if (saved !== 'cancelled') toast('Route downloaded. Attach the .cdma.json file from Downloads to your email; on desktop, use Open route.');
          }
        }
      } catch (error) {
        if (error.name !== 'AbortError' && !/cancel/i.test(String(error.message || ''))) {
          toast('Could not share route: ' + error.message);
        }
      } finally {
        saving = false;
      }
    }

    function openRoute(replace) {
      if (!imported) return;
      if (replace && state.stops.length &&
          !window.confirm('Replace all current stops with this route? Save current route first if you need a backup. Your logs and saved addresses will stay.')) return;
      try {
        var stops = RL.mergeRoute(replace ? [] : state.stops, imported, newId);
        var candidate = Object.assign({}, state, {
          stops: stops, nextNum: RL.renumber(stops), calculated: false,
          log: JSON.parse(JSON.stringify(state.log))
        });
        RL.syncJobPlans(candidate.log, stops);
        // Persist before changing the displayed run, so a failed import leaves it intact.
        localStorage.setItem(STORE_KEY, JSON.stringify(candidate));
        state = candidate;
        trackUndo();
      } catch (error) {
        toast('Could not open route: ' + error.message);
        return;
      }
      imported = null;
      dialog.close();
      map.closePopup();
      clearPending();
      renderAll();
      fitAll();
      toast('Route opened. You can edit the stops and save it again.');
    }

    $('btn-route-save').addEventListener('click', saveRoute);
    $('btn-route-share').addEventListener('click', shareRoute);
    $('route-backup').addEventListener('click', saveRoute);
    $('btn-route-open').addEventListener('click', function () { input.value = ''; input.click(); });
    input.addEventListener('change', async function () {
      imported = null;
      var file = input.files[0];
      if (!file) return;
      try {
        imported = RL.routeStops(JSON.parse(await file.text()));
        $('route-open-summary').textContent = file.name + ': ' + imported.length + ' stops. Choose how to open this route.';
        dialog.showModal();
      } catch (error) {
        imported = null;
        toast('Could not open route: ' + error.message);
      }
    });
    $('route-append').addEventListener('click', function () { openRoute(false); });
    $('route-replace').addEventListener('click', function () { openRoute(true); });
    $('route-open-close').addEventListener('click', function () { imported = null; dialog.close(); });
    dialog.addEventListener('close', function () { imported = null; });
  })();

  /* ---------- trial and licence ---------- */

  function trialStart() {
    var v = parseInt(localStorage.getItem(TRIAL_KEY), 10);
    if (!v) {
      v = Date.now();
      try { localStorage.setItem(TRIAL_KEY, String(v)); } catch (e) { /* ignore */ }
    }
    return v;
  }

  function trialLeftMs() {
    return trialStart() + TRIAL_MS - Date.now();
  }

  function isLicensed() {
    return DEMO !== undefined || !!localStorage.getItem(LICENSE_KEY);
  }

  function canUse() {
    return isLicensed() || trialLeftMs() > 0;
  }

  function renderTrial() {
    var chip = $('trial-chip');
    var buy = $('btn-buy');
    if (isLicensed()) {
      chip.textContent = 'Licensed';
      buy.hidden = true;
      return;
    }
    buy.hidden = false;
    var left = trialLeftMs();
    chip.textContent = left > 0 ? 'Trial: ' + fmtDuration(left) + ' left' : 'Trial ended';
  }

  function showModal() {
    $('modal-msg').textContent = '';
    $('modal').hidden = false;
  }

  function requireAccess() {
    if (canUse()) return true;
    showModal();
    return false;
  }

  function openBuy() {
    if (!BUY_URL) { toast('Checkout link is not set up yet.'); return; }
    window.open(BUY_URL, '_blank', 'noopener');
  }

  /* ---------- map ---------- */

  var map = L.map('map', { zoomControl: false }).setView([-25.5, 134], 4);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  function refreshMapSize() {
    map.invalidateSize({ pan: false });
    window.requestAnimationFrame(function () { glLayer.getMaplibreMap().resize(); });
  }
  var glLayer = L.maplibreGL({
    style: OFM_STYLE,
    attribution: '&copy; <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> &copy; OpenMapTiles Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
  }).addTo(map);
  markers.addTo(map);

  var nativePhotos = window.Capacitor && window.Capacitor.isNativePlatform &&
    window.Capacitor.isNativePlatform() && window.Capacitor.Plugins && window.Capacitor.Plugins.MapPhotos;
  var photoThumbnailCache = Object.create(null);
  var photoThumbnailOrder = [];
  var photoThumbnailRequests = Object.create(null);
  var photoThumbnailObserver = null;
  var goodsPhotoBusy = false;

  function updateGoodsPhotoButton() {
    var button = $('btn-goods-photo');
    button.disabled = goodsPhotoBusy;
  }

  async function takeGoodsPhoto(stopId) {
    if (goodsPhotoBusy) return;
    goodsPhotoBusy = true;
    updateGoodsPhotoButton();
    try {
      var result = await nativePhotos.takePhoto();
      if (result && result.cancelled) return;
      if (!result || !result.uri) throw new Error('Could not confirm the photo was saved.');
      if (!stopId) {
        toast('Photo saved to Gallery in Pictures/CDMA. No stop was selected, so it is not attached to a log.');
        return;
      }
      try {
        var entry = attachStopPhoto(stopId, result.uri);
        if ($('log-dialog').open) renderLog();
        toast(entry ? 'Photo added to this stop log.' : 'Photo saved for this stop; it will appear in the log after Out.');
      } catch (error) {
        toast('Photo was saved, but could not be attached: ' + error.message);
      }
    } catch (error) {
      toast((error && error.message) || 'Could not save the photo.');
    } finally {
      goodsPhotoBusy = false;
      updateGoodsPhotoButton();
    }
  }

  function loadPhotoThumbnail(uri) {
    if (photoThumbnailCache[uri]) return Promise.resolve(photoThumbnailCache[uri]);
    if (photoThumbnailRequests[uri]) return photoThumbnailRequests[uri];
    if (typeof nativePhotos.thumbnail !== 'function') {
      return Promise.reject(new Error('Update the CDMA app to view goods photos in the log.'));
    }
    var request = nativePhotos.thumbnail({ uri: uri }).then(function (result) {
      if (!result || !result.base64) throw new Error('No thumbnail was returned.');
      var dataUrl = 'data:image/jpeg;base64,' + result.base64;
      if (photoThumbnailOrder.length >= 30) {
        delete photoThumbnailCache[photoThumbnailOrder.shift()];
      }
      photoThumbnailOrder.push(uri);
      photoThumbnailCache[uri] = dataUrl;
      return dataUrl;
    });
    photoThumbnailRequests[uri] = request;
    request.then(function () { delete photoThumbnailRequests[uri]; }, function () { delete photoThumbnailRequests[uri]; });
    return request;
  }

  function requestPhotoThumbnail(uri, image) {
    if (LogPhotoBackup.isPhotoDataUrl(uri)) {
      if (image.parentNode) image.src = uri;
      return;
    }
    loadPhotoThumbnail(uri).then(function (dataUrl) {
      if (image.parentNode) image.src = dataUrl;
    }).catch(function (error) {
      image.alt = 'Photo preview unavailable';
      image.title = error && error.message ? error.message : 'Could not load photo preview.';
      console.error('Could not load a goods photo preview:', error);
    });
  }

  function watchPhotoThumbnail(uri, image) {
    if (LogPhotoBackup.isPhotoDataUrl(uri)) {
      requestPhotoThumbnail(uri, image);
      return;
    }
    if (!nativePhotos) return;
    if (typeof window.IntersectionObserver !== 'function') {
      requestPhotoThumbnail(uri, image);
      return;
    }
    if (!photoThumbnailObserver) {
      photoThumbnailObserver = new window.IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting && !entry.intersectionRatio) return;
          photoThumbnailObserver.unobserve(entry.target);
          requestPhotoThumbnail(entry.target.getAttribute('data-photo-uri'), entry.target);
        });
      }, { root: $('log-dialog'), rootMargin: '80px' });
    }
    photoThumbnailObserver.observe(image);
  }

  if (nativePhotos) {
    function openGallery(uri) {
      nativePhotos.view({ uri: uri }).catch(function (error) {
        toast((error && error.message) || 'Image saved, but could not open Gallery.');
      });
    }

    $('map-photo-actions').hidden = false;
    updateGoodsPhotoButton();
    $('btn-map-snapshot').addEventListener('click', function () {
      var button = this;
      button.disabled = true;
      document.body.classList.add('snapshotting');
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          nativePhotos.snapshot().then(function (result) {
            document.body.classList.remove('snapshotting');
            button.disabled = false;
            openGallery(result.uri);
          }, function (error) {
            document.body.classList.remove('snapshotting');
            button.disabled = false;
            toast((error && error.message) || 'Could not save the map.');
          });
        });
      });
    });
    $('btn-goods-photo').addEventListener('click', function () { takeGoodsPhoto(photoStopId); });
  }

  // The Liberty style omits house numbers although the tiles carry them, so draw them when zoomed in.
  function addHouseNumbers() {
    var g = glLayer.getMaplibreMap && glLayer.getMaplibreMap();
    if (!g) return;
    function add() {
      if (g.getLayer('house-numbers')) return;
      var font = ['Noto Sans Regular'];
      g.getStyle().layers.some(function (l) {
        if (l.layout && l.layout['text-font']) { font = l.layout['text-font']; return true; }
        return false;
      });
      g.addLayer({
        id: 'house-numbers',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'housenumber',
        minzoom: 17,
        layout: { 'text-field': ['get', 'housenumber'], 'text-font': font, 'text-size': 13, 'text-allow-overlap': false },
        paint: { 'text-color': '#1f2937', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 }
      });
    }
    if (g.isStyleLoaded()) add(); else g.once('load', add);
  }
  addHouseNumbers();

  // Stops saved before this feature have no kind and count as drop-offs.
  function kindOf(s) { return s.kind === 'P' ? 'P' : 'D'; }

  function kindSelect(s) {
    var sel = document.createElement('select');
    sel.className = 'kind-select k-' + kindOf(s).toLowerCase();
    sel.setAttribute('aria-label', 'Pickup or dropoff');
    sel.disabled = !!s.jobId;
    [['P', 'Pickup'], ['D', 'Dropoff']].forEach(function (k) {
      var o = document.createElement('option');
      o.value = k[0];
      o.textContent = k[1];
      if (k[0] === kindOf(s)) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('click', function (ev) { ev.stopPropagation(); });
    sel.addEventListener('change', function () { setKind(s.id, sel.value); });
    return sel;
  }

  function goodsFields(s, onChange) {
    var fields = document.createElement('div');
    fields.className = 'goods-fields';
    [['weightKg', 'Weight (kg)', false], ['items', 'Item count', true]].forEach(function (field) {
      var label = document.createElement('label');
      label.textContent = field[1] + ' (optional)';
      var input = document.createElement('input');
      input.type = 'text';
      input.inputMode = field[2] ? 'numeric' : 'decimal';
      input.placeholder = 'Optional';
      input.value = s[field[0]] == null ? '' : s[field[0]];
      input.setAttribute('aria-label', field[1]);
      input.addEventListener('click', function (ev) { ev.stopPropagation(); });
      var estimateLabel;
      input.addEventListener('input', function () {
        try {
          s[field[0]] = RL.quantity(input.value, field[2]);
          if (!field[2]) {
            s.weightEstimated = false;
            estimateLabel.textContent = '';
          }
          input.setCustomValidity('');
          if (onChange) onChange();
        } catch (error) {
          input.setCustomValidity(error.message);
        }
      });
      input.addEventListener('change', function () {
        if (!input.checkValidity()) { input.reportValidity(); toast(input.validationMessage); }
      });
      label.appendChild(input);
      if (!field[2]) {
        estimateLabel = document.createElement('span');
        estimateLabel.className = 'weight-estimate-label';
        estimateLabel.textContent = s.weightEstimated ? 'Estimated weight, not measured' : '';
        label.appendChild(estimateLabel);
      }
      fields.appendChild(label);
    });
    var payLabel = document.createElement('label');
    payLabel.textContent = 'Pay code for rough estimate (optional)';
    var paySelect = document.createElement('select');
    paySelect.setAttribute('aria-label', 'Pay code for rough estimate');
    [''].concat(RL.PAY_CODES).forEach(function (code) {
      var option = document.createElement('option');
      option.value = code;
      option.textContent = code || 'Not selected';
      paySelect.appendChild(option);
    });
    paySelect.value = s.payCode || '';
    paySelect.addEventListener('click', function (ev) { ev.stopPropagation(); });
    paySelect.addEventListener('change', function () {
      s.payCode = paySelect.value;
      if (onChange) onChange('payCode');
    });
    payLabel.appendChild(paySelect);
    fields.appendChild(payLabel);
    return fields;
  }

  function updateLinkedPayCode(stop) {
    if (!stop.jobId) return;
    state.stops.forEach(function (s) { if (s.jobId === stop.jobId) s.payCode = stop.payCode; });
    state.log.forEach(function (entry) {
      if (entry.jobId !== stop.jobId) return;
      entry.payCode = stop.payCode;
      (entry.jobPlan || []).forEach(function (part) { part.payCode = stop.payCode; });
    });
  }

  function setKind(id, k) {
    var s = state.stops.find(function (x) { return x.id === id; });
    if (!s) return;
    s.kind = k;
    var keep = popupIsOpen;
    map.closePopup();
    save();
    renderAll();
    if (keep) reopenPopup(id);
  }

  // Map markers are numbered 1, 2, 3... per marker, so a merged MP/MD marker uses one number.
  var markerNums = {};

  function pinIcon(s, timeMs, more, topTag, splitKind) {
    var t = TAGS[s.tag];
    var cls = 'pin ' + (state.calculated ? 'sq' : 'ci') + (t.dark ? ' dark' : '') + (s.tag !== 'R' ? ' k-' + kindOf(s).toLowerCase() : '') + (splitKind === 'P' ? ' split-p' : splitKind === 'D' ? ' split-d' : '');
    var time = timeMs ? '<span class="ptime' + (more > 0 ? ' ptime-st' : '') + '">' + fmtTime(timeMs) + '</span>' : '';
    var kb = s.tag !== 'R' ? '<svg class="pk" viewBox="0 0 18 18" role="img" aria-label="' + kindOf(s) + '"><circle cx="9" cy="9" r="8" fill="#fff" stroke="' + (kindOf(s) === 'P' ? '#1f9d55' : '#c62828') + '" stroke-width="2"/><text x="9.4" y="9.6" text-anchor="middle" dominant-baseline="central">' + kindOf(s) + '</text></svg>' : '';
    var bt = TAGS[topTag] || null;
    var stack = more > 0 ? '<span class="pmore"' + (bt ? ' style="background:' + bt.color + ';color:' + (bt.dark ? '#111' : '#fff') + '"' : '') + '>M' + kindOf(s) + (more + 1) + '</span>' : '';
    var number = String(markerNums[s.id] != null ? markerNums[s.id] : s.num == null ? s.tag : s.num);
    return L.divIcon({
      className: '',
      html: '<div class="' + cls + '"><i class="pb" style="background:' + t.color + '"></i><svg class="pn" viewBox="0 0 20 20" role="img" aria-label="Marker ' + number + '"><text x="9.4" y="10" text-anchor="middle" dominant-baseline="central" textLength="' + Math.min(18, number.length * 7) + '" lengthAdjust="spacingAndGlyphs">' + number + '</text></svg>' + kb + time + stack + '</div>',
      iconSize: [24, 24],
      iconAnchor: [splitKind === 'P' ? 28 : splitKind === 'D' ? -4 : 12, 30],
      popupAnchor: [0, -30]
    });
  }

  function navUrl(s) {
    var ua = navigator.userAgent || '';
    var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    // The typed address lets Maps geocode it itself; raw coordinates from search can land on the wrong number or street.
    var addr = String(s.label || '').replace(/`/g, '').trim();
    if (s.tag === 'R' || s.tag === 'F' || s.tag === 'H') addr = addr.replace(/^Rest break:\s*/i, '');
    if (/^Dropped pin/.test(addr)) addr = '';
    var dest = addr ? encodeURIComponent(addr) : s.lat + ',' + s.lon;
    if (ios) return 'https://maps.apple.com/?daddr=' + dest + '&dirflg=d';
    return 'https://www.google.com/maps/dir/?api=1&destination=' + dest + '&travelmode=driving';
  }

  function cleanPhone(v) { return String(v || '').replace(/[^\d+]/g, ''); }

  // Phones only: tablets, iPads and PCs report no "Mobile" token (iPad) or can't place calls. Add ?phone=1 to preview on a PC.
  var CAN_PHONE = /iPhone|Android.*Mobile/.test(navigator.userAgent || '') || /[?&]phone=1/.test(location.search);

  // Asks for the number the first time, then opens the dialler or messages app.
  async function contact(s, scheme) {
    var num = cleanPhone(s.phone);
    if (!num) {
      num = cleanPhone(window.prompt('Customer phone number for this stop:', ''));
      if (!num) return;
      s.phone = num;
      save();
      renderList();
    }
    var url = scheme + num;
    if (scheme === 'wa') {
      // wa.me needs the international number without + or leading zeros; Australian local numbers start with 0.
      var intl = num.charAt(0) === '+' ? num.slice(1) : num.charAt(0) === '0' ? '61' + num.slice(1) : num;
      var a = document.createElement('a');
      a.href = 'https://wa.me/' + intl + '?text=' + encodeURIComponent(smsText(s));
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    if (scheme === 'sms:') {
      try { await openMessageDraft('sms', num, smsText(s)); }
      catch (error) { toast('Could not open the messaging app: ' + error.message); }
      return;
    }
    window.location.href = url;
  }

  // Arrival time is only known after Calculate.
  function smsText(s) {
    var text = 'Hi, your courier is on the way to ' + s.label;
    if (state.calculated) {
      var sched = RL.schedule(state.stops, startPoint(), Date.now(), effSpeed());
      var i = state.stops.indexOf(s);
      if (i >= 0 && sched.items[i]) text += ' with an estimated arrival around ' + fmtTime(sched.items[i].arrive);
    }
    return text + '.';
  }

  // Top-bar Call/SMS act on the next stop, or open the dialler/messages blank for work or other calls.
  function nextStop() {
    for (var i = 0; i < state.stops.length; i++) {
      var s = state.stops[i];
      if (s.tag !== 'R' && s.tag !== 'H') return s;
    }
    return null;
  }
  if (CAN_PHONE) {
    $('btn-call').hidden = false;
    $('btn-sms').hidden = false;
  }
  $('btn-call').addEventListener('click', function () {
    var s = nextStop();
    if (s && s.phone) contact(s, 'tel:'); else window.location.href = 'tel:';
  });
  $('btn-sms').addEventListener('click', async function () {
    var s = nextStop();
    if (s && s.phone) return contact(s, 'sms:');
    try { await openMessageDraft('sms', '', ''); }
    catch (error) { toast('Could not open the messaging app: ' + error.message); }
  });

  // Edits rebuild the markers, so the popup is opened again to let the driver keep editing.
  function reopenPopup(id, selectedId) {
    var tries = 0;
    var timer = setInterval(function () {
      var mk = markerById[id];
      tries++;
      if (mk || tries >= 20) {
        clearInterval(timer);
        if (mk) {
          mk.options.stopId = selectedId || id;
          if (selectedId) mk.options.pickerStopId = id;
          if (mk.isPopupOpen()) mk.closePopup();
          setTimeout(function () { mk.openPopup(); }, 0);
        }
      }
    }, 100);
  }

  function numInput(s, markerStop) {
    var n = document.createElement('input');
    n.type = 'text';
    n.placeholder = ' ';
    n.className = 'num-edit';
    n.value = markerStop ? markerNums[markerStop.id] : s.num;
    n.setAttribute('aria-label', markerStop ? 'Marker number' : 'Stop number');
    n.inputMode = 'numeric';
    n.pattern = '[0-9]*';
    n.maxLength = 3;
    // Tapping the box selects its number so typing replaces it; clearing it here made the keyboard append digits (2 became 20).
    n.addEventListener('focus', function () { setTimeout(function () { n.select(); }, 0); });
    n.addEventListener('click', function (ev) { ev.stopPropagation(); });
    // Commit on Enter or when leaving the box, so the spinner arrows do not rebuild the map and close the popup mid-edit.
    function commit() {
      var v = parseInt(n.value, 10);
      if (markerStop) {
        var current = markerNums[markerStop.id];
        if (!(v >= 1)) { n.value = current; return; }
        if (v === current) return;
        var moved = RL.moveMarker(state.stops, markerNums, current, v);
        if (!moved) {
          n.value = current;
          toast('Cannot move these stops together without changing pickup order or moving Home.');
          return;
        }
        var group = moved.filter(function (stop) { return markerNums[stop.id] === current; });
        group.forEach(function (stop) { stop.lock = true; stop.last = false; });
        var end = moved.indexOf(group[group.length - 1]);
        moved.slice(end + 1).forEach(function (stop) { if (stop.tag !== 'H') stop.lock = false; });
        state.stops = moved.slice(0, end + 1).concat(RL.sortByTiers(moved.slice(end + 1), group[group.length - 1], true));
        state.nextNum = RL.renumber(state.stops);
        map.closePopup();
        save();
        renderAll();
        if (markerNums[markerStop.id] !== v) toast('Marker number adjusted to ' + markerNums[markerStop.id] + ' to preserve the route order.');
        reopenPopup(markerStop.id, s.id);
        return;
      }
      if (!(v >= 1)) { n.value = s.num; return; }
      if (v === s.num) return;
      // Move the stop to slot v, shift the others and renumber so no number repeats.
      var from = state.stops.indexOf(s);
      if (from < 0) return;
      state.stops.splice(from, 1);
      var at = 0, seen = 0;
      while (at < state.stops.length && seen < v - 1) {
        seen++;
        at++;
      }
      state.stops.splice(at, 0, s);
      s.lock = true;
      s.last = false;
      state.stops = RL.pickupOrder(state.stops);
      at = state.stops.indexOf(s);
      // Stops after the moved one are re-sorted nearest-first from it; their old fixed slots are freed so the sort works first time.
      state.stops.slice(at + 1).forEach(function (x) { if (x.tag !== 'H') x.lock = false; });
      // Stops after the moved one are re-sorted nearest-first from it, so the route does not zigzag back.
      state.stops = state.stops.slice(0, at + 1).concat(RL.sortByTiers(state.stops.slice(at + 1), s, true));
      state.nextNum = RL.renumber(state.stops);
      if (s.num !== v) toast('Stop number adjusted to ' + s.num + ' to preserve the route order.');
      map.closePopup();
      save();
      renderAll();
      reopenPopup(s.id);
    }
    n.addEventListener('blur', commit);
    n.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); n.blur(); }
    });
    return n;
  }

  function overlappingStops(stop) {
    var marker = markerById[stop.id];
    if (!marker) return [];
    var nearby = state.stops.filter(function (candidate) {
      return markerById[candidate.id] === marker;
    });
    if (kindOf(stop) !== 'P') return nearby;
    var linked = [];
    nearby.forEach(function (pickup) {
      if (kindOf(pickup) !== 'P' || !pickup.jobId) return;
      state.stops.forEach(function (candidate) {
        if (candidate.jobId === pickup.jobId && kindOf(candidate) === 'D' && nearby.indexOf(candidate) < 0 && linked.indexOf(candidate) < 0) {
          linked.push(candidate);
        }
      });
    });
    return nearby.concat(linked);
  }

  var activeOverlappingStopMenu = null;
  var activeOverlappingStopToggle = null;

  function closeOverlappingStopMenu() {
    if (activeOverlappingStopMenu && activeOverlappingStopMenu.parentNode) {
      activeOverlappingStopMenu.parentNode.removeChild(activeOverlappingStopMenu);
    }
    if (activeOverlappingStopToggle) activeOverlappingStopToggle.setAttribute('aria-expanded', 'false');
    activeOverlappingStopMenu = null;
    activeOverlappingStopToggle = null;
  }

  function overlappingStopPicker(stop, selectedStop) {
    var nearby = overlappingStops(stop);
    if (kindOf(stop) === 'P') {
      nearby = nearby.filter(function (candidate) { return kindOf(candidate) === 'D'; });
      if (nearby.length < 2) return null;
    } else if (nearby.length < 2) return null;
    selectedStop = selectedStop || stop;
    var picker = document.createElement('div');
    picker.className = 'overlapping-stops';
    var count = document.createElement('span');
    count.textContent = nearby.length + ' stops';
    picker.appendChild(count);
    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'overlapping-stop-toggle';
    toggle.setAttribute('aria-haspopup', 'menu');
    toggle.setAttribute('aria-expanded', 'false');
    function optionText(candidate, includeAddress) {
      return (candidate.num == null ? 'No order' : '#' + candidate.num) +
        ' ' + candidate.tag + ' ' + (kindOf(candidate) === 'P' ? 'Pickup' : 'Dropoff') +
        (candidate.jobName ? ' | ' + candidate.jobName : '') +
        (openEntryFor(candidate.id) ? ' | Arrived' : '') +
        (includeAddress ? ' | ' + candidate.label : '');
    }
    toggle.textContent = optionText(selectedStop, false);
    toggle.addEventListener('click', function (event) {
      event.stopPropagation();
      if (activeOverlappingStopToggle === toggle) {
        closeOverlappingStopMenu();
        return;
      }
      closeOverlappingStopMenu();
      var menu = document.createElement('div');
      menu.className = 'overlapping-stop-menu';
      menu.setAttribute('role', 'menu');
      nearby.forEach(function (candidate) {
        var option = document.createElement('button');
        option.type = 'button';
        option.value = candidate.id;
        option.className = 'overlapping-stop-option';
        option.textContent = optionText(candidate, false);
        option.setAttribute('role', 'menuitem');
        option.setAttribute('aria-current', candidate.id === selectedStop.id ? 'true' : 'false');
        option.addEventListener('click', function (clickEvent) {
          clickEvent.stopPropagation();
          closeOverlappingStopMenu();
          var marker = markerById[stop.id];
          var popup = marker && marker.getPopup();
          if (!marker || !popup || !marker.isPopupOpen()) {
            reopenPopup(stop.id);
            return;
          }
          marker.options.stopId = candidate.id;
          marker.options.pickerStopId = stop.id;
          photoStopId = candidate.id;
          popup.setContent(popupFor(candidate, stop));
          if (nativePhotos) updateGoodsPhotoButton();
        });
        menu.appendChild(option);
      });
      picker.appendChild(menu);
      activeOverlappingStopMenu = menu;
      activeOverlappingStopToggle = toggle;
      toggle.setAttribute('aria-expanded', 'true');
      document.addEventListener('click', closeOverlappingStopMenu, { once: true });
    });
    picker.appendChild(toggle);
    return picker;
  }

  function popupNotesButton(address) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'popup-notes';
    button.textContent = 'Add / Edit note';
    button.addEventListener('click', function () { addressNotes.open(address, true); });
    return button;
  }

  function showStopInOrderList(id) {
    var index = state.stops.findIndex(function (stop) { return stop.id === id; });
    var row = $('list').children[index];
    if (index < 0 || !row) {
      toast('This stop is no longer in the order list.');
      return;
    }
    cancelAddressEdit();
    map.closePopup();
    $('app').classList.add('open');
    $('btn-wide').textContent = 'Hide panel';
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'start' });
  }

  function showJobDetails(s) {
    var body = $('job-details-body');
    body.textContent = '';
    var stops = kindOf(s) === 'P' ? sharedPickupStops(s) : [s];
    if (s.jobId) {
      var jobStops = state.stops.filter(function (stop) { return stop.jobId === s.jobId && stop.tag !== 'R'; });
      if (jobStops.length > 1) {
        stops = jobStops.filter(function (stop) { return kindOf(stop) === 'P'; })
          .concat(jobStops.filter(function (stop) { return kindOf(stop) !== 'P'; }));
      }
    }
    stops.forEach(function (stop, index) {
      var pickup = kindOf(stop) === 'P' ? stop : null;
      if (!pickup && stop.jobId) {
        pickup = state.stops.find(function (candidate) {
          return candidate.jobId === stop.jobId && kindOf(candidate) === 'P';
        }) || state.log.find(function (entry) {
          return entry.jobId === stop.jobId && entry.kind === 'P' && !entry.cancelled;
        });
        if (!pickup) {
          var planEntry = state.log.find(function (entry) {
            return entry.jobId === stop.jobId && Array.isArray(entry.jobPlan);
          });
          if (planEntry) pickup = planEntry.jobPlan.find(function (candidate) {
            return candidate.kind === 'P' && !candidate.cancelled;
          });
        }
      }
      var values = [
        ['Job', stop.jobName],
        ['Business name / job number', stop.companyJobNumber],
        ['Pickup address', pickup && pickup.label]
      ];
      if (kindOf(stop) === 'D') values.push(['Drop-off address', stop.label]);
      values.push(['Items', stop.items], ['Weight', stop.weightKg == null || stop.weightKg === '' ? '' : (stop.weightEstimated ? 'Estimated ' : '') + stop.weightKg + ' kg']);
      values.forEach(function (value, valueIndex) {
        var term = document.createElement('dt');
        if (index && !valueIndex) term.className = 'job-details-next';
        term.textContent = value[0];
        var detail = document.createElement('dd');
        detail.textContent = value[1] == null || value[1] === '' ? 'Not recorded' : String(value[1]);
        body.appendChild(term);
        body.appendChild(detail);
      });
    });
    var dialog = $('job-details-dialog');
    if (dialog.parentNode !== document.body) document.body.appendChild(dialog);
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  function stopPriceText(s) {
    if (s.tag === 'R' || s.tag === 'F' || s.tag === 'H') return '';
    try { if (localStorage.getItem('crm.payVisible') !== '1') return ''; } catch (error) { return ''; }
    var cents = payStopMap(resolveLogDay(state.logDate, Date.now()))[s.id];
    return typeof cents === 'number' && isFinite(cents) ? 'Est. A$' + (cents / 100).toFixed(2) : '';
  }

  function popupFor(s, pickerStop) {
    var box = document.createElement('div');
    var picker = overlappingStopPicker(pickerStop || s, s);
    if (picker) box.appendChild(picker);
    var more = document.createElement('details');
    more.className = 'popup-more';
    var moreTitle = document.createElement('summary');
    moreTitle.textContent = 'Edit / More';
    more.appendChild(moreTitle);
    var moreBody = document.createElement('div');
    moreBody.className = 'popup-more-body';
    var numRow = document.createElement('div');
    numRow.className = 'num-row';
    numRow.appendChild(numInput(s, pickerStop || s));
    var numLbl = document.createElement('span');
    numLbl.textContent = 'Edit marker number';
    numRow.appendChild(numLbl);
    var typeBadge = document.createElement('b');
    typeBadge.className = 'popup-type';
    typeBadge.textContent = s.tag;
    typeBadge.setAttribute('aria-label', 'Stop type ' + s.tag);
    typeBadge.style.background = TAGS[s.tag].color;
    typeBadge.style.color = TAGS[s.tag].dark ? '#111' : '#fff';
    numRow.appendChild(typeBadge);
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'popup-close';
    close.setAttribute('aria-label', 'Close popup');
    close.textContent = '\u00d7';
    close.addEventListener('click', function () { map.closePopup(); });
    numRow.appendChild(close);
    box.appendChild(numRow);
    var addr = document.createElement('div');
    addr.className = 'popup-address';
    addr.textContent = s.label;
    box.appendChild(addr);
    if (s.tag !== 'R' && s.tag !== 'H') {
      var jobRow = document.createElement('div');
      jobRow.className = 'popup-job-row';
      var jobTitle = document.createElement('b');
      jobTitle.className = 'popup-job-title';
      jobTitle.textContent = (s.jobName ? s.jobName + ' - ' : '') + (kindOf(s) === 'P' ? 'Pickup' : 'Dropoff');
      jobRow.appendChild(jobTitle);
      var popupPrice = stopPriceText(s);
      if (popupPrice) {
        var priceEl = document.createElement('span');
        priceEl.className = 'stop-price';
        priceEl.textContent = popupPrice;
        jobRow.appendChild(priceEl);
      }
      var jobDetails = document.createElement('button');
      jobDetails.type = 'button';
      jobDetails.className = 'popup-job-details';
      jobDetails.textContent = 'Job Details';
      jobDetails.addEventListener('click', function () { showJobDetails(s); });
      var jobActions = document.createElement('div');
      jobActions.className = 'popup-job-actions';
      jobActions.appendChild(jobDetails);
      var toList = document.createElement('button');
      toList.type = 'button';
      toList.className = 'popup-to-list';
      toList.textContent = 'List';
      toList.setAttribute('aria-label', 'Jump to this stop in the Order list');
      toList.addEventListener('click', function () { showStopInOrderList(s.id); });
      jobActions.appendChild(toList);
      var quickDelete = document.createElement('button');
      quickDelete.type = 'button';
      quickDelete.className = 'popup-quick-delete';
      quickDelete.textContent = 'Delete';
      quickDelete.addEventListener('click', function () { deleteStop(s.id); });
      jobActions.appendChild(quickDelete);
      jobRow.appendChild(jobActions);
      box.appendChild(jobRow);
    }
    var inEntry = openEntryFor(s.id);
    if (inEntry) {
      var inLine = document.createElement('div');
      inLine.className = 'popup-in';
      inLine.appendChild(document.createTextNode('In '));
      var tin = document.createElement('input');
      tin.type = 'time';
      tin.setAttribute('aria-label', 'Change the arrival time');
      var d0 = new Date(inEntry.inAt);
      tin.value = String(d0.getHours()).padStart(2, '0') + ':' + String(d0.getMinutes()).padStart(2, '0');
      tin.addEventListener('change', function () {
        var p = tin.value.split(':');
        if (p.length < 2) return;
        var d = new Date(inEntry.inAt);
        d.setHours(parseInt(p[0], 10), parseInt(p[1], 10), 0, 0);
        inEntry.inAt = d.getTime();
        save();
        toast('In time set to ' + fmtTime(inEntry.inAt));
      });
      inLine.appendChild(tin);
      moreBody.appendChild(inLine);
    }
    var controls = document.createElement('div');
    controls.className = 'popup-controls';
    if (s.tag !== 'R') controls.appendChild(kindSelect(s));
    if (s.tag !== 'R' || RL.hasCoords(s)) {
      var tsel = document.createElement('select');
      tsel.className = 'popup-tag';
      tsel.setAttribute('aria-label', 'Change stop type and recalculate');
      tsel.style.background = TAGS[s.tag].color;
      tsel.style.color = TAGS[s.tag].dark ? '#111' : '#fff';
      ['SC', 'EX', 'VIP', 'P'].concat(['R', 'F', 'H'].indexOf(s.tag) >= 0 ? [s.tag] : []).forEach(function (k) {
        var o = document.createElement('option');
        o.value = k;
        o.textContent = k;
        if (k === s.tag) o.selected = true;
        tsel.appendChild(o);
      });
      tsel.addEventListener('change', function () { changeTag(s.id, tsel.value, true); reopenPopup(s.id); });
      controls.appendChild(tsel);
    }
    var estRow = document.createElement('div');
    estRow.className = 'popup-est';
    estRow.appendChild(document.createTextNode(s.tag === 'R' ? 'Break ' : 'EST '));
    var esel = document.createElement('select');
    esel.setAttribute('aria-label', 'Time at this stop');
    [5, 10, 15, 30, 60, 120].concat(s.est && [5, 10, 15, 30, 60, 120].indexOf(s.est) < 0 ? [s.est] : []).sort(function (a, b) { return a - b; }).forEach(function (m) {
      var o = document.createElement('option');
      o.value = m;
      o.textContent = m === 60 ? '1 hour' : m === 120 ? '2 hours' : m + ' min';
      if (m === s.est) o.selected = true;
      esel.appendChild(o);
    });
    esel.addEventListener('change', function () {
      s.est = parseInt(esel.value, 10);
      save();
      renderAll();
      reopenPopup(s.id);
    });
    estRow.appendChild(esel);
    controls.appendChild(estRow);
    moreBody.appendChild(controls);
    var acts = document.createElement('div');
    acts.className = 'popup-actions';
    var go = document.createElement('a');
    go.href = navUrl(s);
    go.target = '_blank';
    go.rel = 'noopener';
    go.textContent = 'GO';
    go.className = 'popup-go';
    var del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'Delete';
    del.addEventListener('click', function () { deleteStop(s.id); });
    var next = document.createElement('button');
    next.type = 'button';
    next.textContent = 'First';
    next.className = 'next';
    next.addEventListener('click', function () { makeNext(s.id); });
    var arr = document.createElement('button');
    arr.type = 'button';
    arr.className = 'next';
    arr.textContent = openEntryFor(s.id) ? 'Out' : 'Arrive';
    arr.addEventListener('click', function () { stampStop(s, arr); });
    if (s.tag !== 'R') {
      var editAddress = document.createElement('button');
      editAddress.type = 'button';
      editAddress.textContent = 'Edit address';
      editAddress.addEventListener('click', function () { startEdit(s); });
      acts.appendChild(editAddress);
    }
    if (s.tag !== 'R' && CAN_PHONE) {
      [['Call', 'tel:'], ['SMS', 'sms:']].forEach(function (p) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = p[0];
        b.addEventListener('click', function () { contact(s, p[1]); });
        acts.appendChild(b);
      });
    }
    acts.appendChild(next);
    var last = document.createElement('button');
    last.type = 'button';
    last.textContent = 'Make last';
    last.addEventListener('click', function () { makeLast(s.id); });
    if (s.tag !== 'H') acts.appendChild(last);
    acts.appendChild(del);
    var row = document.createElement('div');
    row.className = 'popup-row';
    row.appendChild(acts);
    moreBody.appendChild(row);
    more.appendChild(moreBody);
    var primary = document.createElement('div');
    primary.className = 'popup-primary';
    primary.appendChild(arr);
    primary.appendChild(go);
    box.appendChild(primary);
    var secondary = document.createElement('div');
    secondary.className = 'popup-secondary';
    if (s.tag !== 'R' && s.tag !== 'H' && kindOf(s) === 'P' && RL.hasCoords(s)) {
      var addDrop = document.createElement('button');
      addDrop.type = 'button';
      addDrop.className = 'popup-add-drop';
      addDrop.textContent = 'Add another drop off';
      addDrop.addEventListener('click', function () { addJobFromPickup(s.id); });
      secondary.appendChild(addDrop);
    }
    if (s.tag !== 'R' || RL.hasCoords(s)) secondary.appendChild(popupNotesButton(s.label));
    if (nativePhotos) {
      var photo = document.createElement('button');
      photo.type = 'button';
      photo.className = 'popup-goods-photo';
      photo.textContent = 'Goods photo';
      photo.addEventListener('click', function () { takeGoodsPhoto(s.id); });
      secondary.appendChild(photo);
    }
    if (secondary.children.length) box.appendChild(secondary);
    box.appendChild(more);
    more.addEventListener('toggle', function () {
      var marker = markerById[s.id];
      var popup = marker && marker.getPopup();
      if (popup && popup.isOpen()) {
        // Keep this DOM when resizing; function-based Leaflet content would rebuild and close More.
        popup.setContent(box);
        positionMapPopup(popup);
        if (more.open) {
          var popupElement = popup.getElement();
          var content = popupElement && popupElement.querySelector('.leaflet-popup-content');
          if (content) {
            var contentRect = content.getBoundingClientRect();
            var moreRect = more.getBoundingClientRect();
            content.scrollTop += Math.max(0, Math.min(moreRect.top - contentRect.top, moreRect.bottom - contentRect.bottom));
          }
        }
      }
    });
    return box;
  }

  function renderMap() {
    markers.clearLayers();
    markerById = {};
    if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    var path = [];
    var pickupMarkers = new Map();
    markerNums = {};
    var markerSeq = 0;
    var pointKinds = new Map();
    var pickupDeliveries = new Map();
    state.stops.forEach(function (stop) {
      if (stop.jobId && kindOf(stop) === 'D' && stop.tag !== 'H' && stop.tag !== 'R') {
        pickupDeliveries.set(stop.jobId, (pickupDeliveries.get(stop.jobId) || 0) + 1);
      }
      if (stop.tag === 'H' || stop.tag === 'R' || !RL.hasCoords(stop)) return;
      var pointKey = JSON.stringify([stop.lat, stop.lon]);
      var kinds = pointKinds.get(pointKey) || {};
      kinds[kindOf(stop)] = true;
      pointKinds.set(pointKey, kinds);
    });
    function markerKeys(stop) {
      var type = kindOf(stop);
      var keys = [JSON.stringify(['point', type, stop.lat, stop.lon])];
      var address = String(stop.label || '').trim().replace(/\s+/g, ' ').toLowerCase();
      if (address) keys.push(JSON.stringify(['address', type, address]));
      return keys;
    }
    if (state.calculated && gps) path.push([gps.lat, gps.lon]);
    var sched = state.calculated ? RL.schedule(state.stops, startPoint(), Date.now(), effSpeed()) : null;
    state.stops.forEach(function (s, i) {
      if (!RL.hasCoords(s)) return;
      path.push([s.lat, s.lon]);
      var keys = s.tag !== 'H' && s.tag !== 'R' ? markerKeys(s) : [];
      var pickupCount = keys.length && kindOf(s) === 'P' ? Math.max(1, pickupDeliveries.get(s.jobId) || 0) : 1;
      var kindsAtPoint = pointKinds.get(JSON.stringify([s.lat, s.lon]));
      var splitKind = kindsAtPoint && kindsAtPoint.P && kindsAtPoint.D ? kindOf(s) : null;
      var existing = null;
      for (var keyIndex = 0; keyIndex < keys.length && !existing; keyIndex++) {
        existing = pickupMarkers.get(keys[keyIndex]);
      }
      if (existing) {
        markerById[s.id] = existing;
        markerNums[s.id] = markerNums[existing.options.firstStop.id];
        existing.options.stackCount = (existing.options.stackCount || 0) + pickupCount;
        var rank = { VIP: 4, P: 3, EX: 2, SC: 1 };
        var top = existing.options.stackTag || existing.options.firstStop.tag;
        if ((rank[s.tag] || 0) > (rank[top] || 0)) top = s.tag;
        existing.options.stackTag = top;
        existing.setIcon(pinIcon(existing.options.firstStop, existing.options.firstTime, existing.options.stackCount, top, existing.options.splitKind));
        existing.setZIndexOffset(1000 * existing.options.stackCount + (kindOf(s) === 'D' ? 1 : 0));
        keys.forEach(function (key) { pickupMarkers.set(key, existing); });
        return;
      }
      var openedStopId = null;
      var firstTime = sched && sched.items[i].arrive;
      markerSeq++;
      markerNums[s.id] = markerSeq;
      var mk = L.marker([s.lat, s.lon], { icon: pinIcon(s, firstTime, pickupCount - 1, pickupCount > 1 ? s.tag : null, splitKind) }).bindPopup(function () {
        var active = state.stops.find(function (stop) { return stop.id === mk.options.stopId; });
        var pickerStop = state.stops.find(function (stop) { return stop.id === mk.options.pickerStopId; });
        return popupFor(active || s, pickerStop || active || s);
      }, {
        autoPan: false,
        closeButton: false,
        maxWidth: Math.min(300, Math.max(180, map.getSize().x - 90)),
        className: 'stop-marker-popup'
      }).addTo(markers);
      mk.options.stopId = s.id;
      mk.options.pickerStopId = s.id;
      mk.options.firstStop = s;
      mk.options.firstTime = firstTime;
      mk.options.splitKind = splitKind;
      mk.options.stackCount = pickupCount - 1;
      mk.options.stackTag = pickupCount > 1 ? s.tag : null;
      if (pickupCount > 1) mk.setZIndexOffset(1000 * (pickupCount - 1));
      mk.on('popupopen', function () {
        openedStopId = mk.options.stopId;
        photoStopId = openedStopId;
        if (nativePhotos) updateGoodsPhotoButton();
      });
      mk.on('popupclose', function () {
        if (photoStopId === openedStopId) {
          photoStopId = null;
          if (nativePhotos) updateGoodsPhotoButton();
        }
      });
      markerById[s.id] = mk;
      keys.forEach(function (key) { pickupMarkers.set(key, mk); });
    });
    if (state.calculated && path.length > 1) {
      routeLine = L.polyline(path, { color: '#7fb2ff', weight: 4, opacity: 0.85 }).addTo(map);
      roadRoute(path);
    }
  }

  // Replaces the straight legs with the real road route from OSRM; the straight line stays if it is unreachable.
  var roadCache = {};
  var roadSeq = 0;
  function roadRoute(path) {
    var key = path.map(function (p) { return p[1].toFixed(5) + ',' + p[0].toFixed(5); }).join(';');
    var seq = ++roadSeq;
    function draw(coords) {
      if (seq !== roadSeq || !routeLine) return;
      map.removeLayer(routeLine);
      routeLine = L.polyline(coords, { color: '#9b59d0', weight: 5, opacity: 0.85 }).addTo(map);
    }
    if (roadCache[key]) { draw(roadCache[key]); return; }
    if (path.length > 80) return;
    function load(tries) {
      fetch('https://router.project-osrm.org/route/v1/driving/' + key + '?overview=full&geometries=geojson').then(function (r) { return r.json(); }).then(function (j) {
        if (!j.routes || !j.routes[0]) throw new Error('no route');
        roadCache[key] = j.routes[0].geometry.coordinates.map(function (c) { return [c[1], c[0]]; });
        draw(roadCache[key]);
      }).catch(function () { if (tries > 0 && seq === roadSeq) setTimeout(function () { load(tries - 1); }, 3000); });
    }
    load(5);
  }

  function fitAll() {
    var pts = state.stops.filter(RL.hasCoords).map(function (s) { return [s.lat, s.lon]; });
    if (gps) pts.push([gps.lat, gps.lon]);
    if (pts.length === 1) map.setView(pts[0], 15);
    else if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40] });
  }

  // After Calculate, frame the driver and the next few stops so one far-away stop does not zoom the map out.
  function fitNext() {
    var pts = state.stops.filter(function (s) { return s.tag !== 'H' && RL.hasCoords(s); }).slice(0, 6).map(function (s) { return [s.lat, s.lon]; });
    if (gps) pts.push([gps.lat, gps.lon]);
    if (pts.length === 1) map.setView(pts[0], 15);
    else if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
  }

  // Circle marker for an address picked from search; the added stop replaces it.
  function markFound(lat, lon) {
    if (tempMarker) map.removeLayer(tempMarker);
    var t = TAGS[tag] || TAGS.SC;
    tempMarker = L.marker([lat, lon], {
      icon: L.divIcon({
        className: '',
        html: '<div class="pin' + (t.dark ? ' dark' : '') + '"><i class="pb" style="background:' + t.color + '"></i><b class="pn">+</b><span class="px">&times;</span></div>',
        iconSize: [24, 24],
        iconAnchor: [12, 30]
      }),
      draggable: true
    }).addTo(map);
    var px = tempMarker.getElement() && tempMarker.getElement().querySelector('.px');
    if (px) {
      L.DomEvent.disableClickPropagation(px);
      // A finger on the X must cancel, not start a marker drag (touch devices).
      L.DomEvent.on(px, 'touchstart mousedown pointerdown', L.DomEvent.stopPropagation);
      var cancelPin = function (ev) { L.DomEvent.stop(ev); map.closePopup(); clearPending(); };
      px.addEventListener('click', cancelPin);
      L.DomEvent.on(px, 'touchend', cancelPin);
    }
    tempMarker.on('dragend', function () {
      var p = tempMarker.getLatLng();
      dropAt(+p.lat.toFixed(6), +p.lng.toFixed(6), true);
    });
    tempMarker.bindPopup(function () {
      var box = document.createElement('div');
      var addr = document.createElement('div');
      addr.textContent = pending ? pending.label : '';
      box.appendChild(addr);
      if (pending && pending.label) box.appendChild(popupNotesButton(pending.label));
      var row = document.createElement('div');
      row.className = 'popup-actions';
      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'next';
      add.textContent = 'ADD stop';
      add.addEventListener('click', function () { map.closePopup(); addStop(); });
      if (DEMO !== undefined) {
        var setStart = document.createElement('button');
        setStart.type = 'button';
        setStart.className = 'next';
        setStart.textContent = 'Set driver location';
        setStart.addEventListener('click', function () {
          if (!pending) { toast('Drop a pin first.'); return; }
          var point = { lat: pending.lat, lon: pending.lon };
          map.closePopup();
          clearPending();
          try { setDemoStart(point.lat, point.lon); } catch (err) {
            toast('Could not set driver location: ' + (err && err.message ? err.message : err));
          }
        });
        L.DomEvent.disableClickPropagation(setStart);
        row.appendChild(setStart);
      }
      var cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', function () { map.closePopup(); clearPending(); });
      row.appendChild(add);
      row.appendChild(cancel);
      box.appendChild(row);
      return box;
    }, { autoPan: false });
  }

  // Picks a point on the map; the marker can then be dragged to adjust it.
  function dropAt(lat, lon, keepMarker) {
    setPending('Dropped pin (' + lat + ', ' + lon + ')', lat, lon);
    if (!keepMarker) markFound(lat, lon);
    reverse(lat, lon).then(function (r) {
      if (pending && pending.lat === lat && pending.lon === lon && r && r.display_name) {
        setPending(r.display_name, lat, lon);
      }
    }).catch(function () { /* keep the coordinate label */ });
  }

  function clearPending() {
    pending = null;
    if (tempMarker) { map.removeLayer(tempMarker); tempMarker = null; }
    $('selected').textContent = 'Search an address, or tap the map to drop a pin.';
    $('selected').classList.remove('has');
    $('selected-notes').textContent = '';
  }

  function setPending(label, lat, lon) {
    pending = { label: label, lat: lat, lon: lon };
    $('selected').textContent = 'Selected: ' + label;
    $('selected').classList.add('has');
    addressNotes.mount($('selected-notes'), label);
  }

  /* ---------- search ---------- */

  function normalizeAddress(text) {
    return String(text || '').replace(/^(\d+[a-z]?(?:[\/-]\d+[a-z]?)?)\s*,\s*(?=[a-z])/i, '$1 ');
  }

  // Photon is a shared free server, so search only runs on the Search button or a spoken address.
  function photon(url) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 6000);
    return fetch(url, ctl ? { signal: ctl.signal } : undefined).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }, function (err) { clearTimeout(timer); throw err; });
  }

  // Photon rarely has house numbers; Nominatim often does, so it is asked when the typed number was not found.
  function nominatimNumber(q, num) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=au&q=' + encodeURIComponent(q);
    return fetch(url, ctl ? { signal: ctl.signal } : undefined).then(function (r) { clearTimeout(timer); return r.json(); }).then(function (list) {
      return list.filter(function (x) {
        return x.address && String(x.address.house_number || '').toLowerCase() === num.toLowerCase() && streetInQuery(x.address.road, q);
      }).map(function (x) { return { display_name: normalizeAddress(x.display_name.replace(/, Australia$/, '')), lat: parseFloat(x.lat), lon: parseFloat(x.lon), exact: true }; });
    }).catch(function () { clearTimeout(timer); return []; });
  }

  function featureLabel(p) {
    var street = [p.housenumber, p.street].filter(Boolean).join(' ');
    var place = p.suburb || p.district || p.city || p.town || p.locality || '';
    var parts = [p.name, street, place, p.state, p.postcode].filter(Boolean);
    return normalizeAddress(parts.filter(function (v, i) { return parts.indexOf(v) === i; }).join(', '));
  }

  function biasPoint() {
    if (gps) return gps;
    if (map.getZoom() >= 8) { var c = map.getCenter(); return { lat: c.lat, lon: c.lng }; }
    return { lat: -31.95, lon: 115.86 };
  }

  // local=true restricts to about 60 km around the driver, so matches in other states cannot crowd out nearby ones.
  function photonSearch(text, local) {
    var b = biasPoint();
    var r = local === true ? 0.6 : local;
    var box = r ? [b.lon - r, b.lat - r, b.lon + r, b.lat + r].map(function (n) { return n.toFixed(4); }).join(',') : AU_BBOX;
    var url = PHOTON + '/api/?limit=10&lang=en&bbox=' + box + '&lat=' + b.lat + '&lon=' + b.lon + '&location_bias_scale=0.5&q=' + encodeURIComponent(text);
    return photon(url).then(function (j) { return j.features || []; });
  }

  function photonNearFirst(text) {
    return photonSearch(text, 0.6).then(function (f) {
      if (f.length) return f;
      return photonSearch(text, 3).then(function (g) { return g.length ? g : photonSearch(text, false); });
    });
  }

  // Leading street number, e.g. "12 beacon way" or "3/12 beacon way".
  function numOf(q) {
    var m = q.trim().match(/^(\d+[a-z]?(?:[\/-]\d+[a-z]?)?)\s+\D/i);
    return m ? m[1] : '';
  }

  var ADDR_API = 'https://crm-address.morrowbytesoftware.workers.dev/addr';
  var STATE_CODES = { 'Western Australia': 'WA', 'New South Wales': 'NSW', 'Victoria': 'VIC', 'Queensland': 'QLD', 'South Australia': 'SA', 'Tasmania': 'TAS', 'Northern Territory': 'NT', 'Australian Capital Territory': 'ACT' };

  // Exact house point from the cloud address database; resolves to [] when missing or slow.
  function cloudAddress(res, num, q) {
    var r = res.filter(function (x) { return x.approx && x.street; })[0];
    if (!r || typeof fetch !== 'function') return Promise.resolve([]);
    var state = r.state || 'WA';
    // Photon often labels metro streets with just the city, so suburb candidates also come from the typed text.
    var cands = [];
    if (r.suburb) cands.push(r.suburb);
    var words = String(q || '').toLowerCase().replace(/\b(wa|nsw|vic|qld|sa|tas|nt|act)\b/gi, ' ').replace(/\b\d{3,4}\b/g, ' ').replace(/\s+/g, ' ').trim().split(' ');
    if (words.length >= 2) cands.push(words.slice(-2).join(' '));
    if (words.length) cands.push(words[words.length - 1]);
    var seen = {};
    cands = cands.filter(function (s) {
      s = String(s).trim();
      return s && !seen[s.toLowerCase()] && (seen[s.toLowerCase()] = 1) && r.street.toLowerCase().indexOf(s.toLowerCase()) < 0;
    });
    function tryAt(i) {
      if (i >= cands.length) return Promise.resolve([]);
      var ctl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 4000);
      var url = ADDR_API + '?state=' + state + '&suburb=' + encodeURIComponent(cands[i]) + '&street=' + encodeURIComponent(r.street) + '&num=' + encodeURIComponent(num);
      return fetch(url, ctl ? { signal: ctl.signal } : undefined).then(function (x) { clearTimeout(timer); return x.json(); }).then(function (j) {
        if (!j || !j.exact) return tryAt(i + 1);
        var sub = cands[i].replace(/(^|\s)\w/g, function (c) { return c.toUpperCase(); });
        return [{ display_name: num + ' ' + r.street + ', ' + sub + ' ' + state + ' ' + j.postcode, lat: j.lat, lon: j.lon, exact: true, num: num, street: r.street }];
      }).catch(function () { clearTimeout(timer); return tryAt(i + 1); });
    }
    return tryAt(0);
  }

  // The typed text must contain the street name, or "5 discovery dr" could go exact on a nearby "5 Colonial Drive".
  function streetInQuery(street, q) {
    var w = String(street || '').toLowerCase().split(/\s+/)[0];
    return !w || String(q || '').toLowerCase().indexOf(w) >= 0;
  }

  // Photon often lacks the house number, so a street hit gets the typed number and is flagged approximate.
  function toResults(features, num, q) {
    var res = features.map(function (f) {
      var p = f.properties;
      var r = { display_name: featureLabel(p), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
      if (num && !p.housenumber && p.osm_key === 'highway') { r.display_name = num + ' ' + r.display_name; r.approx = true; r.street = p.name; r.num = num; r.suburb = p.city || p.suburb || p.locality || p.district || ''; r.state = STATE_CODES[p.state] || ''; }
      r.exact = !!(num && p.housenumber && streetInQuery(p.street || p.name, q) && [num, num.split(/[\/-]/)[0]].some(function (n) { return String(p.housenumber).toLowerCase() === n.toLowerCase(); }));
      if (r.exact) { r.num = String(p.housenumber); r.street = p.street || p.name; }
      return r;
    });
    return res.filter(function (r) { return r.exact; }).concat(res.filter(function (r) { return !r.exact; }));
  }

  // Stable sort: exact house number first, then the most typed words found in the label.
  function rankBy(res, q) {
    var words = q.toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length > 1 || /\d/.test(w); });
    function score(r) {
      var name = r.display_name.toLowerCase();
      var hit = words.filter(function (w) { return name.indexOf(w) >= 0; }).length;
      return hit + (hit === words.length ? 50 : 0) + (r.exact ? 100 : 0);
    }
    return res.map(function (r, i) { return { r: r, i: i, s: score(r) }; })
      .sort(function (a, b) { return b.s - a.s || a.i - b.i; })
      .map(function (x) { return x.r; });
  }

  // Courier shorthand for industrial suburbs, expanded before searching.
  var SHORTHAND = {
    osb: 'Osborne Park', ossie: 'Osborne Park', bal: 'Balcatta', mal: 'Malaga', wang: 'Wangara', wel: 'Welshpool',
    kew: 'Kewdale', can: 'Canning Vale', bib: 'Bibra Lake', dandy: 'Dandenong', lav: 'Laverton', tulla: 'Tullamarine',
    moor: 'Moorabbin', weth: 'Wetherill Park', alex: 'Alexandria', parra: 'Parramatta', bot: 'Botany',
    aca: 'Acacia Ridge', rock: 'Rocklea', bre: 'Brendale', wing: 'Wingfield', reg: 'Regency Park'
  };

  // Drivers type suburbs without the space (canningvale); put it back before searching.
  var SPACED = ['Canning Vale', 'Bibra Lake', 'Osborne Park', 'Tuart Hill', 'High Wycombe', 'Hope Valley', 'Cockburn Central', 'North Perth', 'East Perth', 'West Perth', 'South Fremantle', 'North Fremantle', 'Mount Lawley', 'Perth Airport', 'Kwinana Beach', 'Naval Base', 'Wangara Industrial'];
  function unglue(q) {
    return SPACED.reduce(function (t, name) {
      return t.replace(new RegExp('\\b' + name.replace(' ', '') + '\\b', 'i'), name);
    }, q);
  }

  // Returns the query with a trailing shorthand or 3+ letter suburb prefix (osb, osbo) expanded, plus the suburb used.
  function expandShorthand(q) {
    q = unglue(q);
    var words = q.trim().split(/\s+/);
    var out = { text: q, suburb: '' };
    if (words.length < 2) return out;
    var last = words[words.length - 1].toLowerCase();
    var sub = SHORTHAND[last];
    if (!sub && last.length >= 3) {
      var keys = Object.keys(SHORTHAND);
      for (var i = 0; i < keys.length; i++) {
        if (SHORTHAND[keys[i]].toLowerCase().indexOf(last) === 0) { sub = SHORTHAND[keys[i]]; break; }
      }
    }
    if (!sub) return out;
    words[words.length - 1] = sub;
    return { text: words.join(' '), suburb: sub };
  }

  // Photon needs every word to match, so a business missing from the map data falls back to the place words.
  function legacySearch(q) {
    var ex = expandShorthand(normalizeAddress(q));
    q = ex.text;
    var words = q.trim().split(/\s+/);
    var variants = [q];
    for (var n = words.length - 1; n >= 1; n--) variants.push(words.slice(0, n).join(' '));
    for (var i = 1; i <= words.length - 2; i++) variants.push(words.slice(i).join(' '));
    // Every wording is tried near the driver before any wording is tried Australia-wide.
    var tries = [];
    [0.6, 3, false].forEach(function (area) {
      variants.forEach(function (t, vi) { tries.push({ text: t, local: area, v: vi }); });
    });
    var idx = 0;
    function next() {
      if (idx >= tries.length) return Promise.resolve([]);
      var t = tries[idx++];
      return photonSearch(t.text, t.local).then(function (f) {
        if (!f.length) return next();
        var res = rankBy(toResults(f, numOf(q), q), q);
        if (ex.suburb) {
          var key = ex.suburb.toLowerCase();
          var inSub = res.filter(function (r) { return r.display_name.toLowerCase().indexOf(key) >= 0; });
          res = inSub.concat(res.filter(function (r) { return inSub.indexOf(r) < 0; }));
        }
        res.fallback = t.v > 0;
        var num = numOf(q);
        if (!num || res.some(function (r) { return r.exact; })) return res;
        return cloudAddress(res, num, q).then(function (cloud) {
          return cloud.length ? cloud : nominatimNumber(q, num);
        }).then(function (ex2) {
          var out = ex2.concat(res);
          out.fallback = res.fallback;
          return out;
        });
      });
    }
    return next().catch(function () { return fallbackSearch(q); });
  }

  // Photon is a shared free server that can stall; Nominatim answers if it is unavailable.
  function fallbackSearch(q) {
    q = normalizeAddress(q);
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 10000);
    var num = numOf(q);
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&countrycodes=au&q=' + encodeURIComponent(q);
    return fetch(url, ctl ? { signal: ctl.signal } : undefined).then(function (x) {
      if (!x.ok) throw new Error('Nominatim returned HTTP ' + x.status + '.');
      return x.json();
    }).then(function (list) {
      if (!Array.isArray(list)) throw new Error('Nominatim returned an invalid response.');
      var res = list.map(function (x) {
        var hn = x.address && x.address.house_number;
        var road = x.address && x.address.road;
        return {
          display_name: normalizeAddress(String(x.display_name || '').replace(/, Australia$/, '')),
          lat: parseFloat(x.lat),
          lon: parseFloat(x.lon),
          exact: !!(num && hn && String(hn).toLowerCase() === num.toLowerCase() && streetInQuery(road, q))
        };
      });
      return rankBy(res, q);
    }).finally(function () { clearTimeout(timer); });
  }

  function legacySuggestAddresses(q) {
    q = expandShorthand(normalizeAddress(q)).text;
    return photonNearFirst(q).then(function (features) {
      var res = rankBy(toResults(features, numOf(q), q), q);
      var matching = res.filter(function (r) { return r.street && streetInQuery(r.street, q); });
      if (matching.length) res = matching;
      var num = numOf(q);
      if (!num || res.some(function (r) { return r.exact; })) return res;
      return cloudAddress(res, num, q).then(function (cloud) { return cloud.concat(res); });
    });
  }

  var geoapifyFallbackNotice = '';

  function geoapifyAutocomplete(q, key) {
    var center = gps || map.getCenter();
    var longitude = center.lon == null ? center.lng : center.lon;
    var url = 'https://api.geoapify.com/v1/geocode/autocomplete?text=' + encodeURIComponent(q) +
      '&filter=countrycode:au&bias=proximity:' + longitude + ',' + center.lat +
      '&limit=10&apiKey=' + encodeURIComponent(key);
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
    return fetch(url, ctl ? { signal: ctl.signal } : undefined).then(function (response) {
      if (!response.ok) {
        var httpError = new Error('Geoapify returned HTTP ' + response.status + '.');
        httpError.permanent = response.status >= 400 && response.status < 500 && response.status !== 429;
        throw httpError;
      }
      return response.json();
    }).then(function (data) {
      if (!data || !Array.isArray(data.features)) throw new Error('Geoapify returned an invalid response.');
      var number = numOf(q);
      var results = data.features.map(function (feature) {
        var p = feature && feature.properties;
        var coords = feature && feature.geometry && feature.geometry.coordinates;
        if (!p || !Array.isArray(coords) || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) return null;
        var label = p.formatted || featureLabel(p);
        if (!label) return null;
        if (p.name && label.toLowerCase().indexOf(String(p.name).toLowerCase()) < 0) label = p.name + ', ' + label;
        var houseNumber = String(p.housenumber || '');
        var requestedNumber = number.indexOf('/') >= 0 ? number.split('/').pop() : number;
        if (number && houseNumber && houseNumber.toLowerCase() !== requestedNumber.toLowerCase()) return null;
        if (number && (!p.street || !streetInQuery(p.street, q))) return null;
        var match = !!(number && houseNumber && p.street && streetInQuery(p.street, q));
        if (number.indexOf('/') >= 0 && label.toLowerCase().indexOf(number.toLowerCase()) < 0) {
          label = 'Unit ' + number.split('/')[0] + ', ' + label;
        }
        var result = { display_name: normalizeAddress(label), lat: coords[1], lon: coords[0],
          exact: match && number.indexOf('/') < 0 && p.result_type === 'building' &&
            (!p.rank || !p.rank.match_type || p.rank.match_type === 'full_match' || p.rank.match_type === 'match_by_building') };
        if (number && !houseNumber && p.result_type === 'street' && p.street && streetInQuery(p.street, q)) {
          result.display_name = number + ' ' + result.display_name;
          result.approx = true;
          result.num = number;
          result.street = p.street;
        }
        return result;
      }).filter(Boolean);
      return rankBy(results, q);
    }).finally(function () { clearTimeout(timer); });
  }

  function preferredSearch(q, existingSearch) {
    var key = ttKey();
    function useExisting(reason) {
      if (geoapifyFallbackNotice !== reason) {
        geoapifyFallbackNotice = reason;
        toast(reason === 'missing' ? 'No Geoapify key saved. Using the existing address search.' :
          'Geoapify search unavailable. Using the existing address search.');
      }
      return existingSearch(q);
    }
    if (!key) return useExisting('missing');
    var text = expandShorthand(normalizeAddress(q)).text;
    var attempt = function () { return geoapifyAutocomplete(text, key); };
    // Retry once on a network drop, timeout, rate limit or server error; a rejected key or request is final.
    return attempt().catch(function (error) {
      if (error && error.permanent) throw error;
      return attempt();
    }).then(function (results) {
      geoapifyFallbackNotice = '';
      return results;
    }, function () { return useExisting('unavailable'); });
  }

  function search(q) {
    return preferredSearch(q, legacySearch);
  }

  function suggestAddresses(q) {
    return preferredSearch(q, legacySuggestAddresses);
  }

  var suggestTimer = null;
  var suggestSeq = 0;
  $('q').addEventListener('input', function () {
    if (editId && pending) clearPending();
    $('selected-notes').textContent = '';
    clearTimeout(suggestTimer);
    var seq = ++suggestSeq;
    var q = $('q').value.trim();
    var local = q.length >= 2 ? savedMatches(q) : [];
    if (local.length) showResults(local);
    else $('results').textContent = '';
    if (q.length < 4) return;
    suggestTimer = setTimeout(function () {
      suggestAddresses(q).then(function (res) {
        var all = savedMatches(q).concat(res);
        if (seq === suggestSeq && all.length) showResults(all);
      }).catch(function () { if (seq === suggestSeq) toast('Search failed. Check the internet and try again.'); });
    }, 500);
  });

  function reverse(lat, lon) {
    return photon(PHOTON + '/reverse?lang=en&lat=' + lat + '&lon=' + lon).then(function (j) {
      var f = j.features && j.features[0];
      return f ? { display_name: featureLabel(f.properties) } : null;
    });
  }

  // Cache of resolved house positions by address text, so a repeat address costs no lookup.
  var GEO_KEY = 'crm.geo';
  // Positions cached before v160 could hold a same-numbered house from the wrong street; clear them once.
  try {
    if (localStorage.getItem('crm.geoVer') !== '2') {
      localStorage.removeItem(GEO_KEY);
      localStorage.setItem('crm.geoVer', '2');
    }
  } catch (e) { /* storage blocked */ }
  var TT_KEY = 'crm.geoapifykey';
  function ttKey() { try { return (localStorage.getItem(TT_KEY) || '').trim(); } catch (e) { return ''; } }

  function tomtomLocate(r) {
    var key = ttKey();
    if (!key) return Promise.resolve(null);
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 10000);
    var url = 'https://api.geoapify.com/v1/geocode/search?text=' + encodeURIComponent(r.display_name) + '&filter=countrycode:au' +
      '&bias=proximity:' + r.lon + ',' + r.lat + '&limit=5&format=json&apiKey=' + encodeURIComponent(key);
    return fetch(url, ctl ? { signal: ctl.signal } : undefined).then(function (x) { clearTimeout(timer); return x.json(); }).then(function (j) {
      var hit = (j.results || []).filter(function (x) {
        // The street must match too, or a same-numbered house on a nearby street (even the next suburb) wins.
        return String(x.housenumber || '').toLowerCase() === String(r.num).toLowerCase() &&
          (!r.street || String(x.street || '').toLowerCase() === String(r.street).toLowerCase()) &&
          x.lat != null && x.lon != null;
      })[0];
      return hit ? { lat: hit.lat, lon: hit.lon } : null;
    }).catch(function () { clearTimeout(timer); return null; });
  }

  function locateNumber(r) {
    var cache = readJson(GEO_KEY, {});
    var hit = cache[r.display_name];
    if (hit) return Promise.resolve(hit);
    return tomtomLocate(r).then(function (pt) { return pt || (r.approx ? locateOverpass(r) : null); }).then(function (pt) {
      if (pt) {
        var keys = Object.keys(cache);
        if (keys.length > 2000) delete cache[keys[0]];
        cache[r.display_name] = pt;
        try { localStorage.setItem(GEO_KEY, JSON.stringify(cache)); } catch (e) { /* storage full */ }
      }
      return pt;
    });
  }

  $('tt-key').value = ttKey();
  $('tt-get').addEventListener('click', function () {
    window.open('https://myprojects.geoapify.com/', '_blank');
  });
  function pasteFallback() {
    var k = $('tt-key');
    k.focus();
    k.select();
    toast('Long-press the box and choose Paste.');
  }
  $('tt-paste').addEventListener('click', function () {
    var cap = window.Capacitor;
    var nativeClip = cap && cap.isNativePlatform && cap.isNativePlatform() && cap.Plugins && cap.Plugins.Clipboard;
    var read = nativeClip
      ? nativeClip.read().then(function (r) { return r && r.value; })
      : (navigator.clipboard && navigator.clipboard.readText ? navigator.clipboard.readText() : null);
    if (!read) { pasteFallback(); return; }
    read.then(function (t) {
      $('tt-key').value = String(t || '').trim();
      toast($('tt-key').value ? 'Pasted. Tap Save key.' : 'Clipboard is empty.');
    }, pasteFallback);
  });
  $('tt-save').addEventListener('click', function () {
    try { localStorage.setItem(TT_KEY, $('tt-key').value.trim()); } catch (e) { /* storage blocked */ }
    toast($('tt-key').value.trim() ? 'Key saved.' : 'Key cleared.');
  });

  // Photon returns one point per street, so the house is placed from the numbered buildings OSM knows on that street.
  function locateOverpass(r) {
    var n = parseInt(r.num, 10);
    if (!r.street || isNaN(n)) return Promise.resolve(null);
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 12000);
    var q = '[out:json][timeout:15];nwr["addr:street"="' + r.street.replace(/"/g, '') + '"]["addr:housenumber"](around:4000,' + r.lat + ',' + r.lon + ');out center tags 400;';
    return fetch('https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(q), ctl ? { signal: ctl.signal } : undefined)
      .then(function (x) { clearTimeout(timer); return x.json(); })
      .then(function (j) {
        var pts = [];
        (j.elements || []).forEach(function (e) {
          var lat = e.lat != null ? e.lat : e.center && e.center.lat;
          var lon = e.lon != null ? e.lon : e.center && e.center.lon;
          var hn = parseInt(e.tags && e.tags['addr:housenumber'], 10);
          if (lat != null && lon != null && !isNaN(hn)) pts.push({ n: hn, lat: lat, lon: lon });
        });
        var same = pts.filter(function (p) { return p.n === n; });
        if (same.length) return { lat: same[0].lat, lon: same[0].lon };
        // Same side of the street has the same parity; pick the nearest lower and higher numbers.
        var side = pts.filter(function (p) { return p.n % 2 === n % 2; });
        if (!side.length) side = pts;
        var lo = null, hi = null;
        side.forEach(function (p) {
          if (p.n < n && (!lo || p.n > lo.n)) lo = p;
          if (p.n > n && (!hi || p.n < hi.n)) hi = p;
        });
        if (lo && hi) { var f = (n - lo.n) / (hi.n - lo.n); return { lat: lo.lat + (hi.lat - lo.lat) * f, lon: lo.lon + (hi.lon - lo.lon) * f }; }
        var one = lo || hi;
        return one ? { lat: one.lat, lon: one.lon } : null;
      })
      .catch(function () { clearTimeout(timer); return null; });
  }

  function showResults(list) {
    var ul = $('results');
    ul.textContent = '';
    if (!list.length) {
      var none = document.createElement('li');
      none.textContent = 'Not in the map data. Tap the map to drop a pin, or paste the place coordinates (copied from Google Maps) here.';
      ul.appendChild(none);
      return;
    }
    if (list.fallback) {
      var note = document.createElement('li');
      note.textContent = 'Exact name not found. Closest places:';
      ul.appendChild(note);
    }
    list.forEach(function (r) {
      var li = document.createElement('li');
      li.textContent = (r.saved ? 'Saved: ' + (r.businessName ? r.businessName + ' | ' : '') : '') +
        r.display_name + (r.approx ? ' (position approximate)' : '');
      li.addEventListener('click', function () {
        var lat = parseFloat(r.lat);
        var lon = parseFloat(r.lon);
        setPending(r.display_name, lat, lon);
        markFound(lat, lon);
        ul.textContent = '';
        pauseFollow(120000);
        map.setView([lat, lon], 16);
        if (r.approx) {
          toast('Finding the house position...');
          locateNumber(r).then(function (pt) {
            if (!pt || !pending || pending.label !== r.display_name) return;
            setPending(r.display_name.replace(/ \(position approximate\)$/, ''), pt.lat, pt.lon);
            markFound(pt.lat, pt.lon);
            map.setView([pt.lat, pt.lon], 17);
          });
        }
      });
      ul.appendChild(li);
    });
  }

  // Parks and rest stops missing from the map data can be pasted as "lat, lon" or a long Google Maps link.
  function parseCoords(q) {
    var m = q.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{2,3}\.\d{3,})/) || q.match(/@(-?\d{1,2}\.\d+),(-?\d{2,3}\.\d+)/) || q.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{2,3}\.\d+)/);
    if (!m) return null;
    var lat = +parseFloat(m[1]).toFixed(6);
    var lon = +parseFloat(m[2]).toFixed(6);
    return lat >= -44 && lat <= -10 && lon >= 112 && lon <= 154 ? { lat: lat, lon: lon } : null;
  }

  // Opens the typed text in Google Maps; the driver copies the link or address back into the search box.
  $('btn-gmaps').addEventListener('click', function () {
    var q = $('q').value.trim();
    var mc = map.getCenter();
    openFuel('https://www.google.com/maps/search/' + encodeURIComponent(q || 'Australia') + '/@' + mc.lat.toFixed(5) + ',' + mc.lng.toFixed(5) + ',13z', 'Maps');
    toast('Copy the address or link from Google Maps, then paste it in the search box.');
  });

  $('search-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = $('q').value.trim();
    if (q.length < 3) { toast('Type at least 3 characters.'); return; }
    // Several numbers on one street: "2, 10, 108 howe st osborne park" adds each one.
    var bulk = /^\s*(\d+[a-z]?(?:\s*(?:,|&|\band\b)\s*\d+[a-z]?)+)\s+([^\d,&].*)$/i.exec(q);
    if (bulk && !editId) {
      var nums = bulk[1].split(/\s*(?:,|&|\band\b)\s*/i);
      var street = bulk[2];
      var added = 0;
      toast('Adding ' + nums.length + ' stops...');
      nums.reduce(function (p, n) {
        return p.then(function () {
          return search(n + ' ' + street).then(function (res) {
            if (res && res[0]) {
              var before = state.stops.length;
              addStop({ tag: tag, place: res[0], kind: kind });
              if (state.stops.length > before) added++;
            }
          }).catch(function () { /* count only the ones that worked */ });
        });
      }, Promise.resolve()).then(function () {
        toast('Added ' + added + ' of ' + nums.length + '.');
        if (added) { $('q').value = ''; $('results').textContent = ''; closeSheet(); }
      });
      return;
    }
    var c = parseCoords(q);
    if (c) {
      $('results').textContent = '';
      setPending('Dropped pin (' + c.lat + ', ' + c.lon + ')', c.lat, c.lon);
      markFound(c.lat, c.lon);
      map.setView([c.lat, c.lon], 16);
      reverse(c.lat, c.lon).then(function (r) {
        if (pending && pending.lat === c.lat && pending.lon === c.lon && r && r.display_name) {
          setPending(r.display_name, c.lat, c.lon);
        }
      }).catch(function () { /* keep the coordinate label */ });
      return;
    }
    search(q).then(function (res) {
      var local = savedMatches(q);
      var merged = local.concat(res);
      merged.fallback = res.fallback && !local.length;
      showResults(merged);
    }).catch(function () {
      toast('Search timed out or no internet. Tap Search again, or tap the map.');
    });
  });

  var popupClosedAt = 0;
  map.on('click', function (e) {
    // The tap that closes a popup must not drop a pin.
    if (Date.now() - popupClosedAt < 450) return;
    dropAt(+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6));
  });
  // Fast taps on markers and close buttons read as double-taps and jumped the zoom; pinch and +/- still zoom.
  map.doubleClickZoom.disable();

  /* ---------- map cache ---------- */

  $('btn-clear-map-cache').addEventListener('click', function () {
    var button = this;
    var cap = window.Capacitor;
    var nativeCache = cap && cap.isNativePlatform && cap.isNativePlatform() &&
      cap.Plugins && cap.Plugins.MapPhotos;
    if (!window.caches && !nativeCache) {
      toast('Map cache clearing is not available on this device.');
      return;
    }
    if (!window.confirm('Clear downloaded map data? Your stops, saved addresses, logs, licence and photos stay. Cleared map areas will need internet again.')) return;
    button.disabled = true;
    var clearTiles = window.caches ? window.caches.delete('crm-tiles-v1') : Promise.resolve();
    clearTiles.then(function () {
      if (nativeCache) return nativeCache.clearMapCache();
    }).then(function () {
      button.disabled = false;
      toast('Map cache cleared. Your saved work is kept.');
    }, function () {
      button.disabled = false;
      toast('Could not finish clearing the map cache. Your saved work is kept.');
    });
  });

  /* ---------- batch add ---------- */

  (function batchAdd() {
    var BATCH_TAGS = ['SC', 'EX', 'VIP', 'P'];
    var SPECIAL_TAGS = ['H', 'F', 'R'];
    var rows = [];
    var jobs = [];
    var editor = $('batch-editor');
    var wrap = $('batch-rows');
    var blurTimer;

    function updateBatchViewport() {
      if (!$('app').classList.contains('batch-fullscreen')) return;
      var viewport = window.visualViewport;
      if (viewport) {
        editor.style.top = viewport.offsetTop + 'px';
        editor.style.height = viewport.height + 'px';
      }
      var input = document.activeElement;
      if (!input || input.tagName !== 'TEXTAREA' || !wrap.contains(input)) return;
      var box = input.getBoundingClientRect();
      var view = editor.getBoundingClientRect();
      var header = $('batch-search-actions').getBoundingClientRect();
      var top = Math.max(view.top, header.bottom) + 8;
      var bottom = view.bottom - 20 * 96 / 25.4;
      if (bottom - top < box.height) bottom = view.bottom - 8;
      if (box.bottom > bottom) editor.scrollTop += box.bottom - bottom;
      else if (box.top < top) editor.scrollTop += box.top - top;
    }
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateBatchViewport);
      window.visualViewport.addEventListener('scroll', updateBatchViewport);
    }
    if (window.addEventListener) window.addEventListener('resize', updateBatchViewport);

    function setTag(row, t) {
      if (row.job && (t === 'R' || t === 'H')) {
        toast('Rest breaks and Home must be standalone rows.');
        return;
      }
      row.tag = t;
      var cfg = TAGS[t];
      row.tagBtn.textContent = t;
      row.tagBtn.style.background = cfg.color;
      row.tagBtn.style.color = cfg.dark ? '#1a1a1a' : '#fff';
      row.kindBtn.disabled = !!row.job || !!row.special || t === 'R' || t === 'H';
      row.input.placeholder = t === 'R' ? 'Address (optional for rest)' :
        t === 'H' ? 'Home address' :
        t === 'F' ? 'Fuel stop address' :
        row.job ? (row.kind === 'D' ? 'Drop-off address' : 'Pickup address') : 'Address';
      updateCommit();
    }

    function nextBatchTag(row) {
      var list = row.special ? SPECIAL_TAGS : BATCH_TAGS;
      return list[(list.indexOf(row.tag) + 1) % list.length];
    }

    function setKind(row, k) {
      row.kind = k;
      row.kindBtn.textContent = k;
      row.kindBtn.style.background = k === 'P' ? '#1f9d55' : '#c62828';
    }

    function setStatus(row, s) {
      row.statusEl.textContent = s === 'ok' ? '\u2713' : s === 'warn' ? '\u2713 Match found (approx pin)' : s === 'bad' ? '\u2715' : s === 'busy' ? 'Searching...' : '';
      row.statusEl.className = 'batch-status' + (s === 'warn' ? ' approximate' : s === 'busy' ? ' busy' : '');
      row.statusEl.style.color = s === 'ok' || s === 'warn' ? '#1f9d55' : s === 'bad' ? '#c62828' : s === 'busy' ? '#1257a3' : 'inherit';
      row.statusEl.title = s === 'warn' ? 'The address matched; the map pin may be approximate.' : '';
    }

    function updateCommit() {
      var n = readyRows().length;
      var btn = $('batch-commit');
      btn.hidden = false;
      btn.disabled = !n;
      btn.textContent = n ? 'Add ' + n + ' stop' + (n === 1 ? '' : 's') + ' to route' : 'Add stops to route';
    }

    function isReady(row) {
      return !!row.chosen || (row.tag === 'R' && !row.input.value.trim());
    }

    function readyRows() {
      return rows.filter(function (row) {
        if (!row.job) return isReady(row);
        var jobRows = rows.filter(function (r) { return r.job === row.job; });
        var pickup = jobRows[0];
        var drops = jobRows.slice(1);
        var valid = !!pickup.chosen && drops.some(function (r) { return r.chosen; }) &&
          drops.every(function (r) { return r.chosen || (!r.input.value.trim() && !r.companyJobNumber); });
        return valid && !!row.chosen;
      });
    }

    function addJob() {
      var job = { id: newId(), name: 'Job ' + state.nextJobNum++, companyJobNumber: '' };
      jobs.push(job);
      var group = document.createElement('section');
      group.className = 'batch-job';
      var title = document.createElement('h3');
      title.className = 'batch-job-title';
      title.textContent = job.name;
      job.title = title;
      group.appendChild(title);
      job.newDayBtn = document.createElement('button');
      job.newDayBtn.type = 'button';
      job.newDayBtn.className = 'batch-new-day';
      job.newDayBtn.textContent = 'Start new day';
      job.newDayBtn.addEventListener('click', startNewDay);
      group.appendChild(job.newDayBtn);
      job.removeBtn = document.createElement('button');
      job.removeBtn.type = 'button';
      job.removeBtn.className = 'batch-remove-job';
      job.removeBtn.textContent = 'Remove job';
      job.removeBtn.addEventListener('click', function () {
        if (jobs.length < 2) return;
        if (!window.confirm('Remove this draft job? Its addresses and details will be cleared. Stops already on the route and logs will stay.')) return;
        rows.filter(function (row) { return row.job === job; }).forEach(function (row) {
          clearTimeout(row.suggestTimer);
        });
        rows = rows.filter(function (row) { return row.job !== job; });
        jobs = jobs.filter(function (item) { return item !== job; });
        group.remove();
        updateJobButtons();
        updateCommit();
      });
      group.appendChild(job.removeBtn);
      job.container = group;
      wrap.appendChild(group);
      job.pickup = addRow(job, 'P');
      addRow(job, 'D');
      var addDrop = document.createElement('button');
      addDrop.type = 'button';
      addDrop.textContent = 'Add another drop off';
      job.addDrop = addDrop;
      addDrop.addEventListener('click', function () {
        var drop = addRow(job, 'D');
        drop.input.style.scrollMarginTop = ($('batch-search-actions').getBoundingClientRect().height + 12) + 'px';
        drop.input.scrollIntoView({ block: 'center' });
        drop.input.focus({ preventScroll: true });
      });
      group.appendChild(addDrop);
      updateJobButtons();
      updateCommit();
      return job;
    }

    function updateJobButtons() {
      jobs.forEach(function (job, index) {
        job.newDayBtn.hidden = index !== 0;
        job.removeBtn.hidden = jobs.length < 2;
      });
    }

    function fillSavedBusiness(row, businessName) {
      if (!businessName || !row.jobNumberInput) return;
      var input = row.jobNumberInput;
      var details = input.value.trim();
      if (row.autoBusinessPrefix && (details === row.autoBusinessPrefix ||
          (row.autoBusinessPrefix.slice(-3) === ' | ' && details.indexOf(row.autoBusinessPrefix) === 0))) {
        details = details.slice(row.autoBusinessPrefix.length).trim();
      }
      row.autoBusinessPrefix = '';
      if (details.toLowerCase().indexOf(businessName.toLowerCase()) >= 0) return;
      var combined = businessName + (details ? ' | ' + details : '');
      if (combined.length > input.maxLength) {
        toast('Saved business name did not fit beside the existing job details. Existing details were kept.');
        return;
      }
      input.value = combined;
      row.autoBusinessPrefix = businessName + (details ? ' | ' : '');
      if (row.job && row.kind === 'P') row.job.companyJobNumber = combined;
      else row.companyJobNumber = combined;
    }

    function choose(row, r) {
      clearTimeout(row.suggestTimer);
      row.chosen = r;
      row.input.value = r.display_name.replace(/ \(position approximate\)$/, '');
      row.input.style.height = 'auto';
      row.input.style.height = row.input.scrollHeight + 'px';
      row.refining = null;
      if (r.saved && r.businessName) fillSavedBusiness(row, r.businessName);
      row.saveBtn.disabled = !!r.approx;
      row.notesHost.textContent = '';
      var notesDetails = document.createElement('details');
      notesDetails.className = 'batch-notes';
      var notesSummary = document.createElement('summary');
      notesSummary.textContent = 'Business notes';
      var notesBody = document.createElement('div');
      var notesMounted = false;
      notesDetails.appendChild(notesSummary);
      notesDetails.appendChild(notesBody);
      notesDetails.addEventListener('toggle', function () {
        if (!notesDetails.open || notesMounted) return;
        addressNotes.mount(notesBody, r.display_name.replace(/ \(position approximate\)$/, ''), true);
        notesMounted = true;
      });
      row.notesHost.appendChild(notesDetails);
      row.labelEl.textContent = '';
      row.labelEl.className = 'batch-label';
      row.altsEl.textContent = '';
      if ((row.results || []).some(function (result) { return result.display_name !== r.display_name; })) {
        var alternativesButton = document.createElement('button');
        alternativesButton.type = 'button';
        alternativesButton.className = 'batch-other-matches';
        alternativesButton.textContent = 'Other matches';
        alternativesButton.addEventListener('click', function () {
          if (row.altsEl.childNodes.length) row.altsEl.textContent = '';
          else showAlts(row);
        });
        row.labelEl.appendChild(alternativesButton);
      }
      setStatus(row, r.exact || r.saved ? 'ok' : 'warn');
      updateCommit();
      // Same house-position refinement as the single search, so street numbers land on the right house.
      if (r.approx) {
        row.refining = locateNumber(r).then(function (pt) {
          if (row.chosen !== r) return;
          row.refining = null;
          row.saveBtn.disabled = false;
          if (!pt) return;
          row.chosen = { display_name: r.display_name.replace(/ \(position approximate\)$/, ''), lat: pt.lat, lon: pt.lon, exact: true };
          setStatus(row, 'ok');
          updateCommit();
        });
      }
    }

    function showAlts(row) {
      row.altsEl.textContent = '';
      var available = (row.results || []).filter(function (r) {
        return !row.chosen || r.display_name !== row.chosen.display_name;
      });
      var visible = available.filter(function (r) { return r.saved; }).slice(0, 5)
        .concat(available.filter(function (r) { return !r.saved; }).slice(0, 5));
      visible.forEach(function (r) {
        var li = document.createElement('li');
        li.textContent = (r.saved ? 'Saved: ' + (r.businessName ? r.businessName + ' | ' : '') : '') +
          r.display_name + (r.approx ? ' (position approximate)' : '');
        // Keep focus in the input so tapping a suggestion doesn't fire the auto-find (which picks the first result).
        li.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
        li.addEventListener('click', function () { choose(row, r); });
        row.altsEl.appendChild(li);
      });
    }

    // Edited text must never commit the old coordinates.
    function clearResult(row) {
      row.results = null;
      row.chosen = null;
      row.refining = null;
      row.saveBtn.disabled = true;
      row.notesHost.textContent = '';
      row.labelEl.textContent = '';
      row.labelEl.className = 'batch-label';
      row.altsEl.textContent = '';
      setStatus(row, '');
      updateCommit();
    }

    function addRow(job, role, special) {
      var row = { tag: special || 'SC', special: special || null, chosen: null, results: null, job: job || null };
      var container = job ? job.container : wrap;
      var div = document.createElement('div');
      div.className = 'batch-row' + (job && role === 'D' ? ' batch-drop' : '');
      var tb = document.createElement('button');
      tb.type = 'button';
      tb.className = 'batch-tag';
      tb.setAttribute('aria-label', 'Job type, tap to change');
      tb.addEventListener('click', function () {
        setTag(row, nextBatchTag(row));
      });
      row.tagBtn = tb;
      // Pickup / Dropoff toggle for this row.
      var kb = document.createElement('button');
      kb.type = 'button';
      kb.className = 'batch-kind';
      kb.setAttribute('aria-label', 'Pickup or dropoff, tap to change');
      row.kindBtn = kb;
      if (job) kb.disabled = true;
      kb.addEventListener('click', function () { setKind(row, row.kind === 'P' ? 'D' : 'P'); });
      var inp = document.createElement('textarea');
      inp.rows = 1;
      inp.placeholder = 'Address';
      inp.autocomplete = 'off';
      inp.setAttribute('aria-label', 'Address ' + (rows.length + 1));
      inp.addEventListener('focus', function () {
        clearTimeout(blurTimer);
        $('app').classList.add('batch-typing');
        updateBatchViewport();
        setTimeout(updateBatchViewport, 250);
        setTimeout(updateBatchViewport, 500);
      });
      inp.addEventListener('blur', function () {
        blurTimer = setTimeout(function () { $('app').classList.remove('batch-typing'); }, 150);
      });
      // Grows with the text so long addresses stay fully visible; Enter finishes the row instead of a new line.
      function fitText() { inp.style.height = 'auto'; inp.style.height = inp.scrollHeight + 'px'; }
      inp.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
      });
      inp.addEventListener('input', function () {
        fitText();
        clearResult(row);
        // Live suggestions while typing, same debounce as the main search bar.
        clearTimeout(row.suggestTimer);
        var q = inp.value.trim();
        row.results = q.length >= 2 ? savedMatches(q) : [];
        if (row.results.length) showAlts(row);
        if (q.length < 4) return;
        row.suggestTimer = setTimeout(function () {
          suggestAddresses(q).then(function (res) {
            if (inp.value.trim() !== q || rows.indexOf(row) < 0 || row.chosen) return;
            row.results = savedMatches(q).concat(res);
            if (row.results.length) showAlts(row);
          }).catch(function () {
            if (inp.value.trim() === q && rows.indexOf(row) >= 0 && !row.chosen) {
              toast('Search failed. Check the internet and tap Find addresses.');
            }
          });
        }, 500);
      });
      // Finished typing and moved on: this row finds its address by itself.
      inp.addEventListener('change', function () { findRow(row); });
      // A pasted list fills this row and the ones below it, one address per line.
      inp.addEventListener('paste', function (ev) {
        var cd = ev.clipboardData || window.clipboardData;
        var text = cd && cd.getData ? cd.getData('text') : '';
        var lines = String(text || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
        if (lines.length < 2) return;
        ev.preventDefault();
        var at = rows.indexOf(row);
        lines.forEach(function (line, i) {
          var target = rows[at + i];
          if (!target || target.job !== row.job || (job && i > 0 && target.kind !== 'D')) {
            target = addRow(job, job ? 'D' : null);
          }
          if (target) { target.input.value = line; clearResult(target); }
        });
      });
      row.input = inp;
      // Time on site for this stop, editable per row.
      var es = document.createElement('select');
      es.className = 'batch-est';
      es.setAttribute('aria-label', 'Minutes on site');
      [5, 10, 15, 30, 60, 120].forEach(function (m) {
        var o = document.createElement('option');
        o.value = m;
        o.textContent = m === 60 ? '1h' : m === 120 ? '2h' : m + 'm';
        es.appendChild(o);
      });
      row.estSel = es;
      var st = document.createElement('span');
      st.className = 'batch-status';
      st.setAttribute('role', 'status');
      row.statusEl = st;
      div.appendChild(tb);
      div.appendChild(kb);
      div.appendChild(inp);
      div.appendChild(es);
      div.appendChild(st);
      var saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'batch-save';
      saveBtn.textContent = 'Save address';
      saveBtn.disabled = true;
      saveBtn.addEventListener('click', function () {
        if (!row.chosen) { toast('Confirm an address before saving it.'); return; }
        var label = row.chosen.display_name.replace(/ \(position approximate\)$/, '');
        var previous = readJson(SAVED_KEY, []).find(function (entry) { return entry.label === label; });
        var businessName = window.prompt('Business name for this saved address (optional). Do not include a job number.', previous && previous.businessName || '');
        if (businessName === null) return;
        businessName = businessName.trim();
        if (businessName.length > 60) { toast('Business name must be 60 characters or fewer.'); return; }
        if (rememberAddress({
          label: label, lat: row.chosen.lat, lon: row.chosen.lon, businessName: businessName
        })) {
          fillSavedBusiness(row, businessName);
          toast('Address saved for next time.');
        }
      });
      row.saveBtn = saveBtn;
      div.appendChild(saveBtn);
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'batch-cancel';
      cancelBtn.setAttribute('aria-label', 'Clear this address row');
      cancelBtn.textContent = 'Cancel';
      function clearAddress() {
        clearTimeout(row.suggestTimer);
        inp.value = '';
        fitText();
        clearResult(row);
        inp.focus();
      }
      cancelBtn.addEventListener('click', clearAddress);
      div.appendChild(cancelBtn);
      var clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'batch-clear-address';
      clearBtn.textContent = '\u00d7';
      clearBtn.setAttribute('aria-label', 'Clear address');
      clearBtn.title = 'Clear address';
      clearBtn.addEventListener('click', clearAddress);
      div.appendChild(clearBtn);
      if (!job) {
        var removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'batch-remove-standalone';
        removeBtn.textContent = 'Remove standalone';
        removeBtn.addEventListener('click', function () {
          if ((inp.value.trim() || row.weightKg || row.items || row.companyJobNumber || row.companyPrice || row.payCode) &&
              !window.confirm('Remove this standalone draft? Its address and details will be cleared. Stops already on the route and logs will stay.')) return;
          clearTimeout(row.suggestTimer);
          row.chosen = null;
          row.refining = null;
          rows = rows.filter(function (item) { return item !== row; });
          div.remove();
          lab.remove();
          alts.remove();
          row.notesHost.remove();
          goods.remove();
          jobNumberLabel.remove();
          updateCommit();
          $('batch-add-row-top').focus({ preventScroll: true });
          scrollToBatch();
        });
        div.appendChild(removeBtn);
      }
      var lab = document.createElement('div');
      lab.className = 'batch-label';
      row.labelEl = lab;
      var alts = document.createElement('ul');
      alts.className = 'batch-alts';
      row.altsEl = alts;
      container.appendChild(div);
      container.appendChild(lab);
      container.appendChild(alts);
      row.notesHost = document.createElement('div');
      container.appendChild(row.notesHost);
      var goods = !job || role === 'P' ? goodsFields(job || row) :
        ((job.existingPickup || job.addDrop) && role === 'D' ? goodsFields(row) : null);
      row.hasGoods = !!(job && role === 'D' && goods);
      if (goods && !special) container.appendChild(goods);
      var jobNumberLabel = document.createElement('label');
      jobNumberLabel.className = 'batch-job-number' + (job && role === 'D' ? ' batch-drop-job-number' : '');
      jobNumberLabel.textContent = job ? (role === 'D' ? 'Drop-off' : 'Pickup') + ' business name and/or job number (optional)' :
        'Business name and/or job number (optional)';
      var jobNumberInput = document.createElement('input');
      jobNumberInput.type = 'text';
      jobNumberInput.maxLength = 60;
      jobNumberInput.placeholder = 'Business name, job number, or both';
      jobNumberInput.setAttribute('aria-label', jobNumberLabel.textContent);
      jobNumberInput.addEventListener('input', function () {
        if (job && role === 'P') job.companyJobNumber = jobNumberInput.value.trim();
        else row.companyJobNumber = jobNumberInput.value.trim();
      });
      row.jobNumberInput = jobNumberInput;
      jobNumberLabel.appendChild(jobNumberInput);
      if (!special) container.appendChild(jobNumberLabel);
      if (job && job.addDrop) container.appendChild(job.addDrop);
      rows.push(row);
      setTag(row, special || 'SC');
      setKind(row, role || 'P');
      if (job) {
        kb.disabled = true;
        inp.placeholder = role === 'P' ? 'Pickup address' : 'Drop-off address';
      }
      return row;
    }

    // Geocodes one row; used by the per-row auto-find and the Find addresses button.
    function findRow(row) {
      if (rows.indexOf(row) < 0) return Promise.resolve();
      var q = row.input.value.trim();
      if (q.length < 3 || row.chosen) return Promise.resolve();
      setStatus(row, 'busy');
      var c = parseCoords(q);
      if (c) {
        row.results = [{ display_name: 'Dropped pin (' + c.lat + ', ' + c.lon + ')', lat: c.lat, lon: c.lon, exact: true }];
        choose(row, row.results[0]);
        return Promise.resolve();
      }
      var saved = savedMatches(q).find(function (r) { return r.display_name.toLowerCase() === q.toLowerCase(); });
      if (saved) {
        row.results = [saved];
        choose(row, saved);
        return Promise.resolve();
      }
      var named = savedMatches(q).filter(function (r) {
        return r.businessName && r.businessName.toLowerCase() === q.toLowerCase();
      });
      if (named.length === 1) {
        row.results = named;
        choose(row, named[0]);
        return Promise.resolve();
      }
      if (named.length > 1) {
        row.results = named;
        setStatus(row, '');
        row.labelEl.textContent = 'Choose a saved address:';
        showAlts(row);
        return Promise.resolve();
      }
      return search(q).then(function (res) {
        if (row.input.value.trim() !== q || rows.indexOf(row) < 0 || row.chosen) return;
        row.results = res || [];
        if (!row.results.length) {
          setStatus(row, 'bad');
          row.labelEl.className = 'batch-label bad';
          row.labelEl.textContent = 'Not found. Edit the address and it will search again.';
          return;
        }
        if (!row.results[0].exact && !row.results[0].approx) {
          setStatus(row, '');
          row.labelEl.className = 'batch-label';
          row.labelEl.textContent = 'No exact match. Choose one below, or edit your address:';
          showAlts(row);
          return;
        }
        choose(row, row.results[0]);
      }).catch(function () {
        if (row.input.value.trim() !== q || rows.indexOf(row) < 0 || row.chosen) return;
        setStatus(row, 'bad');
        row.labelEl.className = 'batch-label bad';
        row.labelEl.textContent = 'Search failed. Check the internet and tap Find addresses.';
      });
    }

    function findAll() {
      var todo = rows.filter(function (r) { return r.input.value.trim().length >= 3 && !r.chosen; });
      if (!todo.length) { toast('Type at least one address first.'); return; }
      var btn = $('batch-find');
      btn.disabled = true;
      todo.forEach(function (r) { setStatus(r, 'busy'); });
      var cursor = 0;
      var lastStart = 0;
      function worker() {
        function next() {
          if (cursor >= todo.length) return Promise.resolve();
          var row = todo[cursor++];
          var startAt = Math.max(Date.now(), lastStart + 150);
          lastStart = startAt;
          return new Promise(function (go) { setTimeout(go, Math.max(0, startAt - Date.now())); })
            .then(function () { return findRow(row); })
            .then(next);
        }
        return next();
      }
      var workers = [];
      for (var i = 0; i < Math.min(2, todo.length); i++) workers.push(worker());
      Promise.all(workers).then(function () {
        btn.disabled = false;
        updateCommit();
      }, function (error) {
        btn.disabled = false;
        updateCommit();
        console.error('Unable to finish batch address search:', error);
        toast('Address search stopped. Tap Find addresses to try again.');
      });
    }

    function liveExistingPickup(job) {
      return job && job.existingPickup && state.stops.indexOf(job.existingPickup) >= 0 ? job.existingPickup : null;
    }

    function batchValues(row) {
      var perDrop = row.job && row.kind === 'D' && row.hasGoods;
      var source = perDrop ? row : (row.job || row);
      var existing = liveExistingPickup(row.job);
      if (existing && !existing.jobId) { existing.jobId = row.job.id; existing.jobName = row.job.name; }
      return {
        weightKg: source.weightKg || '',
        weightEstimated: !!source.weightEstimated,
        items: source.items || '',
        companyPrice: source.companyPrice || '',
        payCode: (row.job || row).payCode || '',
        jobId: row.job ? (existing ? existing.jobId : row.job.id) : null,
        jobName: row.job ? (existing ? existing.jobName : row.job.name) : null,
        companyJobNumber: (row.job && row.kind === 'P' ? row.job.companyJobNumber : row.companyJobNumber) || ''
      };
    }

    // Confirmed rows go through the normal addStop path, then one save/render for the whole batch.
    function commit() {
      var ready = readyRows();
      if (!ready.length) return;
      var incomplete = jobs.some(function (job) {
        var entered = rows.filter(function (r) { return r.job === job; });
        return (job.companyJobNumber || job.weightKg || job.items || job.companyPrice || job.payCode ||
          entered.some(function (r) { return r.input.value.trim() || r.companyJobNumber; })) &&
          !ready.some(function (r) { return r.job === job; });
      });
      if (incomplete) { toast('Confirm the pickup and at least one drop-off for each entered job. Resolve any unconfirmed addresses first.'); return; }
      if (rows.some(function (row) { return !row.job && (row.companyJobNumber || row.companyPrice || row.payCode) && !isReady(row); })) {
        toast('Confirm the address for each standalone stop with business details or a pay code before adding stops.');
        return;
      }
      var invalid = wrap.querySelector('input:invalid');
      if (invalid) { invalid.reportValidity(); toast(invalid.validationMessage); return; }
      // House-position checks still running must finish first, or a stop could land on the street point.
      var waits = ready.map(function (r) { return r.refining; }).filter(Boolean);
      if (waits.length) {
        var btn = $('batch-commit');
        btn.disabled = true;
        toast('Checking house positions...');
        Promise.all(waits).then(function () {
          btn.disabled = false;
          commit();
        }, function (error) {
          btn.disabled = false;
          console.error('Unable to confirm house positions:', error);
          toast('House-position check failed. Review the address and try again.');
        });
        return;
      }
      var added = 0;
      var reused = 0;
      ready.forEach(function (row) {
        if (row.job && row.kind === 'P' && liveExistingPickup(row.job)) {
          batchValues(row);
          reused++;
          return;
        }
        var oldHome = row.tag === 'H' && state.stops.find(function (s) { return s.tag === 'H'; });
        var before = state.stops.length;
        var values = batchValues(row);
        addStop({
          tag: row.tag,
          kind: row.kind,
          quiet: true,
          est: parseInt(row.estSel.value, 10),
          weightKg: values.weightKg,
          weightEstimated: values.weightEstimated,
          items: values.items,
          companyPrice: values.companyPrice,
          payCode: values.payCode,
          jobId: values.jobId,
          jobName: values.jobName,
          companyJobNumber: values.companyJobNumber,
          place: row.chosen ? {
            label: row.chosen.display_name.replace(/ \(position approximate\)$/, ''),
            lat: row.chosen.lat,
            lon: row.chosen.lon
          } : null
        });
        if (state.stops.length > before ||
            (row.tag === 'H' && state.stops.some(function (s) { return s.tag === 'H' && (!oldHome || s.id !== oldHome.id); }))) {
          added++;
        }
      });
      if (added && timesOn && !state.calculated && state.stops.some(RL.hasCoords)) {
        state.nextNum = RL.renumber(state.stops);
        state.calculated = true;
      }
      save();
      renderAll();
      if (added && state.stops.some(RL.hasCoords)) fitAll();
      toast('Added ' + added + ' of ' + (ready.length - reused) + ' stop' + (ready.length - reused === 1 ? '' : 's') + '.');
      reset();
      scrollToBatch();
    }

    function reset() {
      rows.forEach(function (row) { clearTimeout(row.suggestTimer); });
      rows = [];
      jobs = [];
      wrap.textContent = '';
      addJob();
      $('batch-find').disabled = false;
      updateCommit();
    }

    function scrollToBatch() {
      if ($('app').classList.contains('batch-fullscreen')) {
        editor.scrollTop = 0;
        return;
      }
      editor.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    function openBatch() {
      $('app').classList.add('open');
      $('app').classList.add('batch-fullscreen');
      $('btn-wide').textContent = 'Hide panel';
      editor.scrollTop = 0;
      updateBatchViewport();
    }
    function scrollToJob(job) {
      job.title.style.scrollMarginTop = ($('batch-search-actions').getBoundingClientRect().height + 12) + 'px';
      job.title.scrollIntoView({ block: 'start' });
    }
    function notePickupCopied(job) {
      var note = document.createElement('p');
      note.className = 'note pickup-copied-note';
      note.textContent = 'This pickup is already on your route and will not be added again. Enter the DROP-OFF address in the Drop-off box below.';
      job.title.insertAdjacentElement('afterend', note);
    }
    addJobFromPickup = function (id) {
      var pickup = state.stops.find(function (stop) { return stop.id === id; });
      if (!pickup || pickup.tag === 'R' || pickup.tag === 'H' || kindOf(pickup) !== 'P' || !RL.hasCoords(pickup)) {
        toast('This pickup is no longer available.');
        return;
      }
      var job = addJob();
      job.existingPickup = pickup;
      // Same pickup, new drop-off: each drop-off gets its own weight and items; the pay code comes from the pickup.
      job.payCode = pickup.payCode;
      var oldGoods = job.container.querySelector('.goods-fields');
      if (oldGoods) oldGoods.remove();
      rows.filter(function (r) { return r.job === job && r.kind === 'D' && !r.goodsEl; }).forEach(function (r) {
        var g = goodsFields(r);
        r.goodsEl = g;
        r.hasGoods = true;
        r.notesHost.insertAdjacentElement('afterend', g);
      });
      var place = { display_name: pickup.label, lat: pickup.lat, lon: pickup.lon, saved: true };
      job.pickup.results = [place];
      choose(job.pickup, place);
      notePickupCopied(job);
      map.closePopup();
      openBatch();
      scrollToJob(job);
    };
    $('btn-panel-add-stops').addEventListener('click', openBatch);
    $('batch-order-list').addEventListener('click', function () {
      openPanel();
      $('order-list-toolbar').scrollIntoView({ block: 'start' });
      // openPanel() resets scroll after 50ms; scroll again once that has run.
      setTimeout(function () { $('order-list-toolbar').scrollIntoView({ block: 'start' }); }, 80);
    });
    $('batch-full-page').addEventListener('click', function () {
      openPanel();
    });
    function addStandaloneRow() {
      var r = addRow();
      if (!r) return;
      r.input.style.scrollMarginTop = ($('batch-search-actions').getBoundingClientRect().height + 12) + 'px';
      r.input.scrollIntoView({ block: 'start' });
      r.input.focus({ preventScroll: true });
    }
    $('batch-add-special').addEventListener('click', function () {
      var r = addRow(null, null, 'H');
      if (!r) return;
      r.input.style.scrollMarginTop = ($('batch-search-actions').getBoundingClientRect().height + 12) + 'px';
      r.input.scrollIntoView({ block: 'start' });
      r.input.focus({ preventScroll: true });
    });
    $('batch-add-row').addEventListener('click', addStandaloneRow);
    $('batch-add-row-top').addEventListener('click', addStandaloneRow);
    $('batch-add-job').addEventListener('click', function () { scrollToJob(addJob()); });
    $('batch-find').addEventListener('click', findAll);
    $('batch-commit').addEventListener('click', commit);
    function startNewDay() {
      if (!window.confirm('Start a new day? Draft jobs and standalone drafts will be cleared and numbering restarts at Job 1. Unfinished route stops, previous logs and photos are kept. Job names may repeat.')) return;
      var logDay = resolveLogDay(state.logDate, Date.now());
      var candidate = Object.assign({}, state, { nextJobNum: 1, logDate: logDay, logOn: true, logPeriod: 'selected' });
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(candidate));
      } catch (error) {
        toast('Could not start a new day. Storage may be full or blocked.');
        return;
      }
      state.logDate = logDay;
      state.logOn = true;
      state.logPeriod = 'selected';
      state.nextJobNum = 1;
      reset();
      $('log-period').value = 'selected';
      $('log-view-date').value = logDay;
      renderAll();
      renderLog();
      toast('New day ready. Previous logs and unfinished stops are kept.');
    }
    $('log-new-day').addEventListener('click', startNewDay);
    reset();
  })();

  /* ---------- stops ---------- */

  /* ---------- saved addresses and home ---------- */

  var SAVED_KEY = 'crm.saved';
  var HOME_KEY = 'crm.home';

  function readJson(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; }
  }

  function rememberAddress(s) {
    if (!RL.hasCoords(s) || !s.label) { toast('Choose an address before saving it.'); return false; }
    var list = readJson(SAVED_KEY, []);
    var previous = list.find(function (x) { return x.label === s.label; });
    list = list.filter(function (x) { return x.label !== s.label; });
    var entry = { label: s.label, lat: s.lat, lon: s.lon };
    var businessName = s.businessName === undefined ? previous && previous.businessName : s.businessName;
    if (businessName) entry.businessName = businessName;
    list.unshift(entry);
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 4000)));
      return true;
    } catch (e) {
      toast('Could not save this address. Storage may be full or blocked.');
      return false;
    }
  }

  function savedMatches(q) {
    var words = normalizeAddress(q).toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return readJson(SAVED_KEY, []).filter(function (x) {
      var l = normalizeAddress(x.label).toLowerCase() + ' ' + String(x.businessName || '').toLowerCase();
      return words.every(function (w) { return l.indexOf(w) >= 0; });
    }).slice(0, 5).map(function (x) {
      return { display_name: normalizeAddress(x.label), lat: x.lat, lon: x.lon, saved: true, businessName: x.businessName || '' };
    });
  }

  // Edit replaces the address of an existing stop; the next ADD applies the picked address to it.
  var editId = null;
  function cancelAddressEdit() {
    if (!editId) return;
    editId = null;
    clearTimeout(suggestTimer);
    suggestSeq++;
    $('address-edit-panel').hidden = true;
    $('btn-add').textContent = 'ADD';
    singleGoods.weightKg = '';
    singleGoods.weightEstimated = false;
    singleGoods.items = '';
    singleGoods.companyPrice = '';
    singleGoods.payCode = '';
    $('single-goods').textContent = '';
    $('single-goods').appendChild(goodsFields(singleGoods));
    clearPending();
    $('q').value = '';
    $('results').textContent = '';
  }
  function startEdit(s) {
    map.closePopup();
    clearPending();
    editId = s.id;
    $('q').value = normalizeAddress(s.label);
    $('results').textContent = '';
    singleGoods.weightKg = s.weightKg || '';
    singleGoods.weightEstimated = !!s.weightEstimated;
    singleGoods.items = s.items || '';
    singleGoods.companyPrice = s.companyPrice || '';
    singleGoods.payCode = s.payCode || '';
    $('single-goods').textContent = '';
    $('single-goods').appendChild(goodsFields(singleGoods));
    $('address-edit-panel').hidden = false;
    $('btn-add').textContent = 'Save address change';
    $('app').classList.add('open');
    $('btn-wide').textContent = 'Hide panel';
    $('address-edit-panel').scrollIntoView({ block: 'start' });
    toast('Search for the new address, select it, then save the change.');
  }
  $('cancel-address-edit').addEventListener('click', function () {
    var id = editId;
    cancelAddressEdit();
    showStopInOrderList(id);
  });
  function applyAddressEdit() {
    var s = state.stops.find(function (x) { return x.id === editId; });
    if (!s) { cancelAddressEdit(); toast('This stop is no longer in the order list.'); return; }
    if (!pending) { toast('Pick the new address first, or tap the map.'); return; }
    s.label = pending.label;
    s.lat = pending.lat;
    s.lon = pending.lon;
    s.weightKg = singleGoods.weightKg;
    s.weightEstimated = !!singleGoods.weightEstimated;
    s.items = singleGoods.items;
    s.payCode = singleGoods.payCode || '';
    updateLinkedPayCode(s);
    cancelAddressEdit();
    if (state.calculated) {
      state.stops = RL.sortByTiers(state.stops, gps);
      state.nextNum = RL.renumber(state.stops);
    }
    save();
    renderAll();
    closeSheet();
    toast('Address updated.');
  }

  function resolveSingleJob(jobNumber, stopKind) {
    var name = String(jobNumber || '').trim();
    if (!name) return null;
    var normalized = name.toLowerCase();
    var active = state.stops.find(function (s) {
      return s.jobId && s.jobName && s.jobName.toLowerCase() === normalized;
    });
    if (stopKind === 'P') {
      if (active) {
        toast('That job number is already active. Use it for a drop-off or choose another number.');
        return false;
      }
      return { id: newId(), name: name, companyJobNumber: name };
    }
    if (active) return { id: active.jobId, name: active.jobName, payCode: active.payCode || '' };
    toast('No active pickup uses that job number. Add its pickup first, or leave the number blank for a standalone drop-off.');
    return false;
  }

  function addStop(over) {
    if (!over) {
      var invalidGoods = $('single-goods').querySelector('input:invalid');
      if (invalidGoods) { invalidGoods.reportValidity(); toast(invalidGoods.validationMessage); return; }
    }
    if (editId && !over) { applyAddressEdit(); return; }
    var tg = over ? over.tag : tag;
    var pl = over ? over.place : pending;
    var est = over && over.est != null ? over.est : parseInt($('est').value, 10);
    var singleJob = null;
    var stop;
    if (tg === 'R') {
      stop = { id: newId(), tag: 'R', label: pl ? 'Rest break: ' + pl.label : 'Rest break', est: est, num: state.nextNum++ };
      if (pl) { stop.lat = pl.lat; stop.lon = pl.lon; }
    } else {
      if (!pl) { toast('Pick an address first, or tap the map.'); return; }
      if (!over && tg !== 'H') {
        singleJob = resolveSingleJob($('single-job-number').value, kind);
        if (singleJob === false) return;
      }
      var leadNum = function (t) { var m = /^\s*(\d+[a-z]?(?:[\/-]\d+)?)\b/i.exec(t || ''); return m ? m[1].toLowerCase() : ''; };
      var dup = state.stops.some(function (s) {
        if (s.tag === 'R' || s.tag === 'H') return false;
        if (s.label === pl.label) return true;
        // Street-only hits share one coordinate, so different house numbers are different stops.
        return RL.hasCoords(s) && leadNum(s.label) === leadNum(pl.label) && Math.abs(s.lat - pl.lat) < 0.00005 && Math.abs(s.lon - pl.lon) < 0.00005;
      });
      if (dup && tg !== 'H' && !(over && over.jobId) && !singleJob) { toast('That address is already on the list.'); return; }
      stop = { id: newId(), tag: tg, label: pl.label, lat: pl.lat, lon: pl.lon, est: est, num: state.nextNum++, kind: over && over.kind ? over.kind : kind };
      // Street-only hits share one point; nudge each extra stop about 12 m so every pin shows.
      if (RL.hasCoords(stop) && !(over && over.jobId)) {
        var same = state.stops.filter(function (s) { return RL.hasCoords(s) && Math.abs(s.lat - stop.lat) < 0.0001 && Math.abs(s.lon - stop.lon) < 0.0001; }).length;
        if (same) { stop.lat += 0.00011 * same; stop.lon += 0.00011 * same; }
      }
      if (tg === 'H') {
        state.stops = state.stops.filter(function (s) { return s.tag !== 'H'; });
        if (!over && !readJson(HOME_KEY, null)) localStorage.setItem(HOME_KEY, JSON.stringify(pl));
      }
      rememberAddress(stop);
    }
    if (over && over.companyJobNumber) stop.companyJobNumber = over.companyJobNumber;
    if (tg !== 'R') {
      stop.weightKg = over ? over.weightKg || '' : singleGoods.weightKg;
      stop.weightEstimated = over ? !!over.weightEstimated : !!singleGoods.weightEstimated;
      stop.items = over ? over.items || '' : singleGoods.items;
      stop.companyPrice = over ? over.companyPrice || '' : singleGoods.companyPrice || '';
      stop.payCode = over ? over.payCode || '' : singleGoods.payCode || '';
      if (over && over.jobId) {
        stop.jobId = over.jobId;
        stop.jobName = over.jobName;
        stop.companyJobNumber = over.companyJobNumber || '';
      } else if (singleJob) {
        if (singleJob.payCode && stop.payCode && singleJob.payCode !== stop.payCode) {
          toast('Use the same pay code as the linked pickup.');
          return;
        }
        stop.payCode = singleJob.payCode || stop.payCode;
        stop.jobId = singleJob.id;
        stop.jobName = singleJob.name;
        stop.companyJobNumber = singleJob.companyJobNumber;
        updateLinkedPayCode(stop);
      }
    }
    var wasCalc = state.calculated;
    var homeAt = -1;
    state.stops.forEach(function (s, i) { if (s.tag === 'H') homeAt = i; });
    if (tg !== 'H' && homeAt >= 0) state.stops.splice(homeAt, 0, stop);
    else state.stops.push(stop);
    // A calculated route re-sorts itself after every add, so the order never goes stale.
    if (wasCalc && RL.hasCoords(stop)) {
      var handPlaced = state.stops.some(function (x) { return (x.lock || x.last) && x.tag !== 'H' && x !== stop; });
      if (handPlaced) {
        // The driver has ordered stops by hand, so the new stop is slotted in where it adds the least distance and nothing else moves.
        state.stops.splice(state.stops.indexOf(stop), 1);
        var lim = state.stops.length;
        state.stops.forEach(function (x, i) { if (x.tag === 'H') lim = Math.min(lim, i); });
        var bestAt = lim, bestCost = Infinity;
        for (var k = 0; k <= lim; k++) {
          var pa = state.stops.slice(0, k).filter(RL.hasCoords).pop() || gps;
          var pb = state.stops.slice(k, lim).filter(RL.hasCoords)[0] || null;
          var cost = (pa ? RL.haversineKm(pa, stop) : 0) + (pb ? RL.haversineKm(stop, pb) : 0) - (pa && pb ? RL.haversineKm(pa, pb) : 0);
          if (cost < bestCost) { bestCost = cost; bestAt = k; }
        }
        state.stops.splice(bestAt, 0, stop);
      } else {
        state.stops = RL.sortByTiers(state.stops, gps);
      }
      state.nextNum = RL.renumber(state.stops);
      state.calculated = true;
    } else {
      state.calculated = false;
    }
    if (!over) clearPending();
    if (!over) {
      singleGoods.weightKg = '';
      singleGoods.weightEstimated = false;
      singleGoods.items = '';
      singleGoods.companyPrice = '';
      singleGoods.payCode = '';
      $('single-goods').textContent = '';
      $('single-goods').appendChild(goodsFields(singleGoods));
    }
    $('q').value = '';
    // quiet batch adds save and render once at the end instead of per stop.
    if (!over || !over.quiet) {
      save();
      renderAll();
    }
    var addedStopPoint = !over && RL.hasCoords(stop) ? [stop.lat, stop.lon] : null;
    if (over && RL.hasCoords(stop) && !map.getBounds().contains([stop.lat, stop.lon])) map.panTo([stop.lat, stop.lon]);
    if (!over) pauseFollow(120000);
    if (!over) closeSheet();
    if (addedStopPoint) {
      // Wait until the Add / Stops sheet is closed before changing the map view.
      window.requestAnimationFrame(function () {
        map.setView(addedStopPoint, 17, { animate: false });
      });
    }
  }

  function updateUndo() { trackUndo(); }
  function deleteStop(id) {
    var i = state.stops.findIndex(function (x) { return x.id === id; });
    if (i < 0) return;
    var stop = state.stops[i];
    if (stop.jobId) {
      var jobStopIds = state.stops.filter(function (s) { return s.jobId === stop.jobId; })
        .map(function (s) { return s.id; });
      removeStops(jobStopIds);
      toast('Deleted the linked job and all its active stops.');
      return;
    }
    removeStop(id);
    toast('Stop deleted. Any other stops at the same address are kept.');
  }
  function stepHistory(from, to, msg) {
    var snap = from.pop();
    if (!snap) return;
    to.push(snapNow());
    var o = JSON.parse(snap);
    state.stops = o.stops;
    state.nextNum = o.nextNum;
    state.calculated = o.calculated;
    restoring = true;
    map.closePopup();
    save();
    restoring = false;
    renderAll();
    toast(msg);
  }
  function undoDelete() { stepHistory(undoStack, redoStack, 'Undone.'); }
  function redoChange() { stepHistory(redoStack, undoStack, 'Redone.'); }

  function removeStop(id) {
    removeStops([id]);
  }

  function removeStops(ids) {
    state.stops = state.stops.filter(function (s) { return ids.indexOf(s.id) < 0; });
    if (!state.stops.some(function (s) { return s.tag !== 'R'; })) {
      state.nextNum = 1;
      state.calculated = false;
    } else if (state.calculated) {
      state.nextNum = RL.renumber(state.stops);
    }
    map.closePopup();
    save();
    renderAll();
  }

  function moveStop(id, dir) {
    var i = state.stops.findIndex(function (s) { return s.id === id; });
    var j = i + dir;
    if (i < 0 || j < 0 || j >= state.stops.length) return;
    var tmp = state.stops[i];
    state.stops[i] = state.stops[j];
    state.stops[j] = tmp;
    state.stops[j].lock = true;
    state.stops[j].last = false;
    if (state.calculated) state.nextNum = RL.renumber(state.stops);
    save();
    renderAll();
  }

  function changeTag(id, newTag, recalc) {
    var s = state.stops.find(function (x) { return x.id === id; });
    if (!s || s.tag === newTag) return;
    if (s.jobId && (newTag === 'R' || newTag === 'H')) {
      toast('Keep linked jobs as work stops. Add rest or Home separately.');
      renderAll();
      reopenPopup(id);
      return;
    }
    var changesRest = s.tag === 'R' || newTag === 'R';
    s.tag = newTag;
    if (s.payCode && (newTag === 'SC' || newTag === 'EX' || newTag === 'VIP')) {
      s.payCode = '';
      updateLinkedPayCode(s);
    }
    if (newTag === 'H') {
      state.stops = state.stops.filter(function (x) { return x.tag !== 'H' || x.id === id; });
      state.stops.splice(state.stops.indexOf(s), 1);
      state.stops.push(s);
    }
    if (changesRest) state.nextNum = RL.renumber(state.stops);
    if (recalc && state.calculated) {
      // The order stays as it is; only Sort or Calculate re-sorts.
      map.closePopup();
      save();
      renderAll();
      toast('Type changed. Order kept; tap Sort to re-sort.');
      return;
    }
    save();
    renderAll();
    toast('Type changed. Order kept; tap Sort to re-sort.');
  }

  function makeLast(id) {
    var s = state.stops.find(function (x) { return x.id === id; });
    if (!s) return;
    state.stops.forEach(function (x) { x.last = false; });
    s.lock = false;
    s.last = true;
    var keep = popupIsOpen;
    map.closePopup();
    getGps().then(function (g) {
      state.stops = RL.sortByTiers(state.stops, g);
      finishCalc(false);
      if (keep) reopenPopup(id);
    });
  }

  // Ad hoc job: put this stop first and re-sort the rest from it.
  function makeNext(id) {
    if (!requireAccess()) return;
    var s = state.stops.find(function (x) { return x.id === id; });
    if (!s) return;
    var rest = state.stops.filter(function (x) { return x.id !== id; });
    rest.forEach(function (x) { if (x.tag !== 'H') x.lock = false; });
    s.lock = true;
    s.last = false;
    state.stops = [s].concat(RL.sortByTiers(rest, s));
    var keep = popupIsOpen;
    map.closePopup();
    finishCalc(false);
    if (keep) reopenPopup(id);
  }

  function showDemoStartMarker() {
    if (!state.demoStart) return;
    if (gpsMarker) map.removeLayer(gpsMarker);
    gpsMarker = L.marker([gps.lat, gps.lon], {
      icon: L.divIcon({ className: 'demo-start-marker', html: '<span>START</span>', iconSize: [44, 44], iconAnchor: [22, 22] }),
      draggable: true,
      title: 'Test driver start: drag to move'
    }).addTo(map);
    gpsMarker.on('dragend', function () {
      var point = gpsMarker.getLatLng();
      setDemoStart(+point.lat.toFixed(6), +point.lng.toFixed(6));
    });
    var del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'Delete START';
    del.addEventListener('click', function () {
      gpsRequestSeq++;
      map.closePopup();
      if (gpsMarker) map.removeLayer(gpsMarker);
      gpsMarker = null;
      delete state.demoStart;
      gps = null;
      save();
      renderAll();
      toast('START deleted. Tap GPS to use your actual location.');
    });
    gpsMarker.bindPopup(del);
  }

  function setDemoStart(lat, lon) {
    gpsRequestSeq++;
    state.demoStart = { lat: lat, lon: lon };
    gps = state.demoStart;
    followAuto = false;
    clearTimeout(resumeTimer);
    setFollow(false);
    showDemoStartMarker();
    if (state.stops.some(RL.hasCoords)) state.calculated = true;
    save();
    renderAll();
    toast('Test driver start set. Drag START to move it; tap GPS to use your actual location.');
  }

  function getGps(useActual) {
    if (DEMO !== undefined && state.demoStart && !useActual) return Promise.resolve(state.demoStart);
    var requestSeq = gpsRequestSeq;
    return new Promise(function (resolve) {
      if (!navigator.geolocation) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(function (p) {
        if (requestSeq !== gpsRequestSeq) { resolve(null); return; }
        if (useActual && state.demoStart) {
          delete state.demoStart;
          gpsRequestSeq++;
          save();
        }
        gps = { lat: p.coords.latitude, lon: p.coords.longitude };
        if (!weatherByGps) { weatherByGps = true; loadWeather(); }
        lookupSuburb();
        if (gpsMarker) map.removeLayer(gpsMarker);
        gpsMarker = L.circleMarker([gps.lat, gps.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map);
        resolve(gps);
      }, function () { resolve(null); }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
    });
  }

  function applyGps(p) {
    if (DEMO !== undefined && state.demoStart) return;
    gps = { lat: p.coords.latitude, lon: p.coords.longitude };
    if (gpsMarker) map.removeLayer(gpsMarker);
    gpsMarker = L.circleMarker([gps.lat, gps.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map);
  }

  // The GPS button on the map keeps the view on the driver; dragging the map or tapping again stops it.
  var followId = null;
  var panOn = false;
  function setFollow(on) {
    panOn = on;
    if (followId === null && navigator.geolocation) {
      followId = navigator.geolocation.watchPosition(function (p) {
        if (DEMO !== undefined && state.demoStart) return;
        noteSpeed(p);
        applyGps(p);
        // An open popup means the driver is working on a stop; do not yank the map back to the GPS dot.
        if (panOn && !popupIsOpen) map.panTo([gps.lat, gps.lon]);
      }, function (err) {
        // Timeouts happen in weak signal; the watch keeps running, so only a refused permission ends following.
        if (DEMO !== undefined && state.demoStart) return;
        if (!err || err.code !== 1) return;
        toast('Could not get your location. Check location permission.');
        followAuto = false;
        setFollow(false);
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    }
    var fb = $('btn-follow');
    fb.textContent = panOn ? 'GPS\nfollowing' : (followAuto ? 'GPS\npaused' : 'GPS');
    fb.classList.toggle('on', panOn);
    fb.classList.toggle('paused', !panOn && followAuto);
  }
  // Following starts by itself; dragging the map pauses it and it resumes after 20 s. The GPS button turns it off or on for good.
  var followAuto = false;
  var resumeTimer = null;
  $('btn-follow').addEventListener('click', function () {
    clearTimeout(resumeTimer);
    if (DEMO !== undefined && state.demoStart) {
      getGps(true).then(function (g) {
        if (!g) { toast('Could not get your location. Test driver start is still in use.'); return; }
        followAuto = true;
        setFollow(true);
        map.setView([g.lat, g.lon], Math.max(map.getZoom(), 15));
        renderAll();
      });
      return;
    }
    if (panOn) { followAuto = false; setFollow(false); return; }
    followAuto = true;
    setFollow(true);
    if (gps) map.setView([gps.lat, gps.lon], Math.max(map.getZoom(), 15));
  });
  function pauseFollow(ms) {
    if (!followAuto) return;
    if (panOn) setFollow(false);
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(function () { if (followAuto) setFollow(true); }, typeof ms === 'number' ? ms : 20000);
  }
  map.on('dragstart', function () { pauseFollow(); });

  // Live driving speed: a smoothed average of recent moving GPS readings. Stopped, no reading or a stale reading uses the saved speed.
  var liveKmh = null;
  var liveAt = 0;
  function noteSpeed(p) {
    var ms = p && p.coords ? p.coords.speed : null;
    if (typeof ms !== 'number' || !isFinite(ms)) return;
    var kmh = ms * 3.6;
    if (kmh < 8) return;
    kmh = Math.min(110, kmh);
    liveKmh = liveKmh === null || Date.now() - liveAt > 600000 ? kmh : liveKmh * 0.9 + kmh * 0.1;
    liveAt = Date.now();
  }
  function effSpeed() {
    return liveKmh !== null && Date.now() - liveAt < 600000 ? Math.max(15, liveKmh) : state.speed;
  }
  function startPoint() {
    if (gps) return gps;
    for (var i = 0; i < state.stops.length; i++) {
      if (RL.hasCoords(state.stops[i])) return state.stops[i];
    }
    return null;
  }

  function finishCalc(fit) {
    state.nextNum = RL.renumber(state.stops);
    state.calculated = true;
    save();
    renderAll();
    closeSheet();
    // Make last / First / a popup recalc keep the view on the stop being worked on.
    if (fit !== false) fitNext();
  }

  function needsStops() {
    if (state.stops.some(RL.hasCoords)) return false;
    toast('Add at least one address first.');
    return true;
  }

  $('btn-calc').addEventListener('click', function () {
    if (!requireAccess() || needsStops()) return;
    getGps().then(function (g) {
      state.stops = RL.sortByTiers(state.stops, g);
      finishCalc();
      if (!g) toast('No GPS, so the route starts from the first stop.');
    });
  });

  $('btn-addup').addEventListener('click', function () {
    if (!requireAccess() || needsStops()) return;
    getGps().then(function () { finishCalc(); });
  });
  // Sort/order re-sorts the route; stops set with First, Last or a number keep their place.
  $('btn-sort').addEventListener('click', function () {
    if (!requireAccess() || needsStops()) return;
    // Hand-placed stops normally keep their slot; the driver can overwrite them to get one clean nearest-road run.
    var placed = state.stops.some(function (s) { return (s.lock || s.last) && s.tag !== 'H'; });
    if (placed && window.confirm('Some stops were placed by hand. OK = sort everything by closest distance. Cancel = keep those in place.')) {
      state.stops.forEach(function (s) { if (s.tag !== 'H') { s.lock = false; s.last = false; } });
    }
    getGps().then(function (g) {
      state.stops = RL.sortByTiers(state.stops, g);
      finishCalc();
      toast('Sorted first to last.');
    });
  });

  /* ---------- day log ---------- */

  function dayKey(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function validDayKey(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var parts = value.split('-');
    return dayKey(new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])).getTime()) === value;
  }

  function resolveLogDay(value, now) {
    var today = dayKey(now);
    return validDayKey(value) && value >= today ? value : today;
  }

  function closedEntryOutAt(entry, now, selectedDay) {
    return dayKey(entry.inAt) === dayKey(now) || entry.day === selectedDay ? now : entry.inAt;
  }

  function formatLogDay(value) {
    if (!validDayKey(value)) return value || 'Unknown day';
    var parts = value.split('-');
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
      .toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  function groupLogRows(rows) {
    var grouped = Object.create(null);
    var days = [];
    rows.forEach(function (entry) {
      var day = entry.day || '';
      if (!Object.prototype.hasOwnProperty.call(grouped, day)) {
        grouped[day] = [];
        days.push(day);
      }
      grouped[day].push(entry);
    });
    days.sort();
    return days.map(function (day) { return { day: day, rows: grouped[day] }; });
  }

  function currentLogDay(now) {
    now = typeof now === 'number' ? now : Date.now();
    var today = dayKey(now);
    state.logDate = resolveLogDay(state.logDate, now);
    var input = $('log-date');
    if (input) {
      input.min = today;
      input.value = state.logDate;
    }
    return state.logDate;
  }

  function selectedLogDay() {
    var input = $('log-view-date');
    if (!validDayKey(input.value)) {
      var days = state.log.map(function (entry) { return entry.day; }).filter(validDayKey).sort();
      input.value = days.length ? days[days.length - 1] : currentLogDay();
    }
    return input.value;
  }

  function openEntryFor(stopId) {
    return state.log.find(function (e) { return e.stopId === stopId && !e.outAt && !e.cancelled; }) || null;
  }

  function isMediaPhoto(uri) {
    return typeof uri === 'string' && /^content:\/\/media\/.+/.test(uri);
  }

  function attachStopPhoto(stopId, uri) {
    if (!isMediaPhoto(uri)) throw new Error('The saved photo location is invalid.');
    var target = openEntryFor(stopId);
    var entry = !!target;
    if (!target) target = state.stops.find(function (s) { return s.id === stopId; });
    if (!target) throw new Error('That stop is no longer on the route.');
    if (!Array.isArray(target.photos)) target.photos = [];
    target.photos.push(uri);
    save();
    return entry;
  }

  function moveStopPhotosToLog(stop, record) {
    record.photos = Array.isArray(stop.photos) ? stop.photos.filter(isMediaPhoto) : [];
    stop.photos = [];
  }

  // Out closes this stop's entry; pickups at the same location are handled together.
  function sharedPickupStops(stop) {
    if (stop.tag === 'R' || stop.tag === 'H' || kindOf(stop) !== 'P' || !RL.hasCoords(stop)) return [stop];
    return state.stops.filter(function (candidate) {
      return candidate.tag !== 'R' && candidate.tag !== 'H' && kindOf(candidate) === 'P' &&
        RL.hasCoords(candidate) && candidate.lat === stop.lat && candidate.lon === stop.lon;
    });
  }

  function stampStop(s, button) {
    if (arrivalPending) {
      toast('Checking location for an arrival. Please wait.');
      return;
    }
    if (!state.stops.some(function (stop) { return stop.id === s.id; })) {
      toast('This stop is no longer on the route.');
      return;
    }
    if (!state.logOn) {
      state.logOn = true;
      save();
      $('btn-log').textContent = 'Log ON';
      $('btn-log').classList.add('log-on');
      toast('Arrival logging enabled.');
    }
    var mine = openEntryFor(s.id);
    if (mine) {
      var now = Date.now();
      var pickupIds = sharedPickupStops(s).map(function (stop) { return stop.id; });
      var completedIds = [];
      state.log.forEach(function (entry) {
        if (!entry.outAt && !entry.cancelled && pickupIds.indexOf(entry.stopId) >= 0) {
          entry.outAt = now;
          if (completedIds.indexOf(entry.stopId) < 0) completedIds.push(entry.stopId);
        }
      });
      toast('Out ' + fmtTime(now) + ' (' + entryMinutes(mine) + ' min) at ' + s.label);
      removeStops(completedIds);
      renderLog();
      if (state.stops.some(RL.hasCoords)) fitNext();
      return;
    }
    if (s.jobId && s.kind === 'D' && state.stops.some(function (x) { return x.jobId === s.jobId && x.kind === 'P'; })) {
      toast('Log the linked pickup before this drop-off.');
      return;
    }
    arrivalPending = s.id;
    if (button) {
      button.disabled = true;
      button.textContent = 'Checking GPS...';
    }
    toast('Checking location for arrival...');
    return Promise.resolve().then(function () { return getGps(); }).then(function (g) {
      if (!state.stops.some(function (stop) { return stop.id === s.id; })) {
        toast('This stop is no longer on the route.');
        return;
      }
      if (g && RL.hasCoords(s)) {
        var m = RL.haversineKm(g, s) * 1000;
        var far = m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
        if (m > 300 && !window.confirm('You are ' + far + ' from this stop. Log arrival anyway?')) return;
      }
      arriveAt(s);
    }).then(function () {
      arrivalPending = null;
      if (button) { button.disabled = false; button.textContent = 'Arrive'; }
    }, function (error) {
      arrivalPending = null;
      if (button) { button.disabled = false; button.textContent = 'Arrive'; }
      console.error('Unable to finish arrival:', error);
      toast('Could not finish arrival. Check the log and try again.');
    });
  }

  // Any stop still open is treated as finished (Out now) and removed from the route.
  function arriveAt(s) {
    var now = Date.now();
    var logDay = currentLogDay(now);
    var arrivals = sharedPickupStops(s);
    var arrivalIds = arrivals.map(function (stop) { return stop.id; });
    var done = [];
    state.log.forEach(function (e) {
      if (!e.outAt && !e.cancelled && arrivalIds.indexOf(e.stopId) < 0) {
        e.outAt = closedEntryOutAt(e, now, logDay);
        if (e.tag !== 'R' && e.tag !== 'H' && e.tag !== 'F') e.autoOutUnreviewed = true;
        done.push(e.stopId);
      }
    });
    var previous = state.log.filter(function (e) { return e.day === logDay && RL.hasCoords(e); }).slice(-1)[0] || gps;
    arrivals.forEach(function (stop) {
      if (openEntryFor(stop.id)) return;
      var record = {
        id: newId(), stopId: stop.id, day: logDay, num: stop.num, label: stop.label,
        kind: kindOf(stop), tag: stop.tag, inAt: now, outAt: 0,
        weightKg: stop.weightKg || '', items: stop.items || '',
        weightEstimated: !!stop.weightEstimated,
        companyPrice: stop.companyPrice || '',
        payCode: stop.payCode || '',
        lat: stop.lat, lon: stop.lon
      };
      moveStopPhotosToLog(stop, record);
      if (stop.companyJobNumber) record.companyJobNumber = stop.companyJobNumber;
      if (previous && RL.hasCoords(stop)) record.distanceKm = RL.roadKm(previous, stop);
      if (stop.jobId) {
        record.jobId = stop.jobId;
        record.jobName = stop.jobName;
        record.companyJobNumber = stop.companyJobNumber || '';
        var existing = state.log.find(function (e) { return e.jobId === stop.jobId && e.jobPlan; });
        var plan = existing ? existing.jobPlan : state.stops.filter(function (x) { return x.jobId === stop.jobId; }).map(function (x) {
          return { stopId: x.id, label: x.label, kind: x.kind, tag: x.tag, lat: x.lat, lon: x.lon,
            weightKg: x.weightKg || '', weightEstimated: !!x.weightEstimated, items: x.items || '', companyJobNumber: x.companyJobNumber || '', companyPrice: x.companyPrice || '', payCode: x.payCode || '' };
        });
        if (!existing) record.jobPlan = plan;
        record.jobKm = existing ? existing.jobKm : RL.jobKm(plan);
      }
      state.log.push(record);
      previous = record;
    });
    state.stops = state.stops.filter(function (x) { return done.indexOf(x.id) < 0; });
    if (state.calculated) state.nextNum = RL.renumber(state.stops);
    toast('In ' + fmtTime(now) + ' at ' + s.label);
    save();
    renderAll();
    renderLog();
    var mk = markerById[s.id];
    if (mk) {
      mk.options.stopId = s.id;
      mk.openPopup();
    }
  }

  function entryMinutes(e) {
    return e.outAt ? Math.max(0, Math.round((e.outAt - e.inAt) / 60000)) : '';
  }

  function csvCell(v) {
    var t = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  }

  function logExportEstimates() {
    var estimates = Object.create(null);
    groupLogRows(RL.logRecords(state.log)).forEach(function (group) {
      var jobs = Object.create(null);
      group.rows.forEach(function (entry) {
        if (entry.jobId && !Object.prototype.hasOwnProperty.call(jobs, entry.jobId)) {
          jobs[entry.jobId] = payJobSummary(entry.jobId, group.day);
        }
      });
      estimates[group.day] = {
        day: payDaySummary(group.day, group.rows.reduce(function (total, entry) { return total + (entry.distanceKm || 0); }, 0)),
        jobs: jobs,
        stops: payStopMap(group.day)
      };
    });
    return estimates;
  }

  var logBackupSaving = false;

  function loadPortableLogPhoto(uri) {
    if (!nativePhotos || typeof nativePhotos.thumbnail !== 'function') {
      throw new Error('Prepare this report or backup on the phone that took the photos.');
    }
    return nativePhotos.thumbnail({ uri: uri }).then(function (result) {
      if (!result || !result.base64) throw new Error('Could not create a photo thumbnail.');
      return 'data:image/jpeg;base64,' + result.base64;
    });
  }

  function saveLogPhotoBackup() {
    if (logBackupSaving) return;
    if (!state.log.length) { toast('Nothing logged yet.'); return; }
    logBackupSaving = true;
    LogPhotoBackup.serialize(state.log, loadPortableLogPhoto, logExportEstimates()).then(function (data) {
      var name = 'courier-log-photos-' + dayKey(Date.now()) + '.cdma-log.json';
      return saveJsonFile(name, data).then(function (result) {
        if (result !== 'cancelled') {
          toast(result === 'download' ? 'Log and photo backup downloaded. Open it in CDMA on the desktop.' :
            'Log and photo backup saved. Transfer the file to the desktop and open it in CDMA.');
        }
      });
    }).catch(function (error) {
      if (!/cancel/i.test(String(error && error.message || ''))) {
        toast('Could not save log and photo backup: ' + error.message);
      }
    }).then(function () {
      logBackupSaving = false;
    });
  }

  var logReportSharing = false;
  async function saveOrShareLogReport(name, data, mimeType) {
    var cap = window.Capacitor;
    if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) {
      return shareHtmlReport(name, data, mimeType);
    }
    var result = await saveJsonFile(name, data);
    if (result !== 'saved') return result;
    toast('Saved to the location you selected.');
    if (window.confirm('File saved. Share it too?')) {
      try {
        await shareHtmlReport(name, data, mimeType);
      } catch (error) {
        if (error.name !== 'AbortError' && !/cancel/i.test(String(error.message || ''))) {
          toast('File saved, but sharing failed: ' + error.message);
        }
      }
    }
    return result;
  }

  async function shareLogHtml() {
    if (logReportSharing) return;
    if (!state.log.length) { toast('Nothing logged yet.'); return; }
    logReportSharing = true;
    try {
      var data = await LogPhotoBackup.serialize(state.log, loadPortableLogPhoto);
      var report = window.HtmlReport.log(JSON.parse(data).entries, fmtTime, logExportEstimates());
      var result = await shareHtmlReport('courier-log-' + dayKey(Date.now()) + '-' + Date.now().toString(36) + '.html', report, 'text/html');
      if (result === 'download') toast('Log HTML report downloaded.');
      else if (result === 'saved') toast('Log HTML report saved.');
    } catch (error) {
      if (error.name !== 'AbortError' && !/cancel/i.test(String(error.message || ''))) {
        toast('Could not share log report: ' + error.message);
      }
    } finally {
      logReportSharing = false;
    }
  }

  function importLogPhotoBackup(data) {
    var existingLog = JSON.parse(JSON.stringify(state.log));
    var merged = LogPhotoBackup.merge(existingLog, data.entries);
    if (!merged.added) {
      toast('This backup has no new log entries.');
      return;
    }
    var photoCount = merged.addedEntries.reduce(function (count, entry) {
      return count + (Array.isArray(entry.photos) ? entry.photos.length : 0);
    }, 0);
    if (!window.confirm('Add ' + merged.added + ' log entries and ' + photoCount +
        ' photo thumbnails? Existing log entries will stay; duplicates will be skipped.')) return;
    try {
      var candidate = Object.assign({}, state, { log: merged.entries });
      RL.syncJobPlans(candidate.log, candidate.stops);
      localStorage.setItem(STORE_KEY, JSON.stringify(candidate));
      state = candidate;
      trackUndo();
      refreshPayEstimate();
      renderLog();
      toast('Imported ' + merged.added + ' log entries and ' + photoCount + ' photo thumbnails.');
    } catch (error) {
      toast('Could not open log backup: ' + error.message);
    }
  }

  function renderLog() {
    $('log-on').checked = state.logOn;
    var body = $('log-body');
    if (photoThumbnailObserver) photoThumbnailObserver.disconnect();
    body.textContent = '';
    currentLogDay();
    var selectedDay = selectedLogDay();
    var selectedJobs = state.log.filter(function (e) { return e.day === selectedDay && e.jobId; }).map(function (e) { return e.jobId; });
    var period = $('log-period').value;
    var weekStart = '';
    var weekEnd = '';
    if (period === 'week') {
      var sp = selectedDay.split('-');
      var sd = new Date(Number(sp[0]), Number(sp[1]) - 1, Number(sp[2]));
      var back = (sd.getDay() + 6) % 7;
      weekStart = dayKey(new Date(sd.getFullYear(), sd.getMonth(), sd.getDate() - back).getTime());
      weekEnd = dayKey(new Date(sd.getFullYear(), sd.getMonth(), sd.getDate() - back + 6).getTime());
    }
    var rows = RL.logRecords(state.log.filter(function (e) {
      if (period === 'week') return e.day >= weekStart && e.day <= weekEnd;
      return period === 'all' || e.day === selectedDay || selectedJobs.indexOf(e.jobId) >= 0;
    }));
    if (!rows.length) {
      var past = state.log.length ? ' Other saved days: ' + state.log.length + ' entries (Save / Share sends all).' : '';
      body.textContent = (state.logOn ? 'No stops in this log view. Tap Arrive on a stop.' : 'Log is off. Tick the box to record In and Out times.') + past;
      return;
    }
    groupLogRows(rows).forEach(function (group) {
      var dayHeading = document.createElement('h3');
      dayHeading.className = 'log-day-heading';
      dayHeading.textContent = formatLogDay(group.day);
      body.appendChild(dayHeading);
      var paid = typeof payDaySummary === 'function' ?
        payDaySummary(group.day, group.rows.reduce(function (n, r) { return n + (r.distanceKm || 0); }, 0)) : '';
      if (paid) {
        var payLine = document.createElement('div');
        payLine.className = 'log-pay-line';
        payLine.textContent = paid;
        body.appendChild(payLine);
      }
      var previousJob = null;
      var stopPay = payStopMap(group.day);
      group.rows.forEach(function (e, i) {
        if (e.jobId && e.jobId !== previousJob) {
          var heading = document.createElement('h3');
          heading.className = 'log-job-heading';
          heading.textContent = 'Job number: ' + e.jobName + (e.companyJobNumber ? ' | Business name / job number: ' + e.companyJobNumber : '') +
            (e.jobKm == null ? '' : ' | Estimated job distance ' + e.jobKm.toFixed(1) + ' km');
          var jobPay = payJobSummary(e.jobId, group.day);
          if (jobPay) heading.textContent += ' | ' + jobPay;
          body.appendChild(heading);
        }
        previousJob = e.jobId || null;
        var d = document.createElement('div');
        d.className = 'log-row';
        var m = entryMinutes(e);
        var text = (i + 1) + '. ' + e.tag + ' ' + (e.kind === 'P' ? 'Pickup' : 'Dropoff') + ' ' + e.label +
          (e.companyJobNumber && (e.kind === 'D' || !e.jobId) ? ' | Business name / job number: ' + e.companyJobNumber : '') +
          (e.pending ? ' | ' + (e.cancelled ? 'Cancelled' : 'Pending') : ' | In ' + fmtTime(e.inAt) + ' | Out ' + (e.outAt ? fmtTime(e.outAt) : '...') + (e.cancelled ? ' | Cancelled' : '')) +
          (m === '' ? '' : ' | ' + m + ' min') + (e.weightKg == null || e.weightKg === '' ? '' : ' | ' + (e.weightEstimated ? 'Estimated ' : '') + e.weightKg + ' kg') +
          (e.items == null || e.items === '' ? '' : ' | ' + e.items + ' items') +
          (e.distanceKm == null ? '' : ' | Estimated leg ' + e.distanceKm.toFixed(1) + ' km') +
          (stopPay[e.stopId] == null ? '' : ' | Est. pay A$' + (stopPay[e.stopId] / 100).toFixed(2)) +
          (LogPhotoBackup.paySnapshotText(e.savedPaySnapshot) ? ' | Saved backup estimate: ' + LogPhotoBackup.paySnapshotText(e.savedPaySnapshot) : '');
        d.appendChild(document.createTextNode(text));
        if (e.autoOutUnreviewed && !e.pending) {
          var review = document.createElement('button');
          review.type = 'button';
          review.textContent = 'Review automatic Out';
          review.addEventListener('click', function () {
            if (!window.confirm('This Out was recorded automatically when you arrived at another stop. Include it in the rough pay estimate?')) return;
            var original = state.log.find(function (entry) { return entry.id === e.id; });
            if (!original) { toast('This log entry is no longer available.'); return; }
            original.autoOutUnreviewed = false;
            save();
            renderLog();
          });
          d.appendChild(review);
        }
        if (e.outAt && Array.isArray(e.photos) && e.photos.length) {
          var strip = document.createElement('div');
          strip.className = 'log-photos';
          e.photos.forEach(function (uri, photoIndex) {
            var portable = LogPhotoBackup.isPhotoDataUrl(uri);
            if (!portable && !isMediaPhoto(uri)) return;
            var open = document.createElement('button');
            open.type = 'button';
            open.className = 'log-photo-open';
            open.setAttribute('aria-label', portable ? 'Open goods photo ' + (photoIndex + 1) :
              'Open goods photo ' + (photoIndex + 1) + ' in Gallery');
            var image = document.createElement('img');
            image.className = 'log-photo-thumb';
            image.alt = 'Goods photo ' + (photoIndex + 1);
            image.setAttribute('data-photo-uri', uri);
            open.appendChild(image);
            open.addEventListener('click', function () {
              if (portable) {
                if (!window.open(uri, '_blank')) toast('Could not open the photo preview.');
              } else if (nativePhotos) {
                nativePhotos.view({ uri: uri }).catch(function (error) {
                  toast((error && error.message) || 'Could not open Gallery.');
                });
              } else {
                toast('Open this photo backup on the phone that saved the original.');
              }
            });
            strip.appendChild(open);
            watchPhotoThumbnail(uri, image);
          });
          if (strip.childNodes.length) d.appendChild(strip);
        }
        body.appendChild(d);
      });
    });
  }

  function shareCsv() {
    if (!state.log.length) { toast('Nothing logged yet.'); return; }
    var lines = window.HtmlReport.logTable(state.log, fmtTime, logExportEstimates());
    var csv = lines.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var name = 'courier-log-' + dayKey(Date.now()) + '.csv';
    return saveOrShareLogReport(name, csv, 'text/csv').then(function (result) {
      if (result === 'download') toast('CSV downloaded.');
    }).catch(function (error) {
      if (error.name !== 'AbortError' && !/cancel/i.test(String(error.message || ''))) {
        toast('Could not save or share CSV: ' + error.message);
      }
    });
  }

  $('log-photo-backup').addEventListener('click', saveLogPhotoBackup);
  $('log-html').addEventListener('click', shareLogHtml);
  $('log-photo-open').addEventListener('click', function () {
    $('log-photo-file').value = '';
    $('log-photo-file').click();
  });
  $('log-photo-file').addEventListener('change', async function () {
    var file = this.files[0];
    if (!file) return;
    try {
      importLogPhotoBackup(LogPhotoBackup.parse(await file.text()));
    } catch (error) {
      toast('Could not open log backup: ' + error.message);
    }
  });

  $('btn-help').addEventListener('click', function () {
    $('help-dialog').showModal();
    $('help-body').scrollTop = 0;
  });
  $('help-close').addEventListener('click', function () { $('help-dialog').close(); });
  function showFeatureHelp(kind) {
    $('feature-help-pay').hidden = kind !== 'pay';
    $('feature-help-expenses').hidden = kind !== 'expenses';
    $('feature-help-guide').hidden = kind !== 'guide';
    $('feature-help-title').textContent = kind === 'pay' ? 'Driver pay instructions' : kind === 'guide' ? 'Australian Driver & Courier Pay Guide (Weekly Gross Benchmarks)' : 'Fuel / Expenses instructions';
    $('feature-help-dialog').showModal();
    $('feature-help-body').scrollTop = 0;
    $('feature-help-title').focus();
  }
  $('pay-settings-help').addEventListener('click', function () { showFeatureHelp('pay'); });
  $('expense-help').addEventListener('click', function () { showFeatureHelp('expenses'); });
  $('pay-guide-open').addEventListener('click', function () { showFeatureHelp('guide'); });
  $('feature-help-close').addEventListener('click', function () { $('feature-help-dialog').close(); });
  $('job-details-close').addEventListener('click', function () { $('job-details-dialog').close(); });
  function openLogDialog() {
    try { renderLog(); } catch (error) { toast('Log error: ' + error.message); }
    var dialog = $('log-dialog');
    // The dialog sits inside the hidden side panel; a modal there is invisible yet blocks the whole page.
    if (dialog.parentElement !== document.body) document.body.appendChild(dialog);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  $('btn-log').addEventListener('click', openLogDialog);
  ['log-dialog', 'panel'].forEach(function (id) {
    var scroller = $(id);
    var top = document.createElement('button');
    top.type = 'button';
    top.className = 'back-to-top';
    top.textContent = '\u2191 Top';
    top.setAttribute('aria-label', 'Back to top');
    top.hidden = true;
    scroller.appendChild(top);
    top.addEventListener('click', function () { scroller.scrollTo({ top: 0, behavior: 'smooth' }); });
    scroller.addEventListener('scroll', function () { top.hidden = scroller.scrollTop < 300; }, { passive: true });
  });
  $('btn-pay-log').addEventListener('click', openLogDialog);
  window.addEventListener('error', function (event) {
    try { toast('Error: ' + (event.message || 'unknown')); } catch (ignore) { /* toast unavailable */ }
  });
  $('log-close').addEventListener('click', function () { $('log-dialog').close(); });
  $('log-close-top').addEventListener('click', function () { $('log-dialog').close(); });
  $('log-clear-today').addEventListener('click', function () { $('log-del-day').click(); });
  $('log-expenses').addEventListener('click', function () {
    $('log-dialog').close();
    $('btn-expenses').click();
  });
  $('log-period').value = state.logPeriod;
  $('log-period').addEventListener('change', function () {
    state.logPeriod = this.value;
    save();
    renderLog();
  });
  $('log-date').addEventListener('change', function () {
    var chosen = this.value;
    state.logDate = resolveLogDay(chosen, Date.now());
    if (state.logDate !== chosen) toast('Choose today or a future date.');
    save();
    renderLog();
  });
  $('log-view-date').addEventListener('change', function () {
    if (!validDayKey(this.value)) { toast('Choose a valid log day.'); return; }
    if ($('log-period').value !== 'week') {
      $('log-period').value = 'selected';
      state.logPeriod = 'selected';
    }
    save();
    renderLog();
  });
  $('log-on').addEventListener('change', function () {
    state.logOn = $('log-on').checked;
    save();
    renderAll();
    renderLog();
  });
  $('log-share').addEventListener('click', shareCsv);
  $('log-del-day').addEventListener('click', function () {
    var selectedDay = selectedLogDay();
    if (!state.log.some(function (e) { return e.day === selectedDay; })) return;
    if (!window.confirm('Delete the log for ' + formatLogDay(selectedDay) + '? This cannot be undone.')) return;
    state.log = state.log.filter(function (e) { return e.day !== selectedDay; });
    save();
    renderAll();
    renderLog();
  });
  $('log-del-all').addEventListener('click', function () {
    if (!state.log.length) return;
    if (!window.confirm('Delete the whole log (all days)? This cannot be undone.')) return;
    state.log = [];
    save();
    renderAll();
    renderLog();
  });

  /* ---------- rendering ---------- */

  function renderList() {
    var ol = $('list');
    var keepScroll = ol.scrollTop;
    ol.textContent = '';
    var sched = state.calculated ? RL.schedule(state.stops, startPoint(), Date.now(), effSpeed()) : null;
    state.stops.forEach(function (s, i) {
      var t = TAGS[s.tag];
      var li = document.createElement('li');
      li.className = 'row';
      li.tabIndex = -1;

      var num = numInput(s);

      var chip;
      if (s.tag === 'R' && !RL.hasCoords(s)) {
        chip = document.createElement('span');
        chip.textContent = s.tag;
      } else {
        chip = document.createElement('select');
        chip.setAttribute('aria-label', 'Change stop type');
        ['SC', 'EX', 'VIP', 'P', 'R', 'F', 'H'].forEach(function (k) {
          var o = document.createElement('option');
          o.value = k;
          o.textContent = k;
          if (k === s.tag) o.selected = true;
          chip.appendChild(o);
        });
        chip.addEventListener('click', function (ev) { ev.stopPropagation(); });
        chip.addEventListener('change', function () { changeTag(s.id, chip.value); });
      }
      chip.className = 'chip';
      chip.style.background = t.color;
      if (t.dark) chip.style.color = '#1a1a1a';

      var info = document.createElement('div');
      var addr = document.createElement('div');
      addr.className = 'addr';
      addr.textContent = s.label;
      if (s.tag !== 'R') {
        var editAddress = document.createElement('button');
        editAddress.type = 'button';
        editAddress.className = 'address-edit-button';
        editAddress.textContent = '\u270e Edit address';
        editAddress.setAttribute('aria-label', 'Edit the address for ' + s.label);
        editAddress.addEventListener('click', function (ev) { ev.stopPropagation(); startEdit(s); });
        addr.appendChild(editAddress);
      }
      if (s.jobId) {
        var jobName = document.createElement('b');
        jobName.className = 'job-name';
        jobName.textContent = s.jobName + ' - ' + (kindOf(s) === 'P' ? 'Pickup' : 'Dropoff');
        info.appendChild(jobName);
      }
      var meta = document.createElement('div');
      meta.className = 'meta';
      if (s.tag !== 'R') meta.appendChild(kindSelect(s));
      meta.appendChild(document.createTextNode((s.tag === 'R' ? 'Break ' : 'EST ')));
      var sel = document.createElement('select');
      [5, 10, 15, 30, 60, 120].concat(s.est && [5, 10, 15, 30, 60, 120].indexOf(s.est) < 0 ? [s.est] : []).sort(function (a, b) { return a - b; }).forEach(function (m) {
        var o = document.createElement('option');
        o.value = m;
        o.textContent = m === 60 ? '1 hour' : m === 120 ? '2 hours' : m + ' min';
        if (m === s.est) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        s.est = parseInt(sel.value, 10);
        save();
        renderList();
        renderSummary();
      });
      meta.appendChild(sel);
      var adj = document.createElement('input');
      adj.type = 'number';
      adj.step = '5';
      adj.inputMode = 'numeric';
      adj.className = 'adj';
      adj.placeholder = '+/- min';
      adj.setAttribute('aria-label', 'Extra or fewer minutes at this stop');
      if (s.adj) adj.value = s.adj;
      adj.addEventListener('change', function () {
        var v = parseInt(adj.value, 10);
        s.adj = isNaN(v) ? 0 : Math.max(-600, Math.min(600, v));
        save();
        renderList();
        renderSummary();
      });
      meta.appendChild(adj);
      if (s.tag !== 'R') {
        var ph = document.createElement('input');
        ph.type = 'tel';
        ph.className = 'adj phone';
        ph.placeholder = 'Phone';
        ph.setAttribute('aria-label', 'Customer phone number');
        if (s.phone) ph.value = s.phone;
        ph.addEventListener('change', function () {
          s.phone = cleanPhone(ph.value);
          save();
          renderList();
        });
        meta.appendChild(ph);
        if (CAN_PHONE) [['Call', 'tel:'], ['SMS', 'sms:'], ['WhatsApp', 'wa']].forEach(function (p) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'link contact';
          b.textContent = p[0];
          b.addEventListener('click', function (ev) { ev.stopPropagation(); contact(s, p[1]); });
          meta.appendChild(b);
        });
      }
      if (s.lock && s.tag !== 'H' && s.tag !== 'R') {
        var fx = document.createElement('button');
        fx.type = 'button';
        fx.className = 'link fixed';
        fx.textContent = 'Fixed - free';
        fx.addEventListener('click', function (ev) { ev.stopPropagation(); s.lock = false; save(); renderList(); });
        meta.appendChild(fx);
      }
      if (sched) {
        meta.appendChild(document.createTextNode('  Arrive '));
        var at = document.createElement('b');
        at.className = 'arrive';
        at.textContent = fmtTime(sched.items[i].arrive);
        meta.appendChild(at);
      }
      if (s.tag !== 'R') {
        var rc = document.createElement('button');
        rc.type = 'button';
        rc.className = 'link contact recalc';
        rc.textContent = 'Calculate';
        rc.setAttribute('aria-label', 'Recalculate times in list order');
        rc.addEventListener('click', function (ev) {
          ev.stopPropagation();
          if (!requireAccess() || needsStops()) return;
          getGps().then(function () { finishCalc(); });
        });
        meta.appendChild(rc);
      }
      info.appendChild(addr);
      var listPrice = stopPriceText(s);
      if (listPrice) {
        var listPriceEl = document.createElement(s.jobId ? 'span' : 'div');
        listPriceEl.className = 'stop-price';
        listPriceEl.textContent = listPrice;
        if (s.jobId) info.insertBefore(listPriceEl, addr);
        else info.appendChild(listPriceEl);
      }
      info.appendChild(meta);
      var prevGoods = { weightKg: s.weightKg || '', items: s.items || '' };
      if (s.tag !== 'R') info.appendChild(goodsFields(s, function (field) {
        if (field === 'payCode') updateLinkedPayCode(s);
        // A pickup's weight/items flow to its drop-offs unless a drop-off was given different numbers.
        if (s.jobId && kindOf(s) === 'P' && field !== 'payCode') {
          state.stops.forEach(function (d) {
            if (d.jobId !== s.jobId || d === s || kindOf(d) !== 'D') return;
            ['weightKg', 'items'].forEach(function (k) {
              if ((d[k] || '') === prevGoods[k]) d[k] = s[k];
            });
          });
          prevGoods = { weightKg: s.weightKg || '', items: s.items || '' };
        }
        save();
        if (field === 'payCode') renderAll();
      }));

      var acts = document.createElement('div');
      acts.className = 'acts';
      function btn(cls, text, label, fn) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = cls;
        b.textContent = text;
        b.setAttribute('aria-label', label);
        b.addEventListener('click', function (ev) { ev.stopPropagation(); fn(b); });
        acts.appendChild(b);
      }
      btn('mv', '\u25B2', 'Move up', function () { moveStop(s.id, -1); });
      btn('mv', '\u25BC', 'Move down', function () { moveStop(s.id, 1); });
      if (s.tag !== 'H') btn('mv', 'Last', 'Make last stop', function () { makeLast(s.id); });
      if (s.tag !== 'H' && s.tag !== 'R' && RL.hasCoords(s)) btn('mv', 'First', 'Make first stop', function () { makeNext(s.id); });
      if (RL.hasCoords(s)) btn('mv', '\u270e', 'Add or edit note for ' + s.label, function () { addressNotes.open(s.label, true); });
      if (RL.hasCoords(s)) btn('mv', 'Save', 'Save this address for next time', function () {
        if (rememberAddress({ label: s.label, lat: s.lat, lon: s.lon })) toast('Address saved for next time.');
      });
      btn('mv', openEntryFor(s.id) ? 'Out' : 'Arrive', 'Record time at this stop', function (button) { stampStop(s, button); });
      if (RL.hasCoords(s)) {
        var go = document.createElement('button');
        go.type = 'button';
        go.className = 'go';
        go.textContent = 'Go';
        go.setAttribute('aria-label', 'Navigate to stop');
        go.addEventListener('click', function (ev) {
          ev.stopPropagation();
          window.open(navUrl(s), '_blank', 'noopener');
        });
        acts.appendChild(go);
      }
      btn('del', '\u2715', 'Delete stop', function () { deleteStop(s.id); });

      li.appendChild(num);
      li.appendChild(chip);
      li.appendChild(info);
      li.appendChild(acts);
      if (RL.hasCoords(s)) {
        li.addEventListener('click', function () { map.setView([s.lat, s.lon], 16); });
      }
      ol.appendChild(li);
    });
    ol.scrollTop = keepScroll;
  }

  function renderSummary() {
    var el = $('summary');
    var count = state.stops.filter(function (s) { return s.tag !== 'R'; }).length;
    var text = 'Now <b>' + fmtTime(Date.now()) + '</b> &middot; ' + count + ' stop' + (count === 1 ? '' : 's');
    if (state.stops.length) {
      var points = (gps ? [gps] : []).concat(state.stops);
      text += ' &middot; Estimated run <b>' + RL.jobKm(points).toFixed(1) + ' km</b>';
    }
    if (state.calculated && state.stops.length) {
      var sched = RL.schedule(state.stops, startPoint(), Date.now(), effSpeed());
      text += ' &middot; Total <b>' + fmtDuration(sched.end - Date.now()) + '</b> &middot; Finish about <b>' + fmtTime(sched.end) + '</b>';
    } else if (state.stops.length) {
      text += ' &middot; Press Calculate';
    }
    el.innerHTML = text;
    $('summary-top').innerHTML = text;
  }

  function renderTags() {
    document.querySelectorAll('#tags button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tag === tag);
    });
    $('single-job-wrap').hidden = tag === 'R' || tag === 'H';
  }

  function renderKind() {
    document.querySelectorAll('#kind button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.kind === kind);
    });
  }

  function renderAll() {
    var lb = $('btn-log');
    lb.textContent = state.logOn ? 'Log ON' : 'Log OFF';
    lb.classList.toggle('log-on', !!state.logOn);
    renderMap();
    renderList();
    renderSummary();
    renderTrial();
    refreshPayEstimate();
  }

  /* ---------- wiring ---------- */

  $('single-goods').appendChild(goodsFields(singleGoods));

  function blurBatchInput() {
    var active = document.activeElement;
    if (active && $('batch-editor').contains(active)) active.blur();
  }
  function closeSheet() {
    var a = $('app');
    if (!a.classList.contains('open')) return;
    blurBatchInput();
    a.classList.remove('open');
    a.classList.remove('batch-fullscreen');
    a.classList.remove('tools-fullscreen');
    a.classList.remove('batch-typing');
    $('batch-editor').style.top = '';
    $('batch-editor').style.height = '';
    cancelAddressEdit();
    $('btn-wide').textContent = 'Add / Stops';
  }

  $('batch-close').addEventListener('click', closeSheet);
  $('order-list-close').addEventListener('click', closeSheet);
  $('tools-close').addEventListener('click', closeSheet);

  document.querySelectorAll('#tags button').forEach(function (b) {
    b.addEventListener('click', function () { tag = b.dataset.tag; renderTags(); });
  });

  $('btn-save-addr').addEventListener('click', function () {
    if (!pending) { toast('Pick an address first, or tap the map.'); return; }
    if (rememberAddress({ label: pending.label, lat: pending.lat, lon: pending.lon })) toast('Address saved for next time.');
  });

  // Jobs are stored on every change; this also saves when the app is closed or sent to the background.
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) save();
    else {
      setFollow(panOn);
      // Back from Maps: show the driver and the next stops, not just the GPS dot. An open popup keeps its view.
      if (!panOn && !popupIsOpen && state.stops.some(RL.hasCoords)) fitNext();
    }
  });

  $('btn-add').addEventListener('click', function () { addStop(); });

  document.querySelectorAll('#kind button').forEach(function (b) {
    b.addEventListener('click', function () { kind = b.dataset.kind; renderKind(); });
  });
  renderKind();

  $('btn-gps').addEventListener('click', function () {
    $('petrol').hidden = true;
    getGps(DEMO !== undefined && !!state.demoStart).then(function (g) {
      if (g) { map.setView([g.lat, g.lon], Math.max(map.getZoom(), 15)); renderAll(); }
      else toast('Could not get your location. Check location permission.');
    });
  });

  $('btn-clear').addEventListener('click', function () {
    if (!state.stops.length) return;
    if (!window.confirm('Delete all ' + state.stops.length + ' stops?')) return;
    state.stops = [];
    state.nextNum = 1;
    state.calculated = false;
    save();
    renderAll();
  });
  $('btn-undo').addEventListener('click', undoDelete);
  $('btn-redo').addEventListener('click', redoChange);
  (function timesToggle() {
    var b = $('btn-times');
    try { timesOn = localStorage.getItem('crm.times') !== '0'; } catch (e) { /* storage blocked */ }
    function apply() {
      $('app').classList.toggle('hide-times', !timesOn);
      b.textContent = timesOn ? 'Times on' : 'Times off';
    }
    b.addEventListener('click', function () {
      timesOn = !timesOn;
      try { localStorage.setItem('crm.times', timesOn ? '1' : '0'); } catch (e) { /* storage blocked */ }
      apply();
      if (timesOn && !state.calculated) $('btn-addup').click();
    });
    apply();
    // Times on at load: show times without waiting for Add up/time (no re-sort).
    if (timesOn && !state.calculated && state.stops.some(RL.hasCoords)) {
      state.nextNum = RL.renumber(state.stops);
      state.calculated = true;
      save();
    }
  })();

  $('btn-buy').addEventListener('click', openBuy);

  // After the trial ends every button and dropdown shows the Buy popup instead.
  function trialGate(ev) {
    if (canUse()) return;
    var t = ev.target.closest ? ev.target.closest('button, select, .popup-actions a') : null;
    if (!t || t.closest('#modal, #btn-buy, #btn-theme')) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (ev.type !== 'mousedown') showModal();
  }
  ['click', 'mousedown', 'touchstart'].forEach(function (type) {
    document.addEventListener(type, trialGate, { capture: true, passive: false });
  });
  $('modal-buy').addEventListener('click', openBuy);
  $('modal-close').addEventListener('click', function () { $('modal').hidden = true; });
  $('modal-activate').addEventListener('click', function () {
    // Offline signature check is added in the licensing step; until then no key is accepted.
    $('modal-msg').textContent = 'Licence activation is not connected in this build yet.';
  });

  /* ---------- iPhone install banner ---------- */

  (function iosBanner() {
    var ua = navigator.userAgent || '';
    var ios = /iPhone|iPad|iPod/.test(ua);
    var safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    if (!ios || !safari || window.navigator.standalone === true) return;
    if (localStorage.getItem(BANNER_KEY)) return;
    $('ios-banner').hidden = false;
    $('ios-banner-close').addEventListener('click', function () {
      $('ios-banner').hidden = true;
      try { localStorage.setItem(BANNER_KEY, '1'); } catch (e) { /* ignore */ }
    });
  })();

  /* ---------- day / night theme ---------- */

  var THEME_KEY = 'crm.theme';
  var THEMES = ['day', 'night'];

  function applyTheme() {
    var mode = localStorage.getItem(THEME_KEY);
    if (THEMES.indexOf(mode) < 0) mode = 'day';
    var eff = mode;
    document.documentElement.setAttribute('data-theme', eff);
    $('btn-theme').textContent = mode === 'day' ? 'Day' : 'Night';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', eff === 'night' ? '#0b1f3a' : '#f1f5f9');
  }

  $('btn-theme').addEventListener('click', function () {
    var mode = localStorage.getItem(THEME_KEY);
    var next = mode === 'night' ? 'day' : 'night';
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
    applyTheme();
  });
  applyTheme();

  /* ---------- weather (MET Norway, free, no key) ---------- */

  function weatherLabel(code) {
    var c = String(code || '').replace(/_(day|night|polartwilight)$/, '');
    var night = /_night$/.test(code || '');
    if (/thunder/.test(c)) return 'Storm';
    if (/snow|sleet/.test(c)) return 'Sleet or snow';
    if (/rain|drizzle/.test(c)) return /heavy/.test(c) ? 'Heavy rain' : /light/.test(c) ? 'Light rain' : 'Rain';
    if (/fog/.test(c)) return 'Fog';
    if (c === 'partlycloudy') return 'Partly cloudy';
    if (c === 'cloudy') return 'Cloudy';
    if (c === 'clearsky' || c === 'fair') return night ? 'Clear' : 'Sunny';
    return 'Unknown';
  }

  var WX_LOOK = {
    'Sunny': ['\u2600\uFE0F', 'sun'], 'Clear': ['\uD83C\uDF19', 'clear'],
    'Partly cloudy': ['\u26C5', 'cloud'], 'Cloudy': ['\u2601\uFE0F', 'cloud'],
    'Light rain': ['\uD83C\uDF26\uFE0F', 'rain'], 'Rain': ['\uD83C\uDF27\uFE0F', 'rain'],
    'Heavy rain': ['\uD83C\uDF27\uFE0F', 'rain'], 'Storm': ['\u26C8\uFE0F', 'storm'],
    'Sleet or snow': ['\uD83C\uDF28\uFE0F', 'rain'], 'Fog': ['\uD83C\uDF2B\uFE0F', 'cloud'],
    'Unknown': ['\uD83C\uDF21\uFE0F', 'cloud']
  };
  var weatherByGps = false;

  function loadWeather() {
    var p = gps || { lat: -31.95, lon: 115.86 };
    var url = 'https://courier-route-weather.morrowbytesoftware.workers.dev/weather?lat=' + p.lat.toFixed(3) + '&lon=' + p.lon.toFixed(3);
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var ts = j.properties.timeseries;
      var now = ts[0].data.next_1_hours;
      if (!now) throw new Error('Weather forecast unavailable');
      var rainSoon = ts.slice(0, 3).some(function (t) {
        return t.data.next_1_hours && t.data.next_1_hours.details.precipitation_amount >= 0.3;
      });
      var perthTodayKey = new Date(Date.now() + (8 * 60 * 60 * 1000)).toISOString().slice(0, 10);
      var todayTemps = ts.filter(function (t) {
        return new Date(Date.parse(t.time) + (8 * 60 * 60 * 1000)).toISOString().slice(0, 10) === perthTodayKey;
      }).map(function (t) {
        return t.data.instant && t.data.instant.details ? t.data.instant.details.air_temperature : null;
      }).filter(function (temp) {
        return typeof temp === 'number';
      });
      var todayLow = todayTemps.length ? Math.round(Math.min.apply(null, todayTemps)) : null;
      var todayHigh = todayTemps.length ? Math.round(Math.max.apply(null, todayTemps)) : null;
      var el = $('weather');
      el.textContent = '';
      var b = document.createElement('b');
      var label = weatherLabel(now.summary.symbol_code);
      var look = WX_LOOK[label] || WX_LOOK.Unknown;
      var temp = ts[0].data.instant && ts[0].data.instant.details ? ts[0].data.instant.details.air_temperature : null;
      b.textContent = look[0] + ' ' + label + (typeof temp === 'number' ? ' ' + Math.round(temp) + '\u00B0C' : '');
      if (todayLow !== null && todayHigh !== null) b.textContent += ' | Today ' + todayLow + '\u2013' + todayHigh + '\u00B0C';
      el.className = 'wx-' + look[1];
      el.appendChild(b);
      el.appendChild(document.createTextNode((gps ? ' near you' : ' in Perth (GPS off)') + (rainSoon ? ', rain likely in the next 3 hours' : ', no rain expected in the next 3 hours')));
      el.appendChild(document.createTextNode(' (data: met.no) '));
      el.hidden = false;
      if ($('wx-dialog').open) $('wx-big').textContent = el.textContent;
    }).catch(function () {
      var el = $('weather');
      el.textContent = 'Weather unavailable. Tap to retry.';
      el.hidden = false;
      if ($('wx-dialog').open) $('wx-big').textContent = el.textContent;
    });
  }

  /* ---------- start ---------- */

  if (state.demoStart) showDemoStartMarker();
  loadWeather();
  getGps();
  setFollow(false);
  updateMapClock();
  setInterval(updateMapClock, 1000);
  setInterval(loadWeather, 15 * 60 * 1000);
  $('weather').addEventListener('click', function () {
    $('wx-big').textContent = $('weather').textContent;
    $('wx-dialog').showModal();
  });
  $('wx-close').addEventListener('click', function () { $('wx-dialog').close(); });
  $('wx-refresh').addEventListener('click', function () {
    $('wx-big').textContent = 'Refreshing...';
    getGps().then(function (g) {
      if (!g) toast('Could not get your location. Check location permission.');
      loadWeather();
    });
  });
  renderTags();
  renderAll();
  fitAll();
  if (DEMO !== undefined) {
    window.requestAnimationFrame(function () {
      var hint = document.createElement('div');
      hint.className = 'demo-location-hint';
      hint.setAttribute('role', 'status');
      hint.textContent = 'To set the driver start: tap the map, tap the pin, then choose Set driver location. Drag START to move it.';
      document.body.appendChild(hint);
      var hintTimer = setTimeout(dismissHint, 12000);
      function dismissHint() {
        if (!hint.parentNode) return;
        clearTimeout(hintTimer);
        document.removeEventListener('click', dismissHint);
        document.body.removeChild(hint);
        setTimeout(function () {
          var refreshHint = document.createElement('div');
          refreshHint.className = 'demo-location-hint demo-refresh-hint';
          refreshHint.setAttribute('role', 'status');
          var updated = new Date(document.lastModified);
          var today = new Date();
          var updatedWhen = updated.getDate() === today.getDate() &&
            updated.getMonth() === today.getMonth() &&
            updated.getFullYear() === today.getFullYear()
            ? 'today at ' + updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
            : updated.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) +
              ' at ' + updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
          refreshHint.textContent = 'Last update ' + updatedWhen + '. Press Ctrl+R to refresh.';
          document.body.appendChild(refreshHint);
          setTimeout(function () {
            if (refreshHint.parentNode) refreshHint.parentNode.removeChild(refreshHint);
          }, 7000);
        }, 150);
      }
      document.addEventListener('click', dismissHint, { once: true });
    });
  }
  window.addEventListener('load', refreshMapSize);
  function placeHideArrow() {
    var arrow = $('btn-hide-ui'), wide = $('btn-wide'), addUp = $('btn-addup'), box = $('map-top-actions');
    if (window.innerWidth >= 768) { arrow.style.left = ''; return; }
    var a = wide.getBoundingClientRect(), b = addUp.getBoundingClientRect(), c = box.getBoundingClientRect();
    if (!a.width || !b.width) return;
    arrow.style.left = ((a.right + b.left) / 2 - c.left) + 'px';
  }
  window.addEventListener('resize', placeHideArrow);
  window.addEventListener('load', placeHideArrow);
  if (window.ResizeObserver) {
    var arrowWatch = new ResizeObserver(placeHideArrow);
    [$('btn-wide'), $('btn-addup')].forEach(function (el) { arrowWatch.observe(el); });
  }
  new MutationObserver(placeHideArrow).observe($('app'), { attributes: true, attributeFilter: ['class'] });
  placeHideArrow();
  $('btn-hide-ui').addEventListener('click', function () {
    var hidden = $('app').classList.toggle('ui-hidden');
    this.setAttribute('aria-pressed', String(hidden));
    this.innerHTML = hidden ? '&#9660;' : '&#9650;';
  });
  $('btn-wide').addEventListener('click', function () {
    var a = $('app');
    cancelAddressEdit();
    var on = a.classList.toggle('open');
    this.textContent = on ? 'Hide panel' : 'Add / Stops';
    if (on) {
      a.classList.add('tools-fullscreen');
      resetPanelScroll();
    }
    else {
      blurBatchInput();
      a.classList.remove('batch-fullscreen');
      a.classList.remove('tools-fullscreen');
      a.classList.remove('batch-typing');
      $('batch-editor').style.top = '';
      $('batch-editor').style.height = '';
    }
  });
  function openPanel() {
    blurBatchInput();
    $('app').classList.remove('batch-fullscreen');
    $('app').classList.remove('batch-typing');
    $('batch-editor').style.top = '';
    $('batch-editor').style.height = '';
    $('app').classList.add('open');
    $('app').classList.add('tools-fullscreen');
    $('btn-wide').textContent = 'Hide panel';
    resetPanelScroll();
  }
  function resetPanelScroll() {
    var p = $('panel');
    p.scrollTop = 0;
    window.scrollTo(0, 0);
    setTimeout(function () { p.scrollTop = 0; window.scrollTo(0, 0); }, 50);
  }
  // The fuel-price page covers the map area only, so the stop list stays visible below it.
  (function petrolInMap() {
    var box = $('petrol');
    $('map').appendChild(box);
    L.DomEvent.disableClickPropagation(box);
    L.DomEvent.disableScrollPropagation(box);
  })();

  // FuelDaddy may refuse to load inside a frame, so it opens in its own window.
  $('btn-petrol').addEventListener('click', function () {
    window.open('https://fueldaddy.com.au/fuel-dashboard/', '_blank', 'noopener');
  });
  var FUELWATCH_URL = 'https://www.fuelwatch.wa.gov.au/';
  var suburb = '';

  function lookupSuburb() {
    if (!gps) return;
    fetch('https://photon.komoot.io/reverse?lat=' + gps.lat.toFixed(5) + '&lon=' + gps.lon.toFixed(5)).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var p = j.features && j.features[0] && j.features[0].properties;
      if (!p) return;
      suburb = p.locality || p.district || p.city || p.name || '';
    }).catch(function () { /* suburb is only copied for FuelWatch */ });
  }

  $('btn-fuelwatch').addEventListener('click', function () {
    if (suburb && navigator.clipboard) {
      navigator.clipboard.writeText(suburb).then(function () { toast('Suburb copied: ' + suburb); }, function () { /* ignore */ });
    }
    panelUrl = FUELWATCH_URL;
    window.open(FUELWATCH_URL, '_blank', 'noopener');
  });
  $('btn-map-search').addEventListener('click', function () {
    var inputs = Array.prototype.slice.call(document.querySelectorAll('#batch-rows textarea'));
    var q = inputs.map(function (input) { return input.value.trim(); }).filter(Boolean)[0];
    if (!q) { toast('Enter an address in Add stops first.'); return; }
    var center = map.getCenter();
    openFuel('https://www.google.com/maps/search/' + encodeURIComponent(q) + '/@' +
      center.lat.toFixed(5) + ',' + center.lng.toFixed(5) + ',13z', 'MapSearch');
  });
  var panelUrl = FUELWATCH_URL;
  $('petrol-ext').addEventListener('click', function (e) {
    e.preventDefault();
    openFuel(panelUrl, 'Fuel');
  });
  // Pop-up docks to the right edge of the screen so the route window stays visible.
  function openFuel(url, name) {
    var w = Math.min(900, window.screen.availWidth - 100);
    var h = Math.min(800, window.screen.availHeight);
    var left = Math.max(0, window.screen.availWidth - w);
    window.open(url, name, 'popup,noopener,width=' + w + ',height=' + h + ',left=' + left + ',top=0');
  }
  $('petrol-back').addEventListener('click', function () {
    $('petrol').hidden = true;
    refreshMapSize();
  });
window.addEventListener('resize', refreshMapSize);
window.addEventListener('orientationchange', refreshMapSize);
  if (!state.stops.some(RL.hasCoords)) {
    getGps().then(function (g) { if (g) map.setView([g.lat, g.lon], 13); });
  }

  // Keep the clock and arrival times moving while the driver is working.
  var popupIsOpen = false;
  var openMapPopup = null;
  var prePopupCenter = null;
  function positionMapPopup(popup) {
    var el = popup.getElement();
    if (!el) return;
    var mapRect = map.getContainer().getBoundingClientRect();
    var size = map.getSize();
    var wantX = size.x / 2;
    var panel = $('panel');
    if (panel && panel.offsetWidth) {
      var panelRect = panel.getBoundingClientRect();
      if (panelRect.height >= size.y * 0.7 && panelRect.left > 80) wantX = (panelRect.left - mapRect.left) / 2;
    }
    var rect = el.getBoundingClientRect();
    var zoom = el.classList.contains('stop-marker-popup') && document.querySelector('#map .leaflet-control-zoom');
    if (zoom) {
      var zoomRect = zoom.getBoundingClientRect();
      if (zoomRect.width && zoomRect.height && rect.width <= zoomRect.left - mapRect.left - 16) {
        wantX = Math.min(wantX, zoomRect.left - mapRect.left - 8 - rect.width / 2);
      }
    }
    var left = mapRect.left + wantX - rect.width / 2;
    var right = left + rect.width;
    var top = mapRect.top + 8;
    var bottom = mapRect.bottom - 8;
    function reserve(selector, above) {
      document.querySelectorAll(selector).forEach(function (button) {
        var r = button.getBoundingClientRect();
        if (!r.width || !r.height || r.right <= left || r.left >= right) return;
        if (above) top = Math.max(top, r.bottom + 8);
        else bottom = Math.min(bottom, r.top - 8);
      });
    }
    reserve('#map-top-actions button, #btn-follow, #btn-times, #map-clock, #btn-map-pay, #btn-pay-display, #map-pay-status, #btn-addup, #btn-sort, #btn-undo, #btn-redo, #btn-driver-fatigue', true);
    reserve('#map-photo-actions, #map .leaflet-control-zoom, #map .leaflet-control-attribution', false);
    var content = el.querySelector('.leaflet-popup-content');
    if (content) {
      var chrome = rect.height - content.getBoundingClientRect().height;
      content.style.maxHeight = Math.max(40, bottom - top - chrome - 12) + 'px';
      content.style.overflowY = 'auto';
      popup.update();
      rect = el.getBoundingClientRect();
    }
    var popupX = rect.left - mapRect.left + rect.width / 2;
    var popupY = rect.top - mapRect.top + rect.height / 2;
    var tablet = Math.min(window.innerWidth, window.innerHeight) >= 600;
    var wantY = el.classList.contains('stop-marker-popup') && !tablet ? top + rect.height / 2 : (top + bottom) / 2;
    map.panBy([popupX - wantX, popupY - (wantY - mapRect.top)], { animate: false });
  }

  map.on('popupopen', function (e) {
    collapsePayBox();
    popupIsOpen = true;
    openMapPopup = e.popup;
    // Remember the view before the popup pushed it, so closing puts the driver back where they were.
    if (!prePopupCenter) prePopupCenter = map.getCenter();
    // Wait until the popup is laid out and any running map move has ended, so the pan measures correctly.
    setTimeout(function () {
      if (!e.popup.isOpen()) return;
      map.stop();
      positionMapPopup(e.popup);
    }, 120);
  });
  map.on('popupclose', function (e) {
    closeOverlappingStopMenu();
    popupIsOpen = false;
    if (openMapPopup === e.popup) openMapPopup = null;
    popupClosedAt = Date.now();
    var back = prePopupCenter;
    prePopupCenter = null;
    if (!back) return;
    // Wait a moment: tapping another marker reopens a popup and should keep the original home view instead.
    setTimeout(function () {
      if (popupIsOpen) { prePopupCenter = back; return; }
      map.panTo(back);
    }, 250);
  });
  function observePayDisplay() {
    var status = $('map-pay-status');
    var previous = status.getBoundingClientRect();
    new MutationObserver(function () {
      window.requestAnimationFrame(function () {
        var current = status.getBoundingClientRect();
        var changed = current.left !== previous.left || current.right !== previous.right ||
          current.top !== previous.top || current.bottom !== previous.bottom;
        previous = current;
        if (!changed || !openMapPopup || !openMapPopup.isOpen()) return;
        var element = openMapPopup.getElement();
        if (element && element.classList.contains('stop-marker-popup')) {
          var content = element.querySelector('.leaflet-popup-content');
          if (content && content.firstElementChild) openMapPopup.setContent(content.firstElementChild);
          positionMapPopup(openMapPopup);
        }
      });
    }).observe(status, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true });
  }
  observePayDisplay();
  // Class mirror of the fuel box, so CSS does not need :has() (slow on older phone WebViews).
  (function () {
    var petrol = $('petrol');
    var appEl = $('app');
    function sync() { appEl.classList.toggle('petrol-open', !petrol.hidden); }
    new MutationObserver(sync).observe(petrol, { attributes: true, attributeFilter: ['hidden'] });
    sync();
  })();
  // Dragging with the popup open means the driver picked a new view; do not snap back on close.
  map.on('dragstart', function () { prePopupCenter = null; });
  setInterval(function () {
    var list = $('list');
    if (list.contains(document.activeElement)) return;
    renderSummary();
    renderTrial();
    if (state.calculated) renderList();
    if (state.calculated && !popupIsOpen) renderMap();
  }, 30000);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      var hadController = !!navigator.serviceWorker.controller;
      var reloadedForUpdate = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!hadController || reloadedForUpdate) return;
        reloadedForUpdate = true;
        window.location.reload();
      });
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline caching unavailable */ });
    });
  }
})();
