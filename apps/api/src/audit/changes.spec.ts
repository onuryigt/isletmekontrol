import { auditMetaFor } from '../stock/cost-access';
import { auditChanges, CHANGE_ROWS_MAX, changed, changeRows, omittedRows, rowsOf } from './changes';

const short = (meta: unknown) => auditChanges(meta).map((c) => [c.item, c.field, c.from, c.to]);

describe('işlem kaydında eski ve yeni değer', () => {
  it('yalnız değişen alan yazılır; gönderilmeyen alan değişmemiştir', () => {
    expect(changed({ a: 1, b: 2, c: [1] }, { a: 1, b: 3, c: [1], d: undefined })).toEqual({ changes: { b: { before: 2, after: 3 } } });
    expect(changed({ a: 1 }, { a: 1 })).toEqual({});
    expect(changed(null, { a: 1 })).toEqual({ changes: { a: { before: null, after: 1 } } });
  });

  it('çok satırlı kayıt sınırlanır ve toplam sayı durur', () => {
    const rows = Array.from({ length: CHANGE_ROWS_MAX + 5 }, (_, i) => rowsOf({ item: `Ü${i}` }, { price: i }, { price: i + 1 })).flat();
    const meta = changeRows(rows);
    expect(meta).toMatchObject({ changeRowsTotal: CHANGE_ROWS_MAX + 5 });
    expect(auditChanges(meta)).toHaveLength(CHANGE_ROWS_MAX);
    expect(changeRows([])).toEqual({});
    expect([omittedRows(meta), omittedRows({}), omittedRows(null)]).toEqual([5, 0, 0]);
  });

  it('eski kayıtların bütün biçimleri okunur', () => {
    expect(short({ name: 'Çay', oldPrice: 100, newPrice: 200, changes: { favorite: { before: false, after: true } } })).toEqual([[null, 'favorite', false, true], [null, 'price', 100, 200]]);
    expect(short({ changed: { name: ['A', 'B'], recipeLines: ['x', 'y'], notes: true } })).toEqual([[null, 'name', 'A', 'B']]);
    expect(short({ changes: [{ option: 'Büyük', before: 0, after: 500 }] })).toEqual([['Büyük', 'price', 0, 500]]);
    expect(short({ before: { name: 'A', status: 'DRAFT', x: 1 }, after: { name: 'B', x: 1 } })).toEqual([[null, 'name', 'A', 'B']]);
    expect(short({ roleFrom: 'Personel', roleTo: 'Müdür', statusFrom: 'ACTIVE', statusTo: 'DISABLED' })).toEqual([[null, 'role', 'Personel', 'Müdür'], [null, 'status', 'ACTIVE', 'DISABLED']]);
    for (const none of [null, 'x', [], {}, { from: 'POS', name: 'A' }, { before: 'a', after: 'b' }]) expect(auditChanges(none)).toEqual([]);
  });

  it('alan adı ve sabit kodlar istenen dilde gelir', () => {
    const meta = { ...changeRows(rowsOf({ item: 'BONUS_MANAGE' }, null, { permission: 'BUSINESS' })), statusFrom: 'ACTIVE', statusTo: 'DISABLED' };
    expect(auditChanges(meta)).toMatchObject([{ field: 'permission', label: 'İzin', item: 'Prim planlarını yönet, hakedişleri ödendi işaretle', from: null, to: 'BUSINESS', toText: 'İşletme' }, { label: 'Durum', fromText: 'Aktif', toText: 'Pasif' }]);
    expect(auditChanges(meta, 'en')[1]).toMatchObject({ label: 'Status', toText: 'Inactive' });
  });

  it('şube seviyesi, sadakat kuralı ve dış programdan gelen seçenek alan alan okunur', () => {
    const levels = { product: 'Un', changes: [{ branchId: 'b1', branch: 'Merkez', before: { critical: null, max: 5 }, after: { critical: 10, max: 5 } }] };
    expect(auditChanges(levels)).toEqual([expect.objectContaining({ field: 'critical', label: 'Kritik seviye', kind: 'number', branchId: 'b1', from: null, to: 10 })]);
    const options = { options: [{ name: 'Büyük', priceDelta: { before: 0, after: 500 }, name2: 'x' }, { name: 'Küçük', priceDelta: { before: null, after: 100 } }, 'Orta'] };
    expect(short(options)).toEqual([['Büyük', 'priceDelta', 0, 500], ['Küçük', 'priceDelta', null, 100]]);
    const rules = changed({ type: 'POINTS', earnRateBp: 500, discountFrequency: 'DAILY' }, { type: 'STAMP', earnRateBp: 700, discountFrequency: 'UNLIMITED' });
    expect(auditChanges(rules)).toMatchObject([
      { label: 'Tür', fromText: 'Para puan', toText: 'Damga kartı' },
      { label: 'Kazanım oranı', kind: 'rateBp', from: 500, to: 700 },
      { label: 'İndirim sıklığı', fromText: 'Günde bir', toText: 'Sınırsız' },
    ]);
    expect(auditChanges(rules, 'en').map((c) => c.label)).toEqual(['Type', 'Earning rate', 'Discount frequency']);
  });

  it('vardiya kuralı, izin ayarı, giriş kaydı ve bölüm alan adıyla, her dilde okunur', () => {
    const rules = { minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN', weeklyMode: 'WARN' };
    const meta = { before: rules, after: { minRestHours: 12, restMode: 'BLOCK', maxConsecutiveDays: 6, consecutiveMode: 'BLOCK', weeklyMode: 'BLOCK' } };
    expect(auditChanges(meta).map((c) => [c.label, c.kind, c.fromText ?? c.from, c.toText ?? c.to])).toEqual([
      ['Vardiyalar arası en az dinlenme (saat)', 'number', 11, 12],
      ['Dinlenme kısa kalırsa', 'code', 'Uyar', 'Engelle'],
      ['Üst üste en çok çalışma günü', 'number', null, 6],
      ['Üst üste gün sınırı aşılırsa', 'code', 'Uyar', 'Engelle'],
      ['Haftalık sınır aşılırsa', 'code', 'Uyar', 'Engelle'],
    ]);
    const record = { before: { clockInAt: 'a', clockOutAt: 'b', department: null }, after: { clockInAt: 'a', clockOutAt: 'c', department: 'Mutfak' } };
    expect(auditChanges(record).map((c) => [c.label, c.kind, c.to])).toEqual([['Çıkış saati', 'date', 'c'], ['Çalışma bölümü', 'text', 'Mutfak']]);
    const setting = changed({ rejectReasonRequired: false, sortOrder: 0, clockInAt: 'a' }, { rejectReasonRequired: true, sortOrder: 1, clockInAt: 'b' });
    for (const lang of ['en', 'de', 'fr', 'es', 'ru', 'ar'] as const) {
      const all = [meta, record, setting].flatMap((m) => auditChanges(m, lang).map((c, i) => [c.field, c.label, auditChanges(m)[i].label]));
      expect(all).toHaveLength(10);
      for (const [field, label, turkish] of all) expect([field, turkish]).not.toContain(label);
    }
  });

  it('izin türü ve nedeni izinleri görmeyene gitmez; ret nedeni ayarı ve kişi kalır', () => {
    const revoked = { person: 'Ali', type: 'SICK', startDate: '2027-01-04', note: 'Ameliyat' };
    const sees = { stock: true, invoice: true };
    expect(auditMetaFor('leave.revoked', revoked, { ...sees, leave: true })).toBe(revoked);
    for (const none of [sees, { ...sees, leave: false }]) expect(auditMetaFor('leave.revoked', revoked, none)).toEqual({ person: 'Ali', startDate: '2027-01-04' });
    const setting = changed({ rejectReasonRequired: false }, { rejectReasonRequired: true });
    expect(auditMetaFor('leave.settings_updated', setting, { ...sees, leave: false })).toEqual(setting);
  });

  it('maliyet yetkisi olmayana alış fiyatı ve stok maliyeti gitmez; satış faturası ve miktar kalır', () => {
    const none = { stock: false, invoice: false };
    const lines = changeRows([...rowsOf({ item: 'Süt' }, { quantity: 1, unitPrice: 100, lineTotal: 100 }, { quantity: 2, unitPrice: 150, lineTotal: 300 })]);
    const purchase = { kind: 'PURCHASE', before: { documentNo: 'A', grandTotal: 100 }, after: { documentNo: 'B', grandTotal: 300 }, ...lines };
    const seen = auditMetaFor('ledger.invoice_updated', purchase, none);
    expect(JSON.stringify(seen)).not.toMatch(/100|150|300/);
    expect(short(seen)).toEqual([['Süt', 'quantity', 1, 2], [null, 'documentNo', 'A', 'B']]);
    expect(auditMetaFor('ledger.invoice_updated', purchase, { stock: false, invoice: true })).toBe(purchase);
    const sale = { ...purchase, kind: 'SALES' };
    expect(auditMetaFor('ledger.invoice_updated', sale, none)).toBe(sale);
    expect(auditMetaFor('ledger.invoice_agreement_exceeded', { lines: [{ product: 'Süt', overPct: 5, overAmount: 9 }] }, none)).toEqual({ lines: [{ product: 'Süt', overPct: 5 }] });
    // Türü yazılmamış eski itiraz ve gelen belge kaydı alış sayılır.
    expect(auditMetaFor('ledger.invoice_dispute_opened', { documentNo: 'A', amount: 5, invoiceTotal: 9 }, none)).toEqual({ documentNo: 'A' });
    expect(auditMetaFor('ledger.invoice_dispute_resolved', { kind: 'PURCHASE', amount: 5, acceptedAmount: 3 }, none)).toEqual({ kind: 'PURCHASE' });
    expect(auditMetaFor('ledger.invoice_dispute_opened', { kind: 'SALES', amount: 5 }, none)).toEqual({ kind: 'SALES', amount: 5 });
    expect(auditMetaFor('einvoice.converted', { documentNo: 'A', payableAmount: 5, grandTotal: 5 }, none)).toEqual({ documentNo: 'A' });
    expect(auditMetaFor('invoice_read.item_confirmed', { lines: 3, grandTotal: 5 }, none)).toEqual({ lines: 3 });
    expect(auditMetaFor('stock.x', { name: 'Süt', unitCost: 5, before: { unitCost: 4, quantity: 1 } }, none)).toEqual({ name: 'Süt', before: { quantity: 1 } });
    expect(auditMetaFor('accounting.period_closed', { period: '2026-05', closingValue: 5, cogsValue: 6, wasteValue: 7 }, none)).toEqual({ period: '2026-05' });
    expect(auditMetaFor('stock.transfer_price_rule_saved', { target: 'B', ...changed({ markupBp: 1000 }, { markupBp: 1500 }) }, none)).toEqual({ target: 'B', changes: {} });
    expect(auditMetaFor('stock.x', { unitCost: 5 }, { stock: true, invoice: true })).toEqual({ unitCost: 5 });
  });
});
