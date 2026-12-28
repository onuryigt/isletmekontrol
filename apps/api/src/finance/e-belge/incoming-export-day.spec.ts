import { incomingExportColumns } from './einvoice.service';

describe('gelen e-fatura dökümünde gün', () => {
  it('00.30\'da gelen belge yeni güne, yanıt son günü de aynı takvime yazılır', () => {
    const createdAt = new Date('2026-12-27T21:30:00Z');
    const row = { r: { createdAt, issueDate: new Date('2026-12-27T00:00:00Z'), profile: 'TICARIFATURA', responseStatus: 'NONE' }, v: {} };
    const read = (header: string) => incomingExportColumns(createdAt).find((c) => c.header === header)!.value(row as never);
    expect(read('Gelen kutusuna giriş')).toBe('2026-12-28');
    expect(read('Yanıt son günü')).toBe('2027-01-05');
    // Fatura tarihi bir gündür, saat dilimine çevrilmez.
    expect(read('Fatura tarihi')).toBe('2026-12-27');
  });
});
