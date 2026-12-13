/** 51. aşama: ortak desenler ve kabuk yardımcıları (saf işlevler). */
import { describe, expect, it } from 'vitest';

import { buildCsv, buildXlsx, columnName, crc32, fileNameOf, printHtml, toExportTable } from '../components/table/exportTable';
import { ownerAccess, staffAccess } from '../test/fakeApi';
import { daysInRange, matchPreset, monthGrid, presetRange, rangeError, rangeText } from './dateRange';
import { suggestedTour, toursFor, tourForPath, TOURS } from './guides';
import { noteBlocks } from './releaseNotes';
import { readXlsx } from './sheet';
import { crumbsFor, fold, matchScore, pageIndex, searchPages } from './shellIndex';

// Çarşamba, 16 Aralık 2026 öğlen (yerel).
const NOW = new Date(2026, 11, 16, 12, 0);

describe('tarih aralığı', () => {
  it('hazır aralıklar pazartesiden başlayan haftayla hesaplanır', () => {
    expect(presetRange('today', NOW)).toEqual({ from: '2026-12-16', to: '2026-12-16' });
    expect(presetRange('yesterday', NOW)).toEqual({ from: '2026-12-15', to: '2026-12-15' });
    expect(presetRange('thisWeek', NOW)).toEqual({ from: '2026-12-14', to: '2026-12-16' });
    expect(presetRange('lastWeek', NOW)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(presetRange('thisMonth', NOW)).toEqual({ from: '2026-12-01', to: '2026-12-16' });
    expect(presetRange('lastMonth', NOW)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('last7', NOW)).toEqual({ from: '2026-12-10', to: '2026-12-16' });
    expect(matchPreset({ from: '2026-12-07', to: '2026-12-13' }, ['today', 'lastWeek'], NOW)).toBe('lastWeek');
    expect(matchPreset({ from: '2026-12-02', to: '2026-12-13' }, ['today', 'lastWeek'], NOW)).toBe('custom');
  });

  it('üst sınır ve sıra hataları açık cümleyle söylenir', () => {
    expect(daysInRange({ from: '2026-01-01', to: '2026-04-02' })).toBe(92);
    expect(rangeError({ from: '2026-01-01', to: '2026-04-02' }, 92)).toBeNull();
    expect(rangeError({ from: '2026-01-01', to: '2026-04-03' }, 92)).toMatch(/En fazla 92 günlük/);
    expect(rangeError({ from: '2026-02-02', to: '2026-02-01' })).toMatch(/sonra olamaz/);
    expect(rangeError({ from: '2026-12-01', to: '2026-12-20' }, undefined, '2026-12-16')).toMatch(/En geç/);
    expect(rangeText({ from: '2026-12-16', to: '2026-12-16' })).not.toContain('–');
  });

  it('ay ızgarası pazartesiyle başlar', () => {
    const weeks = monthGrid(2026, 11); // Aralık 2026: 1'i salı
    expect(weeks[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
  });
});

describe('dışa aktarma', () => {
  const rows = [
    { name: 'Ayşe; Yılmaz', amount: 1234.5, note: '=1+1' },
    { name: 'Çağrı "Usta"', amount: 10, note: null },
  ];
  const table = toExportTable('Örnek liste', [
    { header: 'Ad', value: (r: (typeof rows)[number]) => r.name },
    { header: 'Tutar', value: (r) => r.amount },
    { header: 'Not', value: (r) => r.note },
  ], rows, 'Aralık');

  it('CSV: BOM, noktalı virgül, tırnak kaçışı, virgüllü ondalık ve formül koruması', () => {
    const csv = buildCsv(table);
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Ad;Tutar;Not');
    expect(lines[1]).toBe('"Ayşe; Yılmaz";1234,5;\'=1+1');
    expect(lines[2]).toBe('"Çağrı ""Usta""";10;');
  });

  it('XLSX: geçerli zip; okuyucu başlığı ve sayıları geri okur', async () => {
    const bytes = buildXlsx(table);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const { table: back, sheetName } = await readXlsx(bytes);
    expect(sheetName).toBe('Örnek liste');
    expect(back[0]).toEqual(['Ad', 'Tutar', 'Not']);
    expect(back[1]?.[0]).toBe('Ayşe; Yılmaz');
    expect(String(back[1]?.[1])).toBe('1234.5');
    expect(back[1]?.[2]).toBe('=1+1');
  });

  it('yardımcılar', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(columnName(0)).toBe('A');
    expect(columnName(27)).toBe('AB');
    expect(fileNameOf('Durum akışı: Aralık/2026', 'xlsx', new Date('2026-12-16T10:00:00Z'))).toBe('Durum akışı Aralık 2026 2026-12-16.xlsx');
    const html = printHtml(table, NOW);
    expect(html).toContain('<h1>Örnek liste</h1>');
    expect(html).toContain('Ayşe; Yılmaz');
    expect(html).toContain('&quot;Usta&quot;');
    expect(html).not.toMatch(/<script/i);
  });
});

describe('kabuk dizini', () => {
  const groups = [
    { label: 'Genel', items: [{ to: '/panel', label: 'Genel bakış' }, { to: '/panel/yenilikler', label: 'Yenilikler' }] },
    { label: 'Personel', items: [{ to: '/panel/kisiler', label: 'Kişiler' }, { to: '/panel/giris-cikis', label: 'Giriş-çıkış' }, { to: '/panel/puantaj', label: 'Puantaj' }, { to: '/panel/gorevler', label: 'Görevler' }] },
    { label: 'Yönetim', items: [{ to: '/panel/roller', label: 'Roller ve izinler' }] },
  ];

  it('Türkçe harfler sadeleşir; eş anlamlılar ve ayarlar bulunur', () => {
    expect(fold('Giriş-Çıkış İZİN')).toBe('giris cikis izin');
    const idx = pageIndex(groups, ownerAccess());
    expect(searchPages(idx, 'giris')[0]!.to).toBe('/panel/giris-cikis');
    expect(searchPages(idx, 'pdks')[0]!.to).toBe('/panel/giris-cikis');
    expect(searchPages(idx, 'personel')[0]!.to).toBe('/panel/kisiler');
    expect(idx.find((e) => e.to === '/panel/roller')!.setting).toBe(true);
    expect(idx.some((e) => e.to === '/panel/gorevler/bugun')).toBe(true);
    expect(matchScore({ label: 'Puantaj', group: 'Personel', keywords: '' }, 'xyz')).toBe(0);
  });

  it('alt sayfa, yetkisi yoksa dizine girmez', () => {
    const a = ownerAccess();
    delete a.permissions.TASK_MANAGE;
    expect(pageIndex(groups, a).some((e) => e.to === '/panel/gorevler/bugun')).toBe(false);
  });

  it('konum satırı: grup, sayfa, ayrıntı', () => {
    expect(crumbsFor('/panel/kisiler', groups, ownerAccess())).toEqual([{ label: 'Personel' }, { label: 'Kişiler' }]);
    expect(crumbsFor('/panel/kisiler/abc', groups, ownerAccess())).toEqual([{ label: 'Personel' }, { label: 'Kişiler', to: '/panel/kisiler' }, { label: 'Kişi kartı' }]);
    expect(crumbsFor('/panel/gorevler/bugun', groups, ownerAccess())).toEqual([{ label: 'Personel' }, { label: 'Görevler', to: '/panel/gorevler' }, { label: 'Günün görevleri' }]);
    expect(crumbsFor('/panel/yenilikler/rehber-turlari', groups, ownerAccess()).at(-1)).toEqual({ label: 'Yenilik' });
    expect(crumbsFor('/panel/bilinmeyen', groups, ownerAccess())).toEqual([]);
  });
});

describe('rehber turları', () => {
  it('yalnızca açılabilen sayfaların turları listelenir', () => {
    const keys = toursFor(ownerAccess()).map((t) => t.key);
    expect(keys).toContain('kisiler');
    expect(keys).toContain('kabuk');
    const staff = toursFor(staffAccess()).map((t) => t.key);
    expect(staff).not.toContain('kisiler');
    expect(staff).not.toContain('puantaj');
    expect(new Set(TOURS.map((t) => t.key)).size).toBe(TOURS.length);
    expect(TOURS.every((t) => t.steps.length >= 2 && t.steps.every((s) => s.title && s.text && !s.text.includes('—')))).toBe(true);
  });

  it('öneri: hiç görülmemiş ya da ertelemesi dolmuş tur; bütün öneriler kapalıysa hiçbiri', () => {
    const base = { suggestionsOff: false, done: 0, items: [] };
    expect(suggestedTour(ownerAccess(), '/panel/kisiler', base)?.key).toBe('kisiler');
    const row = (status: 'DONE' | 'SNOOZED', suggest: boolean) => ({ guideKey: 'kisiler', status, step: 0, remindAt: null, completedAt: null, updatedAt: '', suggest });
    expect(suggestedTour(ownerAccess(), '/panel/kisiler', { ...base, items: [row('DONE', false)] })).toBeUndefined();
    expect(suggestedTour(ownerAccess(), '/panel/kisiler', { ...base, items: [row('SNOOZED', true)] })?.key).toBe('kisiler');
    expect(suggestedTour(ownerAccess(), '/panel/kisiler', { ...base, suggestionsOff: true })).toBeUndefined();
    expect(suggestedTour(ownerAccess(), '/panel/kisiler', undefined)).toBeUndefined();
    expect(tourForPath(ownerAccess(), '/panel')?.key).toBe('genel-bakis');
  });
});

describe('yenilik metni', () => {
  it('paragraf ve madde; HTML yorumlanmaz', () => {
    expect(noteBlocks('Birinci paragraf\nsürüyor.\n\n- bir\n- iki\n\n<b>kalın</b>')).toEqual([
      { kind: 'p', text: 'Birinci paragraf sürüyor.' },
      { kind: 'ul', items: ['bir', 'iki'] },
      { kind: 'p', text: '<b>kalın</b>' },
    ]);
  });
});
