/**
 * Kesintide sayfa yenilenince iki kasa: ikinci kasa ana kasayı unutmaz, ana kasa
 * görevine döner. Her kasa kendi menü kopyasıyla açılır.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  adisyon, ayir, bekle, bekleyeniAc, ikinciyiYenidenAc, kes, kesinKayit,
  odemeler, onayla, nakitPenceresi, ozet, type Sahne, sahne, UCUNCU, uyarilar,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 30_000 };

let s: Sahne;
afterEach(() => s?.bitir());

async function anaKasada() {
  s = await sahne();
  await kes(s);
  return adisyon(s.ana, ['Tost'], '₺60,00');
}

describe('kesintide sayfa yenilenirse', () => {
  it('ikinci kasa ana kasayı unutmaz: başka kasanın ödediği hesaptan uyarısız ikinci kez para almaz', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    const k = await ikinciyiYenidenAc(s);
    if (!k.q.queryByLabelText('Toplam')?.textContent?.includes('75,00')) await bekleyeniAc(k, '₺75,00');
    // Üçüncü kasa hesabın tamamını ana kasadan geçirerek aldı.
    expect(await kesinKayit(s, id, UCUNCU, 7500, 7500)).toMatchObject({ result: 'accepted' });
    await bekle(3_000); // rolünü ve yayını öğrenmesi için süre
    const b = k.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
    if (b && !b.disabled) {
      onayla(await nakitPenceresi(k));
      await bekle(12_000);
    }
    const uyari = uyarilar(k).filter((t) => /Ana kasa|değiş|ödenmiş/i.test(t));
    const alinan = ozet(await odemeler(k, id));
    expect({ alinan, uyarisiz: alinan.length > 0 && !uyari.length }).toEqual({ alinan: [], uyarisiz: false });
  });

  it('yenilenen ana kasa ana kasa olarak çalışmayı sürdürür: öbür kasanın isteğini yanıtlar', async () => {
    const id = await anaKasada();
    s.ana.kapat();
    const yeni = s.yenidenAc(s.ana);
    await yeni.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
    await bekle(3_000);
    // Yanıt yoksa kit 30 saniye sonra "Ana kasa isteği yanıtlamadı" hatası verir.
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
  });
});
