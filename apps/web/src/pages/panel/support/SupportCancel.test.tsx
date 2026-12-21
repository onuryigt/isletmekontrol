import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { SupportTicketDetail } from '../../../api/phase54';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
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
