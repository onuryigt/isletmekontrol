const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { audit } = require('./pos-integrations.cjs');

test('Ajan yapılandırması ağ isteği yapmadan ve bağlantı bilgilerini döndürmeden denetlenir', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-audit-'));
  const file = join(dir, 'config.json');
  t.after(() => { unlinkSync(file); rmdirSync(dir); });
  writeFileSync(file, JSON.stringify({
    kopru: { etkin: true, token: 'ipt_test' },
    yazdirma: { yazicilar: [
      { ad: '1', baglanti: 'ag', host: 'printer.invalid' },
      { ad: '2', baglanti: 'usb', yol: '/dev/usb/lp0' },
      { ad: '3', baglanti: 'sahte' },
      { ad: '4', baglanti: 'ag' },
    ] },
  }));
  const report = await audit(file, 'linux');
  assert.equal(report.liveVerified, false);
  assert.deepEqual(report.bridge, {
    enabled: true, tokenPresent: true, printers: ['network_configured', 'usb_configured', 'demo', 'missing_host'],
  });
  assert.equal((await audit(file, 'darwin')).bridge.printers[1], 'usb_unsupported');
  writeFileSync(file, 'invalid');
  assert.equal((await audit(file)).bridge, 'invalid');
});

test('Üretimde demo sürücülerini kullanılabilir göstermez', async () => {
  const original = process.env;
  try {
    process.env = { ...original, NODE_ENV: 'production', PRINT_DRIVER: 'fake', DELIVERY_PLATFORM_DRIVER: 'fake', FISCAL_DRIVER: 'fake' };
    assert.deepEqual(await audit(), {
      liveVerified: false, fiscal: 'unavailable', deliveryAndCourier: 'unavailable', cloudPrinter: 'invalid', bridge: null,
    });
  } finally { process.env = original; }
});
