import { recommendModules, THRESHOLDS } from './market-recommend';

const none = { activeMembers: 1, salesFileImports: 0, incomingEInvoices: 0, posTickets: 0 };
const allOff = () => true;
const allOnSale = () => true;

describe('kullanıma göre önerilen paket', () => {
  it('eşiğin altındaki sinyal öneri üretmez', () => {
    expect(recommendModules(none, allOff, allOnSale)).toEqual([]);
    expect(recommendModules({ ...none, salesFileImports: THRESHOLDS.salesFileImports - 1 }, allOff, allOnSale)).toEqual([]);
  });

  it('gerekçe sayıyı yazar; eşiği en çok aşan önce gelir', () => {
    const r = recommendModules({ activeMembers: 6, salesFileImports: 12, incomingEInvoices: 5, posTickets: 0 }, allOff, allOnSale);
    expect(r.map((x) => x.key)).toEqual(['POS_HUB', 'BONUS', 'STOCK']);
    expect(r[0].reason).toContain('12 kez dosyayla');
    expect(r[0].label).toBeTruthy();
  });

  it('açık ya da satışa kapalı paket önerilmez', () => {
    const s = { ...none, incomingEInvoices: 50, activeMembers: 20 };
    expect(recommendModules(s, (k) => k !== 'STOCK', allOnSale).map((x) => x.key)).toEqual(['BONUS']);
    expect(recommendModules(s, allOff, (k) => k !== 'BONUS').map((x) => x.key)).toEqual(['STOCK']);
  });
});
