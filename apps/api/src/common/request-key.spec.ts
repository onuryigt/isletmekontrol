import { canonicalJson, readRequestKey } from './request-key';

const KEY = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
const req = (over: object = {}) => ({ method: 'POST', headers: { 'idempotency-key': KEY }, route: { path: '/finance/expenses' }, params: {}, body: { a: 1 }, ...over });
const read = (over: object = {}) => readRequestKey(req(over) as never, () => undefined);

describe('istek anahtarı', () => {
  it('gövde özeti alan sırasına bakmaz; dizi sırası, boş değer ve tür fark eder', () => {
    expect(canonicalJson({ b: [1, { d: 'ş', c: null }], a: undefined })).toBe('{"b":[1,{"c":null,"d":"ş"}]}');
    expect(canonicalJson({ x: 1, y: { p: 2, q: 3 } })).toBe(canonicalJson({ y: { q: 3, p: 2 }, x: 1 }));
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
    expect(canonicalJson({ a: null })).not.toBe(canonicalJson({}));
    expect(canonicalJson({ a: '1' })).not.toBe(canonicalJson({ a: 1 }));
    // Alan adı ve değer birbirine karışmaz.
    expect(canonicalJson({ 'a":1,"b': 2 })).not.toBe(canonicalJson({ a: 1, b: 2 }));
  });

  it('başlık yoksa anahtar yoktur; gövdesiz istek boş gövdeyle aynıdır', () => {
    expect(read({ headers: {} })).toBeUndefined();
    expect(read({ body: undefined })!.bodyHash).toBe(read({ body: {} })!.bodyHash);
  });

  it('anahtar ve yol küçük harfe çevrilir; yol parametresi yola girer', () => {
    expect(read()).toMatchObject({ key: KEY.toLowerCase(), route: 'POST /finance/expenses' });
    expect(read({ route: { path: '/finance/recurring-costs/occurrences/:id/pay' }, params: { id: KEY } })!.route).toBe(
      `POST /finance/recurring-costs/occurrences/${KEY.toLowerCase()}/pay`,
    );
  });

  it('UUID olmayan başlık reddedilir', () => {
    for (const bad of ['', ' ', 'abc', `${KEY}x`, `${KEY}, ${KEY}`, [KEY]]) expect(() => read({ headers: { 'idempotency-key': bad } })).toThrow('İstek anahtarı geçersiz');
  });
});
