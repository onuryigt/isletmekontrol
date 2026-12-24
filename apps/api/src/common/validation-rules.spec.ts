import 'reflect-metadata';

import { ValidationPipe } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsString, ValidateNested } from 'class-validator';

import { rememberValidationRules } from './validation-rules';

/** Başka bir uçtaki kural sınıfı; kaç kez "bu sınıftan mı türüyor" diye sorulduğunu sayar. */
class Unrelated {
  static asked = 0;
  static [Symbol.hasInstance]() {
    Unrelated.asked += 1;
    return false;
  }
  @IsString() name!: string;
}

class Base {
  @IsInt() row!: number;
}
class Row extends Base {
  @IsString() name!: string;
}
class FileDto {
  @ValidateNested({ each: true }) @Type(() => Row) rows!: Row[];
}

describe('istek denetimi', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const check = (value: unknown, metatype: new () => object = FileDto) => pipe.transform(value, { type: 'body', metatype });
  const messages = (value: unknown, metatype?: new () => object) => check(value, metatype).then(() => [], (e) => e.getResponse().message);

  // Kural sayısı kadar soru × satır sayısı: 5.000 satırlık dosyada sunucu saniyelerce başka isteğe yanıt vermiyordu.
  it('binlerce satırlık dosyada her satır için bütün kural sınıfları yeniden taranmaz', async () => {
    rememberValidationRules();
    Unrelated.asked = 0;
    const file = await check({ rows: Array.from({ length: 2_000 }, (_, i) => ({ row: i, name: `Ürün ${i}` })) });
    expect(file.rows).toHaveLength(2_000);
    expect(Unrelated.asked).toBeLessThan(10);
  });

  it('kurallar aynen uygulanır: miras alınan, yabancı ve sonradan eklenen alan', async () => {
    rememberValidationRules();
    expect(await messages({ rows: [{ row: 1, name: 'a' }, { row: 'x', name: 'b' }, { row: 3, name: 4, price: 1 }] })).toEqual([
      'rows.1.row must be an integer number',
      'rows.2.property price should not exist',
      'rows.2.name must be a string',
    ]);
    class Late {
      declare a: string;
      declare b?: string;
    }
    IsString()(Late.prototype, 'a');
    expect(await messages({ a: 'x' }, Late)).toEqual([]);
    IsString()(Late.prototype, 'b');
    expect(await messages({ a: 'x' }, Late)).toEqual(['b must be a string']);
  });
});
