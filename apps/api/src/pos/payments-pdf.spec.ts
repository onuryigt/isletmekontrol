import { PrintablePdf } from '../pdf/pdf';
import type { ReportOut } from './payment-reports.service';
import { paymentsPdf } from './payments-pdf';

const labels = { status: { SUCCESS: 'Başarılı', VOIDED: 'Silindi' }, source: { TERMINAL: 'POS cihazı' }, match: {}, kind: { CARD: 'Kart' } };
const row = (n: number, x: object = {}) => ({ createdAt: new Date('2027-03-05T09:00:00Z'), branchName: 'Merkez', ticketNumber: n, methodName: 'Kredi kartı', amount: 12_000, tip: 0, status: 'SUCCESS', statusLabel: 'Başarılı', bankName: 'Garanti', cardLast4: '1234', authCode: `A${n}`, sourceLabel: 'POS cihazı', takenByName: 'Ali', ...x });
const out = (x: Partial<ReportOut> = {}): ReportOut => ({ report: 'payments', range: { fromDay: '2027-03-01', toDay: '2027-03-31' }, count: 2, rows: [row(1), row(2)], totals: { SUCCESS: { count: 2, amount: 24_000, tip: 500 }, VOIDED: { count: 1, amount: 700, tip: 0 } }, options: { methods: [{ id: 'm1', name: 'Kredi kartı' }] }, ...x });

async function texts(o: ReportOut, q: object, lang?: 'en') {
  const spy = jest.spyOn(PrintablePdf.prototype, 'text');
  try {
    const buf = await paymentsPdf(o, q, { scopeLabel: 'Merkez', timeZone: 'Europe/Istanbul', now: new Date('2027-04-01T00:00:00Z'), labels, lang });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    return spy.mock.calls.map((c) => String(c[0]));
  } finally {
    spy.mockRestore();
  }
}

describe('ödemeler PDF', () => {
  it('süzgeçleri, ekrandaki durum toplamlarını ve onay kodunu yazar', async () => {
    const all = await texts(out(), { bank: 'Garanti', methodId: 'm1', status: 'SUCCESS', deleted: 'exclude' });
    const meta = all.find((x) => x.includes('Kapsam'))!;
    for (const part of ['Merkez', 'Banka: Garanti', 'Ödeme yöntemi: Kredi kartı', 'Durum: Başarılı', 'Silinen ödemeler: Hariç']) expect(meta).toContain(part);
    expect(all).toEqual(expect.arrayContaining(['₺240,00', '₺5,00', '₺7,00', 'A1', 'A2', 'Garanti']));
    expect(all.some((x) => x.includes('en yeni'))).toBe(false);
  });

  it('kesilen listede toplam bütün ödemelerindir ve bu yazılır; istek dilinde çıkar', async () => {
    expect((await texts(out({ count: 6_000 }), {})).some((x) => x.includes('en yeni 2 ödeme') && x.includes('6000'))).toBe(true);
    expect(await texts(out({ rows: [], count: 0, totals: {} }), {})).toEqual(expect.arrayContaining(['Bu süzgeçlerle ödeme yok.']));
    expect(await texts(out(), {}, 'en')).toEqual(expect.arrayContaining(['Successful', 'Deleted']));
  });
});
