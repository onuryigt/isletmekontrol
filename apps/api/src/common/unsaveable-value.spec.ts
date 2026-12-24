import { Prisma } from '@prisma/client';

import { shorten } from './shorten';
import { rejectedValue } from './unsaveable-value';

const clientVersion = Prisma.prismaVersion.client;
const validation = (message: string) => new Prisma.PrismaClientValidationError(message, { clientVersion });
const unknown = (message: string) => new Prisma.PrismaClientUnknownRequestError(message, { clientVersion });
const known = (code: string, message: string, meta?: Record<string, unknown>) => new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion, meta });

describe('istekteki saklanamayan değer', () => {
  const nul = { body: { title: 'a\0' } };

  it('sıfır baytı ve yarım karakter hatanın her biçiminde alanıyla bulunur', () => {
    const errors = [
      unknown('PostgresError { code: "22021", message: "invalid byte sequence" }'),
      unknown('PostgresError { code: "22P05", message: "unsupported Unicode escape sequence" }'),
      known('P2010', 'Raw query failed.', { code: '22021', message: 'ERROR: invalid byte sequence' }),
      known('InvalidArg', 'tx.task.create(\nunexpected end of hex escape at line 1 column 242'),
      validation('{ values: "x" }\n\nInvalid value for argument `parameters`: lone leading surrogate in hex escape at line 1. Expected JSON String.'),
    ];
    for (const e of errors) {
      expect(rejectedValue(e, nul)).toMatchObject({ statusCode: 400, code: 'TEXT_INVALID', field: 'title' });
      expect(rejectedValue(e, { body: {}, query: { q: 'x\ud83c' } })).toMatchObject({ field: 'q' });
      // İstekte böyle bir değer yoksa hata sunucunundur.
      expect(rejectedValue(e, { body: { title: 'Pizza 🍕' } })).toBeNull();
    }
    expect(rejectedValue(errors[0], { body: { ek: { ['a\0']: 1 } } })).toMatchObject({ field: 'ek' });
    expect(rejectedValue(known('P2010', 'Raw query failed.', { code: '42601' }), nul)).toBeNull();
  });

  it('boş bırakılamayan alana gelen null, hata yalnız ilişkiyi suçlasa da bulunur', () => {
    const create = validation('\nInvalid `tx.task.create()` invocation in\n/x.ts:9\n{ data: { title: "x", description: null, urgent: null } }\n\nArgument `account` is missing.');
    expect(rejectedValue(create, { body: { description: null, urgent: null } })).toMatchObject({ code: 'VALUE_REQUIRED', field: 'urgent' });
    // Null kabul eden alan suçlanmaz; asıl kusur sunucudadır.
    expect(rejectedValue(create, { body: { description: null } })).toBeNull();
    const update = validation('\nInvalid `tx.task.update()` invocation in\n\nArgument `urgent` must not be null.');
    expect(rejectedValue(update, { body: { rows: [{ urgent: false }, { urgent: null }] } })).toMatchObject({ field: 'rows.1.urgent' });
    expect(rejectedValue(update, { body: { urgent: true } })).toBeNull();
    // Hata iletisi isteğin verisini basar; veri metin hatası sanılmaz.
    expect(rejectedValue(validation('{ title: "hex escape" }\n\nArgument `account` is missing.'), nul)).toBeNull();
  });

  it('kısaltma emojinin yarısını bırakmaz', () => {
    expect([shorten('ab🍕', 3), shorten('ab🍕', 4), shorten('ab', 9)]).toEqual(['ab', 'ab🍕', 'ab']);
  });
});
