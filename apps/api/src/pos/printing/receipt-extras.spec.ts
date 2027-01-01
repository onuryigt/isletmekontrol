/** Fişte aynı ürünü toplama, kişi başı pay, bahşiş önerisi ve mutfakta ikinci dil. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { I18N_LANGS } from '../catalog-extras';
import type { BillReceiptData, KitchenReceiptData, ReceiptBlock, ReceiptKind } from './print-types';
import { BlockError, defaultBlocks, normalizeBlocks, sampleBill, sampleKitchen, templateSchema } from './receipt-blocks';
import { documentToText, PAPER_LETTERS, paperText, renderReceipt, tipsAllowed } from './receipt-render';

type Line = BillReceiptData['lines'][number];
type Item = KitchenReceiptData['items'][number];

const withOptions = (kind: ReceiptKind, type: string, options: Record<string, unknown>): ReceiptBlock[] =>
  defaultBlocks(kind).map((b) => (b.type === type ? { ...b, options: { ...b.options, ...options } } : b));
const only = (blocks: ReceiptBlock[], type: string) => blocks.map((b) => ({ ...b, enabled: b.type === type }));
const print = (kind: ReceiptKind, blocks: ReceiptBlock[], data: Parameters<typeof renderReceipt>[2], columns = 42) => documentToText(renderReceipt(kind, blocks, data, columns));
const rows = (out: string) => out.split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean);

const tea = (over: Partial<Line> = {}): Line => ({ name: 'Çay', quantity: 1, unitPrice: 2_000, total: 2_000, detail: [], note: null, treat: false, discount: 0, taxRateBp: 1000, ...over });
const bill = (lines: Line[], over: Partial<BillReceiptData> = {}): BillReceiptData => ({ ...sampleBill('BILL'), payments: [], paidTotal: 0, lines, ...over });
const billRows = (lines: Line[]) => rows(print('BILL', only(withOptions('BILL', 'ITEMS', { mergeSame: true }), 'ITEMS'), bill(lines))).slice(1);

it('biniş kartı okutulan satışın fişinde uçuş yazar, ötekilerde satır çıkmaz', () => {
  const lines = (flight?: string) => print('BILL', defaultBlocks('BILL'), { ...sampleBill(), flight }, 32);
  expect(JSON.stringify(lines('TK2134 IST-AYT 12A'))).toContain('Uçuş: TK2134 IST-AYT 12A');
  expect(JSON.stringify(lines())).not.toContain('Uçuş');
});

describe('kapalıyken fiş aynıdır', () => {
  it('eski kayıtlı şablon (yeni seçenekler yok) ile yeni varsayılan aynı belgeyi verir', () => {
    for (const kind of ['BILL', 'KITCHEN', 'VOID', 'MOVE'] as const) {
      const fresh = defaultBlocks(kind);
      const old = fresh.map((b) => {
        const { mergeSame: _m, secondLanguage: _s, perPerson: _p, tipSuggestions: _t, tipView: _v, ...options } = b.options;
        return { ...b, options };
      });
      const data = kind === 'BILL' ? { ...sampleBill(), tipRates: [5, 10] } : sampleKitchen(kind === 'KITCHEN' ? 'ORDER' : kind);
      expect(renderReceipt(kind, fresh, data, 42)).toEqual(renderReceipt(kind, old, data, 42));
      const text = print(kind, normalizeBlocks(kind, old), data);
      expect(text).not.toMatch(/KİŞİ BAŞI|Bahşiş|meatballs/i);
    }
  });
});

describe('adisyonda aynı ürünü toplama', () => {
  it('ayrı eklenmiş üç çay tek satır olur; kapalıyken ayrı kalır', () => {
    const three = [tea(), tea({ quantity: 2, total: 4_000 }), tea()];
    expect(billRows(three)).toEqual(['4 x Çay 20,00 80,00']);
    expect(rows(print('BILL', only(defaultBlocks('BILL'), 'ITEMS'), bill(three)))).toHaveLength(4);
  });

  it('fiyatı, seçimi, notu, ikramı, KDV oranı ya da indirimi farklı olan ayrı kalır', () => {
    for (const other of [
      { unitPrice: 2_500, total: 2_500 },
      { detail: [{ kind: 'OPTION', name: 'Limonlu' }] },
      { note: 'Açık olsun' },
      { treat: true },
      { taxRateBp: 2000 },
      { discount: 100 },
      { name: 'Ihlamur' },
    ]) {
      const out = billRows([tea(), tea(other)]).filter((l) => / x (Çay|Ihlamur) /.test(l));
      expect(out).toHaveLength(2);
    }
  });

  it('aynı seçim sırası farklı olsa da birleşir; menüde seçimin hangi bileşene ait olduğu karışmaz', () => {
    const milk = { kind: 'OPTION', name: 'Yulaf sütü' };
    const shot = { kind: 'OPTION', name: 'Ekstra shot' };
    expect(billRows([tea({ detail: [milk, shot] }), tea({ detail: [shot, milk] })])[0]).toMatch(/^2 x Çay/);
    const beef = { kind: 'COMPONENT', name: 'Köfte' };
    const chicken = { kind: 'COMPONENT', name: 'Tavuk' };
    const hot = { kind: 'OPTION', name: 'Acılı' };
    expect(billRows([tea({ detail: [beef, hot, chicken] }), tea({ detail: [beef, chicken, hot] })]).filter((l) => / x Çay /.test(l))).toHaveLength(2);
  });

  it('satır indirimi adetle orantılıysa toplanır, tutarlar korunur', () => {
    expect(billRows([tea({ discount: 200 }), tea({ quantity: 2, total: 4_000, discount: 400 })])).toEqual(['3 x Çay 20,00 60,00', 'İndirim -6,00']);
  });

  it('tartılı ürün, kesirli adet ve konaklama ayrı kalır', () => {
    for (const over of [{ weighed: true }, { quantity: 0.5, total: 1_000 }, { unit: 'gece' }]) expect(billRows([tea(over), tea(over)])).toHaveLength(2);
  });

  it('KDV oranı bildirilmemiş satır (güncellenmemiş kasanın yerel baskısı) toplanmaz', () => {
    expect(billRows([tea({ taxRateBp: undefined }), tea({ taxRateBp: undefined })])).toHaveLength(2);
  });

  it('toplamlar, KDV ve gelen veri değişmez', () => {
    const data = bill([tea(), tea(), tea({ note: 'Açık' })], { subtotal: 6_000, total: 6_000, discountTotal: 0, treatTotal: 0, taxes: [{ rateBp: 1000, base: 5_455, tax: 545 }] });
    const before = JSON.stringify(data);
    const totals = (merge: boolean) => {
      const blocks = withOptions('BILL', 'ITEMS', { mergeSame: merge }).map((b) => ({ ...b, enabled: b.type === 'TOTALS' || b.type === 'TAX_TABLE' }));
      return print('BILL', blocks, data);
    };
    expect(totals(true)).toBe(totals(false));
    print('BILL', withOptions('BILL', 'ITEMS', { mergeSame: true }), data);
    expect(JSON.stringify(data)).toBe(before);
  });
});

describe('mutfak fişinde aynı ürünü toplama', () => {
  const item = (over: Partial<Item> = {}): Item => ({ name: 'Çay', quantity: 1, detail: [], note: null, course: null, ...over });
  const slip = (items: Item[], kind: KitchenReceiptData['kind'] = 'ORDER') =>
    rows(print('KITCHEN', only(withOptions('KITCHEN', 'ITEMS', { mergeSame: true, productDivider: false }), 'ITEMS').map((b) => ({ ...b, size: 26 })), { ...sampleKitchen(kind), items })).filter((l) => l.includes(' x '));

  it('aynı marştaki aynı ürünler toplanır; farklı marş, not ve tartılı ürün ayrı kalır', () => {
    expect(slip([item(), item({ quantity: 2 })])).toEqual(['3 x Çay']);
    expect(slip([item({ course: 1 }), item({ course: 2 })])).toHaveLength(2);
    expect(slip([item(), item({ note: 'Demli' })])).toHaveLength(2);
    expect(slip([item({ weighed: true }), item({ weighed: true })])).toHaveLength(2);
  });

  it('marşı bildirilmemiş kalem toplanmaz', () => {
    expect(slip([item({ course: undefined }), item({ course: undefined })])).toHaveLength(2);
  });

  it('adet değişikliği fişinde satırlar toplanmaz', () => {
    expect(slip([item({ quantity: 2, delta: 1 }), item({ quantity: 3, delta: 1 })], 'CHANGE')).toEqual(['+1 x Çay (şimdi 2)', '+1 x Çay (şimdi 3)']);
  });
});

describe('kişi başı pay', () => {
  const shares = (total: number, guestCount: number | null, columns = 42) =>
    rows(print('BILL', only(withOptions('BILL', 'TOTALS', { perPerson: true }), 'TOTALS'), bill([], { total, guestCount, subtotal: total, discountTotal: 0, treatTotal: 0 }), columns)).slice(1);

  it('100,00 üç kişide 33,34 + 2 x 33,33 yazar', () => {
    expect(shares(10_000, 3)).toEqual(['KİŞİ BAŞI (3 kişi)', '1 kişi x 33,34 33,34', '2 kişi x 33,33 66,66']);
    expect(shares(10_000, 4)).toEqual(['KİŞİ BAŞI (4 kişi)', '4 kişi x 25,00 100,00']);
  });

  it('payların toplamı her tutarda hesaba eşittir', () => {
    const cents = (s: string) => Number(s.replace(/\./g, '').replace(',', ''));
    for (const total of [1, 99, 10_001, 123_457, 99_999_999]) {
      for (const guests of [2, 3, 7, 11, 48]) {
        let people = 0;
        let sum = 0;
        for (const row of shares(total, guests).slice(1)) {
          const [, n, each, amount] = /^(\d+) kişi x (\S+) (\S+)$/.exec(row)!;
          expect(Number(n) * cents(each)).toBe(cents(amount));
          people += Number(n);
          sum += cents(amount);
        }
        expect([people, sum]).toEqual([guests, total]);
      }
    }
  });

  it('tek kişi, kişi sayısı girilmemiş ya da sıfır tutarda basılmaz', () => {
    expect(shares(10_000, 1)).toEqual([]);
    expect(shares(10_000, null)).toEqual([]);
    expect(shares(0, 3)).toEqual([]);
  });

  it('dar kâğıda da sığar', () => {
    const out = print('BILL', withOptions('BILL', 'TOTALS', { perPerson: true, tipSuggestions: true }), { ...sampleBill(), tipRates: [5, 10, 15] }, 32);
    expect(out.split('\n').every((l) => l.length <= 32)).toBe(true);
  });
});

describe('bahşiş önerisi', () => {
  const tips = (tipRates: number[] | undefined, total = 12_345) =>
    rows(print('BILL', only(withOptions('BILL', 'TOTALS', { tipSuggestions: true }), 'TOTALS'), bill([], { total, subtotal: total, discountTotal: 0, treatTotal: 0, tipRates })));

  it('oranları ve tutarları yazar, genel toplam değişmez', () => {
    expect(tips([5, 10])).toEqual(['GENEL TOPLAM ₺123,45', 'Bahşiş önerisi (isteğe bağlı)', '%5 6,17', '%10 12,35']);
  });

  const view = (tipView: string, tipRates: number[] | undefined = [5, 10], total = 12_345, columns = 42) =>
    rows(print('BILL', only(withOptions('BILL', 'TOTALS', { tipSuggestions: true, tipView }), 'TOTALS'), bill([], { total, subtotal: total, discountTotal: 0, treatTotal: 0, tipRates }), columns)).slice(1);
  const TITLE = 'Bahşiş önerisi (isteğe bağlı)';

  it('altı görünümden seçilen basılır', () => {
    expect(view('')).toEqual([TITLE, '%5 6,17', '%10 12,35']);
    expect(view('SUM')).toEqual([TITLE, 'Oran Bahşiş Toplam', '%5 6,17 129,62', '%10 12,35 135,80']);
    expect(view('TOTAL')).toEqual([TITLE, '%5 bahşişle toplam 129,62', '%10 bahşişle toplam 135,80']);
    expect(view('LINE')).toEqual([TITLE, '%5: 6,17 %10: 12,35']);
    expect(view('TICK')).toEqual([TITLE, '[ ] %5 6,17', '[ ] %10 12,35', '[ ] Başka tutar ..........']);
    expect(view('WRITE')).toEqual([TITLE, 'Bahşiş ..........', 'Toplam ..........']);
  });

  it('yazma alanı oran tanımlı olmasa da çıkar; öneriye izin yoksa ve tutar sıfırsa çıkmaz', () => {
    expect(view('WRITE', [])).toHaveLength(3);
    expect(rows(print('BILL', only(withOptions('BILL', 'TOTALS', { tipSuggestions: true, tipView: 'WRITE' }), 'TOTALS'), bill([])))).not.toContain(TITLE);
    expect(view('WRITE', [], 0)).toEqual([]);
    expect(view('TICK', [])).toEqual([]);
  });

  it('bütün görünümler dar kâğıda sığar, tanınmayan görünüm kaydedilmez', () => {
    for (const v of ['', 'SUM', 'TOTAL', 'LINE', 'TICK', 'WRITE']) {
      const out = print('BILL', withOptions('BILL', 'TOTALS', { tipSuggestions: true, tipView: v }), bill([], { total: 99_999_999, tipRates: [5, 10, 15, 20, 25] }), 32);
      expect(out.split('\n').every((l) => l.length <= 32)).toBe(true);
    }
    expect(() => normalizeBlocks('BILL', withOptions('BILL', 'TOTALS', { tipView: 'BÜYÜK' }))).toThrow(BlockError);
  });

  it('oran yoksa ya da tutar sıfırsa bölüm çıkmaz', () => {
    expect(tips([])).toHaveLength(1);
    expect(tips(undefined)).toHaveLength(1);
    expect(tips([10], 0)).toHaveLength(1);
  });

  it('yalnız ödeme alınmamış hesapta önerilir; kapanış fişinde ve pakette önerilmez', () => {
    expect(tipsAllowed(bill([]))).toBe(true);
    expect(tipsAllowed(bill([], { orderType: 'TAKEAWAY' }))).toBe(true);
    expect(tipsAllowed(bill([], { orderType: 'DELIVERY' }))).toBe(false);
    expect(tipsAllowed(bill([], { paidTotal: 5_000 }))).toBe(false);
    expect(tipsAllowed(bill([], { paymentStarted: true }))).toBe(false);
    expect(tipsAllowed(bill([], { kind: 'RECEIPT' }))).toBe(false);
  });
});

describe('mutfak fişinde ikinci dil', () => {
  const slip = (secondLanguage: string, items: Item[]) =>
    rows(print('KITCHEN', only(withOptions('KITCHEN', 'ITEMS', { secondLanguage, productDivider: false }), 'ITEMS').map((b) => ({ ...b, size: 26 })), { ...sampleKitchen(), course: null, items }));
  const soup: Item = { name: 'Mercimek çorbası', quantity: 2, detail: [], names: { en: 'Lentil soup', pl: 'Żurek łagodny', uz: 'Yasmiq shoʻrva', ru: 'Чечевичный суп', sr: 'Чорба' } };

  it('ürün iki dilde yazar; çevirisi olmayan yalnız asıl adla çıkar', () => {
    expect(slip('en', [soup, { name: 'Ayran', quantity: 1, detail: [] }])).toEqual(['2 x Mercimek çorbası', 'Lentil soup', '1 x Ayran']);
    expect(slip('nl', [soup])).toEqual(['2 x Mercimek çorbası']);
    expect(slip('', [soup])).toEqual(['2 x Mercimek çorbası']);
    expect(slip('en', [{ ...soup, names: { en: 'mercimek ÇORBASI' } }])).toEqual(['2 x Mercimek çorbası']);
  });

  it('kâğıda basılamayan harf en yakın harfe döner; hiç basılamayan ad soru işareti olarak çıkmaz', () => {
    expect(slip('pl', [soup])[1]).toBe('Zurek lagodny');
    expect(slip('uz', [soup])[1]).toBe("Yasmiq sho'rva");
    expect(slip('sr', [soup])).toEqual(['2 x Mercimek çorbası']);
    expect(paperText('Ćevapi na žaru, piatră și țelină')).toBe('Cevapi na zaru, piatra si telina');
    expect(paperText('Grüße, Käsespätzle, Crème brûlée à la forêt')).toBe('Grüße, Käsespätzle, Crème brûlée à la forêt');
    expect(['Bœuf bourguignon', 'ŒUFS', 'GROẞE', 'Café • lait', 'Tarte‑maison'].map(paperText)).toEqual(['Boeuf bourguignon', 'OEUFS', 'GROSSE', 'Café * lait', 'Tarte-maison']);
    expect(paperText('كباب')).toBeNull();
    expect(paperText('Şiş köfte ğüİı')).toBe('Şiş köfte ğüİı');
  });

  it('harf tablosu yazıcı kodlayıcısındakiyle aynıdır', () => {
    const src = readFileSync(join(__dirname, '../../../../kasa-ajani/src/yazdirma/escpos.js'), 'utf8');
    const table = src.slice(src.indexOf('const CP857 = new Map('), src.indexOf('.map(([k, v])'));
    const letters = [...table.matchAll(/(?:'([^'])'|([^\s',{:]))\s*: 0x/gu)].map((m) => m[1] ?? m[2]);
    expect(letters.length).toBeGreaterThan(90);
    expect([...PAPER_LETTERS].sort()).toEqual(letters.sort());
  });

  it('yazıcının basamadığı dil seçilemez', () => {
    const choices = templateSchema('KITCHEN').blocks.find((b) => b.type === 'ITEMS')!.options.find((o) => o.key === 'secondLanguage')!.choices!.map((c) => c.value);
    expect(choices).toEqual(['', ...I18N_LANGS.filter((l) => l !== 'ru' && l !== 'ar')]);
    const save = (secondLanguage: unknown) => normalizeBlocks('KITCHEN', [{ type: 'ITEMS', options: { secondLanguage } }])[0].options.secondLanguage;
    expect(save(' EN ')).toBe('en');
    expect(save(undefined)).toBe('');
    for (const v of ['ru', 'ar', 'tr', 5, true]) expect(() => save(v)).toThrow(BlockError);
  });

  it('aynı ürünler toplanırken ikinci dildeki adı farklı olan ayrı kalır', () => {
    const wrap = (en?: string, over: Partial<Item> = {}): Item => ({ name: 'Dürüm', quantity: 1, detail: [], note: null, course: null, ...(en ? { names: { en, de: 'Wrap' } } : {}), ...over });
    const merged = (secondLanguage: string, items: Item[], kind: 'KITCHEN' | 'VOID' | 'MOVE' = 'KITCHEN') =>
      rows(print(kind, only(withOptions(kind, 'ITEMS', { mergeSame: true, secondLanguage, productDivider: false }), 'ITEMS').map((b) => ({ ...b, size: 26 })), { ...sampleKitchen(kind === 'KITCHEN' ? 'ORDER' : kind), course: null, items })).filter((l) => /Dürüm|Beef|Chicken|Wrap/.test(l));
    const two = [wrap('Beef'), wrap('Chicken')];
    for (const kind of ['KITCHEN', 'VOID', 'MOVE'] as const) expect(merged('en', two, kind)).toEqual(['1 x Dürüm', 'Beef', '1 x Dürüm', 'Chicken']);
    expect(merged('en', [wrap('Beef'), wrap()])).toEqual(['1 x Dürüm', 'Beef', '1 x Dürüm']);
    // Kâğıtta aynı çıkanlar toplanır: aynı ad, kapalı dil, seçilen dilde aynı ad, asıl adın aynısı.
    expect(merged('en', [wrap('Beef'), wrap('Beef', { quantity: 2 })])).toEqual(['3 x Dürüm', 'Beef']);
    expect(merged('', two)).toEqual(['2 x Dürüm']);
    expect(merged('de', two)).toEqual(['2 x Dürüm', 'Wrap']);
    expect(merged('en', [wrap('DÜRÜM'), wrap()])).toEqual(['2 x Dürüm']);
  });

  it('iptal ve taşıma fişinde de geçerlidir', () => {
    for (const [kind, data] of [['VOID', 'VOID'], ['MOVE', 'MOVE']] as const) {
      expect(print(kind, withOptions(kind, 'ITEMS', { secondLanguage: 'en' }).map((b) => ({ ...b, size: 26 })), { ...sampleKitchen(data), items: [soup] })).toContain('Lentil soup');
    }
  });
});

describe('ödenen bahşiş', () => {
  const pays = (payments: BillReceiptData['payments']) => rows(print('BILL', only(defaultBlocks('BILL'), 'PAYMENTS'), bill([tea()], { payments, total: 27_000, paidTotal: 27_000 })));

  it('tutarla verilen paranın arasında yazılır: satırlar para üstünü açıklar', () => {
    expect(pays([{ name: 'Nakit', amount: 27_000, tip: 3_000, tendered: 50_000, change: 20_000 }])).toEqual(['ÖDEMELER', 'Nakit 270,00', 'Bahşiş 30,00', 'Verilen 500,00', 'Para üstü 200,00']);
  });

  it('her ödemenin bahşişi kendi satırındadır; bahşişsiz ödemede satır yok', () => {
    expect(pays([{ name: 'Kredi kartı', amount: 13_500, tip: 1_350 }, { name: 'Yemek kartı', amount: 13_500, tip: 0 }, { name: 'Havale', amount: 100 }])).toEqual(['ÖDEMELER', 'Kredi kartı 135,00', 'Bahşiş 13,50', 'Yemek kartı 135,00', 'Havale 1,00']);
  });
});
