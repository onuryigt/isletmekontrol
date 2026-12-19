// Windows'ta yazdırma kuyruğuna ham gönderimi gerçek bir yazıcıyla sınar.
// Kullanım: node windows/sina-kuyruk.mjs "<yazıcı adı>" <yazıcının yazdığı dosya>
// Yazıcı, kapısı dosya olan yerel bir yazıcı olmalı (CI'da kurulur).
import { existsSync, readFileSync } from 'node:fs';

import { cmd, encodeCp857 } from '../src/yazdirma/escpos.js';
import { createUsbDriver } from '../src/yazdirma/suruculer/usb.js';
import { findPrinters } from '../src/yazdirma/yazici-bul.js';

const [name, file] = process.argv.slice(2);
const list = await findPrinters();
const found = list.find((p) => p.ad === name);
if (!found) throw new Error(`"${name}" listede yok: ${list.map((p) => p.ad).join(', ')}`);
if (found.oneri.baglanti !== 'usb' || found.oneri.usbAd !== name) throw new Error(`Öneri beklenen gibi değil: ${JSON.stringify(found.oneri)}`);

const bytes = Buffer.concat([cmd.init(), encodeCp857('KASA DENEME çğıöşü ÇĞİÖŞÜ\n'), Buffer.from([0x1d, 0x56, 0x00])]);
await createUsbDriver(found.oneri).send(bytes);
let got = Buffer.alloc(0);
for (let i = 0; i < 40 && !got.equals(bytes); i++) {
  await new Promise((r) => setTimeout(r, 500));
  if (existsSync(file)) got = readFileSync(file);
}
if (!got.equals(bytes)) throw new Error(`Yazıcıya giden baytlar farklı: beklenen ${bytes.toString('hex')}, gelen ${got.toString('hex')}`);

await createUsbDriver({ usbAd: 'Olmayan Yazici 123' }).send(bytes).then(
  () => { throw new Error('Olmayan yazıcı hata vermedi.'); },
  (e) => { if (e.code !== 'NO_PRINTER') throw e; },
);
console.log(`Tamam: ${bytes.length} bayt "${name}" kuyruğundan değişmeden geçti; olmayan yazıcı NO_PRINTER verdi.`);
