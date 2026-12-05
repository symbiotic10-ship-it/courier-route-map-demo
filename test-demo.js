'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const routeLogic = require('./route-logic');
const reckoner = require('./pay-reckoner');

const app = fs.readFileSync(require('node:path').join(__dirname, 'app.js'), 'utf8');

test('marker editing moves shared stops together without moving Home', () => {
  const stops = [
    { id: 'a', tag: 'SC' }, { id: 'b', tag: 'SC' },
    { id: 'c', tag: 'SC' }, { id: 'h', tag: 'H' }
  ];
  const numbers = { a: 1, b: 2, c: 1, h: 3 };
  assert.deepEqual(routeLogic.moveMarker(stops, numbers, 1, 2).map(stop => stop.id), ['b', 'a', 'c', 'h']);
  assert.equal(routeLogic.moveMarker(stops, numbers, 3, 1), null);
});

test('resizing the map also resizes the basemap after its container updates', () => {
  const start = app.indexOf('  function refreshMapSize() {');
  const end = app.indexOf('  var glLayer', start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  let frame;
  const context = {
    map: { invalidateSize: () => calls.push('leaflet') },
    glLayer: { getMaplibreMap: () => ({ resize: () => calls.push('maplibre') }) },
    window: { requestAnimationFrame: callback => { frame = callback; } }
  };
  vm.runInNewContext(app.slice(start, end), context);
  context.refreshMapSize();
  assert.deepEqual(calls, ['leaflet']);
  frame();
  assert.deepEqual(calls, ['leaflet', 'maplibre']);
});

test('pay preset choices are numbered without changing their saved values', () => {
  const html = fs.readFileSync(require('node:path').join(__dirname, 'index.html'), 'utf8');
  const options = html.match(/<select id="pay-preset" hidden>([\s\S]*?)<\/select>/)[1];
  const entries = Array.from(options.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g));
  assert.deepEqual(entries.map(entry => entry[1]), [
    'courier', 'truck', 'truck2', 'truckheavy', 'truckhourly', 'truckemployee',
    'trucklinehaul', 'truckday', 'truckhiab', 'parcel', 'company', 'amazon',
    'uber', 'pizza', 'taxi', 'supermarket'
  ]);
  entries.forEach((entry, index) => assert.match(entry[2], new RegExp('^' + (index + 1) + '\\. ')));
});

test('demo truck presets use their own rates unless a distance sheet was explicitly chosen', () => {
  const start = app.indexOf('    function withReckoner(s) {');
  const end = app.indexOf('    function payUsed()', start);
  const context = { DEMO: '30', demoSheet: () => 'sample', parseSheet: () => [666, 714],
    rateDefaults: { 'rate-percent-SC': 100 } };
  vm.runInNewContext(app.slice(start, end), context);
  const stops = [
    { id: 'p', jobId: 'j', kind: 'P', tag: 'SC', lat: 0, lon: 0 },
    { id: 'd', jobId: 'j', kind: 'D', tag: 'SC', lat: 0, lon: 0.001 }
  ];
  const rates = { mode: 'job', 'estimate-base': '80', 'rate-percent-SC': '100' };
  for (const preset of ['truck', 'truck2', 'truckheavy', 'truckhourly', 'truckemployee', 'trucklinehaul', 'truckday', 'truckhiab']) {
    const truck = context.withReckoner({ ...rates, preset });
    assert.equal(routeLogic.estimateDay(stops, [], '2026-12-06', truck).dayCents, 8000);
    const selected = context.withReckoner({ ...rates, preset, 'use-reckoner': 'yes' });
    assert.equal(routeLogic.estimateDay(stops, [], '2026-12-06', selected).dayCents, 666);
  }
  const courier = context.withReckoner({ ...rates, preset: 'courier' });
  assert.equal(routeLogic.estimateDay(stops, [], '2026-12-06', courier).dayCents, 666);
});

function loadDemo(search, entries) {
  const storage = Object.assign({}, entries);
  const context = {
    location: { search },
    localStorage: {
      getItem: key => Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null,
      setItem: (key, value) => { storage[key] = value; }
    },
    dayKey: () => '2026-12-04',
    validDayKey: value => /^\d{4}-\d{2}-\d{2}$/.test(value)
  };
  vm.runInNewContext(
    app.slice(app.indexOf('  var DEMO ='), app.indexOf('  var TRIAL_KEY =')) +
    app.slice(app.indexOf('  function load() {'), app.indexOf('  // Every change to the stop list')),
    context
  );
  return { state: context.load(), key: context.STORE_KEY, storage };
}

test('30-stop sample includes MP3 and MP2 pickup groups and retains linked deliveries', () => {
  const old = JSON.stringify({ stops: [{ id: 'old-example' }] });
  const result = loadDemo('?phone=1&demo=30', { 'crm.demo5.30': old });
  const stops = result.state.stops;
  assert.equal(stops.length, 30);
  assert.equal(new Set(stops.map(stop => stop.id)).size, 30);
  const groups = {};
  stops.filter(stop => stop.kind === 'P').forEach(stop => {
    const key = stop.lat + ',' + stop.lon;
    groups[key] = (groups[key] || 0) + 1;
    const deliveries = stops.filter(part => part.jobId === stop.jobId && part.kind === 'D');
    assert.equal(deliveries.length, 1);
    assert.ok(stop.num < deliveries[0].num);
  });
  assert.deepEqual(Object.values(groups).filter(count => count > 1).sort(), [2, 3, 3]);
  assert.equal(result.storage['crm.demo5.30'], old);
});

test('empty demo and real routes keep their existing storage', () => {
  assert.equal(loadDemo('?demo=0').state.stops.length, 0);
  const saved = JSON.stringify({ stops: [{ id: 'kept', kind: 'P', tag: 'SC', num: 1 }] });
  const empty = loadDemo('?demo=0', { 'crm.demo5.0': saved });
  assert.equal(empty.state.stops[0].id, 'kept');
  const real = loadDemo('', { 'crm.state.v1': saved });
  assert.equal(real.state.stops[0].id, 'kept');
  const fresh = loadDemo('?demo=30');
  assert.equal(loadDemo('?demo=30', { [fresh.key]: saved }).state.stops[0].id, 'kept');
});

test('demo refresh reminder shows the deployed update date and time', () => {
  assert.match(app, /new Date\(document\.lastModified\)/);
  assert.match(app, /Last update ' \+ updatedWhen \+ '\. Press Ctrl\+R to refresh\.'/);
  assert.match(app, /if \(refreshHint\.parentNode\) refreshHint\.parentNode\.removeChild\(refreshHint\);\s*\}, 7000\)/);
});

test('fresh 30-stop sample sorts through Fremantle before finishing south', () => {
  const saved = JSON.stringify({ stops: [{ id: 'my-edited-demo' }] });
  const result = loadDemo('?demo=30', { 'crm.demo7.30': saved });
  assert.equal(result.storage['crm.demo7.30'], saved);
  for (const start of [{ lat: -31.899, lon: 115.810 }, null]) {
    const sorted = routeLogic.sortByTiers(result.state.stops, start);
    assert.equal(sorted.length, 30);
    assert.ok(sorted.findIndex(stop => stop.label === 'Pickup 6, Fremantle WA') <
      sorted.findIndex(stop => stop.label === 'Pickup 9, Success WA'));
    assert.match(sorted[sorted.length - 1].label, /Port Kennedy/);
    sorted.filter(stop => stop.kind === 'D').forEach(drop => {
      assert.ok(sorted.findIndex(stop => stop.kind === 'P' && stop.jobId === drop.jobId) < sorted.indexOf(drop));
    });
  }
});

test('repeated sorts keep the same order when the furthest demo stops share a location', () => {
  const start = { lat: -31.89, lon: 115.86 };
  const first = routeLogic.sortByTiers(loadDemo('?demo=30').state.stops, start);
  const second = routeLogic.sortByTiers(first, start);
  const third = routeLogic.sortByTiers(second, start);
  assert.deepEqual(second.map(stop => stop.id), first.map(stop => stop.id));
  assert.deepEqual(third.map(stop => stop.id), first.map(stop => stop.id));
});

test('demo sample prices Express above Standard without changing company settings', () => {
  const context = { DEMO: '30', window: { PayReckoner: reckoner }, $: () => null,
    rateDefaults: { 'rate-percent-SC': '', 'rate-percent-EX': '' } };
  vm.runInNewContext(app.slice(app.indexOf('    function parseSheet(text)'), app.indexOf('    function valid(data)')) +
    app.slice(app.indexOf('    function demoSheet()'), app.indexOf('    function payUsed()')), context);
  const sample = { sample: true, mode: 'job', base: '15', 'rate-percent-SC': '100',
    'rate-percent-EX': '115', 'use-reckoner': 'yes' };
  const pickup = { id: 'p', jobId: 'j', kind: 'P', tag: 'SC', lat: -32, lon: 115 };
  const drop = { id: 'd', jobId: 'j', kind: 'D', tag: 'SC', lat: -32.2, lon: 115 };
  const settings = context.withReckoner(sample);
  const standard = routeLogic.estimateDay([pickup, drop], [], '2026-12-04', settings).dayCents;
  const express = routeLogic.estimateDay([{ ...pickup, tag: 'EX' }, drop], [], '2026-12-04', settings).dayCents;
  assert.ok(standard > 0 && express > standard);
  assert.equal(context.withReckoner({ 'use-reckoner': 'yes' })['use-reckoner'], 'yes');
  assert.equal(sample['use-reckoner'], 'yes');
});

test('standalone type button excludes R/F/H; the separate row cycles Home, Fuel and Rest', () => {
  function element(tag) {
    return {
      tagName: tag, style: {}, children: [], listeners: {},
      appendChild(child) { this.children.push(child); },
      setAttribute() {},
      addEventListener(name, handler) { this.listeners[name] = handler; }
    };
  }
  const context = {
    document: { createElement: element },
    BATCH_TAGS: ['SC', 'EX', 'VIP', 'P'], SPECIAL_TAGS: ['H', 'F', 'R'],
    TAGS: Object.fromEntries(['SC', 'EX', 'VIP', 'P', 'R', 'F', 'H'].map(tag => [tag, { color: '#000' }])),
    updateCommit() {}, toast() {}
  };
  const handlers = app.slice(app.indexOf('    function setTag(row, t)'),
    app.indexOf('    function setKind(row, k)'));
  const control = app.slice(app.indexOf("      var tb = document.createElement('button');"),
    app.indexOf('      // Pickup / Dropoff toggle for this row.'));
  vm.runInNewContext(handlers + '\nfunction makeRow(job, special) { var row = { job: job, special: special || null, kindBtn: {}, input: {} };\n' +
    control + '\nsetTag(row, special || "SC"); return row; }', context);
  const standalone = context.makeRow(null);
  assert.equal(standalone.tagBtn.tagName, 'button');
  for (const tag of ['EX', 'VIP', 'P', 'SC']) {
    standalone.tagBtn.listeners.click();
    assert.equal(standalone.tag, tag);
  }
  const special = context.makeRow(null, 'H');
  assert.equal(special.input.placeholder, 'Home address');
  assert.equal(special.kindBtn.disabled, true);
  for (const tag of ['F', 'R', 'H']) {
    special.tagBtn.listeners.click();
    assert.equal(special.tag, tag);
    assert.equal(special.kindBtn.disabled, true);
  }
  const linked = context.makeRow({});
  assert.equal(linked.tagBtn.tagName, 'button');
  linked.tagBtn.listeners.click();
  assert.equal(linked.tag, 'EX');
});

test('first stop type change after loading a demo can be undone and redone', () => {
  const state = { stops: [{ id: 's', tag: 'SC', kind: 'D' }], log: [], nextNum: 2, calculated: true };
  const controls = { 'btn-undo': { hidden: true }, 'btn-redo': { hidden: true } };
  const context = {
    DEMO: '0', state, RL: routeLogic, STORE_KEY: 'test',
    document: { getElementById: id => controls[id] },
    localStorage: { setItem() {} }, map: { closePopup() {} },
    toast() {}, renderAll() {}, refreshPayEstimate() {}, updateLinkedPayCode() {}, reopenPopup() {}
  };
  vm.runInNewContext(
    app.slice(app.indexOf('  var undoStack = [];'), app.indexOf('  function toast(msg)')) +
    app.slice(app.indexOf('  function stepHistory('), app.indexOf('  function removeStop(')) +
    app.slice(app.indexOf('  function changeTag('), app.indexOf('  function makeLast(')),
    context
  );
  context.changeTag('s', 'EX', true);
  assert.equal(state.stops[0].tag, 'EX');
  assert.equal(controls['btn-undo'].hidden, false);
  context.undoDelete();
  assert.equal(state.stops[0].tag, 'SC');
  assert.equal(controls['btn-redo'].hidden, false);
  context.redoChange();
  assert.equal(state.stops[0].tag, 'EX');
});

test('one pickup serving three drop-offs shows MP3 without duplicating stops', () => {
  const stops = [
    { id: 'pickup', jobId: 'job', kind: 'P', tag: 'SC', lat: -32, lon: 115 },
    { id: 'drop-1', jobId: 'job', kind: 'D', tag: 'SC', lat: -32.1, lon: 115 },
    { id: 'drop-2', jobId: 'job', kind: 'D', tag: 'SC', lat: -32.2, lon: 115 },
    { id: 'drop-3', jobId: 'job', kind: 'D', tag: 'SC', lat: -32.3, lon: 115 }
  ];
  const context = {
    state: { stops, calculated: false },
    markers: { clearLayers() {} }, markerById: {}, routeLine: null, gps: null,
    map: { getSize: () => ({ x: 390 }) },
    RL: { hasCoords: stop => Number.isFinite(stop.lat) && Number.isFinite(stop.lon) },
    kindOf: stop => stop.kind,
    pinIcon: (stop, time, more) => ({ count: more + 1 }),
    L: {
      marker: (coords, options) => ({
        options,
        bindPopup() { return this; },
        addTo() { return this; },
        on() { return this; },
        setIcon(icon) { this.options.icon = icon; },
        setZIndexOffset() {}
      })
    }
  };
  vm.runInNewContext(app.slice(app.indexOf('  function renderMap() {'),
    app.indexOf('  // Replaces the straight legs')), context);
  context.renderMap();
  assert.equal(context.markerById.pickup.options.icon.count, 3);
  assert.equal(stops.length, 4);
  stops.push({ id: 'another-pickup', kind: 'P', tag: 'SC', lat: -32, lon: 115 });
  context.renderMap();
  assert.equal(context.markerById.pickup.options.icon.count, 4);
  assert.equal(context.markerById.pickup, context.markerById['another-pickup']);
  stops.splice(2, 2);
  context.renderMap();
  assert.equal(context.markerById.pickup.options.icon.count, 2);
});

test('shared MD picker stays on its marker and swaps the editable stop in place', () => {
  const stops = [
    { id: 'drop-1', jobId: 'one', jobName: 'Job 1', kind: 'D', tag: 'SC', num: 2, lat: -32, lon: 115 },
    { id: 'drop-2', jobId: 'two', jobName: 'Job 2', kind: 'D', tag: 'SC', num: 3, lat: -32, lon: 115 },
    { id: 'drop-3', jobId: 'three', jobName: 'Job 3', kind: 'D', tag: 'SC', num: 4, lat: -32, lon: 115 },
    { id: 'pickup', jobId: 'one', kind: 'P', tag: 'SC', num: 1, lat: -32, lon: 115 },
    { id: 'drop-4', jobId: 'one', kind: 'D', tag: 'SC', num: 5, lat: -32.2, lon: 115 }
  ];
  const body = { children: [], appendChild(child) { child.parentNode = this; this.children.push(child); }, removeChild(child) { this.children = this.children.filter(item => item !== child); } };
  const element = () => ({
    children: [], listeners: {}, style: {},
    appendChild(child) { this.children.push(child); child.parentNode = this; },
    removeChild(child) { this.children = this.children.filter(item => item !== child); },
    setAttribute(name, value) { this[name] = value; },
    getBoundingClientRect() { return { left: 20, top: 20, bottom: 56, width: 220, height: 120 }; },
    addEventListener(name, handler) { this.listeners[name] = handler; }
  });
  let reopened;
  let content;
  const popup = { setContent(value) { content = value; } };
  const mdMarker = { options: { stopId: 'drop-1' }, getPopup: () => popup, isPopupOpen: () => true };
  const pickupMarker = {
    options: { stopId: 'pickup', pickerStopId: 'pickup', firstStop: stops[3], firstTime: null, stackCount: 0, stackTag: null, splitKind: 'P' },
    getPopup: () => popup,
    isPopupOpen: () => true,
    setIcon(icon) { this.icon = icon; }
  };
  const context = {
    state: { stops },
    RL: { hasCoords: stop => Number.isFinite(stop.lat) && Number.isFinite(stop.lon) },
    kindOf: stop => stop.kind,
    markerById: {
      'drop-1': mdMarker, 'drop-2': mdMarker, 'drop-3': mdMarker,
      pickup: pickupMarker
    },
    markerNums: {},
    pinIcon: stop => ({ number: context.markerNums[stop.id] }),
    map: {},
    openEntryFor: () => null,
    reopenPopup: id => { reopened = id; },
    popupFor: stop => stop.id,
    photoStopId: null,
    nativePhotos: false,
    window: { innerWidth: 390, innerHeight: 844 },
    document: { createElement: element, body, addEventListener() {} }
  };
  vm.runInNewContext(app.slice(app.indexOf('  function overlappingStops('),
    app.indexOf('  function popupNotesButton(')), context);
  const picker = context.overlappingStopPicker(stops[0]);
  picker.children[1].listeners.click({ stopPropagation() {} });
  const menu = picker.children[2];
  assert.deepEqual(menu.children.map(option => option.value), ['drop-1', 'drop-2', 'drop-3']);
  assert.equal(menu.children[2].textContent, '#4 SC Dropoff | Job 3');
  menu.children[2].listeners.click({ stopPropagation() {} });
  assert.equal(mdMarker.options.stopId, 'drop-3');
  assert.equal(context.photoStopId, 'drop-3');
  assert.equal(content, 'drop-3');
  assert.equal(reopened, undefined);
  const mpPicker = context.overlappingStopPicker(stops[3]);
  mpPicker.children[1].listeners.click({ stopPropagation() {} });
  assert.deepEqual(mpPicker.children[2].children.map(option => option.value), ['drop-1', 'drop-4']);
  mpPicker.children[2].children[1].listeners.click({ stopPropagation() {} });
  assert.equal(pickupMarker.options.stopId, 'drop-4');
  assert.equal(pickupMarker.options.pickerStopId, 'pickup');
  assert.equal(pickupMarker.icon, undefined);
  assert.equal(content, 'drop-4');
  assert.equal(reopened, undefined);
});
