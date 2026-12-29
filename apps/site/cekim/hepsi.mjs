/**
 * Sitedeki bütün program görüntülerini çalışan programdan yeniden alır.
 *
 *   node apps/site/cekim/hepsi.mjs              ortamı kurar, doldurur, çeker, kapatır
 *   node apps/site/cekim/hepsi.mjs --kalsin     çekimden sonra ortam açık kalır
 *   node apps/site/cekim/hepsi.mjs --sifirdan   örnek işletmeyi de baştan kurar
 *   node apps/site/cekim/hepsi.mjs masalar mutfak   yalnız bu ekranlar (açık ortam varsa onu kullanır)
 *
 * Program `CEKIM_KAYNAK` klasöründen alınır (verilmezse bu depo): yayındaki sürümün deposu gösterilmeli, derlemesi yoksa yapılır.
 * PostgreSQL, libfaketime (`FAKETIME_LIB`) ve Playwright tarayıcısı kurulu olmalı. Çalışma dosyaları `CEKIM_IS` klasöründedir.
 */
import { existsSync } from 'node:fs';
import { aksam, beklenen } from './aksam.mjs';
import { ayakta, don, durdur, kur, ornekVar, sakla, saklanan, servisUcretiYok } from './ortam.mjs';
import { doldur, VERI } from './veri.mjs';

const args = process.argv.slice(2);
const adlar = args.filter((a) => !a.startsWith('--'));
if (args.includes('--durdur')) { await durdur(); process.exit(0); }
const hazir = ayakta() && existsSync(VERI) && saklanan('oglen') && saklanan('gun');
if (args.includes('--sifirdan') || !ornekVar() || !hazir || !adlar.length) {
  if (args.includes('--sifirdan') || !ornekVar()) await kur(); else await don('ornek');
  // Öğle servisi (masalar dolu) ve gün sonu (masalar kapanmış) ayrı saklanır; ekranlar hangisine aitse ona dönülür.
  await doldur(); await servisUcretiYok(); await sakla('oglen');
  await aksam(); await servisUcretiYok(); await sakla('gun'); await beklenen();
}
if (!args.includes('--cekme')) {
  if (adlar.join() !== 'gunsonu') await don('oglen'); // gün sonu kendi akşamına döner
  const { cek } = await import('./cek.mjs');
  await cek(adlar);
}
if (!args.includes('--kalsin') && !adlar.length) await durdur();
