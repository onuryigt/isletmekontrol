import { type Ask, askResults } from './approval-results';

const ask = (amount: number, o: Partial<Ask> = {}): Ask => ({ action: 'TREAT', amount, outcome: 'APPROVED', ruleOnly: true, remote: true, by: null, tunable: true, ms: 40_000, ...o });
const many = (n: number, amount: number, o: Partial<Ask> = {}) => Array.from({ length: n }, (_, i) => ask(amount, { by: 'kişi' + (i % 3), ...o }));

describe('onay kurallarının sonucu', () => {
  it('soru, ret, yanıtsız ve ortanca bekleme sayılır; kuralı hiç sormayan işlem yazılmaz', () => {
    const [r, ...rest] = askResults([ask(100, { ms: 10_000 }), ask(200, { ms: 30_000 }), ask(300, { outcome: 'REFUSED', ms: 90_000 }), ask(400, { outcome: 'UNANSWERED', ms: null })], { TREAT: 0, WASTE: 0 });
    expect(rest).toEqual([]);
    expect(r).toEqual({ action: 'TREAT', count: 4, approved: 2, refused: 1, unanswered: 1, medianSeconds: 30, suggest: null });
  });

  it('soruların yarısını kaldıran en küçük yuvarlak eşik önerilir', () => {
    const r = askResults([...many(15, 4_000), ...many(5, 9_000), ...many(8, 30_000)], { TREAT: 0 })[0];
    expect(r.suggest).toEqual({ threshold: 5_000, count: 15, amount: 60_000 });
  });

  it('önerilen eşiğin altında onaylanmamış tek istek varsa öneri yok; üstündekine dokunmaz', () => {
    expect(askResults([...many(20, 4_000), ask(4_500, { outcome: 'REFUSED' })], { TREAT: 0 })[0].suggest).toBeNull();
    expect(askResults([...many(20, 4_000), ask(4_500, { outcome: 'UNANSWERED' })], { TREAT: 0 })[0].suggest).toBeNull();
    expect(askResults([...many(20, 4_000), ask(5_000, { outcome: 'REFUSED' })], { TREAT: 0 })[0].suggest?.threshold).toBe(5_000);
  });

  it('az soruda, eşiği bilinmeyende, başka nedenle sorulanda ve para iadesinde öneri yok', () => {
    expect(askResults(many(19, 4_000), { TREAT: 0 })[0].suggest).toBeNull();
    expect(askResults(many(40, 4_000), {})[0].suggest).toBeNull();
    expect(askResults(many(40, 4_000, { ruleOnly: false }), { TREAT: 0 })[0].suggest).toBeNull();
    expect(askResults(many(40, 4_000, { tunable: false }), { TREAT: 0 })[0].suggest).toBeNull();
    expect(askResults(many(40, 4_000, { action: 'REFUND' }), { REFUND: 0 })[0].suggest).toBeNull();
  });

  it('şimdiki eşiğin altındaki eski sorular önerinin dayanağı olmaz', () => {
    const r = askResults([...many(50, 1_000), ...many(20, 12_000)], { TREAT: 10_000 })[0];
    expect(r.suggest).toEqual({ threshold: 15_000, count: 20, amount: 240_000 });
  });

  it('kasada PIN ile onaylanan isteğin reddi kaydedilmez; öneriye dayanak olmaz', () => {
    expect(askResults(many(60, 4_000, { remote: false }), { TREAT: 0 })[0]).toMatchObject({ count: 60, approved: 60, suggest: null });
  });

  it('isteklerin üçte ikisinden çoğu tek kişidense öneri yok; iki kişi eşit olmayan paylaşsa da öneri çıkar', () => {
    expect(askResults([...many(41, 4_000, { by: 'a' }), ...many(20, 4_000, { by: 'b' })], { TREAT: 0 })[0].suggest).toBeNull();
    expect(askResults([...many(40, 4_000, { by: 'a' }), ...many(20, 4_000, { by: 'b' })], { TREAT: 0 })[0].suggest).not.toBeNull();
  });
});
