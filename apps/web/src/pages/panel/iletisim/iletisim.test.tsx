import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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

/** docs/sozlesme/merkez-yazismasi.md: yeni sunucunun alanları. */
const yeni = (over: Partial<HqConversation> = {}) =>
  conv({ firstReply: { targetMinutes: 240, replyMinutes: null, waitingMinutes: 300, late: true }, peerBranchId: null, peerBranchName: null, readOnly: false, waitingOnName: 'Genel merkez', assignee: null, otherAssignee: null, resolveDueAt: null, resolveOverdue: false, preview: 'Astık.', ...over });
const counts = { open: 1, unread: 0, waitingOnMe: 0, overdue: 0, resolveOverdue: 1, overdueAll: 1, assignedToMe: 2 };
const PEER = 'aaaaaaaa-0000-4000-8000-0000000000b2';
const mesaj = { id: 'm1', side: 'HQ' as const, sideLabel: 'Genel merkez', mine: false, authorName: 'Ayşe', body: 'Afişler ekte.', createdAt: '2026-12-20T08:00:00Z', file: null, seenAt: null, seenBy: null };
const detay = (over: Partial<HqConversationDetail> = {}): HqConversationDetail => ({ ...yeni({ unread: false }), canConvertToTask: false, canConvertToTicket: false, messages: [mesaj], ...over });
const dosya = (ad: string) => new File(['x'], ad, { type: 'application/pdf' });

describe('yazışmanın yeni sunucudaki ekleri', () => {
  const listRoutes = (peers: unknown) => ({
    ...signedInRoutes(owner()),
    'GET /hq-messages': { items: [yeni({ peerBranchId: PEER, peerBranchName: 'Moda', mySide: null, readOnly: true, resolveOverdue: true })], counts, sides: ['HQ'], page: 1, pageSize: 20, total: 45 },
    'GET /hq-messages/branches': { items: [{ id: BRANCH_ID, name: 'Kadıköy', side: 'HQ' }] },
    'GET /hq-messages/peers': peers,
  });
  const BOS = { from: [], to: [] };

  it('eski sunucuya yeni süzgeç gönderilmez, süzgeçler görünmez', async () => {
    const { api } = renderApp('/panel/sube-yazismalari?durum=overdue', {
      ...signedIn,
      routes: { ...listRoutes(BOS), 'GET /hq-messages': { items: [conv()], counts: { open: 1, unread: 1, waitingOnMe: 1, overdue: 0 }, sides: ['HQ'] } },
    });
    expect(await screen.findByRole('link', { name: '#3 Hafta sonu kampanyası' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Yazışma türü')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Geciken/ })).not.toBeInTheDocument();
    expect(api.find('GET', '/hq-messages').every((c) => !/kind|assignee|pageSize|overdue/.test(String(c.query)))).toBe(true);
    expect(api.find('GET', '/hq-messages/peers')).toHaveLength(0);
  });

  it('liste şubeler arası yazışmayı, geciken sayısını ve sayfaları gösterir', async () => {
    const { api } = renderApp('/panel/sube-yazismalari', { ...signedIn, routes: listRoutes(BOS) });
    expect(await screen.findByText('Kadıköy ↔ Moda')).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'Geciken (1)' })).toBeInTheDocument();
    expect(screen.getByText('Çözüm hedefi geçti')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Şubeye yaz' })).not.toBeInTheDocument();
    expect(await screen.findByText('1–20 / 45')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki' }));
    await waitFor(() => expect(api.find('GET', '/hq-messages').some((c) => c.query.get('page') === '2' && c.query.get('kind') === 'all')).toBe(true));
    // Süzgeç değişince ilk sayfaya dönülür.
    await userEvent.click(screen.getByRole('tab', { name: 'Geciken (1)' }));
    await waitFor(() => {
      const son = api.find('GET', '/hq-messages').at(-1)!.query;
      expect([son.get('status'), son.get('page')]).toEqual(['overdue', '1']);
    });
  });

  it('şubeden şubeye yazılır; yetkilisi olmayan şube seçilemez', async () => {
    const { api } = renderApp('/panel/sube-yazismalari?yeni=sube', {
      ...signedIn,
      routes: { ...listRoutes({ from: [{ id: BRANCH_ID, name: 'Kadıköy' }], to: [{ id: BRANCH_ID, name: 'Kadıköy', reachable: true }, { id: PEER, name: 'Moda', reachable: true }, { id: 'b3', name: 'Bostancı', reachable: false }] }), 'POST /hq-messages/peer': yeni() },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Şubeye yaz' });
    await userEvent.click(within(dialog).getByLabelText('Yazılacak şube'));
    expect(screen.queryByRole('option', { name: 'Kadıköy' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Bostancı · yetkili kimse yok' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('option', { name: 'Moda' }));
    await userEvent.type(within(dialog).getByLabelText('Konu'), 'Süt ödünç');
    await userEvent.type(within(dialog).getByLabelText('Mesaj'), 'Beş koli süt var mı?');
    await userEvent.upload(within(dialog).getByTestId('hq-file'), [dosya('a.pdf'), dosya('b.pdf')]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', '/hq-messages/peer')).toHaveLength(1));
    const form = api.find('POST', '/hq-messages/peer')[0].body as FormData;
    expect([form.get('fromBranchId'), form.get('toBranchId'), form.has('branchIds'), form.getAll('files').length]).toEqual([BRANCH_ID, PEER, false, 2]);
  });

  it('sorumlu atanır, çözüm hedefi konur, yanıta en çok beş dosya eklenir', async () => {
    const { api } = renderApp(`/panel/sube-yazismalari/${CONV}`, {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        [`GET /hq-messages/${CONV}`]: detay({ messages: [{ ...mesaj, files: [{ id: 'f1', name: 'afis.pdf', mime: 'application/pdf', size: 2048 }, { id: 'f2', name: 'liste.pdf', mime: 'application/pdf', size: 1024 }] }] }),
        [`GET /hq-messages/${CONV}/assignees`]: { items: [{ membershipId: 'u1', name: 'Ayşe', role: 'Sahip', me: true }] },
        [`POST /hq-messages/${CONV}/assignee`]: detay(),
        [`POST /hq-messages/${CONV}/target`]: detay(),
        [`POST /hq-messages/${CONV}/messages`]: detay(),
        [`POST /hq-messages/${CONV}/read`]: {},
      },
    });
    expect(await screen.findByRole('button', { name: /afis\.pdf/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /liste\.pdf/ })).toBeInTheDocument();
    expect(screen.getByText('5 sa yanıt bekliyor · hedef 4 sa aşıldı')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Sorumlu'));
    await userEvent.click(await screen.findByRole('option', { name: 'Ayşe (siz)' }));
    await waitFor(() => expect(api.find('POST', `/hq-messages/${CONV}/assignee`)[0]?.body).toEqual({ membershipId: 'u1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Hedef koy' }));
    fireEvent.change(screen.getByLabelText('Çözüm hedefi'), { target: { value: '2026-12-30T18:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', `/hq-messages/${CONV}/target`)[0]?.body).toEqual({ resolveDueAt: new Date('2026-12-30T18:00').toISOString() }));
    await userEvent.type(screen.getByLabelText('Mesajınız'), 'Tamam');
    await userEvent.upload(screen.getByTestId('hq-file'), ['1', '2', '3', '4', '5', '6'].map((n) => dosya(`${n}.pdf`)));
    expect(screen.getByText('Bir mesaja en çok 5 dosya eklenir.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect((api.find('POST', `/hq-messages/${CONV}/messages`)[0]?.body as FormData | undefined)?.getAll('files')).toHaveLength(5));
  });

  it.each([
    ['merkez başlattı, merkez bakıyor', { startedBy: 'HQ', mySide: 'HQ' }, true],
    ['şube başlattı, merkez bakıyor', { startedBy: 'BRANCH', mySide: 'HQ' }, true],
    ['şube başlattı, şube bakıyor', { startedBy: 'BRANCH', mySide: 'BRANCH' }, true],
    ['merkez başlattı, şube bakıyor', { startedBy: 'HQ', mySide: 'BRANCH' }, false],
    ['başka şube başlattı, yazılan şube bakıyor', { startedBy: 'BRANCH', mySide: 'HQ', peerBranchId: PEER, peerBranchName: 'Moda' }, false],
  ] as const)('çözüm hedefini başlatan yan ya da merkez koyar: %s', async (_, over, can) => {
    renderApp(`/panel/sube-yazismalari/${CONV}`, {
      ...signedIn,
      routes: { ...signedInRoutes(owner()), [`GET /hq-messages/${CONV}`]: detay(over), [`GET /hq-messages/${CONV}/assignees`]: { items: [] }, [`POST /hq-messages/${CONV}/read`]: {} },
    });
    expect(await screen.findByText('Çözüm hedefi yok')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: 'Hedef koy' })).toHaveLength(can ? 1 : 0);
  });

  it('yalnız okuyan yazamaz, kapatamaz, okundu yazmaz; yazışmaya şube adları geçer', async () => {
    const { api } = renderApp(`/panel/sube-yazismalari/${CONV}`, {
      ...signedIn,
      routes: {
        ...signedInRoutes({ ...owner(), permissions: { HQ_MESSAGE_VIEW: 'ACCOUNT' } as MyAccess['permissions'], role: { id: 'r9', name: 'Denetçi', isOwner: false } }),
        [`GET /hq-messages/${CONV}`]: detay({ mySide: null, readOnly: true, peerBranchId: PEER, peerBranchName: 'Moda', assignees: { HQ: null, BRANCH: { membershipId: 'u2', name: 'Can' } } }),
      },
    });
    expect(await screen.findByText('Bu yazışmayı yalnız okuyabilirsiniz.')).toBeInTheDocument();
    expect(screen.getByText('Kadıköy sorumlusu: Can')).toBeInTheDocument();
    expect(screen.getByText('Moda sorumlusu: Sorumlu yok')).toBeInTheDocument();
    for (const name of ['Kapat', 'Gönder', 'Hedef koy']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByText('Genel merkez')).not.toBeInTheDocument();
    expect(api.find('POST', `/hq-messages/${CONV}/read`)).toHaveLength(0);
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
