/** Yerel merkez imzaları (docs/pos-cevrimdisi.md §23.6): kanonik gövde, taşıma ve işlem anahtarı, işlem imzası, adres bildirimi. */
import { canonicalJson, deviceKey, isPrivateIpv4, opKey, opMessage, parseHubReport, restoreTmp, signOp, sigMatches, TMP_LINE, type OpToSign } from './hub.sign';

/** Taşıma sırrı: 0..31 baytları; işlem sırrı: 32..63 baytları. */
const secret = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const opSecret = Buffer.from(Array.from({ length: 32 }, (_, i) => 32 + i));
const terminalId = '11111111-1111-4111-8111-111111111111';
const op: OpToSign = {
  opId: '22222222-2222-4222-8222-222222222222',
  ticketId: '33333333-3333-4333-8333-333333333333',
  kind: 'COMMAND',
  membershipId: '44444444-4444-4444-8444-444444444444',
  body: { clientOpId: '22222222-2222-4222-8222-222222222222', version: 3, offline: true, type: 'ADD_ITEM', menuItemId: '55555555-5555-4555-8555-555555555555', quantity: 2, note: 'Acısız', options: [{ b: 1, a: 'x' }] },
};

describe('yerel merkez imzası', () => {
  it('ortak vektör (kasa ve satış ekranı aynı sonucu vermeli)', () => {
    expect(secret.toString('base64url')).toBe('AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8');
    expect(opSecret.toString('base64url')).toBe('ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8');
    // Taşıma anahtarı (yerel ağ isteği) değişmedi.
    expect(deviceKey(secret, terminalId).toString('base64url')).toBe(VECTOR.deviceKey);
    const key = opKey(opSecret, terminalId);
    expect(key.toString('base64url')).toBe(VECTOR.opKey);
    expect(opKey(opSecret, terminalId.toUpperCase()).equals(key)).toBe(true);
    expect(opMessage(op)).toBe(VECTOR.message);
    expect(signOp(key, op)).toBe(VECTOR.sig);
  });

  it('işlem anahtarı taşıma anahtarından ayrıdır: taşıma sırrını bilen ana kasa işlem imzası üretemez', () => {
    const sig = signOp(opKey(opSecret, terminalId), op);
    expect(sigMatches(deviceKey(secret, terminalId), op, sig)).toBe(false);
    expect(sigMatches(opKey(secret, terminalId), op, sig)).toBe(false);
    expect(deviceKey(opSecret, terminalId).equals(opKey(opSecret, terminalId))).toBe(false);
  });

  it('geçici kalem kimliği: ekleme işlemi ve sıra numarası', () => {
    expect(TMP_LINE.exec('tmp-22222222-2222-4222-8222-222222222222')?.slice(1, 3)).toEqual(['22222222-2222-4222-8222-222222222222', undefined]);
    expect(TMP_LINE.exec('tmp-22222222-2222-4222-8222-222222222222-2')?.slice(1, 3)).toEqual(['22222222-2222-4222-8222-222222222222', '2']);
    expect(TMP_LINE.test('tmp-22222222-2222-4222-8222-222222222222-1234')).toBe(false);
  });

  it('kanonik gövde: anahtarlar sıralı, boşluksuz, undefined yazılmaz, dizi sırası korunur', () => {
    expect(canonicalJson({ b: [2, 1, { z: null, a: undefined }], a: 'ş"' })).toBe('{"a":"ş\\"","b":[2,1,{"z":null}]}');
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
  });

  it('zarf alanları (sürüm, kasada basıldı, saat, geçici numara) imzayı değiştirmez; içerik değiştirir', () => {
    const key = opKey(opSecret, terminalId);
    const sig = signOp(key, op);
    expect(sigMatches(key, { ...op, body: { ...op.body, version: 9, localPrinted: ['DRAWER'], clientAt: '2026-01-01T00:00:00.000Z', tempNumber: 4 } }, sig)).toBe(true);
    expect(sigMatches(key, { ...op, body: { ...op.body, quantity: 3 } }, sig)).toBe(false);
    expect(sigMatches(key, { ...op, membershipId: '66666666-6666-4666-8666-666666666666' }, sig)).toBe(false);
    expect(sigMatches(key, { ...op, ticketId: '77777777-7777-4777-8777-777777777777' }, sig)).toBe(false);
    expect(sigMatches(key, { ...op, opId: op.opId.toUpperCase() }, sig)).toBe(true);
  });

  it('başka cihazın anahtarı ya da başka şube sırrı tutmaz', () => {
    const sig = signOp(opKey(opSecret, terminalId), op);
    expect(sigMatches(opKey(opSecret, '88888888-8888-4888-8888-888888888888'), op, sig)).toBe(false);
    expect(sigMatches(opKey(Buffer.alloc(32, 7), terminalId), op, sig)).toBe(false);
    expect(sigMatches(opKey(opSecret, terminalId), op, 'kısa')).toBe(false);
  });

  it('sunucunun verdiği kalem kimliği imza anındaki tmp-… değerine geri çevrilir', () => {
    const real = '99999999-9999-4999-8999-999999999999';
    const tmp = 'tmp-22222222-2222-4222-8222-222222222222';
    const key = opKey(opSecret, terminalId);
    const signed = { ...op, body: { clientOpId: op.opId, version: 1, type: 'SET_QUANTITY', lineId: tmp, quantity: 2 } };
    const sig = signOp(key, signed);
    const sent = { ...signed, body: { ...signed.body, lineId: real } };
    expect(sigMatches(key, sent, sig)).toBe(false);
    expect(sigMatches(key, { ...sent, body: restoreTmp(sent.body, new Map([[real, tmp]])) as Record<string, unknown> }, sig)).toBe(true);
  });

  it('adres bildirimi yalnız özel ağ IPv4 adreslerini ve geçerli kapıyı alır', () => {
    expect(parseHubReport(undefined)).toBeNull();
    expect(parseHubReport({ addresses: ['192.168.1.20', '8.8.8.8', '10.0.0.5', '172.31.2.3', '172.32.0.1', '192.168.1.20', '192.168.001.1', 'x'], port: 47820, epoch: 2 }))
      .toEqual({ addresses: ['192.168.1.20', '10.0.0.5', '172.31.2.3'], port: 47820, epoch: 2 });
    expect(parseHubReport({ addresses: 'a', port: 80 })).toEqual({ addresses: [], port: null, epoch: null });
    expect(isPrivateIpv4('192.168.1.256')).toBe(false);
  });
});

const VECTOR = {
  deviceKey: 'FMD-ZeL0zyqV2IKszvCWR4xf_LSEzCzwaWQ8detuSo0',
  opKey: 'tynMv7rQVlA-_MAgAc50Nd4d5HLqZ3XDPunytRSeQuo',
  message: '22222222-2222-4222-8222-222222222222|33333333-3333-4333-8333-333333333333|COMMAND|44444444-4444-4444-8444-444444444444|e0201e6db717723fd2bc6d76e8b874d69b822b50f465656695ba07ba0a642021',
  sig: 'HKRdFixUM6nFwkAIRa5saVdmOgPoXPunOz8BpkXXjRU',
};
