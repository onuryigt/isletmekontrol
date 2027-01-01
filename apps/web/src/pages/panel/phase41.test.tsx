import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { ApprovalItem, ApprovalSummary, AttendancePolicy, BreakAllowanceList, BreakRule, OvertimeList, OvertimeRow } from '../../api/phase41';
import { ACCOUNT_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { telefonGenisligi } from '../../test/telefon';
import { approvalWhen, spanText } from './ApprovalsPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const rule = (over: Partial<BreakRule> = {}): BreakRule => ({ id: 'r1', businessId: BUSINESS_ID, minShiftMinutes: 240, maxShiftMinutes: 480, breakMinutes: 30, maxBreaks: 2, archived: false, rangeLabel: '4 sa – 8 sa arası vardiya', ...over });
const allowances: BreakAllowanceList = { business: { id: 'b1', target: 'BUSINESS', dailyMinutes: 45, maxBreaks: null, updatedAt: '2026-12-10T08:00:00Z' }, roles: [], members: [], counts: { total: 1, business: 1, role: 0, member: 0 } };
const policy: AttendancePolicy = {
  businessId: BUSINESS_ID, saved: false, canManage: true, breakNotifyEnabled: true, forgottenBreakMinutes: 120, breakBlockOnExhausted: false,
  secondConfirmEnabled: false, earlyCheckInMinutes: 30, lateCheckOutMinutes: 30, earlyCheckOutMinutes: 15, codeEntryEnabled: true, codeMaxAttempts: 5, codeLockSeconds: 60,
};
const rulesRoutes = {
  'GET /break-rules': [rule()],
  'GET /break-allowances': allowances,
  'GET /attendance-policy': policy,
};

const ot = (over: Partial<OvertimeRow> = {}): OvertimeRow => ({
  id: 'o1', branchId: 'br', branchName: 'Kadıköy', membershipId: 'm-1', personName: 'Ece Kaya', attendanceRecordId: 'a1', workDate: '2026-12-10', plannedEndAt: '2026-12-10T15:00:00Z',
  declaredMinutes: 47, approvedMinutes: null, adjusted: false, status: 'PENDING', statusLabel: 'Onay bekliyor', source: 'CLOCK_OUT', sourceLabel: 'Geç çıkış', note: 'Kapanış uzadı',
  decisionNote: null, decidedByName: null, decidedAt: null, createdAt: '2026-12-10T15:50:00Z', own: false, canDecide: true, canCancel: false, ...over,
});
const otList = (rows: OvertimeRow[]): OvertimeList => ({
  from: '2026-12-01', to: '2026-12-31', rows,
  summary: { total: rows.length, pending: { count: rows.filter((r) => r.status === 'PENDING').length, minutes: 47 }, approved: { count: 0, minutes: 0, adjusted: 0 }, rejected: { count: 0, minutes: 0 }, cancelled: { count: 0 } },
  people: [{ membershipId: 'm-1', personName: 'Ece Kaya', count: rows.length, approvedMinutes: 0, pendingMinutes: 47 }],
});

const item = (over: Partial<ApprovalItem>): ApprovalItem => ({
  id: 'i1', tab: 'overtime', kind: 'CLOCK_OUT', kindLabel: 'Fazla mesai', membershipId: 'm-1', personName: 'Ece Kaya', branchName: 'Kadıköy', detail: '47 dk (geç çıkış)',
  startsAt: null, endsAt: null, date: '2026-12-10', endDate: null, minutes: 47, note: 'Kapanış uzadı', warning: null, createdAt: new Date(Date.now() - 90 * 60_000).toISOString(), expiresAt: null,
  canDecide: true, bulkable: true, link: '/panel/fazla-mesai', openShiftId: null, ...over,
});
const summary = (counts: Partial<Record<string, number>> = {}): ApprovalSummary => {
  const tabs = [
    ['leaves', 'İzin talepleri', true], ['shift-requests', 'Vardiya talepleri', true], ['open-shifts', 'Açık vardiya başvuruları', false],
    ['overtime', 'Fazla mesai', true], ['corrections', 'Giriş-çıkış düzeltmeleri', true], ['operational', 'Gün içi talepler', true],
  ].map(([key, label, bulkable]) => ({ key: key as ApprovalItem['tab'], label: label as string, available: true, count: counts[key as string] ?? 0, bulkable: bulkable as boolean }));
  return { total: tabs.reduce((s, t) => s + t.count, 0), tabs };
};

describe('onay kutusu yardımcıları', () => {
  it('isteğin zamanını ve bekleme süresini yazar', () => {
    expect(approvalWhen({ startsAt: null, endsAt: null, date: '2026-12-10', endDate: '2026-12-12' })).toBe('10 Ara 2026 – 12 Ara 2026');
    expect(approvalWhen({ startsAt: null, endsAt: null, date: '2026-12-10', endDate: '2026-12-10' })).toBe('10 Ara 2026');
    expect(approvalWhen({ startsAt: null, endsAt: null, date: null, endDate: null })).toBe('');
    expect(spanText(12 * 60_000)).toBe('12 dk');
    expect(spanText(150 * 60_000)).toBe('2 sa 30 dk');
    expect(spanText(3 * 24 * 60 * 60_000)).toBe('3 gün');
  });
});

describe('mola ve mesai kuralları', () => {
  it('kuralları, işletme hakkını ve giriş-çıkış kurallarını gösterir; yeni kural ekler', async () => {
    const { api } = renderApp('/panel/mesai-kurallari', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), ...rulesRoutes, 'POST /break-rules': (req: FakeRequest) => reply(201, rule({ id: 'r2', ...req.body })) },
    });
    const table = await screen.findByRole('table', { name: 'Mola hakkı kuralları' });
    expect(within(table).getByText('4 sa – 8 sa arası vardiya')).toBeInTheDocument();
    expect(await screen.findByText('İşletme geneli')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kural ekle' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Alt sınır/), '8');
    await userEvent.type(within(dialog).getByLabelText(/Mola süresi/), '60');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kuralı kaydet' }));
    await waitFor(() => expect(api.find('POST', '/break-rules')).toHaveLength(1));
    expect(api.find('POST', '/break-rules')[0].body).toMatchObject({ businessId: BUSINESS_ID, minShiftMinutes: 480, breakMinutes: 60 });
  });

  it('ikinci onayı açıp eşikleri kaydeder', async () => {
    let current = policy;
    const { api } = renderApp('/panel/mesai-kurallari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        ...rulesRoutes,
        'GET /attendance-policy': () => current,
        'PUT /attendance-policy': (req: FakeRequest) => (current = { ...policy, ...req.body, saved: true }),
      },
    });
    await userEvent.click(await screen.findByLabelText('Erken giriş, geç çıkış ve erken çıkışta ikinci onay iste'));
    const late = screen.getByLabelText('Geç çıkış eşiği (dk)');
    await userEvent.clear(late);
    await userEvent.type(late, '20');
    await userEvent.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/attendance-policy')).toHaveLength(1));
    expect(api.find('PUT', '/attendance-policy')[0].body).toMatchObject({ businessId: BUSINESS_ID, secondConfirmEnabled: true, lateCheckOutMinutes: 20, codeMaxAttempts: 5 });
    expect(await screen.findByText('Kurallar kaydedildi.')).toBeInTheDocument();
  });

  it('mesai yönetimi yetkisi olmayan sayfayı açamaz', async () => {
    renderApp('/panel/mesai-kurallari', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), ...rulesRoutes } });
    await waitFor(() => expect(screen.queryByRole('table', { name: 'Mola hakkı kuralları' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Kural ekle' })).not.toBeInTheDocument();
  });
});

describe('fazla mesai sayfası', () => {
  it('tek günlük rapordan açılan mesai formu seçili günü ve tek şubeyi korur', async () => {
    renderApp('/panel/fazla-mesai?bas=2025-01-07&bit=2025-01-07', {
      ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /overtime': otList([ot()]) },
    });
    await screen.findByRole('table', { name: 'Fazla mesai kayıtları' });
    await userEvent.click(screen.getByRole('button', { name: 'Fazla mesai ekle' }));
    const form = within(await screen.findByRole('dialog'));
    expect(form.getByLabelText('Gün')).toHaveValue('2025-01-07');
    expect(form.getByLabelText('Şube')).toHaveValue('Kadıköy');
  });

  it('kayıtları ve özetini gösterir; süreyi düzelterek onaylar', async () => {
    const { api } = renderApp('/panel/fazla-mesai', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /overtime': otList([ot()]), 'POST /overtime/o1/decide': (req: FakeRequest) => ot({ status: 'APPROVED', approvedMinutes: req.body.approvedMinutes }) },
    });
    const table = await screen.findByRole('table', { name: 'Fazla mesai kayıtları' });
    const row = within(table).getByText('Ece Kaya').closest('tr')!;
    expect(row).toHaveTextContent('47 dk');
    expect(row).toHaveTextContent('Onay bekliyor');
    expect(screen.getByRole('table', { name: 'Kişi bazında fazla mesai' })).toHaveTextContent('Ece Kaya');
    await userEvent.click(within(row).getByRole('button', { name: /Düzelt/ }));
    const dialog = await screen.findByRole('dialog');
    const minutes = within(dialog).getByLabelText('Onaylanan süre (dk)');
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '30');
    await userEvent.type(within(dialog).getByLabelText(/^Not/), 'Yarım saat sayıldı');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/overtime/o1/decide')).toHaveLength(1));
    expect(api.find('POST', '/overtime/o1/decide')[0].body).toMatchObject({ decision: 'APPROVED', approvedMinutes: 30, note: 'Yarım saat sayıldı' });
  });
});

describe('onay kutusu', () => {
  const items = [
    item({}),
    item({ id: 'l1', tab: 'leaves', kind: 'ANNUAL', kindLabel: 'Yıllık izin', personName: 'Ali Demir', detail: '3 gün', date: '2026-12-20', endDate: '2026-12-22', minutes: null, note: 'Aile ziyareti', link: '/panel/izinler', warning: 'Bu günlerde 2 planlı vardiyası var.' }),
    item({ id: 'op1', tab: 'operational', kind: 'EXTRA_BREAK', kindLabel: 'Ek mola', personName: 'Can Su', detail: '15 dk', minutes: 15, note: null, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), link: '/panel/onaylar?sekme=gun-ici' }),
    item({ id: 'app1', tab: 'open-shifts', kind: 'OPEN_SHIFT', kindLabel: 'Açık vardiya başvurusu', personName: 'Deniz Ak', detail: 'Tek başvuru', date: null, startsAt: '2026-12-21T06:00:00Z', endsAt: '2026-12-21T12:00:00Z', minutes: null, bulkable: false, openShiftId: 'os1', link: '/panel/acik-vardiyalar' }),
  ];
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /approvals/summary': summary({ overtime: 1, leaves: 1, operational: 1, 'open-shifts': 1 }),
    'GET /approvals': (req: FakeRequest) => {
      const tab = req.query.get('tab');
      const list = tab ? items.filter((i) => i.tab === tab) : items;
      return { items: list, count: list.length };
    },
    ...extra,
  });

  it('sekmeleri sayaçlarıyla, talepleri uyarı ve süreleriyle gösterir; menüde sayaç görünür', async () => {
    renderApp('/panel/onaylar', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('tab', { name: 'Tümü (4)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Fazla mesai (1)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Vardiya talepleri (0)' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Onay bekleyen talepler' });
    const leave = within(table).getByText('Ali Demir').closest('tr')!;
    expect(leave).toHaveTextContent('20 Ara 2026 – 22 Ara 2026 · 3 gün');
    expect(leave).toHaveTextContent('Bu günlerde 2 planlı vardiyası var.');
    expect(within(table).getByText('Can Su').closest('tr')!).toHaveTextContent('10 dk kaldı');
    const openShift = within(table).getByText('Deniz Ak').closest('tr')!;
    expect(within(openShift).getByRole('button', { name: 'Deniz Ak: seç' })).toBeInTheDocument();
    expect(within(openShift).queryByRole('button', { name: 'Deniz Ak: reddet' })).not.toBeInTheDocument();
    // "Tümü" görünümünde toplu seçim yoktur.
    expect(screen.queryByRole('checkbox', { name: 'Tümünü seç' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByText('Onay kutusu')).toBeInTheDocument();
    expect(within(nav).getByLabelText('4 onay bekliyor')).toBeInTheDocument();
  });

  describe('telefonda', () => {
    telefonGenisligi();

    it('talepler kart olur; toplu düğmeler ancak seçim yapılınca görünür', async () => {
      renderApp('/panel/onaylar?sekme=izin', { ...signedIn, routes: routes() });
      const list = await screen.findByRole('list', { name: 'Onay bekleyen talepler' });
      const card = within(list).getAllByRole('listitem').find((x) => x.textContent!.includes('Ali Demir'))!;
      expect(card).toHaveTextContent('20 Ara 2026 – 22 Ara 2026 · 3 gün');
      expect(card).toHaveTextContent('Bu günlerde 2 planlı vardiyası var.');
      expect(screen.queryByRole('button', { name: 'Seçilenleri onayla' })).toBeNull();
      await userEvent.click(within(card).getByRole('checkbox', { name: 'Ali Demir talebini seç' }));
      expect(screen.getByRole('button', { name: 'Seçilenleri onayla' })).toBeEnabled();
      await userEvent.click(within(card).getByRole('button', { name: 'Ali Demir: onayla' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });
  });

  it('fazla mesaiyi düzelterek onaylarken not ister; karar onay kutusu ucuna gider', async () => {
    const { api } = renderApp('/panel/onaylar', { ...signedIn, routes: routes({ 'POST /approvals/decide': { ok: true } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Ece Kaya: onayla' }));
    const dialog = await screen.findByRole('dialog');
    const minutes = within(dialog).getByLabelText(/Onaylanan süre/);
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '30');
    const approve = within(dialog).getByRole('button', { name: 'Onayla' });
    expect(approve).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Karar notu \(zorunlu\)/), 'Yarım saat sayıldı');
    await userEvent.click(approve);
    await waitFor(() => expect(api.find('POST', '/approvals/decide')).toHaveLength(1));
    expect(api.find('POST', '/approvals/decide')[0].body).toEqual({ tab: 'overtime', id: 'i1', decision: 'APPROVED', note: 'Yarım saat sayıldı', minutes: 30 });
  });

  it('açık vardiya başvurusunu seçerken vardiya kimliğini gönderir', async () => {
    const { api } = renderApp('/panel/onaylar?sekme=acik-vardiya', { ...signedIn, routes: routes({ 'POST /approvals/decide': { ok: true } }) });
    expect(await screen.findByText(/toplu yanıt yoktur/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Deniz Ak: seç' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Seç ve vardiyayı yaz' }));
    await waitFor(() => expect(api.find('POST', '/approvals/decide')).toHaveLength(1));
    expect(api.find('POST', '/approvals/decide')[0].body).toMatchObject({ tab: 'open-shifts', id: 'app1', openShiftId: 'os1', decision: 'APPROVED' });
  });

  it('sekmede seçilenleri toplu reddeder; atlananları nedeniyle gösterir', async () => {
    const { api } = renderApp('/panel/onaylar?sekme=fazla-mesai', {
      ...signedIn,
      routes: routes({ 'POST /approvals/bulk': { tab: 'overtime', decision: 'REJECTED', done: 0, failed: 1, results: [{ id: 'i1', ok: false, message: 'Bu şubenin fazla mesailerinde karar verme yetkiniz yok.' }] } }),
    });
    expect(await screen.findByRole('tab', { name: 'Fazla mesai (1)', selected: true })).toBeInTheDocument();
    const reject = screen.getByRole('button', { name: 'Seçilenleri reddet' });
    expect(reject).toBeDisabled();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ece Kaya talebini seç' }));
    await userEvent.click(reject);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Bu işlem geri alınamaz.');
    const go = within(dialog).getByRole('button', { name: 'Hepsini reddet' });
    expect(go).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Karar notu \(zorunlu\)/), 'Planlı değildi');
    await userEvent.click(go);
    await waitFor(() => expect(api.find('POST', '/approvals/bulk')).toHaveLength(1));
    expect(api.find('POST', '/approvals/bulk')[0].body).toEqual({ tab: 'overtime', ids: ['i1'], decision: 'REJECTED', note: 'Planlı değildi' });
    expect(await within(dialog).findByText('0 talep sonuçlandı, 1 talep atlandı.')).toBeInTheDocument();
    expect(within(dialog).getByText(/yetkiniz yok/)).toBeInTheDocument();
  });

  it('bekleyen iş yoksa boş durum gösterir; personel sayfayı ve menü girişini görmez', async () => {
    const first = renderApp('/panel/onaylar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /approvals/summary': summary(), 'GET /approvals': { items: [], count: 0 } } });
    expect(await screen.findByText('Onay bekleyen iş yok')).toBeInTheDocument();
    first.unmount();
    renderApp('/panel/onaylar', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /approvals/summary': summary() } });
    await waitFor(() => expect(screen.queryByRole('tab', { name: /Tümü/ })).not.toBeInTheDocument());
    expect(screen.queryByRole('link', { name: /Onay kutusu/ })).not.toBeInTheDocument();
  });
});

describe('giriş-çıkış kayıtları: düzeltme nedeni ve geçmişi', () => {
  const at = (h: number) => {
    const d = new Date(Date.now() - 86_400_000);
    d.setHours(h, 0, 0, 0);
    return d.toISOString();
  };
  const record = {
    id: 'a1', branchId: 'br', branchName: 'Kadıköy', membershipId: 'm-1', personName: 'Ece Kaya', clockInAt: at(9), clockOutAt: at(17), clockInDistanceM: null, clockOutDistanceM: null,
    source: 'SELF', note: null, edited: true, grossMinutes: 480, breakMinutes: 0, unpaidBreakMinutes: 0, netMinutes: 480, breaks: [], openBreak: null, longBreaks: 0, plan: null,
  };
  const history = [
    {
      id: 'c1', branchId: 'br', branchName: 'Kadıköy', membershipId: 'm-1', personName: 'Ece Kaya', attendanceRecordId: 'a1', kind: 'UPDATE', kindLabel: 'Saat düzeltildi', status: 'APPLIED', statusLabel: 'Uygulandı',
      oldValues: { clockInAt: at(10), clockOutAt: at(17) }, newValues: { clockInAt: at(9), clockOutAt: at(17) }, reason: 'Giriş saatini yanlış okutmuş', requestedByName: 'Ayşe Yılmaz', decidedByName: null, decidedAt: null,
      decisionNote: null, createdAt: at(18), own: false, canDecide: false, canCancel: false,
    },
  ];
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /attendance': [record],
    'GET /attendance/missed': [],
    'GET /attendance/breaks': { rows: [], people: [] },
    'GET /attendance-corrections': history,
    ...extra,
  });

  it('silerken neden ister ve nedeni sunucuya gönderir', async () => {
    const { api } = renderApp('/panel/giris-cikis', { ...signedIn, routes: routes({ 'DELETE /attendance/a1': { ok: true } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Ece Kaya kaydını sil' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Eski değerler düzeltme geçmişinde kalır.');
    const del = within(dialog).getByRole('button', { name: 'Sil' });
    expect(del).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Silme nedeni/), 'Çift kayıt');
    await userEvent.click(del);
    await waitFor(() => expect(api.find('DELETE', '/attendance/a1')).toHaveLength(1));
    expect(api.find('DELETE', '/attendance/a1')[0].body).toEqual({ reason: 'Çift kayıt' });
  });

  it('düzenlerken eski ve yeni saatleriyle düzeltme geçmişini gösterir; neden zorunludur', async () => {
    renderApp('/panel/giris-cikis', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('button', { name: 'Ece Kaya kaydını düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Düzeltme nedeni/)).toBeRequired();
    expect(await within(dialog).findByText(/Giriş saatini yanlış okutmuş/)).toBeInTheDocument();
    expect(dialog).toHaveTextContent('10:00');
    expect(dialog).toHaveTextContent('Ayşe Yılmaz');
  });
});
