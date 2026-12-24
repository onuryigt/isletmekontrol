import { giftName, refundedPayment, sourceOf, SourceRow } from './tx-source';

const row = (r: Partial<SourceRow>): SourceRow => ({ kind: 'ADJUST', source: null, saleId: null, note: null, createdById: null, ...r });

describe('hareketin kaynağı', () => {
  it('yazılan kaynak esastır', () => {
    expect(sourceOf(row({ source: 'GIFT', note: 'başka' }))).toBe('GIFT');
  });
  it('kaynağı boş eski satır notundan ve bağından tanınır', () => {
    expect(sourceOf(row({ kind: 'EARN', saleId: 's' }))).toBe('SALE');
    expect(sourceOf(row({ kind: 'EARN' }))).toBe('MANUAL');
    expect(sourceOf(row({ kind: 'REDEEM', note: 'Adisyon #12 · Ödül' }))).toBe('SALE');
    expect(sourceOf(row({ kind: 'REDEEM' }))).toBe('MANUAL');
    expect(sourceOf(row({ kind: 'EXPIRE' }))).toBe('EXPIRY');
    expect(sourceOf(row({ saleId: 's' }))).toBe('REFUND');
    expect(sourceOf(row({ note: 'İade · ödeme 7d8f' }))).toBe('REFUND');
    expect(sourceOf(row({ note: 'Uygulama hediyesi: Kahve' }))).toBe('GIFT');
    expect(sourceOf(row({ note: 'Hediye iadesi (iptal): Kahve' }))).toBe('GIFT_RETURN');
    expect(sourceOf(row({ note: 'Uygulamadan hediye: 123 kartına' }))).toBe('TRANSFER');
    expect(sourceOf(row({ note: 'Doğum günü hediyesi' }))).toBe('BIRTHDAY');
    expect(sourceOf(row({}))).toBe('MANUAL');
  });
  it('personelin hediyeye benzeyen notu elle düzeltmedir', () => {
    expect(sourceOf(row({ note: 'Doğum günü hediyesi', createdById: 'p' }))).toBe('MANUAL');
  });
  it('hediyenin adı ve iade edilen ödeme nottan okunur', () => {
    expect(giftName('Uygulama hediyesi: Kahve: büyük')).toBe('Kahve: büyük');
    expect(giftName('Başlangıç')).toBeNull();
    expect(refundedPayment('İade #3 · ödeme 11111111-2222-4333-8444-555555555555')).toBe('11111111-2222-4333-8444-555555555555');
    expect(refundedPayment(null)).toBeNull();
  });
});
