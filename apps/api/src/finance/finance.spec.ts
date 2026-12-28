import { t, TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { withCarried } from './carried-collections';
import { closingSummaryMail } from './finance-mail';
import {
  allocatePayments,
  bucketKeys,
  bucketOf,
  closingFigures,
  closingWarnings,
  DEFAULT_PAYMENT_LINES,
  DENOMINATIONS,
  denominationTotal,
  diffText,
  dueDates,
  fixedCostsByDay,
  LineDef,
  normalizeDenominations,
  normalizeLabels,
  profitOf,
  ratioPct,
  resolveRevenue,
  revenueSourceChanges,
  scheduleError,
  scheduleText,
  systemByLine,
  tl,
} from './finance';

const LINES: LineDef[] = [
  { id: 'cash', kind: 'CASH', labelMatch: [], sortOrder: 0 },
  { id: 'card', kind: 'CARD', labelMatch: [], sortOrder: 1 },
  { id: 'meal', kind: 'MEAL_CARD', labelMatch: [], sortOrder: 2 },
  { id: 'multinet', kind: 'MEAL_CARD', labelMatch: ['Multinet'], sortOrder: 3 },
  { id: 'transfer', kind: 'TRANSFER', labelMatch: [], sortOrder: 4 },
];

describe('sabit maliyet günleri', () => {
  const base = { monthDays: [], yearDates: [], startDate: '2027-01-01', endDate: null };

  it('günlük: aralıktaki her gün, başlangıç ve bitişe uyar', () => {
    expect(dueDates({ ...base, schedule: 'DAILY' }, '2027-01-30', '2027-02-02')).toEqual(['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02']);
    expect(dueDates({ ...base, schedule: 'DAILY', startDate: '2027-02-01' }, '2027-01-30', '2027-02-02')).toEqual(['2027-02-01', '2027-02-02']);
    expect(dueDates({ ...base, schedule: 'DAILY', endDate: '2027-01-31' }, '2027-01-30', '2027-02-02')).toEqual(['2027-01-30', '2027-01-31']);
  });

  it('aylık: seçilen günler; ay kısaysa ayın son günü, çakışan günler tek ödeme', () => {
    expect(dueDates({ ...base, schedule: 'MONTHLY', monthDays: [1, 15] }, '2027-01-10', '2027-03-01')).toEqual(['2027-01-15', '2027-02-01', '2027-02-15', '2027-03-01']);
    expect(dueDates({ ...base, schedule: 'MONTHLY', monthDays: [30, 31] }, '2027-02-01', '2027-04-30')).toEqual(['2027-02-28', '2027-03-30', '2027-03-31', '2027-04-30']);
  });

  it('yıllık: ay ve gün; 29 Şubat artık olmayan yılda 28 Şubat', () => {
    expect(dueDates({ ...base, schedule: 'YEARLY', yearDates: [{ month: 3, day: 15 }] }, '2027-01-01', '2028-12-31')).toEqual(['2027-03-15', '2028-03-15']);
    expect(dueDates({ ...base, schedule: 'YEARLY', yearDates: [{ month: 2, day: 29 }] }, '2027-01-01', '2028-12-31')).toEqual(['2027-02-28', '2028-02-29']);
  });

  it('düzen belirtilmemişse ödeme üretmez', () => {
    expect(dueDates({ ...base, schedule: 'NONE' }, '2027-01-01', '2027-12-31')).toEqual([]);
  });

  it('düzen doğrulaması ve okunur metin', () => {
    expect(scheduleError({ schedule: 'MONTHLY', monthDays: [], yearDates: [] })).toMatch(/en az bir gün/);
    expect(scheduleError({ schedule: 'MONTHLY', monthDays: [5, 5], yearDates: [] })).toMatch(/iki kez/);
    expect(scheduleError({ schedule: 'YEARLY', monthDays: [], yearDates: [{ month: 4, day: 31 }] })).toMatch(/Nisan/);
    expect(scheduleError({ schedule: 'YEARLY', monthDays: [], yearDates: [{ month: 2, day: 29 }] })).toBeNull();
    expect(scheduleError({ schedule: 'DAILY', monthDays: [], yearDates: [] })).toBeNull();
    expect(scheduleText({ schedule: 'MONTHLY', monthDays: [15, 1], yearDates: [] })).toBe('Aylık: ayın 1, 15. günü');
    expect(scheduleText({ schedule: 'YEARLY', monthDays: [], yearDates: [{ month: 3, day: 15 }] })).toBe('Yıllık: 15 Mart');
  });
});

describe('ödemeleri kalemlere dağıtma', () => {
  it('önce ödeme adı, sonra tür; toplam korunur', () => {
    const { byLine, unallocated } = allocatePayments(LINES, [
      { method: 'CASH', label: null, amount: 10_000 },
      { method: 'CARD', label: 'Visa', amount: 20_000 },
      { method: 'MEAL_CARD', label: 'multinet ', amount: 3_000 },
      { method: 'MEAL_CARD', label: 'Sodexo', amount: 2_000 },
      { method: 'ONLINE', label: 'Yemeksepeti', amount: 5_000 },
      { method: 'UNKNOWN', label: null, amount: 700 },
    ]);
    expect(byLine.get('cash')).toBe(10_000);
    expect(byLine.get('card')).toBe(20_000);
    expect(byLine.get('multinet')).toBe(3_000);
    expect(byLine.get('meal')).toBe(2_000);
    expect(byLine.get('transfer')).toBe(0);
    // Çevrimiçi ödeme kalemi yok, ödeme bilgisi gelmemiş fiş de var: ikisi de kaleme bağlanamaz.
    expect(unallocated).toBe(5_700);
    expect([...byLine.values()].reduce((a, b) => a + b, 0) + unallocated).toBe(40_700);
  });

  it('etiketler kırpılır, büyük/küçük harf gözetilmez', () => {
    expect(normalizeLabels([' Multinet ', 'multinet', '', 'Sodexo  Pass'])).toEqual(['Multinet', 'Sodexo Pass']);
  });

  it('hazır kalemlerde tek nakit kalemi var', () => {
    expect(DEFAULT_PAYMENT_LINES.filter((l) => l.kind === 'CASH')).toHaveLength(1);
  });
});

describe('ciro kaynağı: kasa ve elle giriş asla toplanmaz', () => {
  const till = { net: 50_000, received: 50_000, receipts: 12, payments: [{ method: 'CASH', label: null, amount: 50_000 }] };
  const manual = { total: 70_000, lines: [{ lineId: 'cash', amount: 70_000 }] };

  it('kasa verisi varsa kasa; elle giriş sayılmaz ve bildirilir', () => {
    expect(resolveRevenue(till, manual)).toEqual({ source: 'TILL', net: 50_000, receipts: 12, manualIgnored: true });
    expect(systemByLine(LINES, till, manual)!.total).toBe(50_000);
  });

  it('kasa verisi yoksa elle giriş; ikisi de yoksa veri yok', () => {
    expect(resolveRevenue(null, manual)).toEqual({ source: 'MANUAL', net: 70_000, receipts: null, manualIgnored: false });
    expect(resolveRevenue({ net: 0, received: 0, receipts: 0, payments: [] }, manual).source).toBe('MANUAL');
    expect(resolveRevenue(null, null)).toEqual({ source: 'NONE', net: null, receipts: null, manualIgnored: false });
    expect(systemByLine(LINES, null, null)).toBeNull();
  });

  it('ödemeler fiş toplamını tutmuyorsa fark kaleme bağlanamayan sayılır', () => {
    const s = systemByLine(LINES, { net: 50_000, received: 50_000, receipts: 3, payments: [{ method: 'CASH', label: null, amount: 48_000 }] }, null)!;
    expect(s.byLine.get('cash')).toBe(48_000);
    expect(s.unallocated).toBe(2_000);
  });
});

describe('kasa kapanışı hesabı', () => {
  const input = {
    openingFloat: 100_000,
    countedCash: 340_000,
    carryOver: 100_000,
    cashExpenses: 25_000,
    lines: [
      { lineId: 'cash', kind: 'CASH' as const, declared: 0 },
      { lineId: 'card', kind: 'CARD' as const, declared: 500_000 },
    ],
  };
  const system = (cash: number, card: number, unallocated = 0) => ({ total: cash + card + unallocated, byLine: new Map([['cash', cash], ['card', card]]), unallocated });

  it('nakit beyanı sayımdan türetilir: sayılan - açılış + kasadan ödenen gider', () => {
    const f = closingFigures(input, null, 100);
    expect(f.cashDeclared).toBe(265_000);
    expect(f.declaredTotal).toBe(765_000);
    expect(f.handedOver).toBe(240_000);
    expect(f.verdict).toBe('NO_SYSTEM');
    expect(f.totalDiff).toBeNull();
  });

  it('tutuyor: toplam ve kalemler kabul edilen fark içinde', () => {
    const f = closingFigures(input, system(265_050, 500_000), 100);
    expect(f.verdict).toBe('OK');
    expect(f.totalDiff).toBe(-50);
  });

  it('açık ve fazla: beyan - sistem', () => {
    expect(closingFigures(input, system(275_000, 500_000), 100)).toMatchObject({ verdict: 'DIFF', totalDiff: -10_000 });
    expect(closingFigures(input, system(260_000, 500_000), 100)).toMatchObject({ verdict: 'DIFF', totalDiff: 5_000 });
  });

  it('günler arası adisyon tahsilatı farktan ayrılır, gerçek eksik kalır', () => {
    // Kalemler günün parası, toplam fişlerdir: 100 TL açık kalan adisyondan alındı.
    const day = { ...system(265_000, 500_000), total: 755_000, carried: { total: 10_000 } };
    expect(closingFigures(input, day, 100)).toMatchObject({ totalDiff: 0, verdict: 'OK', systemTotal: 755_000 });
    expect(closingFigures({ ...input, countedCash: 339_000 }, day, 100)).toMatchObject({ totalDiff: -1_000, verdict: 'DIFF' });
    expect(closingFigures(input, { ...day, carried: null }, 100)).toMatchObject({ totalDiff: 10_000, verdict: 'DIFF' });
  });

  it('günler arası tahsilat satışın kalemlerine eklenir; elle ciro ve eski kapanış değişmez', () => {
    const till = systemByLine(LINES, { net: 30_000, received: 30_000, receipts: 1, payments: [{ method: 'CASH', label: 'Nakit', amount: 30_000 }] }, null)!;
    const carried = { total: -10_000, open: 0, earlier: 10_000, tickets: [], payments: [{ method: 'CASH', label: 'Nakit', amount: -10_000 }] };
    const s = withCarried(till, carried, LINES)!;
    expect(s).toMatchObject({ total: 30_000, unallocated: 0, carried });
    expect(s.byLine.get('cash')).toBe(20_000);
    expect(till.byLine.get('cash')).toBe(30_000);
    expect(withCarried(till, null, LINES)).toBe(till);
    const manual = systemByLine(LINES, null, { total: 70_000, lines: [{ lineId: 'cash', amount: 70_000 }] })!;
    expect(withCarried(manual, carried, LINES)).toBe(manual);
    expect(withCarried(null, carried, LINES)).toBeNull();
  });

  it('gün sonu özeti günler arası tahsilatı her dilde adıyla yazar; yoksa satır eklemez', () => {
    const base = { name: 'Ece', branchName: 'Merkez', businessName: 'Kafe', dateLabel: '1 Ocak', submittedByName: 'Ali', declaredTotal: 10_000, undeclared: 0, lines: [], cashExpenses: 0,
      countedCash: 10_000, carryOver: 0, handedOver: 10_000, systemTotal: 0, totalDiff: 0, systemSourceLabel: 'Kasa', note: null, link: '/panel' };
    expect(closingSummaryMail({ ...base, carried: 10_000 }).text).toContain('Günler arası adisyon tahsilatı: ');
    expect(closingSummaryMail({ ...base, carried: 0 }).text).not.toContain('Günler arası');
    for (const lang of TRANSLATED_LANGUAGES) {
      const label = t(lang, 'Günler arası adisyon tahsilatı');
      expect(label).not.toContain('Günler arası');
      expect(closingSummaryMail({ ...base, carried: 10_000 }, lang).text).toContain(label);
      expect(t(lang, '{date} günü kapanışını {name} gönderdi. Beyan {declared}, sistem {system}, günler arası adisyon tahsilatı {carried}: {diff}.', { carried: '1' })).not.toContain('günler arası');
    }
  });

  it('gün sonu özeti beyanın sayılmayan kısmını her dilde adıyla yazar; yoksa satır eklemez', () => {
    const base = { name: 'Ece', branchName: 'Merkez', businessName: 'Kafe', dateLabel: '1 Ocak', submittedByName: 'Ali', declaredTotal: 10_000, lines: [], cashExpenses: 0, carried: 0,
      countedCash: 10_000, carryOver: 0, handedOver: 10_000, systemTotal: 0, totalDiff: 0, systemSourceLabel: 'Kasa', note: null, link: '/panel' };
    expect(closingSummaryMail({ ...base, undeclared: 8_000 }).text).toContain('Beyanın sayılmayan kısmı: ' + tl(8_000));
    expect(closingSummaryMail({ ...base, undeclared: -2_000 }).text).toContain('Beyanın sayılmayan kısmı: ' + tl(-2_000));
    expect(closingSummaryMail({ ...base, undeclared: 0 }).text).not.toContain('sayılmayan');
    for (const lang of TRANSLATED_LANGUAGES) {
      const label = t(lang, 'Beyanın sayılmayan kısmı');
      expect(label).not.toContain('Beyan');
      expect(closingSummaryMail({ ...base, undeclared: 8_000 }, lang).text).toContain(label + ': ');
    }
  });

  it('kalemler arasında kayma: toplam tutuyor, kalemler tutmuyor', () => {
    const f = closingFigures(input, system(285_000, 480_000), 100);
    expect(f.totalDiff).toBe(0);
    expect(f.verdict).toBe('SHIFTED');
    expect(f.lines.find((l) => l.lineId === 'cash')!.diff).toBe(-20_000);
    expect(f.lines.find((l) => l.lineId === 'card')!.diff).toBe(20_000);
  });

  it('banknot sayımı: yalnızca geçerli değerler, toplam kuruş', () => {
    // Dolaşımdaki en büyük banknot 200 TL (Merkez Bankası).
    expect(DENOMINATIONS[0]).toBe(20000);
    expect(normalizeDenominations([{ value: 50000, count: 1 }])).toBeNull();
    expect(denominationTotal(normalizeDenominations([{ value: 20000, count: 2 }, { value: 10000, count: 1 }])!)).toBe(50_000);
    const list = normalizeDenominations([{ value: 20000, count: 3 }, { value: 50, count: 4 }, { value: 100, count: 0 }])!;
    expect(list).toEqual([{ value: 20000, count: 3 }, { value: 50, count: 4 }]);
    expect(denominationTotal(list)).toBe(60_200);
    expect(normalizeDenominations([{ value: 300, count: 1 }])).toBeNull();
    expect(normalizeDenominations([{ value: 100, count: 1 }, { value: 100, count: 2 }])).toBeNull();
    expect(normalizeDenominations(undefined)).toEqual([]);
  });
});

describe('bayat veri ve açık gün denetimi', () => {
  const end = new Date('2027-01-11T21:00:00Z');
  const base = { dayEnd: end, salesModuleOn: true, hasAnySource: true, hasTillSales: true, manualIgnored: false, staleAfterHours: 12 };

  it('gün bitmediyse uyarır ve onayı durdurur', () => {
    const w = closingWarnings({ ...base, now: new Date('2027-01-11T18:00:00Z'), liveSources: [{ name: 'Kasa', lastDataAt: new Date('2027-01-11T17:55:00Z') }] });
    expect(w.map((x) => x.code)).toEqual(['DAY_OPEN']);
    expect(w[0].blocksApproval).toBe(true);
  });

  it('bağlı kasadan veri gün sonuna yakın gelmediyse bayat sayılır', () => {
    const now = new Date('2027-01-12T08:00:00Z');
    expect(closingWarnings({ ...base, now, liveSources: [{ name: 'Kasa 1', lastDataAt: new Date('2027-01-11T06:00:00Z') }] }).map((x) => x.code)).toEqual(['STALE_DATA']);
    expect(closingWarnings({ ...base, now, liveSources: [{ name: 'Kasa 1', lastDataAt: null }] })[0].message).toContain('Kasa 1');
    expect(closingWarnings({ ...base, now, liveSources: [{ name: 'Kasa 1', lastDataAt: new Date('2027-01-11T20:30:00Z') }] })).toEqual([]);
  });

  it('yalnızca dosyayla çalışan şubede o gün satış yoksa haber verir; satış modülü kapalıysa kasa uyarısı olmaz', () => {
    const now = new Date('2027-01-12T08:00:00Z');
    expect(closingWarnings({ ...base, now, liveSources: [], hasTillSales: false }).map((x) => x.code)).toEqual(['NO_TILL_DATA']);
    expect(closingWarnings({ ...base, now, salesModuleOn: false, liveSources: [], hasTillSales: false })).toEqual([]);
  });

  it('kasa verisi olan günde elle ciro varsa sayılmadığını söyler', () => {
    const w = closingWarnings({ ...base, now: new Date('2027-01-12T08:00:00Z'), liveSources: [], manualIgnored: true });
    expect(w.map((x) => x.code)).toEqual(['MANUAL_IGNORED']);
    expect(w[0].blocksApproval).toBe(false);
  });
});

describe('dönemler, sabit maliyet yayma ve tahmini kâr', () => {
  it('dönem anahtarları: gün, hafta (pazartesi), ay, yıl', () => {
    expect(bucketOf('2027-01-13', 'day')).toBe('2027-01-13');
    expect(bucketOf('2027-01-13', 'week')).toBe('2027-01-11');
    expect(bucketOf('2027-01-17', 'week')).toBe('2027-01-11');
    expect(bucketOf('2027-01-13', 'month')).toBe('2027-01');
    expect(bucketOf('2027-01-13', 'year')).toBe('2027');
    expect(bucketKeys('2026-12-30', '2027-01-02', 'month')).toEqual(['2026-12', '2027-01']);
    expect(bucketKeys('2026-12-30', '2027-01-02', 'day')).toHaveLength(4);
  });

  it('yayma kapalı: ödeme kendi gününde; açık: ayın günlerine eşit, artık son güne', () => {
    const items = [{ day: '2027-02-01', amount: 100_000, schedule: 'MONTHLY' as const }, { day: '2027-02-10', amount: 500, schedule: 'DAILY' as const }];
    const off = fixedCostsByDay(items, false);
    expect(off.get('2027-02-01')).toBe(100_000);
    expect(off.get('2027-02-10')).toBe(500);
    const on = fixedCostsByDay(items, true);
    expect(on.get('2027-02-01')).toBe(3_571);
    expect(on.get('2027-02-10')).toBe(3_571 + 500);
    expect(on.get('2027-02-28')).toBe(100_000 - 3_571 * 27);
    expect([...on.values()].reduce((a, b) => a + b, 0)).toBe(100_500);
  });

  it('tahmini kâr: ciro - gider - sabit maliyet - personel - diğer ödeme + diğer tahsilat', () => {
    expect(profitOf({ revenue: 1_000_000, expenses: 200_000, fixedCosts: 100_000, staffCost: 300_000, otherPayments: 50_000, otherCollections: 20_000 })).toEqual({ profit: 370_000, margin: 37 });
    // Personel maliyeti görülemiyorsa hesaba katılmaz; ciro yoksa oran da yok.
    expect(profitOf({ revenue: 0, expenses: 10_000, fixedCosts: 0, staffCost: null, otherPayments: 0, otherCollections: 0 })).toEqual({ profit: -10_000, margin: null });
  });

  it('oran ve metinler', () => {
    expect(ratioPct(250, 1000)).toBe(25);
    expect(ratioPct(250, 0)).toBeNull();
    expect(ratioPct(250, null)).toBeNull();
    expect(tl(123_456)).toBe('1.234,56 TL');
    expect(diffText(-34_000)).toBe('340,00 TL açık');
    expect(diffText(12_000)).toBe('120,00 TL fazla');
    expect(diffText(0)).toBe('fark yok');
  });
});

describe('revenueSourceChanges (k4-muhasebe 41)', () => {
  it('kaynak bazında önceki döneme göre tutar ve yüzde değişimi; önceki sıfırsa yüzde yok', () => {
    const c = revenueSourceChanges({ till: 150_000, manual: 0, collection: 20_000 }, { till: 100_000, manual: 40_000, collection: 0 });
    expect(c.till).toEqual({ current: 150_000, previous: 100_000, diff: 50_000, pct: 50 });
    expect(c.manual).toEqual({ current: 0, previous: 40_000, diff: -40_000, pct: -100 });
    expect(c.collection).toEqual({ current: 20_000, previous: 0, diff: 20_000, pct: null });
    expect(c.total).toEqual({ current: 170_000, previous: 140_000, diff: 30_000, pct: 21.4 });
  });
});
