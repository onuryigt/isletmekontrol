/** Yıllık fazla mesai sınırı: liste, geçen yıl, karar ve ekleme uyarısı, eski sunucu (docs/sozlesme/fazla-mesai-yil-siniri.md). */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { fmtDate } from '../../lib/format';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import type { YearPerson } from './OvertimeYear';

const person = (personName: string, extra: Partial<YearPerson> = {}): YearPerson => ({
  membershipId: `m-${personName}`, personName, minutes: 300 * 60, level: 'OVER', remainingMinutes: 0, weeklyMinutes: 720, reachesOn: null, crossedWeek: '2026-08-10', weeklyAllowance: null, missingClockOuts: 0, otherPlaces: false, ...extra,
});
const ot = (name: string, over: object = {}) => ({
  id: `o-${name}`, branchId: 'br', branchName: 'Kadıköy', membershipId: `m-${name}`, personName: name, attendanceRecordId: 'a1', workDate: '2026-12-10', plannedEndAt: null, declaredMinutes: 60, approvedMinutes: null,
  adjusted: false, status: 'PENDING', statusLabel: 'Onay bekliyor', source: 'CLOCK_OUT', sourceLabel: 'Geç çıkış', note: null, decisionNote: null, decidedByName: null, decidedAt: null, createdAt: '2026-12-10T15:50:00Z', own: false, canDecide: true, canCancel: false, ...over,
});
const list = (rows: object[]) => ({ from: '2026-12-01', to: '2026-12-31', rows, summary: { total: rows.length, pending: { count: rows.length, minutes: 60 }, approved: { count: 0, minutes: 0, adjusted: 0 }, rejected: { count: 0, minutes: 0 }, cancelled: { count: 0 } }, people: [] });
const year = (now: YearPerson[], past: YearPerson[] = []) => (req: { query: URLSearchParams }) => {
  const y = Number(req.query.get('year') ?? 2026);
  return { year: y, currentYear: 2026, limitMinutes: 16_200, people: 9, rows: y === 2026 ? now : past };
};
const show = (answer: unknown, rows: object[] = []) =>
  renderApp('/panel/fazla-mesai', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /overtime': list(rows), 'GET /overtime/year': answer } as never });
const box = (y: number) => screen.findByRole('region', { name: `Yıllık fazla mesai sınırı · ${y}` });

describe('yıllık fazla mesai sınırı', () => {
  it('aşanı, yaklaşanı, dolacağı günü ve haftalık payı yazar', async () => {
    show(year([
      person('Ali', { otherPlaces: true, missingClockOuts: 2 }),
      person('Ece', { level: 'NEAR', minutes: 240 * 60, remainingMinutes: 30 * 60, reachesOn: '2026-11-02', crossedWeek: null, weeklyAllowance: 90 }),
      person('Can', { level: 'NEAR', minutes: 270 * 60, remainingMinutes: 0, reachesOn: '2026-10-02', crossedWeek: null, weeklyAllowance: 0 }),
      person('Su', { level: 'PACE', minutes: 120 * 60, remainingMinutes: 150 * 60, reachesOn: '2026-12-02', crossedWeek: null, weeklyAllowance: 300 }),
    ]));
    const b = await box(2026);
    expect(b).toHaveTextContent('1 kişi 270 saatlik yasal sınırı aştı. 3 kişi sınıra yaklaşıyor.');
    const [ali, ece, can, ...rest] = within(b).getAllByRole('listitem');
    expect(rest).toHaveLength(0);
    expect(ali).toHaveTextContent(`300 saSınır aşıldı; ${fmtDate('2026-08-10')} haftasında doldu.Başka şubedeki çalışması da dahil.2 günün çıkışı eksik; gerçek süre daha uzun olabilir.`);
    expect(ece).toHaveTextContent(`Sınıra 30 sa kaldı. Son haftalarda haftada ortalama 12 sa; bu hızla ${fmtDate('2026-11-02')} günü dolar.Yıl sonuna kadar haftada en çok 1 sa 30 dk yaparsa sınırı aşmaz.`);
    expect(can).toHaveTextContent(/270 saSınır doldu\.$/);
    await userEvent.setup({ delay: null }).click(within(b).getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(within(b).getAllByRole('listitem')).toHaveLength(4);
    expect(within(b).queryByRole('button', { name: 'Geçen yılı göster' })).toBeNull();
  });

  it('bu yıl kimse yoksa da geçen yıl aşan gösterilebilir', async () => {
    show(year([], [person('Ali')]));
    const b = await box(2026);
    expect(b).toHaveTextContent('Sınırı aşan ya da yaklaşan yok.');
    await userEvent.setup({ delay: null }).click(within(b).getByRole('button', { name: 'Geçen yılı göster' }));
    expect(within(await box(2025)).getByRole('listitem')).toHaveTextContent('Ali');
  });

  it('onaylarken o yılın sınırına gelen kişi uyarılır; yalnız hızı yüksek olan uyarılmaz', async () => {
    show(year([person('Ali'), person('Ece', { level: 'NEAR', minutes: 240 * 60, remainingMinutes: 30 * 60 }), person('Su', { level: 'PACE' })]), [ot('Ali'), ot('Ece'), ot('Su'), ot('Eski', { membershipId: 'm-Ali', personName: 'Ali', workDate: '2025-12-30' })]);
    const user = userEvent.setup({ delay: null });
    await box(2026);
    const onay = async (i: number) => {
      await user.click(screen.getAllByRole('button', { name: 'Onayla' })[i]);
      return screen.findByRole('dialog');
    };
    expect(await onay(0)).toHaveTextContent('Ali: bu yıl 300 sa; 270 saatlik yasal sınır aşıldı.');
    await user.click(screen.getByRole('button', { name: 'Vazgeç' }));
    await user.click((await screen.findAllByRole('button', { name: 'Onayla' }))[1]);
    expect(await screen.findByText(/270 saatlik yasal sınıra 30 sa kaldı/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Vazgeç' }));
    for (const i of [2, 3]) {
      await user.click((await screen.findAllByRole('button', { name: 'Onayla' }))[i]);
      expect(await screen.findByRole('dialog')).not.toHaveTextContent('270 saatlik');
      await user.click(screen.getByRole('button', { name: 'Vazgeç' }));
    }
  });

  it('söylenecek kişi yokken ve eski sunucuda hiç görünmez', async () => {
    const bos = show(year([]));
    await screen.findByText('Bu aralıkta fazla mesai kaydı yok');
    expect(screen.queryByText(/Yıllık fazla mesai sınırı/)).toBeNull();
    bos.unmount();
    show(reply(404, { message: 'Cannot GET' }));
    await screen.findByText('Bu aralıkta fazla mesai kaydı yok');
    expect(screen.queryByText(/Yıllık fazla mesai sınırı/)).toBeNull();
  });
});
