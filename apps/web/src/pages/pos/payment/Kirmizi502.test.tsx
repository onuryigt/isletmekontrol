import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { POS_PACKAGE_KEY, POS_SESSION_KEY } from '../../../lib/posTerminal';
import { home } from '../offlineTestKit';
import {
  adisyon, ANA, bekle, bekleyeniAc, type Kasa, kes, kesinKayit, odemeler, onayla, ozet,
  type Sahne, sahne, UCUNCU, uyarilar,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });

let s: Sahne;
afterEach(() => s?.bitir());

/** Kuyruk yeniden denenirken düğme kısa süreler kapanır: pencere açılana kadar basılır, açılmazsa ödeme yoktur. */
async function nakitDene(k: Kasa) {
  for (let i = 0; i < 40; i++) {
    const b = k.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
    if (b && !b.disabled) fireEvent.click(b);
    await bekle(300);
    const p = k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' });
    if (!p) continue;
    onayla(p);
    await bekle(12_000);
    return;
  }
}
const alinan = async (k: Kasa, id: string) => ozet(await odemeler(k, id));
const uyarisizAlinan = async (k: Kasa, id: string) => {
  const l = await alinan(k, id);
  return { alinan: l, uyarisiz: l.length > 0 && !uyarilar(k).some((t) => /Ana kasa|değiş|ödenmiş|doğrula/i.test(t)) };
};

describe('internet var, sunucu 502 veriyor', () => {
  const bozul = () => { s.srv.fetchImpl = (async () => new Response('<html>Bad Gateway</html>', { status: 502 })) as typeof fetch; };

  it('iki kasa aynı ₺60,00 hesabın tamamını ayrı ayrı almaz', async () => {
    s = await sahne({ ikinci: true });
    await bekle(3_000);
    bozul();
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    await s.ikinci!.q.findByRole('button', { name: 'Bekleyenler (1)' }, { timeout: 60_000 }); // liste aralıkla tazelenir
    await bekleyeniAc(s.ikinci!, '₺60,00');
    await nakitDene(s.ana);
    expect(await alinan(s.ana, id)).toEqual([[ANA, 6000]]);
    await nakitDene(s.ikinci!);
    expect(await uyarisizAlinan(s.ikinci!, id)).toEqual({ alinan: [], uyarisiz: false });
  });

  it('sunucuda açık olan adisyondan nakit alınabilir', async () => {
    s = await sahne();
    fireEvent.click(s.ana.q.getByRole('button', { name: /^Tost, ₺/ }));
    await bekle(3_000);
    const id = [...s.srv.tickets.keys()][0];
    expect(id).toBeTruthy();
    bozul();
    await bekle(500);
    await nakitDene(s.ana);
    expect(await alinan(s.ana, id)).toEqual([[ANA, 6000]]);
  });
});

describe('kayıtlı görev kullanılamıyor, kasa uygulaması da yeni açılmış', () => {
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

  // Yeni açılan uygulama görevini sayfadan öğrenir; o ana kadar kaydında "ikinci kasa" yazmaz.
  it.each([['saat 2 saat geri alınmış', -2], ['görev kaydı 25 saatlik', 25]])('%s: başka kasanın ödediği hesaptan uyarısız para alınmaz', async (_ad, saat) => {
    s = await sahne({ ikinci: true });
    fireEvent.click(s.ikinci!.q.getByRole('button', { name: /^Tost, ₺/ }));
    await bekle(3_000);
    const id = [...s.srv.tickets.keys()][0];
    await kes(s);
    expect(await kesinKayit(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
    s.ileri(saat * 3600_000);
    sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ ...JSON.parse(sessionStorage.getItem(POS_SESSION_KEY)!), expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString() }));
    const k = await yenidenAc(s.ikinci!);
    await bekle(5_000);
    if (!k.q.queryByLabelText('Toplam')?.textContent?.includes('60,00')) await bekleyeniAc(k, '₺60,00');
    await nakitDene(k);
    expect(await uyarisizAlinan(k, id)).toEqual({ alinan: [], uyarisiz: false });
  });
});
