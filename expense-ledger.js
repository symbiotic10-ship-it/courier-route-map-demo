(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ExpenseLedger = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STORE_KEY = 'crm.expenses.v1';
  var CATEGORIES = { service: true, tyres: true, repairs: true, other: true };

  function empty() {
    return { format: 'cdma-fuel-expenses', version: 1, fuel: [], other: [] };
  }

  function parseAmountCents(value) {
    if (typeof value !== 'string' || !/^(?:\d{1,10}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) {
      throw new Error('Enter an amount with no more than two decimal places.');
    }
    var parts = value.split('.');
    var whole = parseInt(parts[0] || '0', 10);
    var fraction = (parts[1] || '') + '00';
    return whole * 100 + parseInt(fraction.slice(0, 2), 10);
  }

  function amountCents(value) {
    var cents = parseAmountCents(value);
    if (cents <= 0) throw new Error('Amount must be greater than zero.');
    return cents;
  }

  function calculateQuick(text, mode) {
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) {
      throw new Error('Enter amounts separated by +, for example 85.50 + 42.00.');
    }
    if (mode !== 'inclusive' && mode !== 'exclusive' && mode !== 'none') throw new Error('Choose a GST option.');
    var sum = text.split('+').reduce(function (total, part) {
      var value = part.trim();
      if (!value) throw new Error('Enter an amount on each side of +.');
      var next = total + parseAmountCents(value);
      if (next > 999999999999) throw new Error('The total is too large.');
      return next;
    }, 0);
    var gst = mode === 'inclusive' ? Math.round(sum / 11) : mode === 'exclusive' ? Math.round(sum / 10) : 0;
    var total = mode === 'exclusive' ? sum + gst : sum;
    if (total > 999999999999) throw new Error('The total is too large.');
    return { totalCents: total, gstCents: gst, exGstCents: mode === 'inclusive' ? sum - gst : sum };
  }

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var timestamp = Date.parse(value + 'T00:00:00Z');
    return isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
  }

  function optionalText(value, label, max) {
    if (value == null) return '';
    if (typeof value !== 'string' || value.length > max) throw new Error(label + ' is too long or invalid.');
    return value.trim();
  }

  function normalizeEntry(entry, type, index, ids) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('Invalid ' + type + ' record ' + (index + 1) + '.');
    }
    if (typeof entry.id !== 'string' || !entry.id.trim() || entry.id.length > 80 || ids[entry.id]) {
      throw new Error('Invalid or duplicate expense ID in record ' + (index + 1) + '.');
    }
    ids[entry.id] = true;
    if (!validDate(entry.date)) throw new Error('Invalid date in record ' + (index + 1) + '.');
    if (typeof entry.createdAt !== 'number' || !isFinite(entry.createdAt) ||
        entry.createdAt < 0 || Math.floor(entry.createdAt) !== entry.createdAt) {
      throw new Error('Invalid creation time in record ' + (index + 1) + '.');
    }
    var result = {
      id: entry.id,
      date: entry.date,
      amount: entry.amount,
      notes: optionalText(entry.notes, 'Notes', 500),
      createdAt: entry.createdAt
    };
    amountCents(result.amount);
    if (type === 'fuel') {
      result.station = optionalText(entry.station, 'Fuel station', 120);
      result.litres = optionalText(entry.litres, 'Fuel quantity', 20);
      if (result.litres && !/^(?:\d{1,7}(?:\.\d{1,3})?|\.\d{1,3})$/.test(result.litres)) {
        throw new Error('Enter fuel quantity with no more than three decimal places.');
      }
      if (result.litres && Number(result.litres) <= 0) throw new Error('Fuel quantity must be greater than zero.');
    } else {
      if (!Object.prototype.hasOwnProperty.call(CATEGORIES, entry.category)) {
        throw new Error('Invalid expense category in record ' + (index + 1) + '.');
      }
      result.category = entry.category;
      result.description = optionalText(entry.description, 'Description', 200);
      if (!result.description) throw new Error('Add a description to each other expense.');
    }
    return result;
  }

  function normalize(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        data.format !== 'cdma-fuel-expenses' || (data.version !== 1 && data.version !== 2) ||
        !Array.isArray(data.fuel) || !Array.isArray(data.other)) {
      throw new Error('Choose a supported CDMA fuel and expenses backup.');
    }
    if ((data.version === 1 && data.taxGuide !== undefined) ||
        (data.version === 2 && data.taxGuide === undefined)) {
      throw new Error('Invalid tax guide in expense backup.');
    }
    var ids = Object.create(null);
    var result = {
      format: 'cdma-fuel-expenses',
      version: data.version,
      fuel: data.fuel.map(function (entry, index) { return normalizeEntry(entry, 'fuel', index, ids); }),
      other: data.other.map(function (entry, index) { return normalizeEntry(entry, 'other', index, ids); })
    };
    if (data.taxGuide !== undefined) result.taxGuide = normalizeTaxGuide(data.taxGuide);
    return result;
  }

  function normalizeTaxGuide(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        !data.periods || typeof data.periods !== 'object' || Array.isArray(data.periods)) {
      throw new Error('Invalid saved tax guide.');
    }
    var rate = typeof data.rate === 'string' ? data.rate : '';
    if (!/^(?:\d{1,3})(?:\.\d{1,2})?$/.test(rate) || Number(rate) > 100) {
      throw new Error('Enter a tax reserve percentage from 0 to 100.');
    }
    var periods = {};
    Object.keys(data.periods).forEach(function (key) {
      if (!/^(?:19\d\d|[2-9]\d{3})-(?:Q[1-4]|annual)$/.test(key) || Number(key.slice(0, 4)) >= 9999) {
        throw new Error('Invalid tax guide period.');
      }
      var record = data.periods[key];
      if (!record || typeof record !== 'object' || Array.isArray(record) ||
          ['yes', 'no', ''].indexOf(record.registered) === -1) {
        throw new Error('Invalid GST registration in tax guide.');
      }
      var normalized = { registered: record.registered };
      ['income', 'collected', 'credits', 'paid', 'deductions'].forEach(function (field) {
        var value = field === 'deductions' && record[field] === undefined ? '' : record[field];
        if (typeof value !== 'string') throw new Error('Invalid tax guide amount.');
        if (value !== '') parseAmountCents(value);
        normalized[field] = value;
      });
      if (normalized.registered === 'yes' && normalized.income && normalized.collected &&
          parseAmountCents(normalized.collected) > parseAmountCents(normalized.income)) {
        throw new Error('GST collected cannot be more than gross income.');
      }
      periods[key] = normalized;
    });
    var email = optionalText(data.accountantEmail, 'Accountant email', 254);
    if (email && !/^[^\s@?&#/]+@[^\s@?&#/]+$/.test(email)) throw new Error('Check the accountant email.');
    return { rate: rate, periods: periods, accountantEmail: email,
      driverName: optionalText(data.driverName, 'Driver name', 120),
      abn: optionalText(data.abn, 'ABN', 30) };
  }

  function taxPeriod(key) {
    if (!/^(?:19\d\d|[2-9]\d{3})-(?:Q[1-4]|annual)$/.test(key) || Number(key.slice(0, 4)) >= 9999) {
      throw new Error('Choose a valid financial year and period.');
    }
    var year = Number(key.slice(0, 4));
    var next = year + 1;
    var quarter = key.slice(5);
    var bounds = {
      Q1: [year + '-07-01', year + '-09-30'],
      Q2: [year + '-10-01', year + '-12-31'],
      Q3: [next + '-01-01', next + '-03-31'],
      Q4: [next + '-04-01', next + '-06-30'],
      annual: [year + '-07-01', next + '-06-30']
    };
    return { start: bounds[quarter][0], end: bounds[quarter][1] };
  }

  function taxGuideResult(data, year, period, rate) {
    var ledger = normalize(data);
    var guide = normalizeTaxGuide({ rate: rate, periods: ledger.taxGuide ? ledger.taxGuide.periods : {} });
    var keys = period === 'quarters' ? [1, 2, 3, 4].map(function (q) {
      return year + '-Q' + q;
    }) : [year + '-' + period];
    var range = taxPeriod(year + '-' + (period === 'quarters' ? 'annual' : period));
    var expenses = totalCents(ledger.fuel.concat(ledger.other).filter(function (entry) {
      return entry.date >= range.start && entry.date <= range.end;
    }));
    var income = 0, collected = 0, credits = 0, paid = 0, deductions = 0;
    var incomeAvailable = true, gstAvailable = true, profitAvailable = true, paidAvailable = true, deductionsAvailable = true, registered = false;
    keys.forEach(function (key) {
      var record = guide.periods[key];
      if (!record) {
        gstAvailable = false;
        incomeAvailable = false;
        profitAvailable = false;
        paidAvailable = false;
        deductionsAvailable = false;
        return;
      }
      if (record.income === '') { incomeAvailable = false; profitAvailable = false; }
      else income += parseAmountCents(record.income);
      if (record.paid === '') paidAvailable = false;
      else paid += parseAmountCents(record.paid);
      if (record.deductions === '') deductionsAvailable = false;
      else deductions += parseAmountCents(record.deductions);
      if (!record.registered) {
        gstAvailable = false;
        profitAvailable = false;
      }
      if (record.registered === 'yes') {
        registered = true;
        if (record.collected === '' || record.credits === '') {
          gstAvailable = false;
          profitAvailable = false;
        } else {
          collected += parseAmountCents(record.collected);
          credits += parseAmountCents(record.credits);
        }
      }
    });
    if (gstAvailable && credits > expenses) {
      throw new Error('Eligible GST credits cannot exceed the logged expenses in this period. Check your entries.');
    }
    var result = { start: range.start, end: range.end, expenseCents: expenses, registered: registered,
      incomeAvailable: incomeAvailable, gstAvailable: gstAvailable, profitAvailable: profitAvailable, paidAvailable: paidAvailable,
      deductionsAvailable: deductionsAvailable };
    if (incomeAvailable) result.incomeCents = income;
    if (gstAvailable) {
      result.collectedCents = collected;
      result.creditsCents = credits;
      result.netGstCents = collected - credits;
      if (incomeAvailable) result.incomeExGstCents = income - collected;
    }
    if (profitAvailable) {
      result.profitCents = income - collected - (expenses - credits);
      var profit = Math.max(0, result.profitCents);
      var rateBasis = parseAmountCents(rate);
      result.reserveCents = Math.floor(profit / 10000) * rateBasis + Math.round((profit % 10000) * rateBasis / 10000);
    }
    if (paidAvailable) result.paidCents = paid;
    if (deductionsAvailable) result.deductionsCents = deductions;
    if (profitAvailable && deductionsAvailable) result.profitAfterDeductionsCents = result.profitCents - deductions;
    if (profitAvailable && paidAvailable) result.remainingCents = Math.max(0, result.reserveCents - paid);
    return result;
  }

  function parse(text) {
    if (typeof text !== 'string') throw new Error('The selected backup could not be read as text.');
    var data;
    try { data = JSON.parse(text); } catch (error) { throw new Error('The selected backup is not valid JSON.'); }
    return normalize(data);
  }

  function serialize(data) {
    return JSON.stringify(normalize(data), null, 2);
  }

  function sort(entries) {
    return entries.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date > b.date ? -1 : 1;
      if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
  }

  function totalCents(entries) {
    return entries.reduce(function (total, entry) { return total + amountCents(entry.amount); }, 0);
  }

  function totals(data) {
    var ledger = normalize(data);
    var fuelCents = totalCents(ledger.fuel);
    var otherCents = totalCents(ledger.other);
    return { fuelCents: fuelCents, otherCents: otherCents, allCents: fuelCents + otherCents };
  }

  function periodTotals(data, day) {
    if (!validDate(day)) throw new Error('Choose a valid summary date.');
    var ledger = normalize(data);
    var year = Number(day.slice(0, 4));
    var startYear = Number(day.slice(5, 7)) >= 7 ? year : year - 1;
    if (startYear < 0 || startYear >= 9999) throw new Error('Choose a supported summary date.');
    var start = ('0000' + startYear).slice(-4) + '-07-01';
    var end = ('0000' + (startYear + 1)).slice(-4) + '-06-30';
    function sumWhere(predicate) {
      var fuelCents = totalCents(ledger.fuel.filter(predicate));
      var otherCents = totalCents(ledger.other.filter(predicate));
      return { fuelCents: fuelCents, otherCents: otherCents, allCents: fuelCents + otherCents };
    }
    return {
      month: sumWhere(function (entry) { return entry.date.slice(0, 7) === day.slice(0, 7); }),
      financialYear: sumWhere(function (entry) { return entry.date >= start && entry.date <= end; }),
      financialYearStart: start,
      financialYearEnd: end
    };
  }

  function create(options) {
    options = options || {};
    var storage = options.storage;
    var key = options.key || STORE_KEY;
    var ledger = empty();
    var loadError = null;
    try {
      if (!storage) storage = localStorage;
      var raw = storage.getItem(key);
      if (raw !== null) ledger = parse(raw);
    } catch (error) {
      loadError = 'Saved fuel and expense records could not be read: ' + error.message;
    }

    function current() { return normalize(ledger); }

    function save(next, restoring) {
      if (loadError && !restoring) {
        throw new Error(loadError + ' Restore a valid backup before changing records.');
      }
      var normalized = normalize(next);
      try {
        storage.setItem(key, serialize(normalized));
      } catch (error) {
        throw new Error('Could not save fuel and expenses on this device: ' + error.message);
      }
      ledger = normalized;
      loadError = null;
      return current();
    }

    function add(type, entry) {
      if (type !== 'fuel' && type !== 'other') throw new Error('Choose a valid expense type.');
      var next = current();
      next[type].push(entry);
      return save(next, false);
    }

    function remove(type, id) {
      if ((type !== 'fuel' && type !== 'other') || typeof id !== 'string') {
        throw new Error('Choose a valid expense record.');
      }
      var next = current();
      var before = next[type].length;
      next[type] = next[type].filter(function (entry) { return entry.id !== id; });
      if (next[type].length === before) throw new Error('That expense record could not be found.');
      return save(next, false);
    }

    return {
      getLedger: current,
      getLoadError: function () { return loadError; },
      addFuel: function (entry) { return add('fuel', entry); },
      addOther: function (entry) { return add('other', entry); },
      saveTaxGuide: function (rate, key, record, profile) {
        var next = current();
        var guide = next.taxGuide || { rate: '20', periods: {} };
        guide.rate = rate;
        if (profile) {
          guide.accountantEmail = profile.accountantEmail;
          guide.driverName = profile.driverName;
          guide.abn = profile.abn;
        }
        if (key !== null) guide.periods[key] = record;
        next.version = 2;
        next.taxGuide = normalizeTaxGuide(guide);
        return save(next, false);
      },
      remove: remove,
      backupText: function () {
        if (loadError) throw new Error(loadError + ' Restore a valid backup before saving a backup.');
        return serialize(ledger);
      },
      restore: function (text) { return save(parse(text), true); }
    };
  }

  return {
    STORE_KEY: STORE_KEY,
    empty: empty,
    normalize: normalize,
    parse: parse,
    serialize: serialize,
    sort: sort,
    amountCents: amountCents,
    calculateQuick: calculateQuick,
    totalCents: totalCents,
    totals: totals,
    periodTotals: periodTotals,
    taxPeriod: taxPeriod,
    taxGuideResult: taxGuideResult,
    create: create
  };
});
