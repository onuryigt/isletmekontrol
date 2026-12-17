// Salt okunur. Ajanı başlatmaz, sunucuya ya da yazıcıya bağlanmaz.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
require('ts-node').register({ project: join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { deliveryDemoEnabled } = require('../apps/api/src/pos/delivery/drivers.ts');
const { fiscalEnabled } = require('../apps/api/src/pos/edocument/drivers.ts');
const { printDriverFromEnv } = require('../apps/api/src/pos/printing/print-driver.ts');

function localPrinters(raw, normalizeKopru, platform) {
  const { kopru, yazdirma } = normalizeKopru(raw);
  const printers = yazdirma.yazicilar.map(p => {
    if (p.baglanti === 'sahte') return 'demo';
    if (p.baglanti === 'ag') return p.host?.trim() ? 'network_configured' : 'missing_host';
    const target = p.yol ?? p.usbAd ?? '';
    if (platform === 'win32') return /^[\w .-]+$/.test(target) && target.trim() ? 'usb_configured' : 'invalid_share';
    if (platform === 'linux') return target.startsWith('/dev/') ? 'usb_configured' : 'invalid_device_path';
    return 'usb_unsupported';
  });
  return { enabled: kopru.etkin, tokenPresent: Boolean(kopru.token), printers };
}

async function audit(file, platform = process.platform) {
  const report = {
    liveVerified: false,
    fiscal: fiscalEnabled() ? 'demo' : 'unavailable',
    deliveryAndCourier: deliveryDemoEnabled() ? 'demo' : 'unavailable',
    cloudPrinter: 'invalid',
    bridge: null,
  };
  try {
    report.cloudPrinter = printDriverFromEnv().name === 'fake' ? 'demo' : 'disabled';
  } catch { /* Sürücü hatası ortam değerini içerebilir. */ }
  if (file) {
    const { normalizeKopru } = await import('../apps/kasa-ajani/src/yazdirma/ayarlar.js');
    try {
      report.bridge = localPrinters(JSON.parse(readFileSync(file, 'utf8')), normalizeKopru, platform);
    } catch {
      report.bridge = 'invalid';
    }
  }
  return report;
}

module.exports = { audit };
if (require.main === module) {
  audit(process.argv[2]).then(report => {
    console.log(JSON.stringify(report, null, 2));
    if (report.cloudPrinter === 'invalid' || report.bridge === 'invalid' ||
        report.bridge?.printers?.some(status => !['network_configured', 'usb_configured', 'demo'].includes(status))) {
      process.exitCode = 1;
    }
  });
}
