import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const KOK = join(__dirname, '../..');
/* eslint-disable @typescript-eslint/no-require-imports */
const { sec, kullananlar, herZamanKosan } = require('../../scripts/ilgili-testler.cjs');
const { haritala } = require('../../scripts/etki-haritasi.cjs');
const { paylar } = require('../../scripts/db-paralel.cjs');

describe('birleştirmeden önce koşacak denemeler', () => {
  const agac = {
    dosyalar: new Set(['src/a/a.service.ts', 'src/a/a.dto.ts', 'src/a/a.controller.ts', 'src/a/yalniz.ts', 'src/b/b.service.ts', 'test/a.e2e-spec.ts', 'test/b.e2e-spec.ts', 'test/yeni.e2e-spec.ts', 'test/b-kit.ts']),
    kullanan: new Map([
      ['src/a/a.dto.ts', new Set(['src/a/a.controller.ts', 'src/a/a.module.ts'])],
      ['src/a/a.service.ts', new Set(['src/a/a.controller.ts', 'test/yeni.e2e-spec.ts'])],
      ['src/a/yalniz.ts', new Set(['src/a/a.module.ts'])],
      ['test/b-kit.ts', new Set(['test/b.e2e-spec.ts'])],
    ]),
  };
  const etki = { denemeler: ['a.e2e-spec.ts', 'b.e2e-spec.ts', 'silinmis.e2e-spec.ts'], dosyalar: { 'a/a.service.ts': [0], 'a/a.controller.ts': [0], 'b/b.service.ts': [1, 2] } };
  const secim = (...d: string[]) => { const r = sec(d.map((x) => (x.includes('/') && !/^(src|test|prisma)\//.test(x) ? x : 'apps/api/' + x)), etki, agac, ['test/para.e2e-spec.ts']); return r.hepsi ? 'HEPSI' : r.denemeler; };
  const PARA = 'test/para.e2e-spec.ts';

  it('dosyayı ölçümde çalıştıranı ve doğrudan kullananı seçer, para denemelerini hep ekler', () => {
    expect(secim('src/a/a.service.ts')).toEqual(['test/a.e2e-spec.ts', PARA, 'test/yeni.e2e-spec.ts']);
    expect(secim('src/b/b.service.ts')).toEqual(['test/b.e2e-spec.ts', PARA]);
  });
  it('ölçümde olmayan dosyada içe aktaranların denemelerine bakar', () => {
    expect(secim('src/a/a.dto.ts')).toEqual(['test/a.e2e-spec.ts', PARA]);
    expect(secim('test/b-kit.ts')).toEqual(['test/b.e2e-spec.ts', PARA]);
  });
  it('belge, çeviri ve ekran değişikliğinde yalnız para denemeleri koşar', () => {
    expect(secim('docs/x.md', 'apps/web/src/x.tsx', 'src/i18n/locales/en/x.ts')).toEqual([PARA]);
  });
  it('emin olunamayan her değişiklikte hepsi koşar', () => {
    for (const d of ['src/a/yalniz.ts', 'src/a/silinen.ts', 'src/a/a.module.ts', 'src/auth/auth.service.ts', 'src/app.module.ts', 'prisma/migrations/1_x/migration.sql', 'test/helpers.ts', 'test/sureler.json', 'package-lock.json', '.github/workflows/ci.yml', 'bilinmeyen/dosya.ts']) {
      expect([d, secim('src/b/b.service.ts', d)]).toEqual([d, 'HEPSI']);
    }
  });
  it('gerçek dosyalarla çalışır; para listesindeki her deneme vardır', () => {
    for (const d of herZamanKosan()) expect([d, existsSync(join(KOK, d))]).toEqual([d, true]);
    const gercek = JSON.parse(readFileSync(join(KOK, 'test/etki.json'), 'utf8'));
    const r = sec(['apps/api/src/counts/counts.service.ts'], gercek, kullananlar(), herZamanKosan());
    expect(r.denemeler).toEqual(expect.arrayContaining(['test/counts.e2e-spec.ts', 'test/pos-payments.e2e-spec.ts']));
    expect(r.ilgili).toBeLessThan(100);
  });
});

it('harita ortak işlevi ve yüklenirken çalışanı saymaz', () => {
  const kayit = (...x: string[]) => ({ 'o.ts': ['giris@1', 'Object.<anonymous>@0'], ...(x.length ? { 's.ts': x } : {}) });
  expect(haritala({ a: kayit('f@1'), b: kayit(), c: kayit() })).toEqual({ denemeler: ['a', 'b', 'c'], dosyalar: { 's.ts': [0] } });
});

it('aynı makinedeki işlemler denemeleri eksiksiz ve tekrarsız paylaşır', () => {
  const hepsi = readdirSync(join(KOK, 'test')).filter((f) => f.endsWith('.e2e-spec.ts')).map((f) => 'test/' + f);
  const dagilan = [1, 2, 3, 4, 5, 6].flatMap((no) => paylar(hepsi, [no, 6], 3)).flat();
  expect(dagilan.sort()).toEqual(hepsi.sort());
});
