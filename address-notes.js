(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AddressNotes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STORE_KEY = 'crm.addressNotes.v1';
  var STATES = {
    'western australia': 'wa', 'new south wales': 'nsw', victoria: 'vic', queensland: 'qld',
    'south australia': 'sa', tasmania: 'tas', 'northern territory': 'nt', 'australian capital territory': 'act'
  };
  var TYPES = { st: 'street', rd: 'road', av: 'avenue', ave: 'avenue', ct: 'court', dr: 'drive',
    pl: 'place', cres: 'crescent', cr: 'crescent', ln: 'lane', blvd: 'boulevard',
    hwy: 'highway', pde: 'parade', tce: 'terrace', cl: 'close', cct: 'circuit' };

  function addressKey(address) {
    if (typeof address !== 'string' || !address.trim()) throw new Error('An address is required for a note.');
    var key = address.normalize('NFKC').toLowerCase().replace(/^rest break:\s*/, '')
      .replace(/\s*\(position approximate\)\s*$/, '').replace(/[.,]/g, ' ');
    Object.keys(STATES).forEach(function (name) { key = key.replace(new RegExp('\\b' + name + '\\b', 'g'), STATES[name]); });
    key = key.replace(/\baustralia\b/g, '').replace(/\s+/g, ' ').trim().replace(/\s+\d{4}$/, '');
    if (!key) throw new Error('An address is required for a note.');
    return key.split(' ').map(function (word) { return TYPES[word] || word; }).join(' ');
  }

  function parseFile(data) {
    if (!data || data.format !== 'cdma-address-notes' || data.version !== 1 || !Array.isArray(data.notes)) {
      throw new Error('Choose a supported CDMA address-notes backup (.cdma-notes.json).');
    }
    var seen = new Set();
    return data.notes.map(function (note, index) {
      if (!note || typeof note.address !== 'string' || !note.address.trim() ||
          typeof note.text !== 'string' || !Number.isSafeInteger(note.updatedAt) || note.updatedAt < 0 ||
          (note.businessName !== undefined && typeof note.businessName !== 'string')) {
        throw new Error('Invalid note ' + (index + 1) + '. No notes were imported.');
      }
      var businessName = note.businessName ? note.businessName.trim() : '';
      if (businessName.length > 120 || (!note.text.trim() && !businessName)) {
        throw new Error('Invalid note ' + (index + 1) + '. No notes were imported.');
      }
      var key = addressKey(note.address);
      if (seen.has(key)) throw new Error('This backup contains duplicate addresses. No notes were imported.');
      seen.add(key);
      var parsed = { address: note.address, text: note.text.trim() ? note.text : '', updatedAt: note.updatedAt };
      if (businessName) parsed.businessName = businessName;
      return parsed;
    });
  }

  function fileData(notes) {
    return { format: 'cdma-address-notes', version: 1, notes: notes };
  }

  function merge(current, incoming, mode) {
    if (['keep', 'update', 'replace'].indexOf(mode) < 0) throw new Error('Choose how to restore the notes.');
    var out = new Map();
    if (mode !== 'replace') current.forEach(function (note) { out.set(addressKey(note.address), note); });
    incoming.forEach(function (note) {
      var key = addressKey(note.address);
      if (mode !== 'keep' || !out.has(key)) out.set(key, note);
    });
    return Array.from(out.values());
  }

  function create(options) {
    var doc = options.document || document;
    var storage;
    var notes = new Map();
    var loadError = null;
    var dirty = false;
    var timer = null;
    var statuses = new Set();
    var count = null;
    var openLibrary = null;
    try {
      storage = options.storage || localStorage;
      var raw = storage.getItem(STORE_KEY);
      if (raw !== null) parseFile(JSON.parse(raw)).forEach(function (note) { notes.set(addressKey(note.address), note); });
    } catch (error) {
      loadError = error;
      options.toast('Saved notes could not be read. They have not been overwritten. Restore a valid notes backup.');
    }

    function summary() {
      if (count) count.textContent = loadError ? 'Notes unavailable: restore a valid backup.' :
        notes.size + ' saved notes' + (dirty ? ' - changes not yet saved on this device' : '');
    }

    function flush() {
      clearTimeout(timer);
      timer = null;
      if (loadError) return false;
      if (!dirty) return true;
      try {
        storage.setItem(STORE_KEY, JSON.stringify(fileData(Array.from(notes.values()))));
      } catch (error) {
        statuses.forEach(function (status) { status.textContent = 'Not saved on this device. Save a backup now, or free storage and try again.'; });
        options.toast('Notes could not be saved on this device. Save a notes backup before closing the app.');
        summary();
        return false;
      }
      dirty = false;
      statuses.forEach(function (status) { status.textContent = 'Saved on this device.'; });
      statuses.clear();
      summary();
      return true;
    }

    function change(address, businessName, text, status) {
      var key = addressKey(address);
      businessName = businessName.trim();
      if (text.trim() || businessName) {
        var saved = { address: address, text: text.trim() ? text : '', updatedAt: Date.now() };
        if (businessName) saved.businessName = businessName;
        notes.set(key, saved);
      } else notes.delete(key);
      dirty = true;
      statuses.add(status);
      status.textContent = 'Saving...';
      summary();
      clearTimeout(timer);
      timer = setTimeout(flush, 350);
    }

    function mount(host, address, reveal, editImmediately) {
      host.textContent = '';
      if (!address) return;
      var key = addressKey(address);
      host.className = 'address-notes';
      var confirm = doc.createElement('button');
      confirm.type = 'button';
      confirm.className = 'notes-confirm';
      confirm.textContent = 'Confirm address';
      var panel = doc.createElement('div');
      panel.hidden = true;
      function showNote() {
        panel.textContent = '';
        panel.hidden = false;
        if (loadError) {
          panel.textContent = 'Cannot read saved notes. Restore a valid backup above Settings before editing notes.';
          return;
        }
        var saved = notes.get(key);
        var business = doc.createElement('p');
        business.className = 'business-note-name';
        business.textContent = saved && saved.businessName ? saved.businessName : 'No business name saved.';
        var reference = doc.createElement('p');
        reference.className = 'note';
        reference.textContent = 'Address reference: ' + address;
        var view = doc.createElement('p');
        view.className = 'address-note-text';
        view.textContent = saved && saved.text ? saved.text : 'No saved note for this address.';
        var edit = doc.createElement('button');
        edit.type = 'button';
        edit.className = 'notes-edit';
        edit.textContent = saved ? 'Edit note' : 'Add note';
        var businessInput = doc.createElement('input');
        businessInput.type = 'text';
        businessInput.maxLength = 120;
        businessInput.className = 'notes-business-input';
        businessInput.placeholder = 'Business name (optional)';
        businessInput.setAttribute('aria-label', 'Business name for ' + address);
        businessInput.hidden = true;
        var input = doc.createElement('textarea');
        input.className = 'notes-input';
        input.placeholder = 'Door, loading zone, access instructions...';
        input.setAttribute('aria-label', 'Notes for ' + address);
        input.rows = 3;
        input.hidden = true;
        var status = doc.createElement('p');
        status.className = 'note notes-status';
        status.setAttribute('role', 'status');
        status.textContent = 'Notes auto-save on this device.';
        var done = doc.createElement('button');
        done.type = 'button';
        done.className = 'notes-done';
        done.textContent = 'Done';
        done.hidden = true;
        edit.addEventListener('click', function () {
          var latest = notes.get(key);
          businessInput.value = latest && latest.businessName ? latest.businessName : '';
          input.value = latest ? latest.text : '';
          business.hidden = true;
          input.hidden = false;
          view.hidden = true;
          businessInput.hidden = false;
          edit.hidden = true;
          done.hidden = false;
          businessInput.focus();
        });
        function saveEdit() { change(address, businessInput.value, input.value, status); }
        businessInput.addEventListener('input', saveEdit);
        input.addEventListener('input', saveEdit);
        input.addEventListener('blur', flush);
        businessInput.addEventListener('blur', flush);
        done.addEventListener('click', function () {
          if (!flush()) return;
          var latest = notes.get(key);
          business.textContent = latest && latest.businessName ? latest.businessName : 'No business name saved.';
          view.textContent = latest && latest.text ? latest.text : 'No saved note for this address.';
          edit.textContent = latest ? 'Edit note' : 'Add note';
          view.hidden = false;
          business.hidden = false;
          edit.hidden = false;
          businessInput.hidden = true;
          input.hidden = true;
          done.hidden = true;
        });
        panel.appendChild(business);
        panel.appendChild(reference);
        panel.appendChild(view);
        panel.appendChild(edit);
        panel.appendChild(businessInput);
        panel.appendChild(input);
        panel.appendChild(done);
        panel.appendChild(status);
        if (editImmediately) edit.click();
      }
      confirm.addEventListener('click', showNote);
      host.appendChild(confirm);
      host.appendChild(panel);
      if (reveal) showNote();
    }

    function open(address, editImmediately) {
      if (!openLibrary) throw new Error('Notes controls have not been initialized.');
      openLibrary(address, editImmediately);
    }

    async function backup(overwrite) {
      if (loadError) throw new Error('Saved notes cannot be read. They have not been overwritten.');
      flush();
      var result = await options.saveFile('cdma-address-notes.cdma-notes.json',
        JSON.stringify(fileData(Array.from(notes.values())), null, 2), !!overwrite);
      if (result !== 'cancelled') options.toast(result === 'download' ?
        'Notes backup download started. Keep a safe copy on Drive or a USB drive.' :
        'Notes backup saved. Keep a safe copy on Drive or a USB drive.');
    }

    function restore(incoming, mode) {
      incoming = parseFile(fileData(incoming));
      if (loadError && mode !== 'replace') throw new Error('Existing notes cannot be read. Choose Replace all to restore a valid backup.');
      var combined = merge(Array.from(notes.values()), incoming, mode);
      // Do not change the live note collection until the complete import is safely stored.
      storage = storage || options.storage || localStorage;
      storage.setItem(STORE_KEY, JSON.stringify(fileData(combined)));
      notes = new Map(combined.map(function (note) { return [addressKey(note.address), note]; }));
      loadError = null;
      dirty = false;
      clearTimeout(timer);
      statuses.forEach(function (status) { status.textContent = 'Notes restored. Confirm this address again to refresh its note.'; });
      statuses.clear();
      summary();
    }

    function bindControls() {
      function $(id) { return doc.getElementById(id); }
      count = $('notes-count');
      summary();
      var imported = null;
      var dialog = $('notes-import-dialog');
      async function saveBackup(event) {
        var button = event.currentTarget;
        var overwrite = button === $('notes-export-update') || button === $('notes-library-update');
        if (overwrite && !window.confirm('Choose an existing CDMA notes backup to overwrite with ALL current notes. Its previous contents will be replaced.')) return;
        button.disabled = true;
        try { await backup(overwrite); }
        catch (error) { options.toast('Could not save notes backup: ' + error.message); }
        finally { button.disabled = false; }
      }
      $('notes-export').addEventListener('click', saveBackup);
      $('notes-export-update').addEventListener('click', saveBackup);
      $('notes-backup-before-import').addEventListener('click', saveBackup);
      $('notes-library-backup').addEventListener('click', saveBackup);
      $('notes-library-update').addEventListener('click', saveBackup);
      var library = $('notes-library-dialog');
      var shown = 50;
      function renderLibrary() {
        var list = $('notes-library-list');
        list.textContent = '';
        var q = $('notes-library-search').value.toLowerCase().trim();
        var matches = Array.from(notes.values()).filter(function (note) {
          return ((note.businessName || '') + ' ' + note.address + ' ' + note.text).toLowerCase().indexOf(q) >= 0;
        });
        if (loadError || !matches.length) list.textContent = loadError ? 'Notes could not be read. Restore a valid backup.' : 'No saved notes found.';
        matches.slice(0, shown).forEach(function (note) {
          var row = doc.createElement('div');
          row.className = 'notes-library-entry';
          var button = doc.createElement('button');
          button.type = 'button';
          button.className = 'notes-library-open';
          button.textContent = (note.businessName ? note.businessName + ' — ' : '') + note.address;
          function showEntry(editing) {
            $('notes-library-address').textContent = (note.businessName ? 'Business: ' + note.businessName + ' | ' : '') +
              'Address reference: ' + note.address;
            mount($('notes-library-detail'), note.address, editing, editing);
          }
          button.addEventListener('click', function () { showEntry(false); });
          var pencil = doc.createElement('button');
          pencil.type = 'button';
          pencil.className = 'notes-library-edit';
          pencil.textContent = '\u270e';
          pencil.setAttribute('aria-label', 'Edit note for ' + (note.businessName || note.address));
          pencil.title = 'Edit note';
          pencil.addEventListener('click', function () { showEntry(true); });
          row.appendChild(button);
          row.appendChild(pencil);
          list.appendChild(row);
        });
        $('notes-library-more').hidden = matches.length <= shown;
      }
      openLibrary = function (address, editImmediately) {
        $('notes-library-search').value = '';
        $('notes-library-detail').textContent = '';
        $('notes-library-address').textContent = '';
        shown = 50;
        renderLibrary();
        if (address) {
          $('notes-library-address').textContent = 'Address reference: ' + address;
          mount($('notes-library-detail'), address, true, editImmediately);
        }
        library.showModal();
      };
      $('btn-notes').addEventListener('click', function () { open(); });
      function searchLibrary() { shown = 50; renderLibrary(); }
      $('notes-library-search').addEventListener('input', searchLibrary);
      $('notes-library-search-button').addEventListener('click', searchLibrary);
      $('notes-library-more').addEventListener('click', function () { shown += 50; renderLibrary(); });
      $('notes-library-close').addEventListener('click', function () { flush(); library.close(); });
      library.addEventListener('close', flush);
      $('notes-library-settings').addEventListener('click', function () { library.close(); options.openSettings(); });
      $('notes-import').addEventListener('click', function () { $('notes-file').value = ''; $('notes-file').click(); });
      $('notes-file').addEventListener('change', async function () {
        imported = null;
        var file = this.files[0];
        if (!file) return;
        try {
          imported = parseFile(JSON.parse(await file.text()));
          var conflicts = imported.filter(function (note) { return notes.has(addressKey(note.address)); }).length;
          $('notes-import-summary').textContent = imported.length + ' notes in this backup; ' + conflicts + ' addresses already have a note on this device.';
          $('notes-import-mode').value = 'keep';
          dialog.showModal();
        } catch (error) { options.toast('Could not open notes backup: ' + error.message); }
      });
      $('notes-import-confirm').addEventListener('click', function () {
        if (!imported) return;
        var mode = $('notes-import-mode').value;
        if (mode !== 'keep' && !window.confirm(mode === 'replace' ?
            'Replace ALL saved address notes with this backup? Save your current notes first if you need them.' :
            'Overwrite existing notes for matching addresses with the notes in this backup?')) return;
        try {
          restore(imported, mode);
          imported = null;
          dialog.close();
          options.toast('Notes restored. Confirm an address again to see its current note.');
        } catch (error) { options.toast('Could not restore notes: ' + error.message); }
      });
      $('notes-import-close').addEventListener('click', function () { dialog.close(); });
      dialog.addEventListener('close', function () { imported = null; });
    }

    return { mount: mount, open: open, flush: flush, backup: backup, restore: restore, bindControls: bindControls };
  }

  return { addressKey: addressKey, parseFile: parseFile, merge: merge, create: create };
});
