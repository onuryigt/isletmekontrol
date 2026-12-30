import { TRANSLATED_LANGUAGES } from '../../i18n/dictionary';
import { canMail, mailDue, reservationIcs, reservationMail, stateKey, type MailKind } from './reservation-mail';

const HOUR = 3_600_000;
const now = new Date('2027-03-10T10:00:00Z');
const at = (h: number) => new Date(+now + h * HOUR);
const visit = { id: 'r1', version: 3, place: 'Deniz <Lokantası>', address: 'Moda Cad. 1; Kadıköy', phone: '0212 555 00 00', timezone: 'Europe/Istanbul', startsAt: at(30), endsAt: at(32), partySize: 4, url: 'https://ornek.app/r', pageUrl: 'https://ornek.app/s' };

describe('rezervasyon e-postası', () => {
  const state = (status: string, h = 30, partySize = 4) => ({ status, startsAt: at(h), partySize });
  const none = { sentKey: null, remindedFor: null };

  it('adres ancak gönderici kuruluysa ve zamanlayıcı açıksa sorulur', () => {
    const smtp = { driver: 'smtp', send: async () => {} };
    expect(canMail(smtp, { POS_TILL_WARN_INTERVAL_MINUTES: '5' })).toBe(true);
    for (const env of [{}, { POS_TILL_WARN_INTERVAL_MINUTES: '0' }, { POS_TILL_WARN_INTERVAL_MINUTES: 'x' }]) expect(canMail(smtp, env)).toBe(false);
    expect(canMail({ ...smtp, driver: 'none' }, { POS_TILL_WARN_INTERVAL_MINUTES: '5' })).toBe(false);
  });

  it('hangi haberin gideceği durumdan okunur', () => {
    expect(mailDue(state('PENDING'), none, now)).toBeNull();
    expect(mailDue(state('CONFIRMED'), none, now)).toBe('CONFIRMED');
    expect(mailDue(state('REJECTED'), none, now)).toBe('REJECTED');
    expect(mailDue(state('NO_SHOW'), none, now)).toBeNull();
    const sent = { sentKey: stateKey(state('CONFIRMED')), remindedFor: null };
    expect(mailDue(state('CONFIRMED'), sent, now)).toBeNull();
    expect(mailDue(state('CONFIRMED', 30, 5), sent, now)).toBe('CHANGED');
    expect(mailDue(state('CANCELLED'), sent, now)).toBe('CANCELLED');
    // İptalden sonra yeniden onaylanan rezervasyon "değişti" değil "onaylandı" der.
    expect(mailDue(state('CONFIRMED'), { ...none, sentKey: stateKey(state('CANCELLED')) }, now)).toBe('CONFIRMED');
  });

  it('hatırlatma son 24 saatte bir kez; saati geçen rezervasyona haber gitmez', () => {
    const sent = { sentKey: stateKey(state('CONFIRMED', 20)), remindedFor: null };
    expect(mailDue(state('CONFIRMED', 20), sent, now)).toBe('REMINDER');
    expect(mailDue(state('CONFIRMED', 20), { ...sent, remindedFor: at(20) }, now)).toBeNull();
    expect(mailDue(state('CONFIRMED', -1), none, now)).toBeNull();
  });

  it('altı dilde Türkçe kalmaz; işletme adı kaçırılır', () => {
    for (const lang of TRANSLATED_LANGUAGES) {
      for (const kind of ['CONFIRMED', 'CHANGED', 'REJECTED', 'CANCELLED', 'REMINDER'] as MailKind[]) {
        const m = reservationMail(kind, visit, lang);
        expect(m.subject + m.text).not.toMatch(/ezervasyon|kişi|Adres:|işletme/);
        expect(m.html).toContain('Deniz &lt;Lokantası&gt;');
      }
    }
  });

  it('takvim kaydı UTC saatle ve kaçışlı adresle yazılır', () => {
    const ics = reservationIcs(visit, now, 'tr');
    expect(ics).toContain('DTSTART:20270311T160000Z');
    expect(ics).toContain('LOCATION:Moda Cad. 1\\; Kadıköy');
    expect(ics).toContain('SEQUENCE:3');
  });
});
