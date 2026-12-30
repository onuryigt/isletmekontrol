/**
 * Denemeler "bugün"ü dosyanın başında hesaplar. Dosya İstanbul gece yarısında ikiye bölünürse satış dünde,
 * sorgu bugünde kalır ve doğru kod kırmızı görünür. Gece yarısına az kala ya da hemen ardından başlayacak
 * dosya, geçiş bitene kadar bekler; hiçbir deneme atlanmaz. Bekleme denemenin kendi süresinden sayılmaz.
 */
const DAY = 86_400_000;
const ISTANBUL = 3 * 3_600_000;
/** `demo-seed-yeniden` dışında her dosya bundan kısadır (sureler.json). */
const BEFORE = 4 * 60_000;
/** Denemeler bugünün 00.05'ine satış yazar; o an gelmeden satış gelecektedir. */
const AFTER = 5 * 60_000 + 5_000;

function bekleme(now) {
  const passed = (now + ISTANBUL) % DAY;
  if (passed < AFTER) return AFTER - passed;
  if (passed >= DAY - BEFORE) return DAY - passed + AFTER;
  return 0;
}

module.exports = async () => {
  const ms = bekleme(Date.now());
  if (!ms) return;
  process.stdout.write(`İstanbul'da gün dönüyor; dosya ${Math.ceil(ms / 1000)} sn sonra başlayacak.\n`);
  await new Promise((r) => setTimeout(r, ms));
};
module.exports.bekleme = bekleme;
