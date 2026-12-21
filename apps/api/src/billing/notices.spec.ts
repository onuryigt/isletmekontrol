import { accessEndedMail, cardExpiringMail, formatTl, paymentFailedMail, receiptMail, trialEndingMail } from '../mail/billing-templates';
import { inAppText, scheduledNotices } from './notices';

const DAY = 86_400_000;
const now = new Date('2026-12-12T09:00:00Z');
const at = (days: number) => new Date(now.getTime() + days * DAY);

const trial = (over = {}) => ({ status: 'TRIAL', trialEndsAt: at(2), accessEndsAt: null, trialDeniedReason: null, deletionScheduledFor: null, ...over });
const active = (over = {}) => ({ status: 'ACTIVE', trialEndsAt: null, accessEndsAt: at(20), trialDeniedReason: null, deletionScheduledFor: null, ...over });
const sub = (over = {}) => ({ status: 'ACTIVE', cancelAtPeriodEnd: false, paymentMethodLabel: 'Kart •••• 4242', paymentMethodExpiresAt: null as Date | null, ...over });

describe('zamana bağlı abonelik bildirimleri', () => {
  it('denemenin bitmesine 3 gün kala hatırlatır, daha önce değil', () => {
    expect(scheduledNotices(trial(), null, now)).toEqual([
      { kind: 'TRIAL_ENDING', dedupeKey: `trial:${at(2).toISOString()}`, data: { trialEndsAt: at(2).toISOString(), daysLeft: 2 } },
    ]);
    expect(scheduledNotices(trial({ trialEndsAt: at(5) }), null, now)).toEqual([]);
    // Deneme verilmemiş ya da silinecek hesaba gitmez.
    expect(scheduledNotices(trial({ trialDeniedReason: 'PHONE_USED' }), null, now)).toEqual([]);
    expect(scheduledNotices(trial({ deletionScheduledFor: at(10) }), null, now)).toEqual([]);
  });

  it('deneme bitince "salt okunur" der, 3 günden eski bitişte söylemez', () => {
    const n = scheduledNotices(trial({ trialEndsAt: at(-1) }), null, now);
    expect(n).toEqual([expect.objectContaining({ kind: 'ACCESS_ENDED', data: { reason: 'TRIAL_ENDED', endedAt: at(-1).toISOString() } })]);
    expect(scheduledNotices(trial({ trialEndsAt: at(-4) }), null, now)).toEqual([]);
  });

  it('abonelik bitince nedeniyle haber verir', () => {
    const ended = active({ accessEndsAt: at(-0.5) });
    expect(scheduledNotices(ended, sub({ cancelAtPeriodEnd: true }), now)[0].data).toMatchObject({ reason: 'CANCELED' });
    expect(scheduledNotices(ended, sub({ status: 'PAST_DUE' }), now)[0].data).toMatchObject({ reason: 'PAYMENT_FAILED' });
    expect(scheduledNotices(ended, sub(), now)[0]).toMatchObject({ kind: 'ACCESS_ENDED', dedupeKey: `access:${at(-0.5).toISOString()}` });
  });

  it('kartın süresi 30 gün içinde dolacaksa uyarır; iptal edilmiş abonelikte uyarmaz', () => {
    const s = sub({ paymentMethodExpiresAt: at(20) });
    expect(scheduledNotices(active(), s, now)).toEqual([
      expect.objectContaining({ kind: 'CARD_EXPIRING', dedupeKey: `card:${at(20).toISOString()}` }),
    ]);
    expect(scheduledNotices(active(), sub({ paymentMethodExpiresAt: at(40) }), now)).toEqual([]);
    expect(scheduledNotices(active(), sub({ paymentMethodExpiresAt: at(20), cancelAtPeriodEnd: true }), now)).toEqual([]);
    expect(scheduledNotices(active(), sub({ paymentMethodExpiresAt: at(-1) }), now)).toEqual([]);
  });

  it('kart değişmediyse son haftada ayrı anahtarla ikinci kez uyarır; kart değişince eski uyarılar kesilir', () => {
    const final = scheduledNotices(active(), sub({ paymentMethodExpiresAt: at(5) }), now);
    expect(final).toEqual([
      { kind: 'CARD_EXPIRING', dedupeKey: `card-final:${at(5).toISOString()}`, data: { label: 'Kart •••• 4242', expiresAt: at(5).toISOString(), final: true } },
    ]);
    expect(inAppText(final[0])?.title).toBe('Kayıtlı kartınızın süresi bu hafta doluyor');
    expect(scheduledNotices(active(), sub({ paymentMethodExpiresAt: at(8) }), now)[0].dedupeKey).toBe(`card:${at(8).toISOString()}`);
    expect(cardExpiringMail({ name: 'A', accountName: 'B', label: null, expiresAt: at(5), link: 'https://ornek.test', final: true }).subject).toContain('Son hatırlatma');
  });

  it('zil bildirimi metni üretir, makbuz için üretmez', () => {
    expect(inAppText({ kind: 'TRIAL_ENDING', dedupeKey: 'x', data: { trialEndsAt: at(2).toISOString(), daysLeft: 2 } })?.title).toBe(
      'Deneme süreniz 2 gün içinde bitiyor',
    );
    expect(inAppText({ kind: 'RECEIPT', dedupeKey: 'x', data: { paymentId: 'p' } })).toBeNull();
  });
});

describe('abonelik e-postaları', () => {
  const link = 'https://ornek.test/panel/abonelik';

  it('makbuz tutarları, KDV oranını ve fatura numarasını yazar', () => {
    const m = receiptMail({
      name: 'Ayşe',
      accountName: 'Deneme Gıda',
      description: 'Abonelik başlangıç: 2 şube, aylık',
      periodStart: now,
      periodEnd: at(31),
      netKurus: 158_000,
      taxKurus: 31_600,
      totalKurus: 189_600,
      vatPercent: 20,
      paidAt: now,
      methodLabel: 'Kart •••• 4242',
      invoice: { status: 'ISSUED', number: 'TST2026000000001', documentType: 'E_ARSIV' },
      testMode: true,
      link,
    });
    expect(formatTl(189_600)).toBe('1.896,00 TL');
    expect(m.subject).toBe('[TEST] Ödemeniz alındı: 1.896,00 TL');
    expect(m.text).toContain('KDV (%20): 316,00 TL');
    expect(m.text).toContain('e-Arşiv fatura kesildi: TST2026000000001');
    expect(m.text).toContain('kartınızdan para çekilmedi');
    expect(m.html).toContain(link);
  });

  it('ödeme alınamadı, deneme, salt okunur ve kart e-postaları bağlantı ve tarih içerir', () => {
    const failed = paymentFailedMail({ name: 'Ayşe', accountName: 'Deneme Gıda', reason: 'Yetersiz bakiye', totalKurus: 189_600, accessEndsAt: at(3), retryHours: 12, link });
    expect(failed.text).toContain('Yetersiz bakiye');
    expect(failed.text).toContain('her 12 saatte');
    expect(failed.text).toContain(link);
    expect(trialEndingMail({ name: 'A', accountName: 'B', trialEndsAt: at(1), daysLeft: 1, link }).subject).toBe('Deneme süreniz yarın bitiyor');
    expect(accessEndedMail({ name: 'A', accountName: 'B', reason: 'CANCELED', link }).text).toContain('İptal ettiğiniz');
    expect(cardExpiringMail({ name: 'A', accountName: 'B', label: 'Kart •••• 4242', expiresAt: new Date('2030-12-31T20:59:59Z'), link }).text).toContain('12/2030');
  });

  it('HTML içinde kullanıcı metnini kaçırır', () => {
    const m = accessEndedMail({ name: '<b>x</b>', accountName: 'A&B', reason: 'TRIAL_ENDED', link });
    expect(m.html).not.toContain('<b>x</b>');
    expect(m.html).toContain('A&amp;B');
  });
});
