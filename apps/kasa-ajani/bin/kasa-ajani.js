#!/usr/bin/env node
// Yerel kasa ajanı. Kullanım:
//
//   node bin/kasa-ajani.js [--yapilandirma kasa-ajani.json]          sürekli çalışır
//   node bin/kasa-ajani.js --sina                                      bağlantıyı dener
//   node bin/kasa-ajani.js --kesif                                     klasördeki dosyaları gösterir (gönderim yapmaz)
//   node bin/kasa-ajani.js --gecmis 2026-11-01 2026-11-30              geçmişi kuyruğa alır ve gönderir
//   node bin/kasa-ajani.js --tek-tur                                   bir tur çalışıp çıkar
import { resolve } from 'node:path';

import { Agent } from '../src/agent.js';
import { ConfigError, loadConfig, VERSION } from '../src/config.js';
import { discover } from '../src/discovery.js';

function parseArgs(argv) {
  const a = { config: 'kasa-ajani.json', mode: 'run', from: null, to: null };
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
  --surum                    Sürümü yazar`;

function day(s, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s ?? '')) throw new ConfigError(`${label} tarihi YYYY-AA-GG biçiminde olmalı.`);
  return new Date(`${s}T00:00:00Z`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === 'version') return console.log(VERSION);
  if (args.mode === 'help') return console.log(HELP);
  const cfg = loadConfig(resolve(args.config));
  if (args.mode === 'discover') return console.log(JSON.stringify(discover(cfg), null, 2));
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
  agent.log(`Kasa ajanı ${VERSION} başladı (${cfg.adaptor}).`);
  let stop = false;
  const end = () => {
    stop = true;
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

main().catch((e) => {
  console.error(e instanceof ConfigError ? e.message : `Hata: ${e.message}`);
  process.exitCode = 1;
});
