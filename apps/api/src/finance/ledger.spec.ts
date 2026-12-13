import {
  allocateProRata,
  balanceEffect,
  buildStatement,
  changePct,
  computeInvoice,
  dueState,
  isValidVkn,
  lineGross,
  normalizeTaxId,
  roundDiv,
  sideOf,
  StatementDoc,
  tagFits,
  taxIdError,
  vknCheckDigit,
} from './ledger';

describe('cari ve fatura: saf mantık', () => {
  describe('yuvarlama', () => {
    it('yarım kuruş yukarı yuvarlanır, eksi sayıda sıfırdan uzağa', () => {
      expect(roundDiv(5n, 10n)).toBe(1);
      expect(roundDiv(4n, 10n)).toBe(0);
      expect(roundDiv(-5n, 10n)).toBe(-1);
      expect(roundDiv(15n, 10n)).toBe(2);
    });

    it('miktar x birim fiyat kuruşa yuvarlanır; kayan nokta hatası birikmez', () => {
      // 0,1 x 0,2 TL gibi klasik kayan nokta tuzakları
      expect(lineGross(3, 3333)).toBe(9999);
      expect(lineGross(1.005, 1000)).toBe(1005);
      expect(lineGross(0.333, 1000)).toBe(333);
      expect(lineGross(2.5, 1999)).toBe(4998); // 4997,5 → 4998
      expect(lineGross(12.345, 125.5)).toBe(1549); // 1549,2975
      // kuruşun altındaki birim fiyat: gramı 1,25 kuruş, 750 g
      expect(lineGross(750, 1.25)).toBe(938); // 937,5 → 938
    });

    it('oranlı paylaştırma toplamı korur', () => {
      expect(allocateProRata(100, [1, 1, 1])).toEqual([34, 33, 33]);
      expect(allocateProRata(1, [5, 5])).toEqual([1, 0]);
      expect(allocateProRata(0, [5, 5])).toEqual([0, 0]);
      expect(allocateProRata(999, [10, 0, 30]).reduce((a, b) => a + b, 0)).toBe(999);
      expect(allocateProRata(50, [0, 0])).toEqual([0, 0]);
    });
  });

  describe('fatura hesabı', () => {
    it('KDV hariç satırlar: orana göre döküm ve genel toplam', () => {
      const c = computeInvoice([
        { quantity: 10, unitPrice: 2500, vatRate: 1 }, // 250,00 + 2,50
        { quantity: 2, unitPrice: 15000, vatRate: 20 }, // 300,00 + 60,00
        { quantity: 1.5, unitPrice: 9990, vatRate: 10 }, // 149,85 + 14,99 (14,985 → 14,99)
      ]);
      expect(c.lines.map((l) => l.net)).toEqual([25000, 30000, 14985]);
      expect(c.lines.map((l) => l.vat)).toEqual([250, 6000, 1499]);
      expect(c.subtotal).toBe(69985);
      expect(c.vatTotal).toBe(7749);
      expect(c.grandTotal).toBe(77734);
      expect(c.vatBreakdown).toEqual([
        { rate: 20, base: 30000, vat: 6000 },
        { rate: 10, base: 14985, vat: 1499 },
        { rate: 1, base: 25000, vat: 250 },
      ]);
    });

    it('fiyata KDV dahil satırda yazılan tutar korunur', () => {
      const c = computeInvoice([{ quantity: 1, unitPrice: 10000, vatRate: 20, vatIncluded: true }]);
      expect(c.lines[0]).toMatchObject({ gross: 10000, net: 8333, vat: 1667, total: 10000 });
      expect(c.grandTotal).toBe(10000);
      const c2 = computeInvoice([{ quantity: 3, unitPrice: 3333, vatRate: 10, vatIncluded: true }]);
      expect(c2.lines[0].total).toBe(9999);
      expect(c2.lines[0].net + c2.lines[0].vat).toBe(9999);
    });

    it('satır iskontosu, fatura iskontosu, ÖTV, kargo ve yuvarlama farkı', () => {
      const c = computeInvoice(
        [
          { quantity: 1, unitPrice: 10000, vatRate: 20, discount: 1000 }, // net 9000
          { quantity: 1, unitPrice: 3000, vatRate: 10, otv: 500 }, // net 3000
        ],
        { discount: 1200, shipping: 2000, shippingVatRate: 20, rounding: -3 },
      );
      // 1200 iskonto 9000:3000 oranında → 900 + 300
      expect(c.lines.map((l) => l.discountShare)).toEqual([900, 300]);
      expect(c.lines[0]).toMatchObject({ base: 8100, vat: 1620 });
      // ÖTV matraha girer: 3000 - 300 + 500 = 3200 → KDV 320
      expect(c.lines[1]).toMatchObject({ base: 3200, vat: 320 });
      expect(c.lineDiscountTotal).toBe(1000);
      expect(c.otvTotal).toBe(500);
      expect(c.shippingVat).toBe(400);
      expect(c.vatTotal).toBe(1620 + 320 + 400);
      expect(c.grandTotal).toBe(8100 + 3200 + 2000 + 2340 - 3);
      expect(c.vatBreakdown).toEqual([
        { rate: 20, base: 10100, vat: 2020 },
        { rate: 10, base: 3200, vat: 320 },
      ]);
    });

    it('iskonto ara toplamı aşamaz; satır iskontosu brütü aşamaz', () => {
      const c = computeInvoice([{ quantity: 1, unitPrice: 1000, vatRate: 20, discount: 5000 }], { discount: 9999 });
      expect(c.lines[0]).toMatchObject({ discount: 1000, net: 0, vat: 0 });
      expect(c.grandTotal).toBe(0);
    });

    it('kalemsiz belge sıfır toplam verir', () => {
      expect(computeInvoice([])).toMatchObject({ subtotal: 0, vatTotal: 0, grandTotal: 0, vatBreakdown: [] });
    });
  });

  describe('vergi numarası', () => {
    it('VKN denetim hanesi', () => {
      expect(isValidVkn('4810058590')).toBe(true);
      expect(isValidVkn('8790017566')).toBe(true);
      expect(isValidVkn('4810058591')).toBe(false);
      expect(isValidVkn('481005859')).toBe(false);
      const base = '123456789';
      expect(isValidVkn(base + vknCheckDigit(base))).toBe(true);
    });

    it('10 hane VKN, 11 hane TCKN; başka uzunluk reddedilir', () => {
      expect(normalizeTaxId(' 481 005-8590 ')).toBe('4810058590');
      expect(normalizeTaxId('  ')).toBeNull();
      expect(taxIdError(null)).toBeNull();
      expect(taxIdError('4810058590')).toBeNull();
      expect(taxIdError('10000000146')).toBeNull();
      expect(taxIdError('10000000145')).toMatch(/kimlik numarası geçersiz/);
      expect(taxIdError('4810058591')).toMatch(/denetim hanesi/);
      expect(taxIdError('12345')).toMatch(/10 haneli/);
    });
  });

  describe('bakiye', () => {
    it('tür tarafı ve etkisi', () => {
      expect(sideOf('PURCHASE')).toBe('PAYABLE');
      expect(sideOf('PAYMENT')).toBe('PAYABLE');
      expect(sideOf('SALES')).toBe('RECEIVABLE');
      expect(sideOf('COLLECTION')).toBe('RECEIVABLE');
      expect(sideOf('DISPATCH')).toBeNull();
      expect(balanceEffect({ kind: 'PURCHASE', isReturn: false, grandTotal: 500 })).toBe(500);
      expect(balanceEffect({ kind: 'PURCHASE', isReturn: true, grandTotal: 500 })).toBe(-500);
      expect(balanceEffect({ kind: 'PAYMENT', isReturn: false, grandTotal: 200 })).toBe(-200);
      expect(balanceEffect({ kind: 'COLLECTION', isReturn: false, grandTotal: 200 })).toBe(-200);
      expect(balanceEffect({ kind: 'DISPATCH', isReturn: false, grandTotal: 999 })).toBe(0);
    });

    it('ekstre: taslak görünür ama bakiyeye girmez, iptal hiç görünmez', () => {
      const doc = (id: string, date: string, kind: StatementDoc['kind'], status: StatementDoc['status'], grandTotal: number, isReturn = false): StatementDoc => ({
        id,
        date,
        createdAt: new Date(`${date}T10:00:00Z`),
        kind,
        isReturn,
        status,
        grandTotal,
      });
      const s = buildStatement(
        [
          doc('p1', '2027-01-05', 'PAYMENT', 'APPROVED', 400),
          doc('f1', '2027-01-02', 'PURCHASE', 'APPROVED', 1000),
          doc('f2', '2027-01-03', 'PURCHASE', 'DRAFT', 700),
          doc('f3', '2027-01-04', 'PURCHASE', 'CANCELLED', 900),
          doc('s1', '2027-01-04', 'SALES', 'APPROVED', 5000),
          doc('r1', '2027-01-06', 'PURCHASE', 'APPROVED', 100, true),
        ],
        'PAYABLE',
        250,
      );
      expect(s.rows.map((r) => [r.doc.id, r.debit, r.credit, r.balance, r.counted])).toEqual([
        ['f1', 1000, 0, 1250, true],
        ['f2', 700, 0, 1250, false],
        ['p1', 0, 400, 850, true],
        ['r1', 0, 100, 750, true],
      ]);
      expect(s).toMatchObject({ debit: 1000, credit: 500, closing: 750 });
    });

    it('vade durumu', () => {
      const inv = { kind: 'PURCHASE' as const, status: 'APPROVED' as const, isReturn: false, open: 100, dueDate: '2027-01-10' as string | null };
      expect(dueState(inv, '2027-01-11')).toBe('OVERDUE');
      expect(dueState(inv, '2027-01-10')).toBe('DUE_SOON');
      expect(dueState(inv, '2027-01-03')).toBe('DUE_SOON');
      expect(dueState(inv, '2027-01-02')).toBe('OPEN');
      expect(dueState({ ...inv, open: 0 }, '2027-02-01')).toBe('PAID');
      expect(dueState({ ...inv, dueDate: null }, '2027-02-01')).toBe('OPEN');
      expect(dueState({ ...inv, status: 'DRAFT' }, '2027-02-01')).toBe('NONE');
      expect(dueState({ ...inv, kind: 'PAYMENT' }, '2027-02-01')).toBe('NONE');
    });

    it('etiket yönü ve fiyat değişimi', () => {
      expect(tagFits('BOTH', 'SALES')).toBe(true);
      expect(tagFits('INCOME', 'SALES')).toBe(true);
      expect(tagFits('INCOME', 'PURCHASE')).toBe(false);
      expect(tagFits('EXPENSE', 'PAYMENT')).toBe(true);
      expect(tagFits('EXPENSE', 'DISPATCH')).toBe(true);
      expect(changePct(1100, 1000)).toBe(10);
      expect(changePct(950, 1000)).toBe(-5);
      expect(changePct(950, null)).toBeNull();
      expect(changePct(950, 0)).toBeNull();
    });
  });
});
