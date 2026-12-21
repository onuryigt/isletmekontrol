import { accountingDriver, NO_LIVE_DRIVER } from './drivers';
import { dayStart } from './accounting.service';
import { autoBlockers, buildItems, MappingRule, MAX_AUTO_ATTEMPTS, methodKey, missingMappings, ruleProblem, shouldRetry, transferKey } from './transfer-logic';

const rules: MappingRule[] = [
  { methodKey: 'cash', type: 'CASH', targetKind: 'KASA', targetCode: '100.01', targetName: 'Merkez kasa' },
  { methodKey: 'card', type: 'CARD', targetKind: 'BANKA', targetCode: '102.01' },
  { methodKey: 'cari', type: 'ACCOUNT' },
  { methodKey: 'ikram', type: 'SKIP' },
];

describe('muhasebe aktarımı · eşleme → kalem', () => {
  it('tahsilatları tipe ve hedef hesaba çevirir, aynı yöntemi tek kalemde toplar', () => {
    const r = buildItems([
      { methodKey: 'cash', name: 'Nakit', amount: 5000 },
      { methodKey: 'card', name: 'Kart', amount: 12000 },
      { methodKey: 'cash', name: 'Nakit', amount: 1000 },
      { methodKey: 'ikram', name: 'Ödenmez', amount: 300 },
    ], rules);
    expect(r).toEqual({
      ok: true, total: 18000,
      items: [
        { type: 'CASH', method: 'Nakit', amount: 6000, targetKind: 'KASA', targetCode: '100.01', targetName: 'Merkez kasa', partyId: null },
        { type: 'CARD', method: 'Kart', amount: 12000, targetKind: 'BANKA', targetCode: '102.01', targetName: null, partyId: null },
      ],
      skipped: [{ method: 'Ödenmez', amount: 300 }],
    });
  });

  it('iade kalemleri eksi işaretlidir', () => {
    const r = buildItems([{ methodKey: 'card', name: 'Kart', amount: 2500 }], rules, -1);
    expect(r.ok && r.items[0].amount).toBe(-2500);
    expect(r.ok && r.total).toBe(-2500);
  });

  it('eşlenmemiş yöntem adisyonu aktarmaz ve adını söyler', () => {
    const r = buildItems([{ methodKey: 'cash', name: 'Nakit', amount: 100 }, { methodKey: 'x', name: 'Yemek kartı', amount: 200 }], rules);
    expect(r).toEqual({ ok: false, error: 'Eşlemesi eksik ödeme yöntemi: Yemek kartı.', missing: ['Yemek kartı'] });
  });

  it('cari ödemesi müşteri ister, hedef hesap istemez', () => {
    expect(buildItems([{ methodKey: 'cari', name: 'Cari', amount: 100 }], rules).ok).toBe(false);
    const r = buildItems([{ methodKey: 'cari', name: 'Cari', amount: 100, partyId: 'p1' }], rules);
    expect(r.ok && r.items[0]).toMatchObject({ type: 'ACCOUNT', partyId: 'p1', targetCode: null });
  });

  it('kural denetimi: hedef gerektiren tipte kasa/banka ve kod zorunlu', () => {
    expect(ruleProblem({ methodKey: 'a', type: 'CASH' })).toMatch(/kasa ya da banka/);
    expect(ruleProblem({ methodKey: 'a', type: 'CARD', targetKind: 'BANKA', targetCode: '  ' })).toMatch(/kodunu/);
    expect(ruleProblem({ methodKey: 'a', type: 'SKIP' })).toBeNull();
    expect(ruleProblem({ methodKey: 'a', type: 'MEAL_CARD', targetKind: 'BANKA', targetCode: '102.09' })).toBeNull();
  });

  it('eksik eşleme ve otomatik aktarım engelleri', () => {
    const methods = [{ key: 'cash', name: 'Nakit' }, { key: 'meal', name: 'Multinet' }];
    const missing = missingMappings(methods, rules);
    expect(missing.map((m) => m.name)).toEqual(['Multinet']);
    expect(autoBlockers({ provider: 'FAKE', missing, lastTestOk: true })).toEqual(['Eşlenmemiş ödeme yöntemi var: Multinet.']);
    expect(autoBlockers({ provider: 'WEGS', missing: [], lastTestOk: null })).toEqual(['Bağlantı testi başarılı olmadan otomatik aktarım açılamaz.']);
    expect(autoBlockers({ provider: 'NONE', missing: [], lastTestOk: true })).toEqual(['Önce muhasebe programını seçin.']);
    expect(autoBlockers({ provider: 'FAKE', missing: [], lastTestOk: true })).toEqual([]);
  });

  it('teslimat tahsilatı yöntem kimliği olmadan anahtarlanır', () => {
    expect(methodKey({ paymentMethodId: 'u1', kind: 'CASH' })).toBe('u1');
    expect(methodKey({ paymentMethodId: null, source: 'DELIVERY', kind: 'CARD' })).toBe('delivery-CARD');
    expect(methodKey({ paymentMethodId: null, source: 'MANUAL', kind: 'LOYALTY' })).toBe('kind-LOYALTY');
  });
});

describe('muhasebe aktarımı · tekillik ve yeniden deneme', () => {
  it('başarılı kayıt bir daha gönderilmez; başarısız otomatikte sınıra kadar, elle her zaman denenir', () => {
    expect(shouldRetry(null, 'AUTO')).toBe(true);
    expect(shouldRetry({ status: 'OK', attempts: 1 }, 'MANUAL')).toBe(false);
    expect(shouldRetry({ status: 'FAILED', attempts: MAX_AUTO_ATTEMPTS - 1 }, 'AUTO')).toBe(true);
    expect(shouldRetry({ status: 'FAILED', attempts: MAX_AUTO_ATTEMPTS }, 'AUTO')).toBe(false);
    expect(shouldRetry({ status: 'FAILED', attempts: 99 }, 'MANUAL')).toBe(true);
  });

  it('deneme sağlayıcısı aynı belge anahtarına aynı kayıt numarasını verir; gerçek sağlayıcı yok', () => {
    const fake = accountingDriver('FAKE')!;
    const doc = { key: transferKey('t1', 0), kind: 'SALE' as const, ticketNumber: 1, date: '', total: 1, items: [], vat: [] };
    const a = fake.send(doc, null), b = fake.send(doc, null);
    expect(a).toEqual(b);
    expect(a.ok).toBe(true);
    for (const p of ['WEGS', 'PARASUT', 'WEFACT']) {
      const d = accountingDriver(p)!;
      expect(d.live).toBe(false);
      expect(d.test('anahtar')).toEqual({ ok: false, message: NO_LIVE_DRIVER });
      expect(d.send(doc, 'anahtar')).toEqual({ ok: false, error: NO_LIVE_DRIVER });
    }
    expect(accountingDriver('NONE')).toBeNull();
  });

  it('aktarım başlangıç günü işletmenin saat dilimiyle başlar', () => {
    expect(dayStart('2030-05-10', 'Europe/Istanbul').toISOString()).toBe('2030-05-09T21:00:00.000Z');
    expect(dayStart('2030-05-10', 'UTC').toISOString()).toBe('2030-05-10T00:00:00.000Z');
  });
});
