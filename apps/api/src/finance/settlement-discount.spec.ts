import { buildInvoicePdf, invoicePdfFilename } from './invoice-pdf';
import { balanceEffect, buildStatement, closingTotal, discountFromRate, rateFromDiscount, settlementDiscountError } from './ledger';

describe('cari2: tahsilatta iskonto (saf hesap)', () => {
  it('ödeme ve tahsilat, tutar + iskonto kadar bakiye kapatır; faturada iskonto alanı yok sayılır', () => {
    expect(closingTotal({ kind: 'COLLECTION', grandTotal: 95_000, settlementDiscount: 5_000 })).toBe(100_000);
    expect(closingTotal({ kind: 'PAYMENT', grandTotal: 48_000, settlementDiscount: 2_000 })).toBe(50_000);
    expect(closingTotal({ kind: 'SALES', grandTotal: 10_000, settlementDiscount: 999 })).toBe(10_000);
    expect(closingTotal({ kind: 'COLLECTION', grandTotal: 1_000, settlementDiscount: null })).toBe(1_000);
    expect(balanceEffect({ kind: 'COLLECTION', isReturn: false, grandTotal: 95_000, settlementDiscount: 5_000 })).toBe(-100_000);
    expect(balanceEffect({ kind: 'PURCHASE', isReturn: false, grandTotal: 50_000, settlementDiscount: 7 })).toBe(50_000);
  });

  it('oran ↔ tutar dönüşümü kuruşa yuvarlanır ve tabanı aşmaz', () => {
    expect(discountFromRate(100_000, 5)).toBe(5_000);
    expect(discountFromRate(33_333, 2.5)).toBe(833);
    expect(discountFromRate(10_000, 150)).toBe(10_000);
    expect(discountFromRate(0, 5)).toBe(0);
    expect(rateFromDiscount(100_000, 5_000)).toBe(5);
    expect(rateFromDiscount(30_000, 1_000)).toBe(3.33);
    expect(rateFromDiscount(0, 10)).toBeNull();
  });

  it('doğrulama: eksi iskonto ve seçilen açık tutarı aşan toplam reddedilir', () => {
    expect(settlementDiscountError({ amount: 95_000, discount: 5_000, selectedOpen: 100_000 })).toBeNull();
    expect(settlementDiscountError({ amount: 95_000, discount: 0, selectedOpen: 10 })).toBeNull();
    expect(settlementDiscountError({ amount: 95_000, discount: -1, selectedOpen: null })).toMatch(/eksi/);
    expect(settlementDiscountError({ amount: 95_000, discount: 10_000, selectedOpen: 100_000 })).toMatch(/açık tutarını aşamaz/);
    expect(settlementDiscountError({ amount: 95_000, discount: 10_000, selectedOpen: null })).toBeNull();
  });

  it('ekstre: iskontolu tahsilat alacak sütununa tamamıyla girer', () => {
    const at = new Date('2027-01-01T10:00:00Z');
    const st = buildStatement(
      [
        { id: 'f', date: '2027-01-01', createdAt: at, kind: 'SALES', isReturn: false, status: 'APPROVED', grandTotal: 100_000 },
        { id: 't', date: '2027-01-02', createdAt: at, kind: 'COLLECTION', isReturn: false, status: 'APPROVED', grandTotal: 95_000, settlementDiscount: 5_000 },
      ],
      'RECEIVABLE',
      0,
    );
    expect(st.rows.map((r) => [r.debit, r.credit, r.balance])).toEqual([
      [100_000, 0, 100_000],
      [0, 100_000, 0],
    ]);
    expect(st.closing).toBe(0);
  });
});

describe('cari2: belge PDF şablonu', () => {
  const base = {
    isReturn: false,
    status: 'DRAFT' as const,
    documentNo: 'İRS-2027/1',
    documentDate: '2027-01-05',
    dueDate: null,
    description: 'Sabah sevkiyatı',
    branchName: 'Merkez',
    sender: { name: 'Kafe · Merkez', taxId: '1234567890', address: 'Bir sokak' },
    receiver: { name: 'Müşteri A.Ş.' },
    lines: [{ productName: 'Un', quantity: 12.5, unit: 'kg', unitPrice: 4_000, vatRate: 1, discount: 0, base: 50_000, vat: 500, total: 50_500 }],
    subtotal: 50_000,
    discount: 0,
    vatTotal: 500,
    withheldVat: 0,
    shipping: 0,
    rounding: 0,
    grandTotal: 50_500,
    settlementDiscount: 0,
    paymentMethodLabel: null,
    generatedAt: new Date('2027-01-05T10:00:00Z'),
    timeZone: 'Europe/Istanbul',
  };

  it('irsaliye, fatura ve tahsilat için geçerli PDF üretir', async () => {
    for (const kind of ['DISPATCH', 'SALES', 'COLLECTION'] as const) {
      const pdf = await buildInvoicePdf({ ...base, kind, ...(kind === 'COLLECTION' ? { lines: [], settlementDiscount: 2_000, paymentMethodLabel: 'Havale / EFT' } : {}) });
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(1000);
    }
  });

  it('dosya adı ASCII ve türe göre', () => {
    expect(invoicePdfFilename({ kind: 'DISPATCH', documentNo: 'İRS-2027/1' })).toBe('irsaliye-irs-2027-1.pdf');
    expect(invoicePdfFilename({ kind: 'SALES', documentNo: 'A1' })).toBe('fatura-a1.pdf');
  });
});
