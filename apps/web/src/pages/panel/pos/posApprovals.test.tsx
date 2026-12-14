import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { ApprovalItem, ApprovalsPage } from '../../../lib/posApprovals';
import { decisionText } from '../../../lib/posApprovals';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PAGE = '/panel/satis-ekrani/onaylar/gecmis';
const BRANCH2 = '66666666-6666-4666-8666-666666666666';
const M_DENIZ = '77777777-7777-4777-8777-777777777777';
const M_ECE = '88888888-8888-4888-8888-888888888888';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const item = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({
  id: 'a1',
  at: '2026-12-12T18:30:00.000Z',
  status: 'APPROVED',
  action: 'TREAT',
  actionLabel: 'İkram',
  amount: 12000,
  reasons: ['RULE'],
  method: 'PIN',
  decidedVia: 'TERMINAL',
  applyStatus: 'APPLIED',
  requestedAt: '2026-12-12T18:29:52.000Z',
  decisionMs: 8400,
  decisionSeconds: 8.4,
  summary: '2 × Latte ikram',
  requester: { membershipId: M_DENIZ, name: 'Deniz Kaya' },
  approver: { membershipId: M_ECE, name: 'Ece Demir' },
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  terminalName: 'Kasa 1',
  snapshot: {
    number: 42,
    ticketTotal: 31000,
    lines: [
      { lineId: 'l1', parentLineId: null, name: 'Latte', quantity: 2, unitPrice: 6000, total: 12000 },
      { lineId: 'l2', parentLineId: null, name: 'Tost', quantity: 1, unitPrice: 19000, total: 19000 },
      { lineId: 'l3', parentLineId: 'l2', name: 'Kaşar', quantity: 1, unitPrice: 0, total: 0 },
    ],
  },
  ticket: { id: 't1', number: 42, tableName: 'Bahçe 3', lineCount: 2, total: 19000, status: 'OPEN' },
  requesterDay: { date: '2026-12-12', counts: { VOID: 3, WASTE: 1, TREAT: 2 }, amounts: { VOID: 4500, WASTE: 1500, TREAT: 18000 } },
  flags: [{ key: 'REPEATED_VOID', label: 'Aynı gün 5 ve üstü iptal/zayi' }],
  ...over,
});

const page = (over: Partial<ApprovalsPage> = {}): ApprovalsPage => ({
  from: '2026-11-13T21:00:00.000Z',
  to: '2026-12-13T20:59:59.999Z',
  items: [item(), item({ id: 'a2', status: 'PIN_FAILED', action: 'LINE_VOID', actionLabel: 'Kalem iptali', amount: 4500, decisionSeconds: null, decisionMs: null, flags: [], summary: null })],
  nextCursor: null,
  summary: {
    total: 14,
    approved: 12,
    pinFailed: 2,
    medianDecisionSeconds: 9.5,
    decisionSamples: 12,
    topApprovers: [
      { membershipId: M_ECE, name: 'Ece Demir', count: 9 },
      { membershipId: 'm3', name: 'Ali Müdür', count: 3 },
    ],
    byAction: [
      { action: 'TREAT', label: 'İkram', count: 8 },
      { action: 'LINE_VOID', label: 'Kalem iptali', count: 6 },
    ],
    truncated: false,
  },
  flagLabels: {},
  ...over,
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [
    { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
    { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
  ],
  'GET /pos/staff': (req: FakeRequest) =>
    req.query.get('branchId') === BRANCH_ID
      ? [{ membershipId: M_DENIZ, name: 'Deniz Kaya', initials: 'DK', hasPin: true, locked: false, lockedUntil: null, setByName: null, pinSetAt: null, lastUsedAt: null }]
      : [{ membershipId: M_ECE, name: 'Ece Demir', initials: 'ED', hasPin: true, locked: false, lockedUntil: null, setByName: null, pinSetAt: null, lastUsedAt: null }],
  'GET /pos/ops/approvals': page(),
  ...extra,
});

describe('onay geçmişi', () => {
  it('karar süresi metni', () => {
    expect(decisionText(8.4)).toBe('8,4 sn');
    expect(decisionText(125)).toBe('2 dk 5 sn');
    expect(decisionText(null)).toBe('—');
  });

  it('uygulanan uzaktan onayın karar kanalı geçmişte görünür', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/ops/approvals': page({ items: [item({ method: 'REMOTE', decidedVia: 'SMS_LINK' })] }) }) });
    expect(await screen.findByText('Uzaktan · SMS')).toBeVisible();
  });

  it('özet kartları, uzaktan onay notu ve satır bağlam kartı', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    expect(await screen.findByText('Medyan karar süresi')).toBeInTheDocument();
    expect(screen.getByText('9,5 sn')).toBeInTheDocument();
    expect(screen.getByText(/Bekleyen uzaktan onay taleplerini Onay talepleri sayfasında/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'En çok onaylayanlar' })).getByText('Ece Demir')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'İşlem türüne dağılım' })).getByText('Kalem iptali')).toBeInTheDocument();

    const list = screen.getByRole('list', { name: 'Onay kayıtları' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('#42 · Bahçe 3 · Kadıköy · Deniz Kaya → Ece Demir · 8,4 sn');
    expect(rows[1]).toHaveTextContent('PIN hatalı');
    const toggle = within(rows[0]).getByRole('button', { expanded: false });
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const ctx = await screen.findByRole('region', { name: 'İkram bağlamı' });
    const lines = within(ctx).getByRole('list', { name: 'Onay anındaki kalemler' });
    expect(within(lines).getAllByRole('listitem')).toHaveLength(2);
    expect(lines).toHaveTextContent('2 × Latte');
    expect(ctx).toHaveTextContent('Onay anındaki toplam: ₺310,00');
    expect(ctx).toHaveTextContent('İptal3 adet₺45,00');
    expect(ctx).toHaveTextContent('Aynı gün 5 ve üstü iptal/zayi');
    expect(ctx).toHaveTextContent('Onay nedeni: işletme kuralı. Terminal: Kasa 1.');
  });

  it('süzgeçler adreste durur ve isteğe gider; adresle açılınca korunur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}?durum=PIN_FAILED&islem=TREAT`, { ...signedIn, routes: routes() });
    await screen.findByRole('list', { name: 'Onay kayıtları' });
    const first = api.find('GET', '/pos/ops/approvals')[0];
    expect(first.query.get('businessId')).toBe(BUSINESS_ID);
    expect(first.query.get('status')).toBe('PIN_FAILED');
    expect(first.query.get('action')).toBe('TREAT');
    expect(first.query.get('limit')).toBe('50');
    expect(first.query.has('from') && first.query.has('to')).toBe(true);
    expect(screen.getByRole('combobox', { name: 'Durum' })).toHaveTextContent('PIN hatalı');

    await user.click(screen.getByRole('combobox', { name: 'Şube' }));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await user.click(screen.getByRole('combobox', { name: 'Onaylayan' }));
    await user.click(await screen.findByRole('option', { name: 'Ece Demir' }));
    await waitFor(() => expect(api.find('GET', '/pos/ops/approvals').some((c) => c.query.get('branchId') === BRANCH2 && c.query.get('approver') === M_ECE)).toBe(true));
    const search = screen.getByTestId('location').dataset.search ?? '';
    expect(search).toContain(`sube=${BRANCH2}`);
    expect(search).toContain(`onaylayan=${M_ECE}`);
    expect(search).toContain('durum=PIN_FAILED');

    await user.click(screen.getByRole('button', { name: /Süzgeçleri temizle/ }));
    await waitFor(() => expect(screen.getByTestId('location').dataset.search).toBe(''));
  });

  it('"Daha fazla" sonraki sayfayı imleçle getirir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({
        'GET /pos/ops/approvals': (req: FakeRequest) =>
          req.query.get('cursor') === 'c1' ? page({ items: [item({ id: 'a9', actionLabel: 'Zayi', action: 'WASTE' })], nextCursor: null }) : page({ items: [item()], nextCursor: 'c1' }),
      }),
    });
    const list = await screen.findByRole('list', { name: 'Onay kayıtları' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Daha fazla' }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    expect(api.find('GET', '/pos/ops/approvals').at(-1)!.query.get('cursor')).toBe('c1');
    expect(screen.queryByRole('button', { name: 'Daha fazla' })).not.toBeInTheDocument();
  });

  it('boş sonuç ve hata durumları', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/ops/approvals': page({ items: [], summary: { ...page().summary, total: 0, approved: 0, pinFailed: 0, medianDecisionSeconds: null, decisionSamples: 0, topApprovers: [], byAction: [] } }) }) });
    expect(await screen.findByText('Bu aralıkta onay yok')).toBeInTheDocument();
    expect(screen.getByText('ölçülmüş süre yok')).toBeInTheDocument();
  });

  it('hata durumunda tekrar dene; yükleniyor göstergesi', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/ops/approvals': reply(400, { statusCode: 400, code: 'POS_RANGE_TOO_LONG', message: 'En çok 93 günlük aralık seçin.' }) }) });
    expect(await screen.findByText('En çok 93 günlük aralık seçin.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });

  it('yüklenirken iskelet gösterilir', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/ops/approvals': () => new Promise(() => undefined) }) });
    expect(await screen.findByRole('status', { name: 'Onay geçmişi yükleniyor' })).toBeInTheDocument();
  });
});
