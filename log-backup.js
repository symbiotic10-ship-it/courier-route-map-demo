(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LogPhotoBackup = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FORMAT = 'cdma-log-photos';
  var VERSION = 1;
  var MAX_ENTRIES = 10000;
  var MAX_BACKUP_CHARS = 20 * 1024 * 1024;
  var MAX_PHOTO_CHARS = 1024 * 1024;

  function isPhotoDataUrl(value) {
    if (typeof value !== 'string' || value.length > MAX_PHOTO_CHARS) return false;
    var match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    return !!match && match[1].length % 4 === 0;
  }

  function validDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var timestamp = Date.parse(value + 'T00:00:00Z');
    return isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
  }

  function cloneEntry(entry, index, ids) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        typeof entry.id !== 'string' || !entry.id || entry.id.length > 100 || ids[entry.id] ||
        !validDay(entry.day) || typeof entry.label !== 'string' || entry.label.length > 2000) {
      throw new Error('Invalid or duplicate log record ' + (index + 1) + '.');
    }
    ids[entry.id] = true;
    var copy = JSON.parse(JSON.stringify(entry));
    if (copy.photos != null && !Array.isArray(copy.photos)) {
      throw new Error('Invalid photos in log record ' + (index + 1) + '.');
    }
    if (copy.savedPaySnapshot != null) {
      var snapshot = copy.savedPaySnapshot;
      if (typeof snapshot !== 'object' || Array.isArray(snapshot) ||
          typeof snapshot.day !== 'string' || snapshot.day.length > 2000 ||
          typeof snapshot.job !== 'string' || snapshot.job.length > 2000 ||
          (snapshot.stopCents != null && (!Number.isSafeInteger(snapshot.stopCents) || snapshot.stopCents < 0))) {
        throw new Error('Invalid saved pay estimate in log record ' + (index + 1) + '.');
      }
    }
    return copy;
  }

  function paySnapshotText(snapshot) {
    if (!snapshot) return '';
    var parts = [];
    if (snapshot.day) parts.push(snapshot.day);
    if (snapshot.job) parts.push(snapshot.job);
    if (snapshot.stopCents != null) parts.push('Stop estimated pay A$' + (snapshot.stopCents / 100).toFixed(2));
    return parts.join(' | ');
  }

  function validate(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        data.format !== FORMAT || data.version !== VERSION ||
        !Array.isArray(data.entries) || data.entries.length > MAX_ENTRIES) {
      throw new Error('Choose a supported CDMA log and photos backup.');
    }
    var ids = Object.create(null);
    return {
      format: FORMAT,
      version: VERSION,
      entries: data.entries.map(function (entry, index) {
        var copy = cloneEntry(entry, index, ids);
        (copy.photos || []).forEach(function (photo) {
          if (!isPhotoDataUrl(photo)) throw new Error('A log photo is invalid or too large.');
        });
        return copy;
      })
    };
  }

  function encodePhoto(photo, loadPhoto) {
    if (isPhotoDataUrl(photo)) return Promise.resolve(photo);
    if (typeof photo !== 'string' || !/^content:\/\/media\/.+/.test(photo)) {
      return Promise.reject(new Error('A saved photo reference is invalid.'));
    }
    if (typeof loadPhoto !== 'function') {
      return Promise.reject(new Error('Save this photo backup from the phone that took the photos.'));
    }
    return Promise.resolve().then(function () { return loadPhoto(photo); }).then(function (dataUrl) {
      if (!isPhotoDataUrl(dataUrl)) throw new Error('Could not prepare a photo thumbnail for transfer.');
      return dataUrl;
    });
  }

  function serialize(entries, loadPhoto, estimates) {
    if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) {
      return Promise.reject(new Error('The log is too large to back up.'));
    }
    var ids = Object.create(null);
    var days = Object.create(null);
    var jobs = Object.create(null);
    var chain = Promise.resolve([]);
    entries.forEach(function (entry, index) {
      chain = chain.then(function (result) {
        var copy = cloneEntry(entry, index, ids);
        if (estimates) {
          var estimate = estimates[copy.day] || {};
          var jobKey = copy.day + ':' + copy.jobId;
          var stopCents = estimate.stops && estimate.stops[copy.stopId];
          copy.savedPaySnapshot = {
            day: days[copy.day] ? '' : (estimate.day || 'Estimate unavailable - check Pay settings'),
            job: copy.jobId && !jobs[jobKey] && estimate.jobs ? (estimate.jobs[copy.jobId] || '') : '',
            stopCents: stopCents == null ? null : stopCents
          };
          days[copy.day] = true;
          if (copy.jobId) jobs[jobKey] = true;
        }
        var photos = copy.photos || [];
        var photoChain = Promise.resolve([]);
        photos.forEach(function (photo) {
          photoChain = photoChain.then(function (encoded) {
            return encodePhoto(photo, loadPhoto).then(function (dataUrl) {
              encoded.push(dataUrl);
              return encoded;
            });
          });
        });
        return photoChain.then(function (encoded) {
          if (photos.length) copy.photos = encoded;
          result.push(copy);
          return result;
        });
      });
    });
    return chain.then(function (normalized) {
      var text = JSON.stringify({ format: FORMAT, version: VERSION, entries: normalized }, null, 2);
      if (text.length > MAX_BACKUP_CHARS) throw new Error('The photo backup is too large to save.');
      return text;
    });
  }

  function parse(text) {
    if (typeof text !== 'string' || text.length > MAX_BACKUP_CHARS) {
      throw new Error('The selected log backup is too large or could not be read.');
    }
    var data;
    try { data = JSON.parse(text); } catch (error) {
      throw new Error('The selected log backup is not valid JSON.');
    }
    return validate(data);
  }

  function merge(existing, incoming) {
    if (!Array.isArray(existing) || !Array.isArray(incoming)) {
      throw new Error('Log records could not be combined.');
    }
    var ids = Object.create(null);
    existing.forEach(function (entry) {
      if (entry && typeof entry.id === 'string') ids[entry.id] = true;
    });
    var entries = existing.slice();
    var addedEntries = [];
    var added = 0;
    incoming.forEach(function (entry) {
      if (ids[entry.id]) return;
      ids[entry.id] = true;
      entries.push(entry);
      addedEntries.push(entry);
      added++;
    });
    return { entries: entries, addedEntries: addedEntries, added: added, duplicates: incoming.length - added };
  }

  return {
    FORMAT: FORMAT,
    VERSION: VERSION,
    isPhotoDataUrl: isPhotoDataUrl,
    paySnapshotText: paySnapshotText,
    validate: validate,
    serialize: serialize,
    parse: parse,
    merge: merge
  };
});
