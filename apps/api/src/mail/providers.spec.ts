import { BrevoMailSender, formatAddress, MailProviderError, parseAddress, PostmarkMailSender, ResendMailSender, SmtpMailSender, SmtpTransport } from './providers';

const msg = { to: 'ayse@ornek.app', subject: 'Konu', text: 'Metin', html: '<p>Metin</p>' };
const from = { email: 'bildirim@ornek.app', name: 'İşletme Paneli' };

function fakeFetch(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response('{}', { status });
  }) as unknown as typeof fetch;
  return { calls, impl, body: (i = 0) => JSON.parse(String(calls[i].init.body)), headers: (i = 0) => calls[i].init.headers as Record<string, string> };
}

describe('adres', () => {
  it('ad ve adresi ayırır', () => {
    expect(parseAddress('İşletme Paneli <bildirim@ornek.app>')).toEqual(from);
    expect(parseAddress('bildirim@ornek.app')).toEqual({ email: 'bildirim@ornek.app' });
    expect(parseAddress('adres değil')).toBeNull();
    expect(formatAddress(from)).toBe('"İşletme Paneli" <bildirim@ornek.app>');
  });
});

describe('e-posta sağlayıcıları (sahte istekle)', () => {
  it('Resend', async () => {
    const f = fakeFetch();
    await new ResendMailSender({ apiKey: 'anahtar', from, replyTo: 'destek@ornek.app' }, f.impl).send(msg);
    expect(f.calls[0].url).toBe('https://api.resend.com/emails');
    expect(f.headers().Authorization).toBe('Bearer anahtar');
    expect(f.body()).toMatchObject({ to: ['ayse@ornek.app'], subject: 'Konu', text: 'Metin', html: '<p>Metin</p>', reply_to: 'destek@ornek.app' });
    expect(f.body().from).toContain('bildirim@ornek.app');
  });

  it('Postmark', async () => {
    const f = fakeFetch();
    await new PostmarkMailSender({ serverToken: 'jeton', from, stream: 'outbound' }, f.impl).send(msg);
    expect(f.calls[0].url).toBe('https://api.postmarkapp.com/email');
    expect(f.headers()['X-Postmark-Server-Token']).toBe('jeton');
    expect(f.body()).toMatchObject({ To: 'ayse@ornek.app', Subject: 'Konu', TextBody: 'Metin', HtmlBody: '<p>Metin</p>', MessageStream: 'outbound' });
  });

  it('Brevo', async () => {
    const f = fakeFetch();
    await new BrevoMailSender({ apiKey: 'anahtar', from }, f.impl).send(msg);
    expect(f.calls[0].url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(f.headers()['api-key']).toBe('anahtar');
    expect(f.body()).toMatchObject({ sender: { email: 'bildirim@ornek.app', name: 'İşletme Paneli' }, to: [{ email: 'ayse@ornek.app' }], textContent: 'Metin' });
  });

  it('başarısız yanıtta hata verir, anahtarı mesaja yazmaz', async () => {
    const f = fakeFetch(401);
    const err = await new ResendMailSender({ apiKey: 'gizli-anahtar', from }, f.impl).send(msg).catch((e) => e);
    expect(err).toBeInstanceOf(MailProviderError);
    expect(err.status).toBe(401);
    expect(String(err.message)).not.toContain('gizli-anahtar');
  });

  it('SMTP', async () => {
    const sent: unknown[] = [];
    const transport: SmtpTransport = { sendMail: async (m) => void sent.push(m) };
    await new SmtpMailSender({ host: 'smtp.ornek.app', port: 587, secure: false, from }, transport).send(msg);
    expect(sent[0]).toMatchObject({ to: 'ayse@ornek.app', subject: 'Konu', text: 'Metin', html: '<p>Metin</p>' });
  });
});
