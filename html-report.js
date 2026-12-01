(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./route-logic.js'), require('./expense-ledger.js'), require('./log-backup.js'));
  } else {
    root.HtmlReport = factory(root.RouteLogic, root.ExpenseLedger, root.LogPhotoBackup);
  }
})(typeof self !== 'undefined' ? self : this, function (RL, ExpenseLedger, LogPhotoBackup) {
  'use strict';

  function escape(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  }

  function documentFor(title, content) {
    return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src data:; style-src &#39;unsafe-inline&#39;">' +
      '<title>' + escape(title) + '</title><style>' +
      'body{font:16px system-ui,sans-serif;max-width:1000px;margin:24px auto;padding:0 16px;color:#17212b}' +
      'h1,h2{color:#183d62}.entry{border:1px solid #bbb;border-radius:8px;padding:14px;margin:12px 0;break-inside:avoid}' +
      'dl{display:grid;grid-template-columns:max-content 1fr;gap:5px 14px;margin:0}dt{font-weight:bold}dd{margin:0;overflow-wrap:anywhere}' +
      'table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #999;padding:6px;text-align:left;overflow-wrap:anywhere}thead{display:table-header-group}tr{break-inside:avoid}' +
      '.photos{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}.photos img{width:240px;max-width:100%;height:auto;object-fit:contain}' +
      'p{line-height:1.4}@media print{body{margin:0}.entry{border-color:#777}}' +
      '</style></head><body><h1>' + escape(title) + '</h1>' + content + '</body></html>';
  }

  function fields(labels, values) {
    return '<dl>' + labels.map(function (label, index) {
      if (values[index] == null || values[index] === '') return '';
      return '<dt>' + escape(label) + '</dt><dd>' + escape(values[index]) + '</dd>';
    }).join('') + '</dl>';
  }

  function logTable(entries, formatTime, estimates) {
    var records = RL.logRecords(entries);
    var table = RL.logTable(entries, formatTime);
    if (!estimates) return table;
    table[0] = table[0].concat(['Day estimate', 'Job estimate', 'Stop estimated pay (A$)', 'Saved backup estimate']);
    var days = Object.create(null);
    var jobs = Object.create(null);
    records.forEach(function (record, index) {
      var estimate = estimates[record.day] || {};
      var jobKey = record.day + ':' + record.jobId;
      var stopPay = estimate.stops && estimate.stops[record.stopId];
      table[index + 1] = table[index + 1].concat([
        days[record.day] ? '' : (estimate.day || 'Estimate unavailable - check Pay settings'),
        record.jobId && !jobs[jobKey] && estimate.jobs ? (estimate.jobs[record.jobId] || '') : '',
        stopPay == null ? '' : (stopPay / 100).toFixed(2),
        LogPhotoBackup.paySnapshotText(record.savedPaySnapshot)
      ]);
      days[record.day] = true;
      if (record.jobId) jobs[jobKey] = true;
    });
    return table;
  }

  function log(entries, formatTime, estimates) {
    var records = RL.logRecords(entries);
    var table = logTable(entries, formatTime, estimates);
    var content = '<p>All saved days. Photos are thumbnails; originals remain on the phone.</p>';
    var previousDay = null;
    var previousJob = null;
    records.forEach(function (record, index) {
      if (record.day !== previousDay) {
        content += '<h2>' + escape(record.day) + '</h2>';
        previousJob = null;
      }
      if (record.jobId && record.jobId !== previousJob) {
        content += '<h3>Job number: ' + escape(record.jobName || '') + '</h3>';
      }
      previousDay = record.day;
      previousJob = record.jobId || null;
      var labels = [];
      var values = [];
      table[0].forEach(function (label, column) {
        if (label === 'Job ID') return;
        labels.push(label);
        values.push(table[index + 1][column]);
      });
      content += '<section class="entry">' + fields(labels, values);
      if (Array.isArray(record.photos) && record.photos.length) {
        content += '<div class="photos">' + record.photos.map(function (photo, photoIndex) {
          if (!LogPhotoBackup.isPhotoDataUrl(photo)) throw new Error('A log photo could not be prepared for the report.');
          return '<img src="' + photo + '" alt="Goods photo ' + (photoIndex + 1) + '">';
        }).join('') + '</div>';
      }
      content += '</section>';
    });
    return documentFor('Job / day log', content);
  }

  function expenses(ledger) {
    ledger = ExpenseLedger.normalize(ledger);
    var totals = ExpenseLedger.totals(ledger);
    var labels = { service: 'Oil / service', tyres: 'Tyres', repairs: 'Repairs', other: 'Other' };
    function money(cents) { return 'A$' + (cents / 100).toFixed(2); }
    function section(title, entries, type, total) {
      var content = '<h2>' + title + ' - ' + money(total) + '</h2>';
      if (!entries.length) return content + '<p>No records.</p>';
      return content + ExpenseLedger.sort(entries).map(function (entry) {
        var names = type === 'fuel' ? ['Date', 'Station / merchant', 'Litres', 'Amount', 'Notes'] :
          ['Date', 'Category', 'Description', 'Amount', 'Notes'];
        var values = type === 'fuel' ? [entry.date, entry.station, entry.litres, money(ExpenseLedger.amountCents(entry.amount)), entry.notes] :
          [entry.date, labels[entry.category], entry.description, money(ExpenseLedger.amountCents(entry.amount)), entry.notes];
        return '<section class="entry">' + fields(names, values) + '</section>';
      }).join('');
    }
    return documentFor('Fuel / expenses',
      '<p>Total recorded expenses: <strong>' + money(totals.allCents) + '</strong></p>' +
      section('Fuel receipts', ledger.fuel, 'fuel', totals.fuelCents) +
      section('Other expenses', ledger.other, 'other', totals.otherCents));
  }

  function accountantData(ledger, year, period) {
    ledger = ExpenseLedger.normalize(ledger);
    var guide = ledger.taxGuide || { rate: '20', periods: {}, driverName: '', abn: '' };
    var result = ExpenseLedger.taxGuideResult(ledger, year, period, guide.rate);
    var categories = { Fuel: 0, 'Oil / service': 0, Tyres: 0, Repairs: 0, Other: 0 };
    var labels = { service: 'Oil / service', tyres: 'Tyres', repairs: 'Repairs', other: 'Other' };
    var rows = ExpenseLedger.sort(ledger.fuel.concat(ledger.other).filter(function (entry) {
      return entry.date >= result.start && entry.date <= result.end;
    })).map(function (entry) {
      var isFuel = Object.prototype.hasOwnProperty.call(entry, 'station');
      var category = isFuel ? 'Fuel' : labels[entry.category];
      var amount = ExpenseLedger.amountCents(entry.amount);
      categories[category] += amount;
      return { date: entry.date, category: category,
        description: isFuel ? (entry.station || 'Fuel purchase') : entry.description,
        notes: entry.notes, cents: amount };
    });
    return { result: result, categories: categories, rows: rows, guide: guide, period: period };
  }

  function accountant(ledger, year, period) {
    var data = accountantData(ledger, year, period);
    var result = data.result;
    function money(cents) { return cents === undefined ? 'Unavailable' : 'A$' + (cents / 100).toFixed(2); }
    var content = '<p>Open in a browser and use its Print menu to print or save as PDF. ' +
      'Guide only, not a BAS or tax return. Verify against original receipts and RCTIs with your tax agent.</p>' +
      fields(['Driver', 'ABN', 'Period', 'Source'],
        [data.guide.driverName || 'Not provided', data.guide.abn || 'Not provided',
          result.start + ' to ' + result.end, period === 'quarters' ? 'Saved quarters' : 'Saved period entry']) +
      '<h2>Period summary</h2>' + fields(
        ['Gross income entered', 'Income excluding GST', 'GST collected on income', 'GST credits entered', 'Estimated net GST',
          'Logged expenses (amounts entered)', 'Company deductions entered separately',
          'Estimated profit before company deductions', 'Estimated profit after company deductions',
          'PAYG instalments paid'],
        [money(result.incomeCents), money(result.incomeExGstCents), money(result.collectedCents), money(result.creditsCents),
          money(result.netGstCents), money(result.expenseCents), money(result.deductionsCents),
          money(result.profitCents), money(result.profitAfterDeductionsCents), money(result.paidCents)]) +
      '<p>Company deductions must not also be included in logged expenses. The guide assumes logged expenses ' +
      'are deductible and does not determine GST or business-use eligibility. Check accounting basis and adjustments. ' +
      'Amounts entered for company deductions exclude GST when registered and include the full amount otherwise.</p>' +
      '<h2>Logged expenses by category</h2>' +
      fields(Object.keys(data.categories), Object.keys(data.categories).map(function (name) { return money(data.categories[name]); })) +
      '<p>Category totals are the amounts entered; GST and ex-GST amounts per receipt are not stored and are unavailable.</p>' +
      '<h2>Itemised expense records</h2><table><thead><tr><th>Date</th><th>Category</th><th>Vendor / description</th>' +
      '<th>Notes</th><th>Amount entered (A$)</th><th>GST</th><th>Ex-GST</th></tr></thead><tbody>';
    if (!data.rows.length) content += '<tr><td colspan="7">No expenses recorded in this period.</td></tr>';
    data.rows.forEach(function (row) {
      content += '<tr><td>' + escape(row.date) + '</td><td>' + escape(row.category) + '</td><td>' +
        escape(row.description) + '</td><td>' + escape(row.notes) + '</td><td>' +
        escape(money(row.cents)) + '</td><td>Unavailable</td><td>Unavailable</td></tr>';
    });
    content += '</tbody></table><p>Keep original receipts and RCTIs; this report is not a substitute for them.</p>';
    return documentFor('Accountant income and expense guide', content);
  }

  function accountantCsv(ledger, year, period) {
    var data = accountantData(ledger, year, period);
    function cell(value, numeric) {
      var text = String(value == null ? '' : value);
      if (!numeric && /^[\s\x00-\x1f]*[=+\-@]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    }
    function amount(cents) { return cents === undefined ? '' : (cents / 100).toFixed(2); }
    var lines = [['Type', 'Date / period', 'Category / item', 'Description', 'Notes', 'Amount (A$)', 'GST (A$)', 'Ex-GST (A$)']];
    function summary(label, cents) {
      lines.push(['Summary', data.result.start + ' to ' + data.result.end, label, cents === undefined ? 'Unavailable' : '', '', amount(cents), '', '']);
    }
    lines.push(['Details', '', 'Driver', data.guide.driverName || 'Not provided', '', '', '', '']);
    lines.push(['Details', '', 'ABN', data.guide.abn || 'Not provided', '', '', '', '']);
    summary('Gross income entered', data.result.incomeCents);
    summary('Income excluding GST', data.result.incomeExGstCents);
    summary('GST collected on income', data.result.collectedCents);
    summary('GST credits entered', data.result.creditsCents);
    summary('Estimated net GST', data.result.netGstCents);
    summary('Logged expenses (amounts entered)', data.result.expenseCents);
    summary('Company deductions entered separately', data.result.deductionsCents);
    summary('Estimated profit before company deductions', data.result.profitCents);
    summary('Estimated profit after company deductions', data.result.profitAfterDeductionsCents);
    summary('PAYG instalments paid', data.result.paidCents);
    Object.keys(data.categories).forEach(function (name) { summary(name + ' expenses (amounts entered)', data.categories[name]); });
    data.rows.forEach(function (row) {
      lines.push(['Expense', row.date, row.category, row.description, row.notes, amount(row.cents), '', '']);
    });
    return lines.map(function (row) {
      return row.map(function (value, index) { return cell(value, index >= 5); }).join(',');
    }).join('\r\n');
  }

  return { log: log, logTable: logTable, expenses: expenses, accountant: accountant, accountantCsv: accountantCsv };
});
