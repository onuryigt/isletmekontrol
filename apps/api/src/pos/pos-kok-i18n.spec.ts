/**
 * Satış ekranı kök modülünün dili: hata iletileri, üye doğrulama e-postası,
 * dışa aktarım başlıkları. Altı dilde örnek ve Türkçenin eskisiyle bayt bayt
 * aynı kaldığı.
 */
import { tableFile } from '../finance/ledger-common';
import { t, translateText, TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { localizedTableFile } from './export-lang';
import { verificationMail } from './loyalty-control';
import { cardsFile, historyFile } from './loyalty-records';
import { reportFile } from './pos5-reports.service';

const LANGS = TRANSLATED_LANGUAGES;

describe('pos-kok hata iletileri', () => {
  it('sabit ileti altı dilde çevrilir, Türkçe aynı kalır', () => {
    const msg = 'Cari bulunamadı.';
    expect(translateText('tr', msg)).toBe(msg);
    for (const l of LANGS) {
      const out = translateText(l, msg);
      expect(out).not.toBe(msg);
      expect(out.trim()).not.toBe('');
    }
  });

  it('değer gömülü ileti şablonla çevrilir, değer korunur', () => {
    const msg = tmsg('Bu profil {used} terminalde kullanılıyor; önce terminallerin profilini değiştirin.', { used: 3 });
    expect(msg).toBe('Bu profil 3 terminalde kullanılıyor; önce terminallerin profilini değiştirin.');
    for (const l of LANGS) {
      const out = translateText(l, msg);
      expect(out).not.toBe(msg);
      expect(out).toContain('3');
    }
  });

  it('rol adı da çevrilen tam ileti', () => {
    const msg = 'Bu terminal "Mutfak ekranı" olarak ayarlı; satış yapamaz.';
    expect(translateText('en', msg)).not.toContain('Mutfak');
  });
});

describe('üye doğrulama e-postası', () => {
  const base = { to: 'a@example.com', business: 'Kafe', link: 'https://x/sadakat/eposta#k' };

  it('Türkçe metin eskisiyle bayt bayt aynı', () => {
    const old = {
      to: base.to,
      subject: 'Kafe: e-posta adresinizi doğrulayın',
      text: [
        'Merhaba,',
        '',
        'Kafe sadakat kartınıza bu e-posta adresi eklendi. Adresin size ait olduğunu doğrulamak için bağlantıyı açın:',
        base.link,
        '',
        'Bağlantı 7 gün geçerlidir. Bu isteği siz yapmadıysanız iletiyi yok sayın; adresiniz doğrulanmış sayılmaz ve size kampanya iletisi gönderilmez.',
      ].join('\n'),
    };
    expect(verificationMail(base)).toEqual(old);
    expect(verificationMail({ ...base, lang: 'tr' })).toEqual(old);
    expect(verificationMail({ ...base, business: '', lang: 'tr' }).subject).toBe('Sadakat kartı: e-posta adresinizi doğrulayın');
  });

  it.each(LANGS)('%s: konu ve gövde çevrilir, bağlantı ve işletme adı korunur', (l) => {
    const m = verificationMail({ ...base, lang: l });
    expect(m.subject).toContain('Kafe');
    expect(m.subject).not.toContain('doğrulayın');
    expect(m.text).toContain(base.link);
    expect(m.text).not.toContain('Merhaba');
  });
});

describe('dışa aktarım başlıkları', () => {
  const cols = [{ header: 'Tarih', value: (r: { d: string }) => r.d }, { header: 'Tutar (TL)', value: () => 1 }];

  it('Türkçe dosya tableFile ile bayt bayt aynı', () => {
    const a = localizedTableFile('tr', 'csv', 'x', 'Ödeme raporu', cols, [{ d: '2026-01-01' }], {}, ['Toplam', 1]);
    const b = tableFile('csv', 'x', 'Ödeme raporu', cols, [{ d: '2026-01-01' }], {}, ['Toplam', 1]);
    expect(a).toEqual(b);
  });

  it.each(LANGS)('%s: başlıklar ve toplam satırı çevrilir, dosya adı aynı', (l) => {
    const f = localizedTableFile(l, 'csv', 'x', 'Ödeme raporu', cols, [{ d: '2026-01-01' }], {}, ['Toplam', 1]);
    expect(f.filename).toBe('x.csv');
    const body = String(f.body);
    expect(body).toContain(t(l, 'Tarih'));
    expect(body).not.toContain('Tarih');
    expect(body).not.toContain('Toplam');
  });

  it('sadakat dosyaları: Türkçe varsayılanla aynı, diğer dillerde başlık çevrilir', () => {
    const rows = [{ name: 'Ali', kind: 'EARN', points: 5, amount: 1000, createdAt: new Date('2026-01-01T00:00:00Z'), status: 'SUCCESS', source: 'GIFT' as const, branchName: null, ticketNumber: null }];
    expect(historyFile(rows, 'csv', 'tr')).toBe(historyFile(rows, 'csv'));
    for (const l of LANGS) {
      const csv = String(historyFile(rows, 'csv', l));
      expect(csv).not.toContain('Müşteri');
      expect(csv).toContain('Ali');
      expect(csv).not.toContain('Hediye');
    }
    const card = [{ name: 'Ali', phone: '5', code: 'C', balance: 1, visitCount: 1, earnedTotal: 1, redeemedTotal: 0, lastVisitAt: null, createdAt: new Date('2026-01-01T00:00:00Z'), archivedAt: null, frozenAt: null, posWallet: null }];
    expect(cardsFile(card as never, 'csv', false, 'tr')).toBe(cardsFile(card as never, 'csv'));
    expect(String(cardsFile(card as never, 'csv', false, 'en'))).not.toContain('Etkin');
  });

  it('satış ekranı raporu: Türkçe aynı, diğer dillerde çevrilir', () => {
    const data = { rows: [{ name: 'C', phone: null, balance: 0, allowNegative: false, creditLimit: null, remainingLimit: null, overdueAmount: 0, lastEntryAt: null }], totals: { debt: 0, credit: 0, overdueAmount: 0 } };
    const tr = reportFile('accounts', data, 'csv', {});
    expect(reportFile('accounts', data, 'csv', {}, 'tr')).toEqual(tr);
    for (const l of LANGS) {
      const body = String(reportFile('accounts', data, 'csv', {}, l).body);
      expect(body).not.toContain('Eksiye izin yok');
      expect(body).not.toContain('Toplam');
    }
  });
});
