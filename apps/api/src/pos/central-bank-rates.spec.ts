import { CentralBankRates, parseCentralBank } from './central-bank-rates';

const row = (code: string, unit: number, forex: string, note: string) => `<Currency CrossOrder="0" Kod="${code}" CurrencyCode="${code}">
  <Unit>${unit}</Unit><Isim>X</Isim><CurrencyName>X</CurrencyName><ForexBuying>${forex}</ForexBuying><ForexSelling>99</ForexSelling><BanknoteBuying>${note}</BanknoteBuying><BanknoteSelling>99</BanknoteSelling></Currency>`;
const sheet = (...rows: string[]) => `<?xml version="1.0" encoding="UTF-8"?>\n<Tarih_Date Tarih="04.09.2026" Date="09/04/2026" Bulten_No="2026/166">${rows.join('\n')}</Tarih_Date>`;
const reply = (body: string, status = 200) => new Response(body, { status });

describe('Merkez Bankası kurları', () => {
  it('efektif alış okunur, yoksa döviz alış; birim 100 ise bire indirilir; tanınmayan döviz atlanır', () => {
    expect(parseCentralBank(sheet(row('USD', 1, '48.2326', '48.1988'), row('RUB', 1, '0.6012', ''), row('SEK', 100, '512.34', '511.98'), row('JPY', 100, '30.7757', '30.6618')))).toEqual({
      date: '2026-09-04', rates: [{ code: 'USD', rate: 48.1988 }, { code: 'RUB', rate: 0.6012 }, { code: 'SEK', rate: 5.1198 }],
    });
  });

  it.each(['', '<html>bakım</html>', sheet(), sheet(row('USD', 1, 'x', '')), sheet(row('USD', 0, '48', '48'))])('okunamayan liste reddedilir (%#)', (xml) => {
    expect(() => parseCentralBank(xml)).toThrow();
  });

  it('yarım saat içinde yeniden sorulmaz; ulaşılamazsa hata verir ve sonraki istek yeniden dener', async () => {
    const bank = new CentralBankRates();
    const ask = jest.fn().mockResolvedValueOnce(reply('x', 503)).mockResolvedValue(reply(sheet(row('USD', 1, '48', '47'))));
    bank.fetch = ask;
    await expect(bank.today()).rejects.toMatchObject({ status: 503 });
    expect((await bank.today()).rates).toEqual([{ code: 'USD', rate: 47 }]);
    await bank.today();
    expect(ask).toHaveBeenCalledTimes(2);
    await bank.today(Date.now() + 31 * 60_000).catch(() => undefined);
    expect(ask).toHaveBeenCalledTimes(3);
  });
});
