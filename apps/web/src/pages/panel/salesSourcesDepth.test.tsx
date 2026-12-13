import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { SalesSource } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, branch, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { branchesWithoutKey, idleKeys, lastActivity, sinceText, sourceHealth, sourcesSummary } from './salesSourceInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const NOW = new Date('2026-12-13T12:00:00Z');
const ago = (h: number, from = NOW) => new Date(from.getTime() - h * 3_600_000).toISOString();

const source = (over: Partial<SalesSource> = {}): SalesSource => ({
  id: 'src-1', name: 'Kasa raporu', kind: 'FILE', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', branchId: BRANCH_ID, branchName: 'Kadıköy',
  mapping: null, salesCount: 0, lastImport: null, apiKeys: [], createdAt: '2026-12-01T00:00:00Z', ...over,
});
const key = (over: Partial<SalesSource['apiKeys'][number]> = {}) => ({
  id: 'k1', name: 'Kasa 1', prefix: 'ikp_Ab', branchId: BRANCH_ID, branchName: 'Kadıköy', lastUsedAt: null as string | null, createdAt: '2026-12-01T00:00:00Z', ...over,
});
const imported = (h: number, from = NOW) => ({ createdAt: ago(h, from), createdCount: 40, fileName: 'kasa.csv' });

describe('satış kaynağı hesapları', () => {
  it('ne zaman yazısı', () => {
    expect(sinceText(ago(0.2), NOW)).toBe('az önce');
    expect(sinceText(ago(5), NOW)).toBe('5 saat önce');
    expect(sinceText(ago(30), NOW)).toBe('dün');
    expect(sinceText(ago(24 * 4 + 2), NOW)).toBe('4 gün önce');
  });

  it('dosya kaynağının sağlığı', () => {
    expect(sourceHealth(source(), NOW)).toEqual({ status: 'info', label: 'İlk dosya bekleniyor', stale: false });
    expect(sourceHealth(source({ lastImport: imported(30) }), NOW)).toMatchObject({ status: 'ahead', label: 'Güncel' });
    expect(sourceHealth(source({ lastImport: imported(24 * 4) }), NOW)).toEqual({ status: 'behind', label: '4 gündür dosya yok', stale: true });
    expect(sourceHealth(source({ lastImport: imported(24 * 7) }), NOW)).toMatchObject({ status: 'critical', stale: true });
  });

  it('kasanın gönderdiği kaynağın sağlığı en son kullanılan anahtara bakar', () => {
    expect(sourceHealth(source({ kind: 'API' }), NOW).label).toBe('Anahtar bekleniyor');
    expect(sourceHealth(source({ kind: 'API', apiKeys: [key()] }), NOW).label).toBe('İlk satış bekleniyor');
    const keys = [key({ lastUsedAt: ago(50) }), key({ id: 'k2', lastUsedAt: ago(2) })];
    expect(lastActivity(source({ kind: 'API', apiKeys: keys }))).toBe(ago(2));
    expect(sourceHealth(source({ kind: 'API', apiKeys: keys }), NOW)).toMatchObject({ status: 'ahead', label: 'Satışlar geliyor' });
    expect(sourceHealth(source({ kind: 'API', apiKeys: [key({ lastUsedAt: ago(30) })] }), NOW)).toEqual({ status: 'behind', label: '1 gündür satış gelmiyor', stale: true });
    expect(sourceHealth(source({ kind: 'API', apiKeys: [key({ lastUsedAt: ago(80) })] }), NOW).status).toBe('critical');
    expect(sourceHealth(source({ kind: 'PULL' }), NOW).status).toBe('info');
  });

  it('anahtarı olmayan şube ve kullanılmamış anahtar', () => {
    const branches = [
      { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, archivedAt: null },
      { id: 'b2', name: 'Moda', businessId: BUSINESS_ID, archivedAt: null },
      { id: 'b3', name: 'Eski', businessId: BUSINESS_ID, archivedAt: '2026-11-01T00:00:00Z' },
      { id: 'b4', name: 'Başka', businessId: 'other', archivedAt: null },
    ];
    expect(branchesWithoutKey(source({ kind: 'API', apiKeys: [key()] }), branches)).toEqual(['Moda']);
    expect(branchesWithoutKey(source({ kind: 'FILE' }), branches)).toEqual([]);
    expect(idleKeys(source({ apiKeys: [key(), key({ id: 'k2', name: 'Yeni', createdAt: ago(10) }), key({ id: 'k3', name: 'Kullanılan', lastUsedAt: ago(1) })] }), NOW)).toEqual(['Kasa 1']);
  });

  it('özet', () => {
    expect(sourcesSummary([source({ salesCount: 1200, lastImport: imported(2) }), source({ id: 's2', salesCount: 30, lastImport: imported(24 * 5) })], NOW)).toBe('2 kaynak · 1.230 satış · 1 kaynakta veri gecikiyor');
    expect(sourcesSummary([source({ lastImport: imported(2) })], NOW)).toBe('1 kaynak · 0 satış · veri akışı yolunda');
    expect(sourcesSummary([source()], NOW)).toBe('1 kaynak · 0 satış · kurulum sürüyor');
  });
});

describe('satış kaynakları ekranı', () => {
  it('kaynak sağlığını, özeti ve yarım kalan kurulumu gösterir', async () => {
    const now = new Date();
    const fileSource = source({ salesCount: 900, lastImport: imported(24 * 4, now) });
    const apiSource = source({ id: 'src-2', name: 'Kasa bağlantısı', kind: 'API', branchId: null, branchName: null, salesCount: 300, apiKeys: [key({ lastUsedAt: ago(0.2, now) })] });
    renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /branches': [branch, { ...branch, id: 'b2', name: 'Moda' }],
        'GET /sales-sources': [fileSource, apiSource],
      },
    });
    expect(await screen.findByLabelText('Kaynak özeti')).toHaveTextContent('2 kaynak · 1.200 satış · 1 kaynakta veri gecikiyor');
    const file = screen.getByTestId('source-src-1');
    expect(within(file).getByText('4 gündür dosya yok')).toBeInTheDocument();
    const api = screen.getByTestId('source-src-2');
    expect(within(api).getByText('Satışlar geliyor')).toBeInTheDocument();
    expect(within(api).getByText(/son satış az önce/)).toBeInTheDocument();
    expect(await within(api).findByLabelText('Kurulum uyarıları')).toHaveTextContent('Anahtarı olmayan şube: Moda');
  });
});
