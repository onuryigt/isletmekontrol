import { absoluteLink, digestMail, escapeHtml, invitationMail, notificationMail, passwordResetMail } from './templates';

describe('e-posta şablonları', () => {
  it('parola sıfırlama: bağlantı hem metinde hem düğmede', () => {
    const m = passwordResetMail({ name: 'Ayşe', link: 'https://ornek.app/sifre-yenile#abc' });
    expect(m.subject).toBe('Parola sıfırlama');
    expect(m.text).toContain('Merhaba Ayşe');
    expect(m.text).toContain('https://ornek.app/sifre-yenile#abc');
    expect(m.html).toContain('href="https://ornek.app/sifre-yenile#abc"');
    expect(m.html).toContain('lang="tr"');
  });

  it('davet: hesap, davet eden, rol ve son gün', () => {
    const m = invitationMail({
      accountName: 'Kahve Evi',
      inviterName: 'Mehmet',
      roleName: 'Şube Müdürü',
      link: 'https://ornek.app/davet#t',
      expiresAt: new Date('2026-12-18T10:00:00Z'),
    });
    expect(m.subject).toBe('Kahve Evi hesabına davet edildiniz');
    expect(m.text).toContain('Mehmet, sizi');
    expect(m.text).toContain('"Şube Müdürü"');
    expect(m.text).toContain('18 Aralık 2026');
    expect(m.html).toContain('href="https://ornek.app/davet#t"');
  });

  it('kullanıcıdan gelen metin HTML olarak kaçırılır', () => {
    expect(escapeHtml('<b>"x" & \'y\'</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
    const m = notificationMail({ name: 'Ali <script>', item: { title: 'Görev: <img src=x>', body: null, link: '/panel/gorevler' } });
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('<img src=x>');
    expect(m.html).toContain('&lt;img src=x&gt;');
  });

  it('uygulama içi bağlantı tam adrese çevrilir', () => {
    expect(absoluteLink('/panel?gun=1', 'https://ornek.app')).toBe('https://ornek.app/panel?gun=1');
    expect(absoluteLink('panel', 'https://ornek.app')).toBe('https://ornek.app/panel');
    expect(absoluteLink('https://baska.app/x', 'https://ornek.app')).toBe('https://baska.app/x');
    expect(absoluteLink(null)).toBeNull();
  });

  it('özet: sayı, saat ve her bildirim', () => {
    const m = digestMail({
      name: 'Ayşe',
      timeZone: 'Europe/Istanbul',
      items: [
        { title: 'Vardiya değişti', body: 'Cumartesi 09:00\nPazar 10:00', link: '/vardiya', createdAt: new Date('2026-12-11T21:30:00Z') },
        { title: 'Yeni görev', body: null, link: null, createdAt: new Date('2026-12-12T01:05:00Z') },
      ],
    });
    expect(m.subject).toBe('Sessiz saatlerde 2 bildirim geldi');
    expect(m.text).toContain('00:30 · Vardiya değişti');
    expect(m.text).toContain('04:05 · Yeni görev');
    expect(m.html).toContain('Cumartesi 09:00<br>Pazar 10:00');
    expect(m.text).toContain('  Cumartesi 09:00\n  Pazar 10:00');
  });

  it('tek bildirimlik özetin konusu bildirimin başlığıdır', () => {
    expect(digestMail({ name: 'A', items: [{ title: 'Yeni görev', body: null, link: null }] }).subject).toBe('Yeni görev');
  });
});
