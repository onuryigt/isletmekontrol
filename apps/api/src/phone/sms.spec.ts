import { DisabledSmsSender, LogSmsSender, maskPhone, MemorySmsSender, NetgsmSmsSender, SmsSendError, smsSenderFromEnv } from './sms';

function fakeFetch(status: number, body: string) {
  const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
  const fn = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    calls.push({ url, init });
    return { status, text: async () => body };
  };
  return { fn, calls };
}

describe('SMS sürücüleri', () => {
  it('ortamdan seçilir; netgsm ayarları eksikse başlamaz', () => {
    expect(smsSenderFromEnv({})).toBeInstanceOf(DisabledSmsSender);
    expect(smsSenderFromEnv({ SMS_DRIVER: 'log' })).toBeInstanceOf(LogSmsSender);
    expect(smsSenderFromEnv({ SMS_DRIVER: 'log' }).enabled).toBe(true);
    expect(() => smsSenderFromEnv({ SMS_DRIVER: 'netgsm', NETGSM_USERCODE: '850', NETGSM_PASSWORD: 'x' })).toThrow(/NETGSM_HEADER/);
    const n = smsSenderFromEnv({ SMS_DRIVER: 'netgsm', NETGSM_USERCODE: '850', NETGSM_PASSWORD: 'x', NETGSM_HEADER: 'ISLETME' });
    expect(n).toBeInstanceOf(NetgsmSmsSender);
    expect(() => smsSenderFromEnv({ SMS_DRIVER: 'twilio' })).toThrow(/SMS_DRIVER/);
  });

  it('kapalı sürücü göndermez', async () => {
    await expect(new DisabledSmsSender().send()).rejects.toBeInstanceOf(SmsSendError);
  });

  it('numara günlükte maskelenir', () => {
    expect(maskPhone('905321234567')).toBe('90532*****67');
  });

  it('bellek sürücüsü son kodu bulur ve istenince hata verir', async () => {
    const m = new MemorySmsSender();
    await m.send({ to: '905321234567', text: 'Kod: 123456.' });
    expect(m.lastCode('905321234567')).toBe('123456');
    m.failNext = true;
    await expect(m.send({ to: '905321234567', text: 'x' })).rejects.toBeInstanceOf(SmsSendError);
    expect(m.sent).toHaveLength(1);
  });

  describe('Netgsm', () => {
    const cfg = { usercode: '8501234567', password: 'gizli', header: 'ISLETME' };

    it('OTP ucuna temel kimlikle, yerel numarayla gönderir', async () => {
      const f = fakeFetch(200, JSON.stringify({ code: '00', description: 'success', jobid: '17377215342605050417149344' }));
      const out = await new NetgsmSmsSender(cfg, f.fn).send({ to: '905321234567', text: 'Kod 123456' });
      expect(out.messageId).toBe('17377215342605050417149344');
      expect(f.calls[0].url).toBe('https://api.netgsm.com.tr/sms/rest/v2/otp');
      expect(f.calls[0].init.method).toBe('POST');
      expect(f.calls[0].init.headers.Authorization).toBe(`Basic ${Buffer.from('8501234567:gizli').toString('base64')}`);
      expect(JSON.parse(f.calls[0].init.body)).toEqual({ msgheader: 'ISLETME', msg: 'Kod 123456', no: '5321234567' });
    });

    it('hata kodları anlaşılır mesaja çevrilir; ayar hataları kalıcı sayılır', async () => {
      const header = fakeFetch(406, JSON.stringify({ code: '41', description: 'invalid header' }));
      const e1 = await new NetgsmSmsSender(cfg, header.fn).send({ to: '905321234567', text: 'x' }).catch((e) => e);
      expect(e1).toBeInstanceOf(SmsSendError);
      expect(e1.message).toMatch(/Gönderici adı/);
      expect(e1.providerCode).toBe('41');
      expect(e1.permanent).toBe(true);

      const system = fakeFetch(200, JSON.stringify({ code: '100' }));
      const e2 = await new NetgsmSmsSender(cfg, system.fn).send({ to: '905321234567', text: 'x' }).catch((e) => e);
      expect(e2.permanent).toBe(false);

      const html = fakeFetch(502, '<html>Bad gateway</html>');
      await expect(new NetgsmSmsSender(cfg, html.fn).send({ to: '905321234567', text: 'x' })).rejects.toThrow(/okunamadı/);

      const down = async () => {
        throw new Error('ECONNREFUSED');
      };
      await expect(new NetgsmSmsSender(cfg, down).send({ to: '905321234567', text: 'x' })).rejects.toThrow(/ulaşılamadı/);
    });
  });
});
