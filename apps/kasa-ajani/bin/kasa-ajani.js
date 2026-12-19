#!/usr/bin/env node
// Yerel kasa ajanı. Kullanım:
//
//   node bin/kasa-ajani.js [--yapilandirma kasa-ajani.json]          sürekli çalışır
//   node bin/kasa-ajani.js --sina                                      bağlantıyı dener
//   node bin/kasa-ajani.js --kesif                                     klasördeki dosyaları gösterir (gönderim yapmaz)
//   node bin/kasa-ajani.js --gecmis 2026-11-01 2026-11-30              geçmişi kuyruğa alır ve gönderir
//   node bin/kasa-ajani.js --tek-tur                                   bir tur çalışıp çıkar
//   node bin/kasa-ajani.js --kopru-esle AB12CD34                       yazdırma köprüsünü panele eşler
//   node bin/kasa-ajani.js --kopru                                     yalnız yazdırma köprüsü çalışır
//   node bin/kasa-ajani.js --yazici-dene Mutfak                        yazıcıya deneme sayfası basar
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Agent } from '../src/agent.js';
import { ConfigError, dataPath, loadConfig, NO_ADAPTER, VERSION } from '../src/config.js';
import { discover } from '../src/discovery.js';
import { createLog } from '../src/gunluk.js';
import { Bridge } from '../src/yazdirma/kopru.js';
import { bridgeConfig, describePrinters, findPrinters } from '../src/yazdirma/yazici-bul.js';

function parseArgs(argv) {
  const a = { config: 'kasa-ajani.json', mode: 'run', from: null, to: null, code: null, printer: null };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--yapilandirma' || x === '-y') a.config = argv[++i];
    else if (x === '--sina') a.mode = 'test';
    else if (x === '--kesif') a.mode = 'discover';
    else if (x === '--tek-tur') a.mode = 'once';
    else if (x === '--gecmis') {
      a.mode = 'history';
      a.from = argv[++i];
      a.to = argv[++i];
    } else if (x === '--kopru') a.mode = 'bridge';
    else if (x === '--kopru-esle') {
      a.mode = 'pair';
      a.code = argv[++i];
      if (!a.code) throw new ConfigError('--kopru-esle için paneldeki eşleme kodunu yazın.');
    } else if (x === '--yazicilari-bul') a.mode = 'findPrinters';
    else if (x === '--yazici-hazirla') {
      a.mode = 'setupPrinters';
      a.server = argv[++i];
      if (!a.server) throw new ConfigError('--yazici-hazirla için sunucu adresini yazın (ör. https://kasa.ornek.com).');
    }
    else if (x === '--yazici-dene') {
      a.mode = 'printTest';
      a.printer = argv[++i];
      if (!a.printer) throw new ConfigError('--yazici-dene için yapılandırmadaki yazıcı adını yazın.');
    } else if (x === '--surum' || x === '-v') a.mode = 'version';
    else if (x === '--yardim' || x === '-h') a.mode = 'help';
    else throw new ConfigError(`Bilinmeyen seçenek: ${x}`);
  }
  return a;
}

const HELP = `Yerel kasa ajanı ${VERSION}

  --yapilandirma <dosya>     Yapılandırma dosyası (varsayılan: kasa-ajani.json)
  --sina                     Panel bağlantısını ve anahtarı dener
  --kesif                    İzlenen klasördeki dosyaları gösterir; panele bir şey göndermez
  --gecmis <baş> <bitiş>     Tarih aralığındaki veriyi (YYYY-AA-GG) gönderir
  --tek-tur                  Bir kez okuyup gönderir ve çıkar
  --kopru-esle <KOD>         Yazdırma köprüsünü panelde açılan terminal koduyla eşler
  --kopru                    Yalnız yazdırma köprüsünü çalıştırır (satış okumaz)
  --yazicilari-bul           Windows'ta kurulu yazıcıları listeler, yapılandırma önerir
  --yazici-hazirla <adres>   Kurulu yazıcılarla yalnız-köprü yapılandırması yazar (dosya varsa dokunmaz)
  --yazici-dene <ad>         Yapılandırmadaki yazıcıya deneme sayfası basar
  --surum                    Sürümü yazar`;

function day(s, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s ?? '')) throw new ConfigError(`${label} tarihi YYYY-AA-GG biçiminde olmalı.`);
  return new Date(`${s}T00:00:00Z`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === 'version') return console.log(VERSION);
  if (args.mode === 'help') return console.log(HELP);
  if (args.mode === 'findPrinters') return console.log(describePrinters(await findPrinters()));
  if (args.mode === 'setupPrinters') {
    const file = resolve(args.config);
    if (existsSync(file)) throw new ConfigError(`${file} zaten var; üzerine yazılmadı. Yazıcıları elle düzenleyin ya da dosyayı taşıyın.`);
    const cfg = bridgeConfig(args.server, await findPrinters());
    writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`, { flag: 'wx' });
    console.log(`${file} yazıldı. Yazıcılar: ${cfg.yazdirma.yazicilar.map((p) => p.ad).join(', ')}`);
    return;
  }
  const bridgeMode = ['bridge', 'pair', 'printTest'].includes(args.mode);
  const cfg = loadConfig(resolve(args.config), { kopru: bridgeMode });
  if (args.mode === 'discover') return console.log(JSON.stringify(discover(cfg), null, 2));
  const log = createLog(dataPath(cfg, 'gunluk.log'));
  if (args.mode === 'pair') {
    const r = await new Bridge(cfg, { log }).pair(args.code);
    console.log(`Köprü eşlendi: ${r.terminal?.businessName ?? ''} / ${r.terminal?.branchName ?? ''}. Anahtar ${dataPath(cfg, 'durum.json')} dosyasına yazıldı.`);
    return;
  }
  if (args.mode === 'printTest') {
    const spec = await new Bridge(cfg, { log: () => {} }).printTest(args.printer);
    console.log(`Deneme sayfası "${spec.ad}" yazıcısına gönderildi (${spec.baglanti}).`);
    return;
  }
  const onlyBridge = args.mode === 'bridge' || cfg.adaptor === NO_ADAPTER;
  if (onlyBridge && args.mode === 'test') {
    const b = new Bridge(cfg, { log });
    if (!b.token) throw new ConfigError('Köprü eşlenmemiş: önce "--kopru-esle <KOD>" çalıştırın.');
    const r = await b.hello();
    console.log(`Köprü bağlantısı tamam (köprü ${r?.bridgeId ?? '?'}, panelde ${r?.printers?.length ?? 0} yazıcı atanmış).`);
    return;
  }
  if (onlyBridge && (args.mode === 'run' || args.mode === 'bridge')) return runBridge(new Bridge(cfg, { log }), log);
  const agent = new Agent(cfg);
  if (args.mode === 'test') {
    const r = await agent.test();
    console.log(`Bağlantı tamam: ${r.isletme} / ${r.sube}, kaynak "${r.kaynak}"${r.duraklatilmis ? ' (duraklatılmış)' : ''}.`);
    if (r.deneme) console.log(`Kuru deneme: ${JSON.stringify(r.deneme)}`);
    return;
  }
  if (args.mode === 'history') {
    const from = day(args.from, 'Başlangıç');
    const to = day(args.to, 'Bitiş');
    if (from > to) throw new ConfigError('Başlangıç, bitişten sonra olamaz.');
    await agent.history(from, to);
    const r = await agent.flush();
    console.log(`${r.sent} gönderim iletildi, ${r.rejected} reddedildi, ${r.left} kuyrukta.`);
    return;
  }
  if (args.mode === 'once') {
    agent.lastRead = undefined;
    const r = await agent.tick();
    console.log(`${r.sent} gönderim iletildi, ${r.left} kuyrukta.`);
    return;
  }
  agent.log(`Kasa ajanı ${VERSION} başladı (${cfg.adaptor}${cfg.kopru.etkin ? ', yazdırma köprüsü' : ''}).`);
  let bridge = null;
  if (cfg.kopru.etkin) {
    bridge = new Bridge(cfg, { log: (m) => agent.log(m), state: agent.state });
    agent.extraDetails = () => bridge.describe();
    bridge.run().catch((e) => agent.log(`Köprü durdu: ${e.message}`));
  }
  let stop = false;
  const end = () => {
    stop = true;
    bridge?.stop();
  };
  process.on('SIGINT', end);
  process.on('SIGTERM', end);
  while (!stop) {
    try {
      await agent.tick();
    } catch (e) {
      agent.log(`Beklenmeyen hata: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  agent.log('Kasa ajanı durdu.');
}

/** Yalnız köprü: SIGINT/SIGTERM'e kadar çalışır. */
async function runBridge(bridge, log) {
  log(`Kasa ajanı ${VERSION} yazdırma köprüsü olarak başladı (${bridge.locals.length} yazıcı).`);
  const end = () => bridge.stop();
  process.on('SIGINT', end);
  process.on('SIGTERM', end);
  await bridge.run();
  log('Yazdırma köprüsü durdu.');
}

main().catch((e) => {
  console.error(e instanceof ConfigError ? e.message : `Hata: ${e.message}`);
  process.exitCode = 1;
});
