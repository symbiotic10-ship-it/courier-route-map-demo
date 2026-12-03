'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(require('node:path').join(__dirname, 'app.js'), 'utf8');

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

test('multi-drop picker lists the pickup and linked deliveries', () => {
  const stops = [
    { id: 'pickup', jobId: 'job', kind: 'P', tag: 'SC', lat: -32, lon: 115 },
    { id: 'drop-1', jobId: 'job', kind: 'D', tag: 'SC', lat: -32.1, lon: 115 },
    { id: 'drop-2', jobId: 'job', kind: 'D', tag: 'SC', lat: -32.2, lon: 115 },
    { id: 'drop-3', jobId: 'job', kind: 'D', tag: 'SC', lat: -32.3, lon: 115 }
  ];
  const element = () => ({
    children: [], listeners: {},
    appendChild(child) { this.children.push(child); },
    setAttribute() {},
    addEventListener(name, handler) { this.listeners[name] = handler; }
  });
  let selected;
  let closed = 0;
  const context = {
    state: { stops },
    RL: { hasCoords: stop => Number.isFinite(stop.lat) && Number.isFinite(stop.lon) },
    kindOf: stop => stop.kind,
    map: { latLngToLayerPoint: ([lat, lon]) => ({ x: lon * 1000, y: lat * 1000 }), closePopup() { closed++; } },
    openEntryFor: () => null,
    reopenPopup: id => { selected = id; },
    document: { createElement: element }
  };
  vm.runInNewContext(app.slice(app.indexOf('  function overlappingStops('),
    app.indexOf('  function popupNotesButton(')), context);
  const select = context.overlappingStopPicker(stops[0]).children[0];
  assert.deepEqual(select.children.map(option => option.value), ['pickup', 'drop-1', 'drop-2', 'drop-3']);
  select.value = 'drop-2';
  select.listeners.change();
  assert.equal(closed, 1);
  assert.equal(selected, 'drop-2');
});
