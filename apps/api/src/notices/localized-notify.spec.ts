import { TRANSLATED_LANGUAGES, t } from '../i18n/dictionary';
import type { NewNotification, NotificationsService } from '../notifications/notifications.service';
import { durationText } from './reminders';
import { membershipLanguages, notifyLocalized } from './localized-notify';

/** Sahte işlem: hesap dil ayarı ve üyeliklerin seçtiği diller. */
function fakeTx(account: { defaultLanguage: string; languages: string[] } | null, own: Record<string, string | null>) {
  return {
    account: { findUnique: jest.fn(async () => account) },
    membership: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => id in own).map((id) => ({ id, language: own[id] })),
      ),
    },
  } as never;
}

function fakeNotifications() {
  const calls: NewNotification[] = [];
  const svc = {
    notify: jest.fn(async (_tx: unknown, _acc: string, n: NewNotification) => {
      calls.push(n);
      return n.recipients.length;
    }),
  } as unknown as NotificationsService;
  return { svc, calls };
}

const base = {
  kind: 'ANNOUNCEMENT_REMINDER',
  title: (l: Parameters<typeof t>[0]) => t(l, 'Okunmamış duyuru: {baslik}', { baslik: 'Hijyen' }),
  body: (l: Parameters<typeof t>[0]) => t(l, 'Yöneticiniz bu duyuruyu okumanızı istiyor.'),
  link: '/m/duyurular/1',
};

describe('notifyLocalized', () => {
  it('Türkçe hesapta tek çağrı yapar ve metin eskisiyle aynıdır', async () => {
    const tx = fakeTx({ defaultLanguage: 'tr', languages: ['tr'] }, { a: null, b: null, c: null });
    const { svc, calls } = fakeNotifications();
    const sent = await notifyLocalized(svc, tx, 'acc', { ...base, recipients: ['a', 'b', 'b', null, 'c'], exclude: 'c' });
    expect(sent).toBe(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      kind: 'ANNOUNCEMENT_REMINDER',
      title: 'Okunmamış duyuru: Hijyen',
      body: 'Yöneticiniz bu duyuruyu okumanızı istiyor.',
      link: '/m/duyurular/1',
      recipients: ['a', 'b'],
      exclude: 'c',
    });
  });

  it('alıcıları dile göre gruplar; açık olmayan dil hesabın varsayılanına düşer', async () => {
    const tx = fakeTx({ defaultLanguage: 'tr', languages: ['tr', 'en', 'de'] }, { a: 'en', b: null, c: 'de', d: 'fr', e: 'en' });
    const { svc, calls } = fakeNotifications();
    const sent = await notifyLocalized(svc, tx, 'acc', { ...base, recipients: ['a', 'b', 'c', 'd', 'e'] });
    expect(sent).toBe(5);
    expect(calls).toHaveLength(3);
    const group = (ids: string[]) => calls.find((c) => c.recipients.join() === ids.join());
    expect(group(['a', 'e'])?.title).toBe(t('en', 'Okunmamış duyuru: {baslik}', { baslik: 'Hijyen' }));
    expect(group(['c'])?.title).toBe(t('de', 'Okunmamış duyuru: {baslik}', { baslik: 'Hijyen' }));
    expect(group(['b', 'd'])?.title).toBe('Okunmamış duyuru: Hijyen');
  });

  it('gövde dize ise her dilde aynen kalır; alıcı yoksa çağrı yapılmaz', async () => {
    const tx = fakeTx({ defaultLanguage: 'en', languages: ['tr', 'en'] }, { a: null });
    const { svc, calls } = fakeNotifications();
    await notifyLocalized(svc, tx, 'acc', { ...base, body: 'Kullanıcının yazdığı metin', recipients: ['a'] });
    expect(calls[0].body).toBe('Kullanıcının yazdığı metin');
    expect(await notifyLocalized(svc, tx, 'acc', { ...base, recipients: [null, undefined] })).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('hesap bulunamazsa herkes Türkçe', async () => {
    const langs = await membershipLanguages(fakeTx(null, {}), 'acc', ['a', 'b']);
    expect([...langs.values()]).toEqual(['tr', 'tr']);
  });
});

describe('bildirim metinleri altı dilde', () => {
  it('Türkçe çıktı eskisiyle aynı', () => {
    expect(t('tr', 'Okunmamış duyuru: {baslik}', { baslik: 'Hijyen' })).toBe('Okunmamış duyuru: Hijyen');
    expect(t('tr', 'Vardiyanız {sure} önce başladı', { sure: durationText(80) })).toBe('Vardiyanız 1 sa 20 dk önce başladı');
    expect(durationText(45, 'tr')).toBe('45 dk');
  });

  it.each(TRANSLATED_LANGUAGES)('%s: çevrilmiş, boş değil, değer korunmuş', (lang) => {
    const title = t(lang, 'Okunmamış duyuru: {baslik}', { baslik: 'Hijyen' });
    expect(title).not.toBe('Okunmamış duyuru: Hijyen');
    expect(title).toContain('Hijyen');
    const late = t(lang, 'Vardiyanız {sure} önce başladı', { sure: durationText(80, lang) });
    expect(late.trim()).not.toBe('');
    expect(late).not.toBe('Vardiyanız 1 sa 20 dk önce başladı');
    expect(t(lang, 'Yöneticiniz bu duyuruyu okumanızı istiyor.')).not.toBe('Yöneticiniz bu duyuruyu okumanızı istiyor.');
  });
});
