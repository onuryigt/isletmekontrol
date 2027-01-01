import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { fmtDate } from '../../../lib/format';
import type { RepeatFail } from '../../../lib/inspections';
import { BRANCH_ID, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { form, managerAccess, meta, signedIn } from './fixtures';

const fail = (over: Partial<RepeatFail> = {}): RepeatFail => ({
  questionId: 'q1', text: 'Dolap 0-4 derece mi?', sectionName: 'Mutfak', critical: true, branchId: BRANCH_ID, branchName: 'Kadıköy', formName: 'Haftalık', nextDay: '2026-12-20', streak: 3, since: '2026-11-10',
  last: { inspectionId: 'd9', day: '2026-12-08', note: '9 derece' }, state: 'RETURNED', failedFixes: 2, ...over,
});
const totals = { count: 0, completed: 0, avgPct: null, passRate: null, failed: 0, criticalFails: 0, open: 0, overdue: 0, openTasks: 0 };
const open = (answer: unknown, path = '/panel/denetimler') =>
  renderApp(path, {
    ...signedIn,
    routes: {
      ...signedInRoutes(managerAccess()),
      'GET /inspections/meta': meta(),
      'GET /inspections/forms': { canEdit: true, items: [form] },
      'GET /inspections': { items: [], count: 0, page: 1, pageSize: 50, totals },
      'GET /inspections/repeat-fails': answer as object,
    },
  });

describe('denetimde düzelmeyen maddeler', () => {
  it('kaç denetimdir kaldığını, işe yaramayan görevleri ve sıradaki denetimi yazar', async () => {
    const { api } = open({ days: 365, items: [fail(), fail({ questionId: 'q2', text: 'Zemin temiz mi?', critical: false, state: 'NONE', failedFixes: 0, nextDay: null, streak: 2, last: { inspectionId: 'd8', day: '2026-12-08', note: null } })] }, `/panel/denetimler?sube=${BRANCH_ID}`);
    const card = await screen.findByRole('region', { name: 'Düzelmeyen 2 madde' });
    expect(api.find('GET', '/inspections/repeat-fails')[0].query.get('branchId')).toBe(BRANCH_ID);
    const [dolap, zemin] = within(card).getAllByRole('listitem');
    expect(dolap).toHaveTextContent(`Son 3 denetimin hepsinde uygunsuz, ${fmtDate('2026-11-10')} gününden beri`);
    for (const x of ['Kritik madde', 'Görev bitti, madde yine kaldı', '2 ayrı görev bitirildi, hiçbiri düzeltmedi.', 'Son not: 9 derece', `Sıradaki denetim ${fmtDate('2026-12-20')}`]) expect(within(dolap).getByText(x)).toBeInTheDocument();
    expect(within(dolap).getByRole('link', { name: 'Son denetimi aç: Dolap 0-4 derece mi? (Kadıköy)' })).toHaveAttribute('href', '/panel/denetimler/d9');
    expect(within(zemin).getByText('Görevi yok')).toBeInTheDocument();
    expect(within(zemin).queryByText(/Kritik|Sıradaki|Son not/)).toBeNull();
  });

  it('üçten fazlası düğmeyle açılır; açık denetim sekmesinde bölüm görünmez', async () => {
    const user = userEvent.setup();
    open({ days: 365, items: [1, 2, 3, 4].map((n) => fail({ questionId: `q${n}`, text: `Madde ${n}` })) });
    const card = await screen.findByRole('region', { name: 'Düzelmeyen 4 madde' });
    expect(within(card).getAllByRole('listitem')).toHaveLength(3);
    await user.click(within(card).getByRole('button', { name: 'Tümünü göster (4)' }));
    expect(within(card).getAllByRole('listitem')).toHaveLength(4);
    await user.click(screen.getByRole('tab', { name: 'Açık' }));
    expect(screen.queryByRole('region', { name: /Düzelmeyen/ })).toBeNull();
  });

  it('eski sunucuda sayfa bölümsüz açılır', async () => {
    open(reply(404, { message: 'Yok' }));
    await screen.findByText('Bu görünümde denetim yok');
    expect(screen.queryByRole('region', { name: /Düzelmeyen/ })).toBeNull();
  });
});
