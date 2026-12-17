#!/usr/bin/env node
// RC10. Only loopback and in-memory fakes. Never load branch settings or select drivers from env.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const { join } = require('node:path');

const report = {
  mode: 'simulation', liveVerified: false, network: 'loopback-only', checks: [],
  realReadinessGaps: {
    printer: ['physical_58_80_mm', 'qr_scan', 'paper_cover_sensors', 'usb_and_cut'],
    terminal: ['bank_driver', 'sandbox_authorization', 'timeout_reconciliation', 'refund_confirmation'],
    fiscal: ['approved_device_driver', 'device_tax_mapping', 'receipt_and_refund', 'z_report_reconciliation'],
  },
};

async function check(id, fn) {
  try {
    const evidence = await fn();
    report.checks.push({ id, status: 'pass', evidence });
  } catch (error) {
    // Do not return stack traces, provider responses or connection details.
    report.checks.push({ id, status: 'fail', error: error.code ?? error.name ?? 'ERROR' });
  }
}

const host = '127.0.0.1';
const query = Buffer.from('100402100404', 'hex');
async function capture(driver, bytes, status, expectedError) {
  const chunks = [], sockets = new Set();
  let answered = false;
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.on('data', data => {
      chunks.push(data);
      if (!answered && Buffer.concat(chunks).length >= query.length) {
        answered = true;
        socket.write(Buffer.from(status));
      }
    });
  });
  server.listen(0, host);
  await once(server, 'listening');
  try {
    const printer = driver({ host, port: server.address().port, durumSor: true }, { statusWaitMs: 2000 });
    if (expectedError) await assert.rejects(printer.send(bytes), { code: expectedError });
    else await printer.send(bytes);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
  const received = Buffer.concat(chunks);
  assert.equal(sockets.size, 1);
  assert.equal(answered, true);
  assert.deepEqual(received.subarray(0, query.length), query);
  const payload = received.subarray(query.length);
  assert.deepEqual(payload, expectedError ? Buffer.alloc(0) : bytes);
  return payload;
}

async function printers() {
  const { encodeDocument, renderText } = await import('../apps/kasa-ajani/src/yazdirma/escpos.js');
  const { createAgDriver } = await import('../apps/kasa-ajani/src/yazdirma/suruculer/ag.js');
  const qr = 'RC10-TEST-2300';
  for (const [mm, columns] of [[58, 32], [80, 48]]) {
    const doc = { columns, cut: true, openDrawer: false, lines: [
      { text: 'DENEME / MALI DEGERI YOK' }, { text: 'ğĞüÜşŞıİöÖçÇ' }, { kind: 'divider' },
      { text: '0123456789'.repeat(6) }, { text: 'TOPLAM 23,00 TL' }, { kind: 'qr', value: qr },
    ] };
    const bytes = encodeDocument(doc);
    await check('printer.' + mm + '.qr', async () => {
      const payload = await capture(createAgDriver, bytes, [0x12, 0x12]);
      assert.ok(renderText(doc).split('\n').every(row => row.length <= columns));
      assert.ok(payload.includes(Buffer.from('-'.repeat(columns) + '\n')));
      assert.ok(payload.includes(Buffer.from('0123456789'.repeat(6).slice(0, columns) + '\n')));
      assert.equal(payload.subarray(0, 5).toString('hex'), '1b401b740d');
      assert.ok(payload.includes(Buffer.from('a7a6819a9f9e8d9894998780', 'hex')));
      const qrCommand = Buffer.concat([
        Buffer.from([0x1d, 0x28, 0x6b, qr.length + 3, 0, 0x31, 0x50, 0x30]),
        Buffer.from(qr), Buffer.from('1d286b0300315130', 'hex'),
      ]);
      assert.ok(payload.includes(qrCommand));
      assert.equal(payload.subarray(-4).toString('hex'), '1d564203');
      assert.ok(!payload.includes(Buffer.from('1b7000', 'hex')));
      return { mm, columns, bytes: payload.length, qr: 'command_verified', encoding: 'CP857' };
    });
    for (const [code, status] of [['PAPER_OUT', [0x12, 0x72]], ['COVER_OPEN', [0x16, 0x12]]]) {
      await check('printer.' + mm + '.' + code, async () => {
        const payload = await capture(createAgDriver, bytes, status, code);
        return { code, receiptBytes: payload.length };
      });
    }
  }
}

async function cards() {
  const { FakeCardTerminal } = require('../apps/api/src/pos/card-terminal-drivers.ts');
  const { retryDeclined } = require('../apps/api/src/pos/edocument/fiscal-tickets.ts');
  const payment = { paymentId: 'test-card', channel: 'CARD', amount: 2300, tip: 100 };
  await check('terminal.timeout_reconcile', async () => {
    const card = new FakeCardTerminal().queue('TIMEOUT', 'PENDING', 'APPROVED');
    assert.equal((await card.charge(payment)).outcome, 'TIMEOUT');
    assert.equal((await card.status(payment.paymentId)).outcome, 'PENDING');
    const confirmed = await card.status(payment.paymentId);
    assert.equal(confirmed.outcome, 'APPROVED');
    assert.ok(confirmed.txId);
    assert.deepEqual(await card.charge(payment), confirmed);
    assert.deepEqual(card.calls.map(c => c.op), ['charge', 'status', 'status']);
    assert.equal(card.calls[0].amount, 2400);
    return { charges: 1, statusQueries: 2, totalKurus: 2400, outcome: confirmed.outcome };
  });
  await check('terminal.expired_qr', async () => {
    const card = new FakeCardTerminal();
    const pending = await card.charge({ ...payment, channel: 'BANK_QR' });
    assert.equal(pending.outcome, 'PENDING');
    assert.ok(pending.qrPayload);
    const expired = await card.status(payment.paymentId, new Date(0));
    assert.equal(expired.outcome, 'DECLINED');
    assert.equal(expired.failureCode, 'QR_TIMEOUT');
    return { outcome: expired.failureCode };
  });
  await check('terminal.refund_no_blind_retry', async () => {
    const card = new FakeCardTerminal().queue('TIMEOUT', 'DECLINED', 'APPROVED');
    const driver = retryDeclined(card);
    assert.equal((await driver.refund('timeout', 'test', 200)).outcome, 'TIMEOUT');
    assert.equal(card.calls.length, 1);
    assert.equal((await driver.refund('decline', 'test', 100)).outcome, 'APPROVED');
    assert.deepEqual(card.calls.map(c => c.paymentId), ['timeout', 'decline', 'decline']);
    return { timeoutRetries: 0, simulatedDeclineRetries: 1 };
  });
}

async function fiscal() {
  const { MemoryFiscal, portion, reconcile, sum } = require('../apps/api/src/pos/edocument/drivers.ts');
  const { locked } = require('../apps/api/src/pos/edocument/fiscal.service.ts');
  const { vatOf } = require('../apps/api/src/pos/money.ts');
  const { refundablePayments, refundInProgress } = require('../apps/api/src/pos/payments.ts');
  const { distributeRefund } = require('../apps/api/src/pos/split.ts');
  const rows = [[1100, 1000], [1200, 2000]].map(([amount, rateBp], i) => ({
    id: String(i), name: 'Test', department: i + 1, amount, rateBp, tax: vatOf(amount, rateBp),
  }));
  const totalError = err => err.getStatus?.() === 409 && err.getResponse().code === 'FISCAL_TOTAL';
  await check('fiscal.split_tax_total', () => {
    assert.deepEqual(rows.map(r => r.tax), [100, 200]);
    const issued = [], device = new MemoryFiscal();
    for (const amount of [1, 999, 1300]) {
      const part = portion(rows, issued, amount);
      assert.equal(sum(part), amount);
      device.openReceipt();
      part.forEach(r => device.addLine(r));
      device.pay({ id: String(amount), amount, source: 'TSM', kind: 'CARD', method: null });
      assert.match(device.close(), /^F-/);
      issued.push(...part);
    }
    for (const row of rows) {
      const parts = issued.filter(r => r.id === row.id);
      assert.equal(sum(parts), row.amount);
      assert.equal(parts.reduce((n, p) => n + p.tax, 0), row.tax);
    }
    assert.throws(() => portion(rows, issued, 1), totalError);
    return { receipts: 3, grossKurus: sum(rows), vatKurus: 300 };
  });
  await check('fiscal.payment_mismatch', () => {
    const device = new MemoryFiscal();
    device.openReceipt();
    rows.forEach(r => device.addLine(r));
    device.pay({ id: 'short', amount: 2299, source: 'TSM', kind: 'CASH', method: null });
    assert.throws(() => device.close(), totalError);
    return { rejected: 'FISCAL_TOTAL', shortageKurus: 1 };
  });
  await check('fiscal.refund_guards', () => {
    for (const state of ['BUSY', 'UNMATCHED', 'PARTIAL']) assert.equal(locked(state, 'REFUND'), true);
    assert.equal(locked('ISSUED', 'REFUND'), false);
    assert.equal(refundInProgress({ saleId: null, payments: [{ status: 'PENDING' }] }), true);
    const paid = { id: 'card', kind: 'CARD', status: 'SUCCESS', amount: 2300, refundedAmount: 200 };
    const { left } = refundablePayments({ payments: [paid, { ...paid, id: 'b', status: 'PENDING' }] });
    assert.equal(left, 2100);
    const allocation = distributeRefund(2101, [{ id: paid.id, available: left }]);
    assert.deepEqual(allocation, { parts: [{ id: 'card', amount: 2100 }], rest: 1 });
    return { availableKurus: left, unallocatedKurus: allocation.rest };
  });
  await check('fiscal.z_reconciliation', () => {
    const docs = [{ kind: 'RECEIPT', amount: 2300 }, { kind: 'REFUND', amount: 200 }];
    const net = reconcile(docs, 2100);
    assert.deepEqual(net, { amount: 2100, expected: 2100, difference: 0 });
    assert.equal(reconcile(docs, 2101).difference, -1);
    assert.equal(new MemoryFiscal().zReport(net.amount).total, net.amount);
    return { netKurus: net.amount, differenceKurus: net.difference };
  });
}

async function main() {
  try {
    require('ts-node').register({ project: join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
    require('reflect-metadata');
    await printers();
    await cards();
    await fiscal();
  } catch (error) {
    report.checks.push({ id: 'harness', status: 'fail', error: error.code ?? error.name });
  }
  report.passed = report.checks.filter(c => c.status === 'pass').length;
  report.failed = report.checks.length - report.passed;
  report.simulationPassed = report.failed === 0 && report.passed > 0;
  console.log(JSON.stringify(report, null, 2));
  if (!report.simulationPassed) process.exitCode = 1;
}

main();
