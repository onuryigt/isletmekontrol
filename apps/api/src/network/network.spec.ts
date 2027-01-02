import {
  addDays,
  autoChecks,
  canMove,
  changePct,
  cleanChecklist,
  compliance,
  documentStatus,
  DOCUMENT_KINDS,
  OPENING_TEMPLATE,
  previousRange,
  projectProgress,
  readiness,
  targetText,
} from './network.logic';
import { runWithRequestLanguage } from '../i18n/language';

describe('ağ yönetimi kuralları', () => {
  it('şube durum geçişleri', () => {
    expect(canMove('PLANNED', 'OPENING')).toBe(true);
    expect(canMove('ACTIVE', 'RENOVATION')).toBe(true);
    expect(canMove('ACTIVE', 'PLANNED')).toBe(false);
    expect(canMove('CLOSED', 'ACTIVE')).toBe(false);
    expect(canMove('CLOSED', 'OPENING')).toBe(true);
    expect(canMove('ACTIVE', 'ACTIVE')).toBe(false);
  });

  it('belge durumu ve uyum yüzdesi', () => {
    const today = '2027-03-10';
    expect(documentStatus(null, 30, today).status).toBe('NO_EXPIRY');
    expect(documentStatus('2027-03-09', 30, today)).toEqual({ status: 'EXPIRED', daysLeft: -1 });
    expect(documentStatus('2027-03-20', 30, today)).toEqual({ status: 'EXPIRING', daysLeft: 10 });
    expect(documentStatus('2027-06-20', 30, today).status).toBe('VALID');

    const required = DOCUMENT_KINDS.filter((k) => k.required);
    const none = compliance([], today);
    expect(none).toMatchObject({ requiredCount: required.length, met: 0, percent: 0 });
    expect(none.missing).toHaveLength(required.length);

    const docs = required.map((k) => ({ kind: k.key, expiresOn: k.hasExpiry ? '2028-01-01' : null, warnDays: 30 }));
    expect(compliance(docs, today).percent).toBe(100);
    // Süresi dolan kira sözleşmesi uyumu düşürür; yenisi eklenince geri gelir.
    const expired = docs.map((d) => (d.kind === 'LEASE' ? { ...d, expiresOn: '2027-01-01' } : d));
    const c = compliance(expired, today);
    expect(c.expired).toEqual(['Kira sözleşmesi']);
    expect(c.met).toBe(required.length - 1);
    expect(compliance([...expired, { kind: 'LEASE', expiresOn: '2029-01-01', warnDays: 30 }], today).percent).toBe(100);
    // Zorunlu olmayan tür uyuma girmez.
    expect(compliance([{ kind: 'OTHER', expiresOn: null, warnDays: 30 }], today).met).toBe(0);
  });

  it('açılış projesi ilerlemesi ve gecikme', () => {
    const today = '2027-03-10';
    const steps = [
      { phase: 'İzinler', dueOn: '2027-03-01', doneAt: new Date() },
      { phase: 'İzinler', dueOn: '2027-03-05', doneAt: null },
      { phase: 'Açılış', dueOn: '2027-03-20', doneAt: null },
      { phase: 'Açılış', dueOn: null, doneAt: null },
    ];
    const p = projectProgress(steps, '2027-03-20', today);
    expect(p).toMatchObject({ total: 4, done: 1, percent: 25, overdueCount: 1, maxLateDays: 5, daysToTarget: 10, atRisk: true });
    expect(p.phases).toEqual([
      { phase: 'İzinler', total: 2, done: 1, overdue: 1 },
      { phase: 'Açılış', total: 2, done: 0, overdue: 0 },
    ]);
    expect(projectProgress([], null, today)).toMatchObject({ percent: 0, atRisk: false, daysToTarget: null });
    expect(OPENING_TEMPLATE.length).toBeGreaterThan(10);
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('lansman otomatik hazırlık denetimi', () => {
    const item = { businessId: 'b1', active: true, archived: false, hasImage: true, price: 15000 };
    const ok = autoChecks({ item, branchBusinessId: 'b1', override: null, hasRecipe: true });
    expect(ok.every((c) => c.ok)).toBe(true);
    const closed = autoChecks({ item, branchBusinessId: 'b1', override: { price: null, available: false }, hasRecipe: false });
    expect(closed.find((c) => c.key === 'auto:price')!.ok).toBe(false);
    expect(closed.find((c) => c.key === 'auto:recipe')!.ok).toBe(false);
    const other = autoChecks({ item, branchBusinessId: 'b2', override: null, hasRecipe: true });
    expect(other.find((c) => c.key === 'auto:business')!.ok).toBe(false);
    expect(autoChecks({ item: null, branchBusinessId: 'b1', override: null, hasRecipe: false })).toEqual([]);

    const manual = cleanChecklist([' Eğitim ', 'Eğitim', '', 'Afiş']);
    expect(manual).toEqual(['Eğitim', 'Afiş']);
    expect(readiness(manual, { Eğitim: { at: 'x' } }, ok)).toMatchObject({ total: 6, done: 5, ready: false });
    expect(readiness(manual, { Eğitim: 1, Afiş: 1 }, ok).ready).toBe(true);
    expect(readiness([], {}, []).percent).toBe(100);
  });

  it('önceki dönem ve değişim', () => {
    expect(previousRange('2027-03-08', '2027-03-14')).toEqual({ from: '2027-03-01', to: '2027-03-07' });
    expect(changePct(110, 100)).toBe(10);
    expect(changePct(5, 0)).toBeNull();
  });
});

describe('istek dilinde adlar', () => {
  it('belge türü ve görev hedefi çevrilir, bölge adı kalır', () => {
    runWithRequestLanguage({ headers: { 'accept-language': 'en' } } as never, undefined, () => {
      expect(compliance([], '2027-01-02').missing).toContain('Lease agreement');
      expect(targetText('Bölge: Ege · 3 şube')).toBe('Region: Ege · 3 branches');
    });
    expect(compliance([], '2027-01-02').missing).toContain('Kira sözleşmesi');
    expect(targetText('Bölge: Ege · 3 şube')).toBe('Bölge: Ege · 3 şube');
  });
});
