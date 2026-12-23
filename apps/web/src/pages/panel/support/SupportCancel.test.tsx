import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { SupportTicketDetail } from '../../../api/phase54';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { supportTitle } from './SupportPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const TICKET = 'aaaaaaaa-0000-4000-8000-000000000009';

function owner(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, SUPPORT_CREATE: 'ACCOUNT' } };
}

function ticket(over: Partial<SupportTicketDetail> = {}): SupportTicketDetail {
  return {
    id: TICKET,
    number: 7,
    category: 'SETUP',
    categoryLabel: 'Kurulum',
    subject: 'Yazıcı tanımı',
    status: 'OPEN',
    phone: null,
    createdByName: 'Ayşe Yılmaz',
    createdByEmail: null,
    createdByMembershipId: 'm-owner',
    context: null,
    messageCount: 1,
    lastMessageAt: '2026-12-20T08:00:00Z',
    lastSupportReplyAt: null,
    closedAt: null,
    closedBySupport: false,
    createdAt: '2026-12-20T08:00:00Z',
    cancellable: true,
    messages: [{ id: 'm1', fromSupport: false, authorName: 'Ayşe Yılmaz', channel: 'PANEL', body: 'Yazıcı görünmüyor.', createdAt: '2026-12-20T08:00:00Z', attachments: [] }],
    ...over,
  };
}

describe('destek talebi sayacı ve iptal', () => {
  it('başlık ve sekmelerde sayılar görünür', async () => {
    renderApp('/panel/destek', {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        'GET /support/tickets': { items: [ticket()], seesAll: true, counts: { open: 1, answered: 1, closed: 10, total: 12 } },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Destek talepleri (2 süren / 12)', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Süren (2)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Kapanan (10)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Hepsi (12)' })).toBeInTheDocument();
  });

  it('ortalama ilk yanıt süresi ve gecikme listede yazar', async () => {
    renderApp('/panel/destek', {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        'GET /support/tickets': {
          items: [
            ticket({ timing: { targetMinutes: 60, firstReplyMinutes: null, waitingMinutes: 135, overdue: true } }),
            ticket({ id: 'b', number: 8, subject: 'Fiş', status: 'ANSWERED', timing: { targetMinutes: 240, firstReplyMinutes: 45, waitingMinutes: null, overdue: false } }),
          ],
          seesAll: true,
          avgFirstReplyMinutes: 200,
        },
      },
    });
    expect(await screen.findByText(/ortalama ilk yanıt süresi: 3 sa 20 dk$/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /#7 Yazıcı tanımı/ })).toHaveTextContent('2 sa 15 dk yanıt bekliyor · hedef 1 sa aşıldı');
    const onTime = screen.getByRole('link', { name: /#8 Fiş/ });
    expect(onTime).toHaveTextContent('İlk yanıt 45 dk');
    expect(onTime).not.toHaveTextContent('hedef');
  });

  it('yazışmadaki dosya indirilir; indirilemezse nedeni yazar', async () => {
    const attachment = { id: 'ek1', fileName: 'ekran.png', mime: 'image/png', sizeBytes: 2048 };
    let ok = true;
    const saved: string[] = [];
    // jsdom'da yok; indirme bir saniye sonra adresi bıraktığı için testten sonra da durur.
    Object.assign(URL, { createObjectURL: () => 'blob:ek', revokeObjectURL: () => undefined });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(`${this.download} ${this.href}`); });
    try {
      const { api } = renderApp(`/panel/destek/${TICKET}`, {
        ...signedIn,
        routes: {
          ...signedInRoutes(owner()),
          [`GET /support/tickets/${TICKET}`]: ticket({ messages: [{ id: 'm1', fromSupport: true, authorName: 'Destek ekibi', channel: 'PANEL', body: 'Ekteki gibi.', createdAt: '2026-12-20T08:00:00Z', attachments: [attachment] }] }),
          'GET /support/attachments/ek1': () => (ok ? { icerik: 1 } : reply(404, { message: 'Dosya bulunamadı.' })),
        },
      });
      const link = await screen.findByRole('button', { name: 'ekran.png (2 KB)' });
      await userEvent.click(link);
      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0]).toContain('blob:ek');
      expect(api.find('GET', '/support/attachments/ek1')[0].headers['X-Account-Id']).toBe(ACCOUNT_ID);
      ok = false;
      await userEvent.click(link);
      expect(await screen.findByText('Dosya bulunamadı.')).toBeInTheDocument();
      expect(saved).toHaveLength(1);
    } finally {
      click.mockRestore();
    }
  });

  it('sekme süzgeci sunucuya gider; kapanan talep yazılınca yeniden açılır', async () => {
    const closed = ticket({ status: 'CLOSED', cancellable: false, closedAt: '2026-12-21T08:00:00Z' });
    let current = closed;
    const { api } = renderApp('/panel/destek', {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        'GET /support/tickets': (r: { query: URLSearchParams }) => ({ items: r.query.get('status') === 'closed' ? [closed] : [], seesAll: true }),
        [`GET /support/tickets/${TICKET}`]: () => current,
        [`POST /support/tickets/${TICKET}/messages`]: () => (current = ticket({ status: 'OPEN' })),
      },
    });
    expect(await screen.findByText('Talep yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'İptal edilen' }));
    expect(await screen.findByText('İptal ettiğiniz talep yok.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Kapanan' }));
    await userEvent.click(await screen.findByRole('link', { name: /#7 Yazıcı tanımı/ }));
    expect(api.find('GET', '/support/tickets').map((r) => r.query.get('status'))).toEqual(['active', 'cancelled', 'closed']);
    await userEvent.type(await screen.findByLabelText('Mesajınız'), 'Yine oldu.');
    await userEvent.click(screen.getByRole('button', { name: 'Yaz ve yeniden aç' }));
    expect(await screen.findByRole('button', { name: 'Talebi kapat' })).toBeInTheDocument();
    expect(screen.queryByText(/Yazarsanız yeniden açılır/)).not.toBeInTheDocument();
  });

  it('başlık metni', () => {
    expect(supportTitle(undefined)).toBe('Destek talepleri');
    expect(supportTitle({ open: 0, answered: 0, total: 4 })).toBe('Destek talepleri (4)');
    expect(supportTitle({ open: 2, answered: 1, total: 5 })).toBe('Destek talepleri (3 süren / 5)');
  });

  it('yanıt gelmemiş kendi talebini onayla iptal eder', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/destek/${TICKET}`, {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        [`GET /support/tickets/${TICKET}`]: ticket(),
        [`POST /support/tickets/${TICKET}/cancel`]: ticket({ status: 'CLOSED', cancellable: false, closedAt: '2026-12-20T09:00:00Z' }),
        'GET /support/limits': { supportFileMb: 10 },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Talebi iptal et' }));
    const dialog = await screen.findByRole('dialog', { name: 'Talep iptal edilsin mi?' });
    await user.click(within(dialog).getByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(api.find('POST', `/support/tickets/${TICKET}/cancel`)).toHaveLength(1));
    expect(api.find('POST', `/support/tickets/${TICKET}/close`)).toHaveLength(0);
  });

  it('destek yanıt verdiyse iptal düğmesi yok, kapatma var', async () => {
    renderApp(`/panel/destek/${TICKET}`, {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        [`GET /support/tickets/${TICKET}`]: ticket({ status: 'ANSWERED', lastSupportReplyAt: '2026-12-20T08:30:00Z', cancellable: false }),
        'GET /support/limits': { supportFileMb: 10 },
      },
    });
    expect(await screen.findByRole('button', { name: 'Talebi kapat' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Talebi iptal et' })).toBeNull();
  });
});
