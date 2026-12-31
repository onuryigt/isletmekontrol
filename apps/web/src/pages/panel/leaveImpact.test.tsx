import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Leave } from '../../api/types';
import type { LeaveImpact } from '../../lib/leaveTerms';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const pending: Leave = {
  id: 'p1', membershipId: 'm-2', personName: 'Ali Demir', type: 'ANNUAL', startDate: '2027-01-11', endDate: '2027-01-12', days: 2, note: null,
  status: 'PENDING', decidedAt: null, decisionNote: null, createdAt: '2027-01-01T08:00:00Z', canDecide: true, shiftConflicts: 2,
};
const person = (id: string, personName: string, over = {}) => ({ membershipId: id, personName, roleName: 'Personel', weekMinutes: 1440, warnings: [], leavePending: false, ...over });
const REST = { kind: 'REST' as const, severity: 'WARN' as const, message: 'Ece Kaya: iki vardiya arası 9 saat.' };
const freed = (id: string, day: string, candidates = [person('m-3', 'Can Ak'), person('m-4', 'Ece Kaya', { warnings: [REST], leavePending: true })]) => ({ id, day, start: '10:00', end: '18:00', branchId: 'b1', branchName: 'Merkez', canCover: true, candidates });
const gap = (day: string) => ({ day, start: '12:00', end: '15:00', required: 2, before: 2, after: 1, branchId: 'b1', branchName: 'Merkez' });
const impact: LeaveImpact = { shiftCount: 2, shifts: [freed('s1', '2027-01-11'), freed('s2', '2027-01-12')], gaps: [gap('2027-01-11'), gap('2027-01-12')] };
/** Sunucu gibi: seçilen günün eksiği düşer, uyarılı seçimde özet gelir. */
const withPicks = (req: { query: URLSearchParams }) => {
  const cover = (req.query.get('cover') ?? '').split(',').filter(Boolean).map((c) => c.split(':'));
  const days = new Set(cover.map(([id]) => impact.shifts.find((s) => s.id === id)!.day));
  return { ...impact, gaps: impact.gaps.filter((g) => !days.has(g.day)), warningKey: cover.some(([, who]) => who === 'm-4') ? 'ozet-1' : null };
};
const routes = (extra: object = {}) => ({ ...signedInRoutes(ownerAccess()), 'GET /leaves': [pending], 'GET /leaves/p1/impact': withPicks, 'POST /leaves/p1/decide': { ...pending, status: 'APPROVED', keptShifts: [] }, ...extra });
const open = async (extra: object = {}, name = 'Onayla') => {
  const { api } = renderApp('/panel/izinler', { ...signedIn, routes: routes(extra) });
  await userEvent.click(within(await screen.findByRole('region', { name: 'Ali Demir izin talebi' })).getByRole('button', { name }));
  return { api, dialog: await screen.findByRole('dialog') };
};
const pick = async (dialog: HTMLElement, row: number, who: RegExp) => {
  await userEvent.click(within(dialog).getAllByRole('combobox')[row]);
  await userEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: who }));
};
const sent = (api: Awaited<ReturnType<typeof open>>['api']) => api.find('POST', '/leaves/p1/decide').map((c) => c.body);

describe('izin onayında boşalan vardiyalar', () => {
  it('yerine kişi seçilir, eksik saat güncellenir ve onayla birlikte gider', async () => {
    const { api, dialog } = await open();
    const part = await within(dialog).findByRole('region', { name: 'Onaylarsanız boşalan vardiyalar' });
    expect(within(part).getAllByText(/en az 2 kişi gerekli, 1 kişi kalır/)).toHaveLength(2);
    await pick(dialog, 0, /Can Ak/);
    await waitFor(() => expect(within(part).getAllByText(/en az 2 kişi gerekli/)).toHaveLength(1));
    expect(api.find('GET', '/leaves/p1/impact').at(-1)!.query.get('cover')).toBe('s1:m-3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent(api)).toEqual([{ decision: 'APPROVED', cover: [{ shiftId: 's1', membershipId: 'm-3' }] }]);
    // Sonuçlanan talebin etkisi yeniden sorulmaz: sunucu "zaten sonuçlanmış" derdi.
    const calls = api.calls.map((c) => `${c.method} ${c.path}`);
    expect(calls.slice(calls.lastIndexOf('POST /leaves/p1/decide')).filter((c) => c.includes('/impact'))).toEqual([]);
  });

  it('uyarısı olan kişi seçilince uyarı görünür ve onay olarak gider', async () => {
    const { api, dialog } = await open();
    await within(dialog).findByRole('region', { name: 'Onaylarsanız boşalan vardiyalar' });
    await pick(dialog, 1, /Ece Kaya.*o gün izin istedi.*1 uyarı/);
    expect(within(dialog).getByText(REST.message)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Onayla' })).toBeEnabled());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(sent(api)).toEqual([{ decision: 'APPROVED', cover: [{ shiftId: 's2', membershipId: 'm-4' }], warningKey: 'ozet-1' }]));
  });

  it('sunucu yeni uyarı bulursa pencere kapanmaz, "Yine de onayla" ister', async () => {
    const { api, dialog } = await open({
      'POST /leaves/p1/decide': (req: { body: { warningKey?: string } }) =>
        req.body.warningKey === 'ozet-2' ? { ...pending, status: 'APPROVED', keptShifts: [{ id: 's2' }] } : reply(409, { statusCode: 409, code: 'SHIFT_WARNING', message: 'Uyarı var.', warningKey: 'ozet-2', issues: [{ ...REST, message: 'Can Ak: haftalık süre aşılıyor.' }] }),
    });
    await within(dialog).findByRole('region', { name: 'Onaylarsanız boşalan vardiyalar' });
    await pick(dialog, 0, /Can Ak/);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Onayla' })).toBeEnabled());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    expect(await within(dialog).findByText('Can Ak: haftalık süre aşılıyor.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yine de onayla' }));
    expect(await screen.findByText(/İzin onaylandı. 1 vardiya planda duruyor/)).toBeInTheDocument();
    expect(sent(api)).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Vardiya planına git' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/vardiya'));
  });

  it('uygun kişi yoksa yazar; yetkisi olmayana kişi alanı çıkmaz; çok vardiyada kalanı söyler', async () => {
    const { dialog } = await open({ 'GET /leaves/p1/impact': { ...impact, shiftCount: 5, shifts: [freed('s1', '2027-01-11', []), { ...freed('s2', '2027-01-12', []), canCover: false }] } });
    expect(await within(dialog).findAllByText('Bu saatte uygun kişi yok')).toHaveLength(1);
    expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(dialog).getByText('3 vardiya daha var. Onları vardiya planından düzenleyin.')).toBeInTheDocument();
  });

  it('eski sunucuda ve rette bugünkü pencere çalışır', async () => {
    const { api, dialog } = await open({ 'GET /leaves/p1/impact': reply(404, { statusCode: 404, message: 'Cannot GET' }) });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(sent(api)).toEqual([{ decision: 'APPROVED' }]));
  });

  it('reddederken etki sorulmaz', async () => {
    const { api, dialog } = await open({}, 'Reddet');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(sent(api)).toEqual([{ decision: 'REJECTED' }]));
    expect(api.find('GET', '/leaves/p1/impact')).toHaveLength(0);
  });

  it('birlikte seçilince engele takılan kişi görünür kalır ve onaylanmaz; hesap gelmezse yeniden denenir', async () => {
    const WEEK = { kind: 'WEEKLY_HOURS' as const, severity: 'BLOCK' as const, message: 'Can Ak bu vardiyayla o hafta 65 saat planlanmış oluyor.' };
    let fail = true;
    const { dialog } = await open({
      'GET /leaves/p1/impact': (req: { query: URLSearchParams }) => {
        if (!req.query.get('cover')) return impact;
        if (fail) return reply(400, { statusCode: 400, message: 'Olmadı.' });
        return { ...impact, shifts: impact.shifts.map((s) => ({ ...s, candidates: [person('m-3', 'Can Ak', { warnings: [WEEK] })] })) };
      },
    });
    await within(dialog).findByRole('region', { name: 'Onaylarsanız boşalan vardiyalar' });
    await pick(dialog, 0, /Can Ak/);
    expect(await within(dialog).findByText('Olmadı.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Onayla' })).toBeDisabled();
    fail = false;
    await userEvent.click(within(dialog).getByRole('button', { name: /dene/i }));
    expect(await within(dialog).findByText(WEEK.message)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Onayla' })).toBeDisabled();
  });

  it('saatlik izinde vardiya kişide kalır, yerine kişi sorulmaz', async () => {
    const { dialog } = await open({
      'GET /leaves': [{ ...pending, endDate: '2027-01-11', days: 1, startTime: '16:00', endTime: '17:00', shiftConflicts: 1 }],
      'GET /leaves/p1/impact': { shiftCount: 1, shifts: [{ ...freed('s1', '2027-01-11', []), canCover: false, partial: true }], gaps: [], warningKey: null },
    });
    const part = await within(dialog).findByRole('region', { name: 'İzin saatine düşen vardiyalar' });
    expect(part).toHaveTextContent('Yalnız 16:00–17:00 boşalır; vardiya Ali Demir üzerinde kalır.');
    expect(within(part).queryByRole('combobox')).toBeNull();
  });
});
