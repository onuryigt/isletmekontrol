/**
 * Kurumsal yemek ekstresi (CSV/XLSX/PDF): başlıklar istek dilinde; Türkçe
 * dosya eskisiyle aynı, dosya adı dile göre değişmez.
 */
import type { Access } from '../../access/access';
import type { PrismaService } from '../../db/prisma.service';
import { t, TRANSLATED_LANGUAGES } from '../../i18n/dictionary';
import { CorporateService } from './corporate.service';

const data = {
  company: { title: 'Örnek A.Ş.', taxId: '1234567890', monthlyLimit: 500000 },
  business: 'Merkez',
  tz: 'Europe/Istanbul',
  month: '2026-12',
  bounds: { from: '2026-12-01', to: '2026-12-31' },
  lines: [
    { date: '2026-12-02', ticketNumber: 12, branch: 'Kadıköy', employee: 'Ayşe', code: 'A1', amount: 15000, effective: 15000, status: '' },
    { date: '2026-12-03', ticketNumber: 13, branch: 'Kadıköy', employee: 'Ayşe', code: 'A1', amount: 10000, effective: 0, status: 'Geri alındı' },
  ],
  perEmployee: [{ name: 'Ayşe', code: 'A1', meals: 1, used: 15000, limit: 100000, fill: 15 }],
  total: 15000,
  fill: 3,
};

function service() {
  const db = { run: (_a: unknown, fn: (tx: unknown) => unknown) => fn({}) } as unknown as PrismaService;
  const svc = new CorporateService(db);
  jest.spyOn(svc as unknown as { statementData: () => Promise<unknown> }, 'statementData').mockResolvedValue(data as never);
  return svc;
}
const access = { has: () => true, blockedByModule: () => false } as unknown as Access;

const OLD_HEADER = 'Tarih;Adisyon;Şube;Çalışan;Kod;Yazılan (TL);Etkin (TL);Not';

describe('kurumsal ekstre dışa aktarımı', () => {
  it('Türkçe CSV eskisiyle bayt bayt aynı', async () => {
    const file = await service().statement(access, 'c1', { month: '2026-12', format: 'csv' } as never);
    const same = await service().statement(access, 'c1', { month: '2026-12', format: 'csv' } as never, 'tr');
    expect(file.body).toEqual(same.body);
    expect(String(file.body)).toBe(
      '\uFEFF' + [OLD_HEADER, '2026-12-02;12;Kadıköy;Ayşe;A1;150;150;', '2026-12-03;13;Kadıköy;Ayşe;A1;100;0;Geri alındı', ';;;Toplam;;;150;'].join('\r\n') + '\r\n',
    );
    expect(file.filename).toBe('kurumsal-ekstre-ornek-a-s-2026-12.csv');
  });

  it.each(TRANSLATED_LANGUAGES)('%s: CSV başlıkları ve durum çevrilir, dosya adı aynı', async (lang) => {
    const file = await service().statement(access, 'c1', { month: '2026-12', format: 'csv' } as never, lang);
    const body = String(file.body);
    const header = body.slice(1).split('\r\n')[0];
    expect(header).not.toBe(OLD_HEADER);
    expect(header.split(';')[5]).toBe(t(lang, 'Yazılan (TL)'));
    expect(body).not.toContain('Geri alındı');
    expect(body).toContain(t(lang, 'Geri alındı'));
    expect(body).toContain('Kadıköy');
    expect(file.filename).toBe('kurumsal-ekstre-ornek-a-s-2026-12.csv');
  });

  it.each(['tr', ...TRANSLATED_LANGUAGES] as const)('%s: XLSX ve PDF üretilir', async (lang) => {
    const xlsx = await service().statement(access, 'c1', { month: '2026-12', format: 'xlsx' } as never, lang);
    const pdf = await service().statement(access, 'c1', { month: '2026-12', format: 'pdf' } as never, lang);
    expect(xlsx.filename.endsWith('.xlsx')).toBe(true);
    expect(pdf.filename.endsWith('.pdf')).toBe(true);
    expect((pdf.body as Buffer).length).toBeGreaterThan(1000);
  });
});
