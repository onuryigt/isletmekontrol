import { compareStatement } from './reconcile';

const row = { externalId: '0001', total: 2501, cancelled: false };
const local = { externalId: row.externalId, status: 'PENDING', localTotal: 2501, paid: false, stopped: false, conflict: false, waiting: false };
describe('Yemek platformu karşılaştırma kararları', () => {
  it.each(['REJECTED', 'FAILED', 'CANCELLED'])('%s yerel kapanışı platform durumuyla karşılaştırır', status => {
    expect(compareStatement(row, { ...local, status }).issues).toEqual(['LOCAL_CANCEL']);
    expect(compareStatement({ ...row, cancelled: true }, { ...local, status }).issues).toEqual([]);
  });
  it('teslim sonrası iptal ve bir kuruş farkını birlikte gösterir', () => {
    const result = compareStatement({ ...row, cancelled: true }, { ...local, status: 'DELIVERED', localTotal: 2500, paid: true });
    expect(result.issues).toEqual(['TOTAL', 'MISSED_CANCEL', 'REVIEW_REFUND']);
  });
  it('çelişen kaydı veya eksik adisyon tutarını eşleşmiş saymaz', () => {
    expect(compareStatement(row, { ...local, conflict: true }).issues).toEqual(['CONFLICT']);
    expect(compareStatement(row, { ...local, localTotal: null }).issues).toEqual(['CONFLICT']);
  });
  it('ödeme alındıysa iptal kaydı gelse de iade kontrolü ister', () => {
    expect(compareStatement({ ...row, cancelled: true }, { ...local, stopped: true, paid: true }).issues)
      .toEqual(['CANCEL_PENDING','REVIEW_REFUND']);
  });
  it('erken iptal ve henüz alınmamış sipariş farklı sonuç verir', () => {
    const empty = { ...local, status: null, localTotal: null };
    expect(compareStatement(row, { ...empty, stopped: true }).issues).toEqual(['LOCAL_CANCEL']);
    expect(compareStatement({ ...row, cancelled: true }, { ...empty, stopped: true }).issues).toEqual(['STOP_ONLY']);
    expect(compareStatement({ ...row, cancelled: true }, { ...empty, waiting: true }).issues).toEqual(['MISSED_CANCEL']);
  });
});
