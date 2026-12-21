import {
  autoConfirmable,
  bucketOf,
  dueReminder,
  fingerprint,
  foldText,
  ibansIn,
  nameHit,
  nextSteps,
  normalizeIban,
  rowError,
  shiftToWorkingDay,
  SuggestContext,
  suggestFor,
  taxDrafts,
  taxState,
  transitionError,
  validIban,
  weekBuckets,
} from './treasury';

const IBAN_A = 'TR330006100519786457841326';
const IBAN_B = 'TR440006200000000000012345';

describe('IBAN', () => {
  it('boşluklu yazımı sadeleştirir ve sağlamayı denetler', () => {
    expect(normalizeIban(' tr33 0006 1005 1978 6457 8413 26 ')).toBe(IBAN_A);
    expect(validIban(IBAN_A)).toBe(true);
    expect(validIban(IBAN_B)).toBe(true);
    expect(validIban('TR330006100519786457841327')).toBe(false); // son hane bozuk
    expect(validIban('TR3300061005197864578413')).toBe(false); // kısa
    expect(normalizeIban('   ')).toBeNull();
  });

  it('açıklamadaki IBAN bulunur (boşluklu yazılsa da)', () => {
    expect(ibansIn(`FAST GELEN TR33 0006 1005 1978 6457 8413 26 ALI VELI`)).toEqual([IBAN_A]);
    expect(ibansIn('IBAN YOK')).toEqual([]);
  });
});

describe('metin', () => {
  it('Türkçe harfleri sadeleştirir', () => {
    expect(foldText('ÇİĞDEM Gıda Şti.')).toBe('cigdem gida sti');
  });

  it('cari adı eşleşmesi: tamamı, bir kısmı, hiç', () => {
    expect(nameHit('Yıldız Gıda Ltd. Şti.', 'EFT YILDIZ GIDA LTD FATURA')).toBe('FULL');
    expect(nameHit('Yıldız Kardeşler Gıda', 'havale yildiz ticaret')).toBe('PARTIAL');
    expect(nameHit('Yıldız Gıda', 'MARKET ALIŞVERİŞİ')).toBeNull();
  });
});

describe('ekstre satırı', () => {
  const row = { date: '2026-12-01', description: 'EFT', amount: 15000 };

  it('denetim', () => {
    expect(rowError(row)).toBeNull();
    expect(rowError({ ...row, date: '2026-13-01' })).toBe('Tarih geçersiz.');
    expect(rowError({ ...row, amount: 0 })).toBe('Tutar boş ya da sıfır.');
    expect(rowError({ ...row, amount: 1.5 })).toBe('Tutar boş ya da sıfır.');
  });

  it('aynı satırın tekrarı sırasıyla ayrılır, yeniden yüklemede aynı iz çıkar', () => {
    expect(fingerprint(row, 1)).not.toBe(fingerprint(row, 2));
    expect(fingerprint(row, 1)).toBe(fingerprint({ ...row, description: ' eft ' }, 1));
  });
});

describe('eşleme önerisi', () => {
  const ctx = (over: Partial<SuggestContext> = {}): SuggestContext => ({
    parties: [
      { id: 'p1', name: 'Yıldız Gıda Ltd. Şti.', isSupplier: true, isCustomer: false, iban: null },
      { id: 'p2', name: 'Deniz Market', isSupplier: false, isCustomer: true, iban: IBAN_B },
      { id: 'p3', name: 'Ahmet Usta Tamir', isSupplier: true, isCustomer: false, iban: null },
    ],
    openDocs: [
      { id: 'f1', partyId: 'p1', kind: 'PURCHASE', documentNo: 'YG2026001', open: 125000, dueDate: '2026-12-05' },
      { id: 'f2', partyId: 'p2', kind: 'SALES', documentNo: 'S-77', open: 50000, dueDate: '2026-12-01' },
    ],
    knownIbans: new Map([[IBAN_A, 'p1']]),
    expenses: [{ id: 'e1', date: '2026-12-03', amount: 9900, label: 'Elektrik', supplierName: null }],
    cheques: [{ id: 'c1', direction: 'RECEIVED', amount: 300000, dueDate: '2026-12-04', serialNo: '1234567', label: 'Çek 1234567', partyName: 'Deniz Market' }],
    ...over,
  });
  const line = (amount: number, description: string, iban: string | null = null) => ({ date: '2026-12-04', amount, description, counterpartyIban: iban, counterpartyName: null, reference: null });

  it('bilinen IBAN + tutar: yüksek güven, faturayla birlikte', () => {
    const [s] = suggestFor(line(-125000, 'GIDEN EFT', IBAN_A), ctx());
    expect(s).toMatchObject({ kind: 'PARTY', partyId: 'p1', invoiceId: 'f1', confidence: 'HIGH' });
    expect(s.reasons).toContain('Bilinen IBAN');
    expect(autoConfirmable([s])).toBe(s);
  });

  it('kart IBAN’ı ve fatura numarası açıklamada', () => {
    const [s] = suggestFor(line(50000, 'HAVALE S-77 ODEMESI', IBAN_B), ctx());
    expect(s).toMatchObject({ partyId: 'p2', invoiceId: 'f2', confidence: 'HIGH' });
    expect(s.reasons.join(' ')).toContain('S-77');
  });

  it('yalnız tutar tutuyorsa yüksek güven verilmez (toplu onaya girmez)', () => {
    const s = suggestFor(line(-125000, 'MASRAF'), ctx());
    expect(s[0]?.partyId).toBe('p1');
    expect(s[0]?.confidence).not.toBe('HIGH');
    expect(autoConfirmable(s)).toBeNull();
  });

  it('giriş satırı tedarikçiye, çıkış satırı müşteriye önerilmez', () => {
    expect(suggestFor(line(125000, 'YILDIZ GIDA'), ctx()).some((s) => s.partyId === 'p1')).toBe(false);
  });

  it('gider ve çek önerileri', () => {
    expect(suggestFor(line(-9900, 'ELEKTRIK FATURASI'), ctx())[0]).toMatchObject({ kind: 'EXPENSE', expenseId: 'e1' });
    expect(suggestFor(line(300000, 'CEK TAHSIL 1234567'), ctx())[0]).toMatchObject({ kind: 'CHEQUE', chequeId: 'c1', confidence: 'HIGH' });
  });

  it('iki eşit güçlü öneri varsa toplu onay atlar', () => {
    const a = { key: 'a', kind: 'PARTY' as const, score: 90, confidence: 'HIGH' as const, reasons: [] };
    expect(autoConfirmable([a, { ...a, key: 'b', score: 85 }])).toBeNull();
    expect(autoConfirmable([a, { ...a, key: 'b', score: 60, confidence: 'MEDIUM' as const }])).toBe(a);
  });
});

describe('çek durumları', () => {
  it('alınan çekin geçişleri', () => {
    expect(nextSteps('RECEIVED', 'PORTFOLIO').map((s) => s.to)).toEqual(['COLLECTED', 'ENDORSED', 'BOUNCED', 'RETURNED']);
    expect(nextSteps('RECEIVED', 'ENDORSED').map((s) => s.to)).toEqual(['BOUNCED']);
    expect(nextSteps('RECEIVED', 'COLLECTED')).toEqual([]);
    expect(nextSteps('RECEIVED', 'PORTFOLIO').find((s) => s.to === 'ENDORSED')?.needs).toEqual(['party']);
  });

  it('verilen çekin geçişleri ve yasak geçiş', () => {
    expect(nextSteps('ISSUED', 'ISSUED').map((s) => s.to)).toEqual(['PAID', 'BOUNCED', 'RETURNED']);
    expect(transitionError('ISSUED', 'ISSUED', 'ENDORSED')).toContain('yapılamaz');
    expect(transitionError('RECEIVED', 'COLLECTED', 'BOUNCED')).toContain('yapılamaz');
    expect(transitionError('RECEIVED', 'BOUNCED', 'RETURNED')).toBeNull();
  });
});

describe('vergi takvimi', () => {
  it('hafta sonu ve sabit resmî tatil ileri kayar', () => {
    expect(shiftToWorkingDay('2027-02-28')).toBe('2027-03-01'); // pazar
    expect(shiftToWorkingDay('2026-10-29')).toBe('2026-10-30'); // Cumhuriyet Bayramı
    expect(shiftToWorkingDay('2027-05-01')).toBe('2027-05-03'); // cumartesi + 1 Mayıs
    expect(shiftToWorkingDay('2026-12-28')).toBe('2026-12-28');
  });

  it('aylık KDV: izleyen ayın 28’i; Aralık dönemi izleyen yıla düşer', () => {
    const kdv = taxDrafts(2027, ['KDV']);
    expect(kdv).toHaveLength(12);
    expect(kdv[0]).toMatchObject({ period: '2027-01', originalDueDate: '2027-02-28', dueDate: '2027-03-01' });
    expect(kdv[11]).toMatchObject({ period: '2027-12', originalDueDate: '2028-01-28' });
    expect(kdv[0].title).toBe('KDV beyannamesi · Ocak 2027');
  });

  it('SGK ve Ba-Bs ay sonu; geçici vergi üç dönem; yıllıklar önceki yıl için', () => {
    expect(taxDrafts(2027, ['SGK'])[0].originalDueDate).toBe('2027-02-28');
    expect(taxDrafts(2028, ['BABS'])[0].originalDueDate).toBe('2028-02-29'); // artık yıl
    expect(taxDrafts(2027, ['GECICI']).map((d) => d.originalDueDate)).toEqual(['2027-05-17', '2027-08-17', '2027-11-17']);
    expect(taxDrafts(2027, ['KURUMLAR', 'GELIR']).map((d) => [d.period, d.originalDueDate])).toEqual([
      ['2026', '2027-03-31'],
      ['2026', '2027-04-30'],
    ]);
  });

  it('durum ve hatırlatma eşikleri', () => {
    expect(taxState('OPEN', '2026-12-20', '2026-12-21')).toEqual({ state: 'OVERDUE', daysLeft: -1 });
    expect(taxState('OPEN', '2026-12-26', '2026-12-21').state).toBe('SOON');
    expect(taxState('OPEN', '2027-01-26', '2026-12-21').state).toBe('LATER');
    expect(taxState('DONE', '2026-12-01', '2026-12-21').state).toBe('DONE');
    expect(dueReminder('2026-12-24', '2026-12-21', [])).toBe(3);
    expect(dueReminder('2026-12-24', '2026-12-21', [3])).toBeNull();
    expect(dueReminder('2026-12-24', '2026-12-23', [3])).toBe(1);
    // Hiç hatırlatılmamış ve son güne bir gün kalmışsa yalnız 1 günlük gider.
    expect(dueReminder('2026-12-24', '2026-12-23', [])).toBe(1);
    expect(dueReminder('2026-12-24', '2026-12-25', [])).toBeNull();
  });
});

describe('haftalık kovalar', () => {
  it('bugünden başlayan yedişer gün; geçmiş -1, ufuk dışı null', () => {
    const w = weekBuckets('2026-12-21', 4);
    expect(w[0]).toMatchObject({ start: '2026-12-21', end: '2026-12-27' });
    expect(w[3].end).toBe('2027-01-17');
    expect(bucketOf(w, '2026-12-20')).toBe(-1);
    expect(bucketOf(w, '2026-12-28')).toBe(1);
    expect(bucketOf(w, '2027-01-18')).toBeNull();
  });
});
