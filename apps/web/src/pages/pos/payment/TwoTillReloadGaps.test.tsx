/**
 * Kesintide yeniden açılan ikinci kasa, ana kasayla konuşamadığı durumlarda:
 * kasa uygulaması kapalıyken ödenmiş hesaptan uyarısız para almaz; internet varken
 * sunucu geçici hata (502) verirse satış ekranı son bilinen halle yine açılır.
 */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { POS_PACKAGE_KEY } from '../../../lib/posTerminal';
import { home } from '../offlineTestKit';
import {
  adisyon, bekle, bekleyeniAc, type Kasa, kes, kesinKayit, odemeler, onayla, nakitPenceresi, ozet,
  type Sahne, sahne, UCUNCU, uyarilar,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });

let s: Sahne;
afterEach(() => s?.bitir());

/** İkinci kasa kendi menü kopyasıyla yeniden açılır; bağlantı yazısı beklenmez. */
async function yenidenAc(eski: Kasa): Promise<Kasa> {
  const paket = localStorage.getItem(POS_PACKAGE_KEY)!;
  eski.kapat();
  localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify({ ...JSON.parse(paket), terminal: { ...home.terminal, id: eski.id } }));
  try {
    const k = s.yenidenAc(eski);
    await k.q.findByRole('button', { name: /^Tost, ₺/ }, { timeout: 20_000 });
    return k;
  } finally {
    localStorage.setItem(POS_PACKAGE_KEY, paket);
  }
}

describe('yeniden açılan ikinci kasa', () => {
  it('yeniden açılınca hiç aktarılmamış yeni adisyonun nakdi yalnız bu cihaza yazılır', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    s.kabuk.uygulamaKapandi();
    const k = await yenidenAc(s.ikinci!);
    await k.q.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 20_000 });
    fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'));
    onayla(await nakitPenceresi(k));
    await waitFor(async () => expect(await odemeler(k), uyarilar(k).join(' ')).toMatchObject([
      { kasa: k.id, tutar: 6000, kart: false },
    ]), { timeout: 5000 });
    expect(await odemeler(s.ana)).toEqual([]);
    expect(s.srv.paymentsByOp.size).toBe(0);
  });

  it('kasa uygulaması kapalıyken başka kasanın ödediği hesaptan uyarısız para almaz', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    expect(await kesinKayit(s, id, UCUNCU, 7500, 7500)).toMatchObject({ result: 'accepted' });
    s.kabuk.uygulamaKapandi();
    const k = await yenidenAc(s.ikinci!);
    await bekle(8_000); // açık adisyon kendiliğinden geri gelir; rolünü öğrenmesi için de süre
    if (!k.q.queryByLabelText('Toplam')?.textContent?.includes('75,00')) await bekleyeniAc(k, '₺75,00');
    const b = k.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
    if (b && !b.disabled) {
      // Onay penceresi çıkmayabilir; önemli olan aşağıda paranın yazılıp yazılmadığı.
      try { onayla(await nakitPenceresi(k)); } catch { /* pencere yok */ }
      await bekle(12_000);
    }
    const uyari = uyarilar(k).filter((t) => /Ana kasa|değiş|ödenmiş|doğrula/i.test(t));
    const alinan = ozet(await odemeler(k, id));
    expect({ alinan, uyarisiz: alinan.length > 0 && !uyari.length }).toEqual({ alinan: [], uyarisiz: false });
  });

  it('internet var ama sunucu 502 veriyor: satış ekranı son bilinen halle açılır', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    s.srv.fetchImpl = (async () => new Response('<html>Bad Gateway</html>', { status: 502 })) as typeof fetch;
    const k = await yenidenAc(s.ikinci!);
    expect(k.q.queryByText('Satış ekranı açılamadı')).toBeNull();
  });
});
