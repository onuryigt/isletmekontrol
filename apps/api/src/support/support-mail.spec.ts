import { bareAddress, parseReplyAddress, replyAddress, stripQuoted } from './support-mail';

describe('destek e-postası yardımcıları', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('yanıt adresi yalnız sürücü açık ve adres verilmişse kurulur; geri çözülür', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const secret = 'a1b2c3d4e5f60718293a';
    expect(replyAddress(id, secret)).toBeNull();
    process.env.SUPPORT_INBOUND_DRIVER = 'webhook';
    expect(replyAddress(id, secret)).toBeNull();
    process.env.SUPPORT_REPLY_ADDRESS = 'destek@ornek.test';
    const addr = replyAddress(id, secret)!;
    expect(addr).toBe('destek+0f8fad5bd9cb469fa16570867728950ea1b2c3d4e5f60718293a@ornek.test');
    expect(addr.split('@')[0].length).toBeLessThanOrEqual(64);
    expect(parseReplyAddress(addr.toUpperCase())).toEqual({ ticketId: id, secret });
    expect(parseReplyAddress('destek@ornek.test')).toBeNull();
  });

  it('gönderen adresini ve alıntısız metni ayıklar', () => {
    expect(bareAddress('Ayşe Yılmaz <Ayse@Ornek.Test>')).toBe('ayse@ornek.test');
    expect(bareAddress(' kisi@ornek.test ')).toBe('kisi@ornek.test');
    expect(stripQuoted('Tamam, oldu.\r\n\r\nOn Mon, Destek wrote:\r\n> eski')).toBe('Tamam, oldu.');
    expect(stripQuoted('Satır 1\n> alıntı\nSatır 2')).toBe('Satır 1\nSatır 2');
  });
});
