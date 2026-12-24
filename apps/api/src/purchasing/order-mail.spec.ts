import { createServer } from 'node:net';

import { MailProviderError, SmtpMailSender } from '../mail/providers';
import { classifyMailError, mailStatus, STALE_SENDING_MS, withTimeout } from './order-mail';

describe('sipariş postası', () => {
  it('gitmediği kesin olan hata ile sonucu bilinmeyen hatayı ayırır', () => {
    expect(classifyMailError(new MailProviderError('X', 422))).toBe('REJECTED');
    expect(classifyMailError(new MailProviderError('X', 502))).toBe('NO_ANSWER');
    expect(classifyMailError(Object.assign(new Error(), { code: 'EENVELOPE', responseCode: 550 }))).toBe('REJECTED');
    expect(classifyMailError(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))).toBe('UNREACHABLE');
    expect(classifyMailError(Object.assign(new Error(), { code: 'ETIMEDOUT' }))).toBe('NO_ANSWER');
    expect(classifyMailError(new Error('?'))).toBe('NO_ANSWER');
  });

  it('SMTP sunucusuna hiç bağlanılamadıysa posta gitmemiştir; bağlantı sonradan koptuysa sonuç belirsizdir', async () => {
    const failure = async (port: number) => {
      const sender = new SmtpMailSender({ host: '127.0.0.1', port, secure: false, from: { email: 'a@x.test' } });
      return classifyMailError(await sender.send({ to: 'b@y.test', subject: 'x', text: 'x' }).then(() => null, (e: unknown) => e));
    };
    const replies: [RegExp, string][] = [[/^EHLO|^MAIL|^RCPT/, '250 ok\r\n'], [/^DATA/, '354 go\r\n']];
    const server = createServer((c) => {
      c.write('220 hazir\r\n');
      c.on('data', (d) => {
        const reply = replies.find(([re]) => re.test(d.toString()));
        if (reply) c.write(reply[1]);
        else c.destroy();
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as { port: number };
    expect(await failure(port)).toBe('NO_ANSWER');
    await new Promise((done) => server.close(done));
    expect(await failure(port)).toBe('UNREACHABLE');
  });

  it('yarıda kalan gönderim süresi dolunca belirsiz sayılır', () => {
    const now = new Date('2027-03-01T12:00:00Z');
    const m = (ago: number, status = 'SENDING') => mailStatus({ status, createdAt: new Date(now.getTime() - ago) }, now);
    expect([m(1000), m(STALE_SENDING_MS + 1), m(STALE_SENDING_MS + 1, 'SENT')]).toEqual(['SENDING', 'UNKNOWN', 'SENT']);
  });

  it('yanıt vermeyen gönderim beklenmez', async () => {
    await expect(withTimeout(new Promise(() => undefined), 5)).rejects.toThrow('süresi doldu');
    await expect(withTimeout(Promise.resolve(1), 5000)).resolves.toBe(1);
  });
});
