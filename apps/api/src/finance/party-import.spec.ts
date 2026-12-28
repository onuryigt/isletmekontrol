import { partyKind, readPartyRow } from './party-import';

describe('cari içe aktarma satırı', () => {
  it('tür: boşsa tedarikçi; müşteri, ikisi ve bilinmeyen tür', () => {
    expect(partyKind(null)).toEqual({ isSupplier: true, isCustomer: false });
    expect(partyKind('Müşteri')).toEqual({ isSupplier: false, isCustomer: true });
    expect(partyKind('Tedarikçi, Müşteri')).toEqual({ isSupplier: true, isCustomer: true });
    expect(partyKind('İkisi de')).toEqual({ isSupplier: true, isCustomer: true });
    expect(partyKind('Ortak')).toBeNull();
  });

  it('geçerli satır temizlenir; IBAN boşluksuz, vade sayıya döner', () => {
    const r = readPartyRow({ name: '  Un  Değirmeni ', kind: 'Tedarikçi', email: 'A@B.COM', iban: 'tr33 0006 1005 1978 6457 8413 26', paymentTermDays: '30' });
    expect(r.messages).toEqual([]);
    expect(r.data).toMatchObject({ isSupplier: true, isCustomer: false, email: 'a@b.com', iban: 'TR330006100519786457841326', paymentTermDays: 30 });
  });

  it('hatalı satır her sorunu ayrı iletiyle bildirir', () => {
    const r = readPartyRow({ name: '', kind: 'Ortak', email: 'yok', iban: 'TR12', paymentTermDays: '400' });
    expect(r.messages).toEqual([
      'Ad boş.',
      'Tür "Tedarikçi", "Müşteri" ya da ikisi olmalı.',
      'E-posta adresi geçersiz.',
      'IBAN geçersiz: ülke kodu, uzunluk ya da sağlama hanesi tutmuyor.',
      'Vade 0 ile 365 gün arasında tam sayı olmalı.',
    ]);
    // Son iki hanesi yer değiştirmiş IBAN uzunlukça doğrudur, denetim hanesi tutmaz.
    expect(readPartyRow({ name: 'Un Değirmeni', kind: 'Tedarikçi', iban: 'TR330006100519786457841362' }).messages).toEqual(['IBAN geçersiz: ülke kodu, uzunluk ya da sağlama hanesi tutmuyor.']);
  });
});
