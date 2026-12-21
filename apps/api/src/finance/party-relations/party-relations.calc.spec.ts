import {
  addMonths,
  directionOf,
  disputeAmountError,
  installmentsError,
  installmentStates,
  letterDifference,
  letterEmail,
  mailtoLink,
  promiseStates,
  roundSummary,
  splitInstallments,
} from './party-relations.calc';

describe('taksit dağıtımı', () => {
  it('eşit böler, kuruş artığını son taksite ekler, toplam tutar korunur', () => {
    const list = splitInstallments(100_000, 3, '2027-01-15', 'MONTH');
    expect(list.map((i) => i.amount)).toEqual([33_333, 33_333, 33_334]);
    expect(list.map((i) => i.dueDate)).toEqual(['2027-01-15', '2027-02-15', '2027-03-15']);
    expect(list.reduce((a, i) => a + i.amount, 0)).toBe(100_000);
  });

  it('haftalık aralık ve adım', () => {
    expect(splitInstallments(1_000, 3, '2027-01-01', 'WEEK').map((i) => i.dueDate)).toEqual(['2027-01-01', '2027-01-08', '2027-01-15']);
    expect(splitInstallments(1_000, 2, '2027-01-01', 'WEEK', 2).map((i) => i.dueDate)).toEqual(['2027-01-01', '2027-01-15']);
  });

  it('ay sonu: kısa ayda son güne çekilir, gün korunur', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2027-01-31', 2)).toBe('2027-03-31');
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
  });

  it('geçersiz girdiler hata verir', () => {
    expect(() => splitInstallments(0, 3, '2027-01-01', 'MONTH')).toThrow();
    expect(() => splitInstallments(100, 0, '2027-01-01', 'MONTH')).toThrow();
    expect(() => splitInstallments(2, 3, '2027-01-01', 'MONTH')).toThrow();
  });

  it('elle düzeltme: toplam tutmalı, tarihler sıralı, tutarlar artı', () => {
    expect(installmentsError([{ dueDate: '2027-01-01', amount: 500 }, { dueDate: '2027-02-01', amount: 500 }], 1_000)).toBeNull();
    expect(installmentsError([{ dueDate: '2027-01-01', amount: 500 }, { dueDate: '2027-02-01', amount: 400 }], 1_000)).toMatch(/toplamı/);
    expect(installmentsError([{ dueDate: '2027-02-01', amount: 500 }, { dueDate: '2027-01-01', amount: 500 }], 1_000)).toMatch(/önce/);
    expect(installmentsError([{ dueDate: '2027-01-01', amount: 0 }, { dueDate: '2027-02-01', amount: 1_000 }], 1_000)).toMatch(/sıfırdan/);
    expect(installmentsError([], 1_000)).toMatch(/En az/);
    expect(installmentsError([{ dueDate: '2027-13-01', amount: 1_000 }], 1_000)).toMatch(/vadesi/);
  });
});

describe('taksit durumu', () => {
  const plan = [
    { dueDate: '2027-01-10', amount: 1_000 },
    { dueDate: '2027-02-10', amount: 1_000 },
    { dueDate: '2027-03-10', amount: 1_000 },
  ];

  it('ödemeler tarih sırasıyla taksitlere dağılır; geçmiş vadede kapanmayan gecikti', () => {
    const s = installmentStates(plan, [{ date: '2027-01-05', amount: 1_000 }, { date: '2027-02-01', amount: 400 }], '2027-01-01', '2027-02-20');
    expect(s.items.map((i) => [i.state, i.paid, i.remaining])).toEqual([
      ['PAID', 1_000, 0],
      ['OVERDUE', 400, 600],
      ['PENDING', 0, 1_000],
    ]);
    expect(s.paidTotal).toBe(1_400);
    expect(s.overdueAmount).toBe(600);
    expect(s.overdueCount).toBe(1);
    expect(s.next).toEqual({ seq: 2, dueDate: '2027-02-10', remaining: 600 });
    expect(s.completed).toBe(false);
  });

  it('saymaya başlama gününden önceki ödemeler sayılmaz; fazlası artık olarak döner', () => {
    const s = installmentStates(plan, [{ date: '2026-12-31', amount: 5_000 }, { date: '2027-01-02', amount: 3_500 }], '2027-01-01', '2027-01-03');
    expect(s.completed).toBe(true);
    expect(s.surplus).toBe(500);
    expect(s.items.every((i) => i.state === 'PAID')).toBe(true);
  });

  it('vade günü gecikme sayılmaz', () => {
    const s = installmentStates(plan, [], '2027-01-01', '2027-01-10');
    expect(s.items[0].state).toBe('PENDING');
  });
});

describe('ödeme sözü', () => {
  const p = (id: string, givenOn: string, promiseDate: string, amount: number, cancelled = false) => ({ id, givenOn, promiseDate, amount, cancelled });

  it('tutuldu, kısmen, tutulmadı, bekliyor ve iptal', () => {
    const states = promiseStates(
      [p('a', '2027-01-01', '2027-01-10', 1_000), p('b', '2027-01-01', '2027-01-20', 1_000), p('c', '2027-01-15', '2027-01-25', 500), p('d', '2027-01-20', '2027-02-10', 300), p('e', '2027-01-01', '2027-01-05', 100, true)],
      [
        { date: '2027-01-08', amount: 1_000 },
        { date: '2027-01-18', amount: 300 },
      ],
      '2027-01-30',
    );
    expect(states.get('a')).toEqual({ collected: 1_000, state: 'KEPT', overdue: false });
    expect(states.get('b')).toEqual({ collected: 300, state: 'PARTIAL', overdue: true });
    expect(states.get('c')).toEqual({ collected: 0, state: 'BROKEN', overdue: true });
    expect(states.get('d')).toEqual({ collected: 0, state: 'PENDING', overdue: false });
    expect(states.get('e')?.state).toBe('CANCELLED');
  });

  it('söz alınmadan önceki ve söz gününden sonraki ödeme sayılmaz; bir ödeme iki söze bölünebilir ama iki kez sayılmaz', () => {
    const states = promiseStates(
      [p('a', '2027-01-05', '2027-01-10', 600), p('b', '2027-01-05', '2027-01-12', 600)],
      [
        { date: '2027-01-04', amount: 5_000 },
        { date: '2027-01-09', amount: 1_000 },
        { date: '2027-01-13', amount: 5_000 },
      ],
      '2027-01-20',
    );
    expect(states.get('a')).toMatchObject({ collected: 600, state: 'KEPT' });
    expect(states.get('b')).toMatchObject({ collected: 400, state: 'PARTIAL' });
  });

  it('erken ödenen söz, günü gelmeden tutuldu sayılır', () => {
    const states = promiseStates([p('a', '2027-01-01', '2027-03-01', 700)], [{ date: '2027-01-02', amount: 700 }], '2027-01-03');
    expect(states.get('a')?.state).toBe('KEPT');
  });
});

describe('mutabakat', () => {
  it('yön ve e-posta metni', () => {
    expect(directionOf(5)).toBe('DEBIT');
    expect(directionOf(-5)).toBe('CREDIT');
    expect(directionOf(0)).toBe('ZERO');
    const m = letterEmail({ businessName: 'Kafe', partyName: 'Toptancı', cutoff: '2027-03-31', net: -123_456, reference: 'MT-1' });
    expect(m.subject).toBe('Cari hesap mutabakatı – 31.03.2027 – Kafe');
    expect(m.body).toContain('31.03.2027 tarihi itibarıyla hesabınız 1.234,56 TL ALACAK bakiyesi vermektedir.');
    expect(m.body).toContain('Mutabık değiliz');
    expect(m.body).toContain('MT-1');
    const debit = letterEmail({ businessName: 'Kafe', partyName: 'Müşteri', cutoff: '2027-03-31', net: 100, reference: 'MT-2' });
    expect(debit.body).toContain('1,00 TL BORÇ');
  });

  it('mailto bağlantısı gönderim yapmaz, yalnız hazır mesaj açar', () => {
    const link = mailtoLink('muhasebe@ornek.com', { subject: 'A b', body: 'x\ny' });
    expect(link).toBe('mailto:muhasebe@ornek.com?subject=A%20b&body=x%0Ay');
    expect(mailtoLink(null, { subject: 's', body: 'b' })).toBe('mailto:?subject=s&body=b');
  });

  it('tur özeti: cevaplar ve farklar', () => {
    const s = roundSummary([
      { response: 'AGREED', balance: 1_000, reportedBalance: null, sentAt: new Date() },
      { response: 'DISAGREED', balance: 1_000, reportedBalance: 700, sentAt: new Date() },
      { response: 'DISAGREED', balance: -500, reportedBalance: -200, sentAt: null },
      { response: 'PENDING', balance: 0, reportedBalance: null, sentAt: null },
      { response: 'NO_RESPONSE', balance: 50, reportedBalance: null, sentAt: new Date() },
    ]);
    expect(s).toMatchObject({ letters: 5, sent: 3, pending: 1, agreed: 1, disagreed: 2, noResponse: 1, answered: 3, differenceTotal: 600, differenceCount: 2, balanceTotal: 1_550 });
    expect(letterDifference({ response: 'AGREED', balance: 5, reportedBalance: 3 })).toBeNull();
  });
});

describe('fatura itirazı', () => {
  it('tutar denetimi', () => {
    expect(disputeAmountError(100, 1_000)).toBeNull();
    expect(disputeAmountError(0, 1_000)).toMatch(/sıfırdan/);
    expect(disputeAmountError(1_001, 1_000)).toMatch(/aşamaz/);
  });
});
