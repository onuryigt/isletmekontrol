/** Duyuru hedef kitlesi: gönderim anında mesaide olanlar. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AnnouncementList, AnnouncementOptions } from '../../lib/notices';
import { AUDIENCE_HELP, AUDIENCE_LABEL } from '../../lib/notices';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const M1 = 'cccccccc-0000-4000-8000-000000000001';

function managerAccess() {
  const a = ownerAccess();
  a.permissions = { ...a.permissions, ANNOUNCEMENT_MANAGE: 'ACCOUNT' };
  return a;
}

const options: AnnouncementOptions = {
  accountScope: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Gıda', timeZone: 'Europe/Istanbul' }],
  people: [{ id: M1, name: 'Deniz Kaya', roleName: 'Personel', isOwner: false, branchIds: [BRANCH_ID], allBranches: false }],
  templates: 0,
  today: '2026-12-13',
  limits: { title: 120, body: 2000, imageBytes: 5 * 1024 * 1024, members: 500, scheduleDays: 60 },
};

const empty: AnnouncementList = {
  counts: { SENT: 0, SCHEDULED: 0, DRAFT: 0, ARCHIVED: 0 },
  summary: { sent: 0, sentLast30: 0, recipients: 0, readPercent: 0, unread: 0 },
  items: [],
};

describe('Duyuru: şu an mesaide olanlar', () => {
  it('etiket ve açıklama tanımlı', () => {
    expect(AUDIENCE_LABEL.CLOCKED_IN).toBe('Şu an mesaide olanlar');
    expect(AUDIENCE_HELP.CLOCKED_IN).toMatch(/giriş yapmış/);
  });

  it('seçilince canlı sayı bu kitleyle sorulur; kimse yoksa ayrı uyarı; taslak bu kitleyle kaydedilir', async () => {
    const posts: FakeRequest[] = [];
    const previews: FakeRequest[] = [];
    renderApp('/panel/duyurular', {
      ...signedIn,
      routes: {
        ...signedInRoutes(managerAccess()),
        'GET /announcements/options': options,
        'GET /announcements': empty,
        'GET /announcements/templates': [],
        'POST /announcements/audience-preview': (req: FakeRequest) => {
          previews.push(req);
          return req.body.audience === 'CLOCKED_IN' ? { count: 0, names: [] } : { count: 1, names: ['Deniz Kaya'] };
        },
        'POST /announcements': (req: FakeRequest) => {
          posts.push(req);
          return { id: 'x', status: 'DRAFT' };
        },
      },
    });
    await userEvent.click((await screen.findAllByRole('button', { name: /Yeni duyuru|Duyuru yaz|İlk duyuruyu/ }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Yeni duyuru' });
    await userEvent.type(within(dialog).getByLabelText(/Başlık/), 'Teslimat geldi');
    await userEvent.type(within(dialog).getByLabelText(/Metin/), 'Arka kapıya iki kişi gelsin.');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Şu an mesaide olanlar' }));
    expect(await within(dialog).findByText('Şu an bu şubelerde mesaide kimse yok. Zamanlarsanız gönderim anında yeniden bakılır.')).toBeInTheDocument();
    expect(previews.some((r) => r.body.audience === 'CLOCKED_IN')).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Taslak olarak kaydet' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ title: 'Teslimat geldi', audience: 'CLOCKED_IN', memberIds: [] });
  });
});
