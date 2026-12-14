/** d1c (Kardo çizelgesi B·R267): seçenek raporlarında seçim grubu çoklu süzgeci; adreste `optionGroups=`. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { CatalogEntry, SalesReport } from '../../../lib/salesReports';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const G1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const G2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const catalog: CatalogEntry[] = [{ slug: 'option-sales', title: 'Seçim grubu satışları', group: 'Seçenek ve menü', description: '', filters: ['range', 'groupBy', 'optionGroups', 'optionArchive', 'q'] }];
const report: SalesReport = { slug: 'option-sales', title: 'Seçim grubu satışları', description: '', paged: false, limit: 100, offset: 0, branchCount: 1, generatedAt: '2026-12-13T09:00:00Z', columns: [], rows: [], range: { fromDay: '2026-12-01', toDay: '2026-12-13' } };
const options = { staff: [], categories: [], devices: [], channels: [], tables: [], groups: [], methods: [], optionGroups: [{ value: G1, label: 'Süt' }, { value: G2, label: 'Boy' }] };

describe('seçenek raporları: seçim grubu süzgeci', () => {
  it('adresten seçili gelir; çoklu seçim sorguya virgülle yazılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/satis-raporlari/option-sales?optionGroups=${G1}`, {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales-reports': catalog, 'GET /sales-reports/options': options, 'GET /sales-reports/option-sales': report },
    });
    expect(await screen.findByRole('button', { name: 'Süt' })).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/sales-reports/option-sales').at(-1)!.query.get('optionGroups')).toBe(G1));
    const archive = screen.getByRole('checkbox', { name: 'Arşivdekileri göster' });
    expect(archive).toBeChecked();
    await user.click(archive);
    await waitFor(() => expect(api.find('GET', '/sales-reports/option-sales').at(-1)!.query.get('optionArchive')).toBe('active'));
    await user.click(screen.getByLabelText('Seçim grupları'));
    await user.click(await screen.findByRole('option', { name: 'Boy' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/option-sales').at(-1)!.query.get('optionGroups')).toBe(`${G1},${G2}`));
  });
});
