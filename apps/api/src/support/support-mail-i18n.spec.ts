import { TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { appName } from '../mail/mail';
import { supportReplyMail } from './support-mail';

const input = { name: 'Ayşe', number: 42, subject: 'Yazıcı', reply: 'Sorun giderildi.', link: 'https://ornek/panel/destek/1', canReplyByEmail: true };

describe('destek yanıtı e-postası dili', () => {
  it('Türkçe çıktı eskisiyle bayt bayt aynı (dil verilmeden ve tr ile)', () => {
    const subject = 'Destek talebiniz yanıtlandı (#42)';
    const how = 'Bu e-postayı yanıtlayarak ya da talep sayfasından yazışmaya devam edebilirsiniz.';
    const text = `Merhaba Ayşe,\n\n"Yazıcı" konulu destek talebiniz yanıtlandı:\n\nSorun giderildi.\n\n${how}\nhttps://ornek/panel/destek/1`;
    for (const m of [supportReplyMail(input), supportReplyMail(input, 'tr')]) {
      expect(m.subject).toBe(subject);
      expect(m.text).toBe(text);
      expect(m.html).toContain('Talebi aç');
      expect(m.html).toContain(`${appName()} destek ekibi`);
    }
    expect(supportReplyMail({ ...input, canReplyByEmail: false }).text).toContain('Yazışmaya talep sayfasından devam edebilirsiniz.');
    expect(supportReplyMail(input).html).toBe(supportReplyMail(input, 'tr').html);
  });

  it.each(TRANSLATED_LANGUAGES)('%s: konu ve gövde çevrilmiş, değerler korunmuş', (lang) => {
    const tr = supportReplyMail(input);
    const m = supportReplyMail(input, lang);
    expect(m.subject.trim()).not.toBe('');
    expect(m.subject).not.toBe(tr.subject);
    expect(m.subject).toContain('42');
    expect(m.text).not.toBe(tr.text);
    expect(m.text).toContain('Ayşe');
    expect(m.text).toContain('Yazıcı');
    expect(m.text).toContain('Sorun giderildi.');
    expect(m.html).not.toContain('Talebi aç');
  });
});
