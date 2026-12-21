import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { HqConversation, HqConversationDetail } from '../../../lib/iletisim';
import { waitText } from '../../../lib/iletisim';
import { durationText, timingText } from '../../../lib/phase54';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const CONV = 'aaaaaaaa-0000-4000-8000-0000000000c1';

function owner(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ANNOUNCEMENT_MANAGE: 'ACCOUNT', TASK_MANAGE: 'ACCOUNT', SUPPORT_CREATE: 'ACCOUNT' } };
}

function conv(over: Partial<HqConversation> = {}): HqConversation {
  return {
    id: CONV,
    number: 3,
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    subject: 'Hafta sonu kampanyası',
    category: 'OPERATIONS',
    categoryLabel: 'Operasyon',
    urgent: true,
    status: 'OPEN',
    startedBy: 'HQ',
    createdByName: 'Ayşe Yılmaz',
    groupId: null,
    replyDueAt: null,
    messageCount: 2,
    lastMessageAt: '2026-12-20T09:00:00Z',
    lastMessageSide: 'BRANCH',
    hqReadAt: null,
    hqReadByName: null,
    branchReadAt: '2026-12-20T09:00:00Z',
    branchReadByName: 'Kadıköy Müdürü',
    taskId: null,
    supportTicketId: null,
    closedAt: null,
    createdAt: '2026-12-20T08:00:00Z',
    mySide: 'HQ',
    unread: true,
    waitingOn: 'HQ',
    waitingOnMe: true,
    overdue: false,
    ...over,
  };
}

describe('yardımcılar', () => {
  it('süre metni', () => {
    expect(durationText(45)).toBe('45 dk');
    expect(durationText(135)).toBe('2 sa 15 dk');
    expect(durationText(3000)).toBe('2 gün 2 sa');
  });
  it('yanıt süresi göstergesi', () => {
    expect(timingText({ firstReplyMinutes: 30, waitingMinutes: null, targetMinutes: 60, overdue: false })).toBe('İlk yanıt 30 dk');
    expect(timingText({ firstReplyMinutes: null, waitingMinutes: 90, targetMinutes: 60, overdue: true })).toBe('1 sa 30 dk yanıt bekliyor · hedef 1 sa aşıldı');
    expect(timingText({ firstReplyMinutes: null, waitingMinutes: null, targetMinutes: 60, overdue: false })).toBeNull();
  });
  it('bekleme metni', () => {
    expect(waitText(conv())).toBe('Yanıtınızı bekliyor');
    expect(waitText(conv({ overdue: true }))).toBe('Yanıtınız gecikti');
    expect(waitText(conv({ waitingOn: 'BRANCH', waitingOnMe: false }))).toBe('Şube yanıtı bekleniyor');
    expect(waitText(conv({ status: 'CLOSED' }))).toBeNull();
  });
});

describe('şube yazışmaları', () => {
  it('liste okunmamış sayısını, bekleyeni ve sekme sayılarını gösterir', async () => {
    renderApp('/panel/sube-yazismalari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        'GET /hq-messages': { items: [conv()], counts: { open: 1, unread: 1, waitingOnMe: 1, overdue: 0 }, sides: ['HQ'] },
        'GET /hq-messages/branches': { items: [{ id: BRANCH_ID, name: 'Kadıköy', side: 'HQ' }] },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Şube yazışmaları (1 okunmamış)', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Yanıtınızı bekleyen (1)' })).toBeInTheDocument();
    expect(await screen.findByText('Yanıtınızı bekliyor')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '#3 Hafta sonu kampanyası' })).toHaveAttribute('href', `/panel/sube-yazismalari/${CONV}`);
  });

  it('yazışmada okundu bilgisi görünür, açılınca okundu yazılır, göreve çevrilir', async () => {
    const detail: HqConversationDetail = {
      ...conv(),
      canConvertToTask: true,
      canConvertToTicket: true,
      messages: [
        { id: 'm1', side: 'HQ', sideLabel: 'Genel merkez', mine: true, authorName: 'Ayşe Yılmaz', body: 'Afişleri asın.', createdAt: '2026-12-20T08:00:00Z', file: null, seenAt: '2026-12-20T08:30:00Z', seenBy: 'Kadıköy Müdürü' },
        { id: 'm2', side: 'BRANCH', sideLabel: 'Şube', mine: false, authorName: 'Kadıköy Müdürü', body: 'Astık.', createdAt: '2026-12-20T09:00:00Z', file: null, seenAt: null, seenBy: null },
      ],
    };
    const routes = {
      ...signedInRoutes(owner()),
      [`GET /hq-messages/${CONV}`]: detail,
      [`POST /hq-messages/${CONV}/read`]: { readAt: '2026-12-20T09:01:00Z' },
      [`POST /hq-messages/${CONV}/task`]: { taskId: 't1' },
    };
    const { api } = renderApp(`/panel/sube-yazismalari/${CONV}`, { ...signedIn, routes });
    expect(await screen.findByText(/Şube gördü \(Kadıköy Müdürü\)/)).toBeInTheDocument();
    await waitFor(() => expect(api.find('POST', `/hq-messages/${CONV}/read`)).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Göreve çevir' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Görevi aç' }));
    await waitFor(() => expect(api.find('POST', `/hq-messages/${CONV}/task`)[0]?.body).toMatchObject({ title: 'Hafta sonu kampanyası' }));
  });
});

describe('öneri ve geri bildirim', () => {
  it('öneri gönderilir; gönderildiği sayfa eklenir; ekibin notu görünür', async () => {
    const routes = {
      ...signedInRoutes(owner()),
      'GET /feedback': {
        seesAll: false,
        items: [{ id: 'f1', kind: 'IDEA', kindLabel: 'Öneri', title: 'Karanlık tema', body: 'Gece yoruyor.', page: null, rating: null, status: 'PLANNED', statusLabel: 'Planlandı', teamNote: 'Sonraki sürümde.', teamNoteAt: null, createdByName: 'Ayşe', createdAt: '2026-12-20T08:00:00Z' }],
      },
      'POST /feedback': { id: 'f2' },
    };
    const { api } = renderApp('/panel/oneriler?yeni=1&sayfa=%2Fpanel%2Fstok', { ...signedIn, routes });
    expect(await screen.findByText('Sonraki sürümde.')).toBeInTheDocument();
    expect(screen.getByText(/Gönderildiği sayfa öneriye eklenecek: \/panel\/stok/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Başlık'), 'Toplu fiyat');
    await userEvent.type(screen.getByLabelText('Açıklama'), 'Bütün ürünlere yüzde zam.');
    await userEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', '/feedback')[0]?.body).toMatchObject({ kind: 'IDEA', title: 'Toplu fiyat', page: '/panel/stok' }));
  });
});
