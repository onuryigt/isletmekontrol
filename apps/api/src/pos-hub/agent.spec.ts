import { BadRequestException, HttpException, UnauthorizedException } from '@nestjs/common';

import { agentStatus } from './agent-status';
import { agentFiles } from './agents.service';
import { errorGuide, guideFor } from './error-guide';
import { countOf, describeError, wantsDryRun } from './source-events';
import { buildZip, crc32, readZip } from './zip';

describe('yerel ajan yardımcıları (52. aşama)', () => {
  it('zip: yazılan dosyalar aynen okunur, Türkçe adlar korunur', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
    const zip = buildZip([
      { name: 'kasa-ajani/README.md', data: Buffer.from('Yerel kasa ajanı') },
      { name: 'kasa-ajani/örnek.json', data: Buffer.from('{}') },
    ]);
    expect(zip.subarray(0, 4).toString('hex')).toBe('504b0304');
    const back = readZip(zip);
    expect(back.map((f) => f.name)).toEqual(['kasa-ajani/README.md', 'kasa-ajani/örnek.json']);
    expect(back[0].data.toString('utf8')).toBe('Yerel kasa ajanı');
  });

  it('ajan paketi depodaki programı içerir, testleri içermez', () => {
    const files = agentFiles();
    const names = files.map((f) => f.name);
    expect(names).toContain('kasa-ajani/bin/kasa-ajani.js');
    expect(names.some((n) => n.includes('/test/'))).toBe(false);
    expect(agentFiles('/yok/boyle/bir/klasor')).toEqual([]);
  });

  it('ajan durumu: 5 dakikaya kadar çalışıyor, 30 dakikaya kadar gecikti, sonra koptu', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const ago = (min: number) => new Date(now.getTime() - min * 60_000);
    expect(agentStatus(null, now)).toBe('NEVER');
    expect(agentStatus(ago(2), now)).toBe('OK');
    expect(agentStatus(ago(10), now)).toBe('LATE');
    expect(agentStatus(ago(31), now)).toBe('DOWN');
  });

  it('hata kodu: gövdedeki kod önce gelir; yoksa durumdan çıkarılır', () => {
    expect(describeError(new HttpException({ code: 'SOURCE_PAUSED', message: 'durdu' }, 423))).toEqual({ code: 'SOURCE_PAUSED', message: 'durdu', status: 423 });
    expect(describeError(new BadRequestException(['a', 'b'])).code).toBe('VALIDATION');
    expect(describeError(new BadRequestException(['a', 'b'])).message).toBe('a; b');
    expect(describeError(new UnauthorizedException()).code).toBe('KEY_INVALID');
    expect(describeError(new Error('x'))).toMatchObject({ code: 'SERVER_ERROR', status: 500 });
  });

  it('kılavuz her koda başlık, neden ve adım verir; bilinmeyen kod boş döner', () => {
    for (const g of errorGuide()) {
      expect(g.title).toBeTruthy();
      expect(g.cause).toBeTruthy();
      expect(g.steps.length).toBeGreaterThan(0);
      expect(`${g.title} ${g.cause} ${g.steps.join(' ')}`).not.toContain('—');
    }
    expect(guideFor('BILINMEYEN')).toBeNull();
    expect(guideFor(null)).toBeNull();
  });

  it('kuru deneme bayrağı ve satır sayısı', () => {
    expect(wantsDryRun('1')).toBe(true);
    expect(wantsDryRun('true')).toBe(true);
    expect(wantsDryRun('0')).toBe(false);
    expect(wantsDryRun(undefined)).toBe(false);
    expect(countOf({ sales: [1, 2] }, 'sales')).toBe(2);
    expect(countOf(null, 'sales')).toBe(0);
  });
});
