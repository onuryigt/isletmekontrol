import { TRANSLATED_LANGUAGES, type Lang } from '../i18n/dictionary';
import { birthdayText } from '../loyalty/loyalty-birthday.service';
import { codeMessage, smsText } from '../phone/phone-code';
import { digestBody, digestTitle } from './channels';
import { formatDayRange, formatShiftRange, LEAVE_TYPE_LABEL, leaveTypeLabel } from './format';
import { NotificationsService } from './notifications.service';

/**
 * Bildirim ve SMS metinleri alıcının dilinde. Türkçe çıktı eskisiyle aynı
 * kalır; öteki altı dilde metin çevrilir, yer tutucular dolar.
 */
const langs = TRANSLATED_LANGUAGES as readonly Lang[];

describe('bildirim metinleri: alıcının dili', () => {
  it('sessiz saat özeti: Türkçe eskisiyle aynı, öteki dillerde çevrilir', () => {
    expect(digestTitle(3)).toBe('Sessiz saatlerde 3 bildirim');
    const items = ['A', 'B', 'C', 'D', 'E'].map((title) => ({ kind: 'X', title, body: null, link: null, createdAt: new Date() }));
    expect(digestBody(items)).toBe('E · D · C ve 2 bildirim daha');
    expect(digestBody(items.slice(0, 2))).toBe('B · A');
    for (const l of langs) {
      const title = digestTitle(3, l);
      expect(title).not.toBe('Sessiz saatlerde 3 bildirim');
      expect(title).toContain('3');
      const body = digestBody(items, 3, l);
      expect(body).toContain('E · D · C');
      expect(body).toContain('2');
      expect(body).not.toContain('bildirim daha');
    }
  });

  it('vardiya ve izin tarihleri dilin biçimiyle', () => {
    const s = new Date('2026-12-14T06:00:00Z');
    const e = new Date('2026-12-14T14:00:00Z');
    expect(formatShiftRange(s, e, 'Europe/Istanbul')).toBe('14 Aralık Pazartesi 09:00–17:00');
    expect(formatShiftRange(s, e, 'Europe/Istanbul', 'en')).toContain('Monday');
    expect(formatShiftRange(s, e, 'Europe/Istanbul', 'de')).toContain('Montag');
    const d1 = new Date('2026-11-30T00:00:00Z');
    const d2 = new Date('2026-12-02T00:00:00Z');
    expect(formatDayRange(d1, d2)).toBe('30 Kasım – 2 Aralık');
    expect(formatDayRange(d1, d2, 'en')).toBe('30 November – 2 December');
    expect(formatDayRange(d1, d2, 'fr')).toBe('30 novembre – 2 décembre');
  });

  it('izin türü adları: Türkçe eski tabloyla aynı, öteki dillerde çevrilir', () => {
    for (const [k, v] of Object.entries(LEAVE_TYPE_LABEL)) {
      expect(leaveTypeLabel(k)).toBe(v);
      for (const l of langs) expect(leaveTypeLabel(k, l)).not.toBe(v);
    }
    expect(leaveTypeLabel('BILINMEYEN', 'en')).toBe('BILINMEYEN');
  });
});

describe('SMS metinleri: alıcının dili', () => {
  it('doğrulama kodu SMS’i: Türkçe eskisiyle aynı; Latin dillerde aksansız, ru/ar Unicode', () => {
    expect(codeMessage('123456', 'Kahve Evi')).toBe('Kahve Evi dogrulama kodunuz: 123456. Kod 5 dakika gecerlidir, kimseyle paylasmayin.');
    for (const l of langs) {
      const m = codeMessage('123456', 'Kahve Evi', l);
      expect(m).toContain('123456');
      expect(m).toContain('Kahve Evi');
      expect(m).not.toContain('dogrulama kodunuz');
      if (l === 'ru' || l === 'ar') expect(m).toMatch(/[^\x20-\x7E]/);
      else expect(m).toMatch(/^[\x20-\x7E]*$/);
      expect(m.length).toBeLessThanOrEqual(160);
    }
  });

  it('smsText Türkçe ve ru/ar metni değiştirmez, Latin dillerde aksanı atar', () => {
    expect(smsText('Kod: 1')).toBe('Kod: 1');
    expect(smsText('Привет', 'ru')).toBe('Привет');
    expect(smsText('Vérifiez à la caisse', 'fr')).toBe('Verifiez a la caisse');
  });

  it('doğum günü SMS’i: Türkçe eskisiyle aynı; öteki dillerde sabit kısımlar çevrilir', () => {
    const v = { name: 'Ayşe Kaya', business: 'Kahve Evi', bonus: 50, bonusUnit: 'puan', giftName: 'Kurabiye', giftCode: '123456' };
    expect(birthdayText(null, v)).toBe('Iyi ki dogdun Ayse! Kahve Evi olarak dogum gununu kutlariz. Kartina 50 puan ekledik. Hediye (Kurabiye) kodun: 123456, kasada soyle.');
    for (const l of langs) {
      const m = birthdayText(null, v, l);
      expect(m).toContain('123456');
      expect(m).not.toContain('Kartina');
      expect(m).not.toContain('kasada soyle');
      expect(m.length).toBeLessThanOrEqual(160);
      if (l === 'ru' || l === 'ar') expect(m).toMatch(/[^\x20-\x7E]/);
      else expect(m).toMatch(/^[\x20-\x7E]*$/);
    }
  });
});

describe('notifyLocalized: alıcılar dile göre gruplanır', () => {
  const tx = (langs: Record<string, string | null>, account: { defaultLanguage: string; languages: string[] }) =>
    ({
      membership: { findMany: jest.fn(async () => Object.entries(langs).map(([id, language]) => ({ id, language }))) },
      account: { findUnique: jest.fn(async () => account) },
    }) as never;

  it('Türkçe hesapta tek çağrı, metin eskisiyle aynı', async () => {
    const notify = jest.fn(async (_tx: unknown, _a: string, n: { recipients: string[] }) => n.recipients.length);
    const signal = jest.fn();
    const self = { notify, signal } as unknown as NotificationsService;
    const sent = await NotificationsService.prototype.notifyLocalized.call(self, tx({ m1: null, m2: null }, { defaultLanguage: 'tr', languages: ['tr'] }), 'acc', {
      kind: 'X',
      title: (l: Lang) => (l === 'tr' ? 'Ali davetinizi kabul etti' : `${l}`),
      body: 'gövde',
      recipients: ['m1', 'm2', 'm3'],
      exclude: 'm3',
    });
    expect(sent).toBe(2);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][2]).toEqual({ kind: 'X', title: 'Ali davetinizi kabul etti', body: 'gövde', recipients: ['m1', 'm2'], exclude: 'm3' });
    // İşlemi yapan bildirim almaz; öteki açık ekranı tazelenir.
    expect(signal.mock.calls).toEqual([['ACCOUNT', ['m3']]]);
  });

  it('kişinin seçtiği dil hesapta açıksa o dilde, değilse hesabın varsayılanında', async () => {
    const notify = jest.fn(async (_tx: unknown, _a: string, n: { recipients: string[] }) => n.recipients.length);
    const self = { notify } as unknown as NotificationsService;
    await NotificationsService.prototype.notifyLocalized.call(self, tx({ m1: 'de', m2: null, m3: 'ar', m4: 'de' }, { defaultLanguage: 'en', languages: ['en', 'de'] }), 'acc', {
      kind: 'X',
      title: (l: Lang) => `t-${l}`,
      body: (l: Lang) => `b-${l}`,
      recipients: ['m1', 'm2', 'm3', 'm4'],
    });
    const calls = notify.mock.calls.map((c) => c[2] as { title: string; body: string; recipients: string[] });
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: 't-de', body: 'b-de', recipients: ['m1', 'm4'] }),
        expect.objectContaining({ title: 't-en', body: 'b-en', recipients: ['m2', 'm3'] }),
      ]),
    );
    expect(calls).toHaveLength(2);
  });

  it('alıcı yoksa hiç çağrı yapılmaz', async () => {
    const notify = jest.fn();
    const sent = await NotificationsService.prototype.notifyLocalized.call({ notify } as unknown as NotificationsService, tx({}, { defaultLanguage: 'tr', languages: ['tr'] }), 'acc', {
      kind: 'X',
      title: () => 'x',
      recipients: [null as unknown as string],
    });
    expect(sent).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });
});
