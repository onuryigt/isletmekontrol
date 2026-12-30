import { OpenList } from './drawer/Report';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type { Ticket, TicketCommand } from '../../lib/pos';
import { useApproval } from './payment/useApproval';
import type { PosApi } from './posApi';
import { notificationTarget } from '../../components/NotificationBell';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { ApprovalCard } from './ApprovalCard';
import { ApprovalNotices } from './ApprovalNotices';
import { dailyText, recentMonths, type RequestRow } from './approvals';
import { posRolePresets } from './rolePresets';

const id = '22222222-2222-4222-8222-222222222222';
const time = '2032-03-15T08:00:00.000Z';
const daily = { count: 0, amount: 0 };
const row: RequestRow = {
  id, ticketId: 'a', requesterName: 'Satıcı Bir', requesterId: 'kimlik', branchId: 'b', canDecide: true,
  decision: 'PENDING', action: 'REFUND', amount: 1234, summary: 'Ürün iadesi', createdAt: time, expiresAt: '2032-03-15T08:05:00Z',
  snapshot: { currency: 'TRY', branchName: 'Şube', tableName: 'İlk masa', terminalName: 'Kasa', version: 1, number: 5, total: 3200,
    discountTotal: 300, suspicious: false, lines: [{ id: 'l', name: 'İçecek', quantity: 2, requestedQuantity: 1, unitPrice: 1750, selected: true }],
    payments: [{ id: 'p', name: 'Nakit', amount: 3200, selected: true, status: 'SUCCESS', refunded: 200, requestedRefund: 1234 }],
    paid: 3200, refundable: 3000, refunded: 200, restock: false, reason: 'Ürün hatalı', voids: daily, treats: daily },
};

const access = ownerAccess();
access.permissions.POS_APPROVE = 'ACCOUNT';
access.permissions.POS_MANAGE = 'ACCOUNT';
access.modules = { ...access.modules, POS: true };
const panel = (rows: RequestRow[], params = '', routes: Record<string, Route> = {}) =>
  renderApp('/panel/satis-ekrani/onaylar' + params, { token: 'oturum', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(access), 'GET /pos/approvals': { branches: [{ id: 'b', name: 'Şube', manage: true }], rows }, ...routes,
  } });
const worker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(time));
});
afterEach(() => {
  if (worker) Object.defineProperty(navigator, 'serviceWorker', worker);
  else Reflect.deleteProperty(navigator, 'serviceWorker');
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Onay ekranı', () => {
  it('yanıt gelene kadar beş satır gösterir', async () => {
    panel([], '', { 'GET /pos/approvals': () => new Promise(() => {}) });
    expect((await screen.findByLabelText('Talepler yükleniyor')).children).toHaveLength(5);
  });

  it('puanlı iade talebinde tutarın puan dahil olduğunu ve payları ayrı yazar', () => {
    const s = row.snapshot!;
    const payments = [{ id: 'n', name: 'Nakit', kind: 'CASH', amount: 2800, selected: true, status: 'SUCCESS', requestedRefund: 834 },
      { id: 'p', name: 'Sadakat', kind: 'LOYALTY', amount: 400, selected: true, status: 'SUCCESS', requestedRefund: 400 }];
    render(<ApprovalCard row={{ ...row, snapshot: { ...s, payments } }} decide={vi.fn()} expanded onToggle={vi.fn()} />);
    expect(screen.getByText('İade · ₺12,34 (puan dahil)')).toBeVisible();
    expect(screen.getByText(/Sadakat ·/)).toHaveTextContent('Puan olarak dönecek ₺4,00');
    expect(screen.getByText(/Nakit ·/)).toHaveTextContent('İade talebi ₺8,34');
  });

  it('cihaz iptali bekleyenler süzgeci nakit ödemeyi dışarıda bırakır', async () => {
    const pending: RequestRow = { ...row, action: 'PAYMENT_DELETE', decision: 'APPROVED', summary: 'Kartlı ödeme',
      snapshot: { ...row.snapshot!, payments: [{ ...row.snapshot!.payments[0], device: true }] } };
    panel([pending, { ...pending, id: 'diğer', summary: 'Nakit ödeme', snapshot: row.snapshot }], '?sekme=gecmis&durum=WAITING_POS');
    expect(await screen.findByText('Kartlı ödeme')).toBeVisible();
    expect(screen.queryByText('Nakit ödeme')).toBeNull();
  });

  it.each(['PAYMENT_VOID', 'PAYMENT_EDIT', 'PAYMENT_RETURN', 'REOPEN', 'REFUND'] as const)('%s talebini PIN taşımadan özgün sürümle gönderir', async type => {
    const requestApproval = vi.fn().mockResolvedValue({ id });
    const api = { requestApproval, approvers: vi.fn().mockResolvedValue([]) } as unknown as PosApi;
    const ticket = { id, version: 4 } as Ticket;
    const cmd: TicketCommand = { type, paymentId: 'ödeme', paymentMethodId: 'yöntem', reason: 'Hatalı ödeme' };
    const sent = vi.fn();
    const send = vi.fn().mockRejectedValue(new ApiError(403, 'Onay gerekli', 'POS_APPROVAL_REQUIRED', {
      action: type === 'PAYMENT_VOID' ? 'PAYMENT_DELETE' : type === 'PAYMENT_RETURN' ? 'REFUND' : type, approvers: [], amount: 250,
    }));
    function Payment() {
      const { run, layer } = useApproval(api);
      return <><button onClick={() => void run(send, null, undefined, { ticket, cmd, sent })}>Dene</button>{layer}</>;
    }
    render(<Payment />);
    await userEvent.click(screen.getByText('Dene'));
    await userEvent.click(await screen.findByText('Uzaktan onay iste'));
    await waitFor(() => expect(sent).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledOnce();
    expect(requestApproval).toHaveBeenCalledWith(id, { ...cmd, version: 4, clientOpId: expect.any(String) });
  });

  it('kişi listesinden seçim; bekleyenlerde en uzun bekleyen önce, istenirse en yeni', async () => {
    panel([row, { ...row, id: 'ikinci', summary: 'Eski kayıt', requesterName: 'Satıcı İki', requesterId: 'ikinci', createdAt: '2032-03-14T21:00:00Z' }]);
    await screen.findByText('Eski kayıt');
    const first = () => screen.getAllByRole('article')[0];
    expect(first()).toHaveTextContent('Eski kayıt');
    await userEvent.click(screen.getByLabelText('Tarih sırası'));
    expect(screen.getByRole('option', { name: 'Önce en uzun bekleyen' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Önce en yeni' }));
    expect(first()).toHaveTextContent('Ürün iadesi');
    await userEvent.type(screen.getByLabelText('Talep eden'), 'bir');
    await userEvent.click(await screen.findByRole('option', { name: 'Satıcı Bir' }));
    expect(screen.getByText('Ürün iadesi')).toBeVisible();
    expect(screen.queryByText('Eski kayıt')).toBeNull();
  });

  it('karar düğmeleri yalnız karar verebilene ve süre dolmadan görünür', async () => {
    const card = (over: Partial<RequestRow>) => <ApprovalCard expanded onToggle={() => undefined} row={{ ...row, ...over }} decide={vi.fn()} />;
    const visible = () => ['Onayla', 'Reddet'].map(name => !!screen.queryByRole('button', { name }));
    const view = render(card({}));
    expect(visible()).toEqual([true, true]);
    expect(screen.getByLabelText('Karar notu')).toBeVisible();
    view.rerender(card({ canDecide: false, own: true }));
    expect(visible()).toEqual([false, false]);
    expect(screen.queryByLabelText('Karar notu')).toBeNull();
    view.rerender(card({ expiresAt: time }));
    expect(visible()).toEqual([false, false]);
    expect(screen.getByText('Süresi doldu')).toBeVisible();
  });

  it('işlem ve şube süzgeci listeyi daraltır; 14 işlem ve 9 durum seçilebilir', async () => {
    const other = { ...row, id: 'ikram', action: 'TREAT' as const, summary: 'Çay ikramı', branchId: 'c' };
    panel([row, other, { ...other, id: 'merkez', summary: 'Merkez ikramı', branchId: 'b' }], '', {
      'GET /pos/approvals': { branches: [{ id: 'b', name: 'Merkez' }, { id: 'c', name: 'Sahil' }], rows: [row, other, { ...other, id: 'merkez', summary: 'Merkez ikramı', branchId: 'b' }] },
    });
    await screen.findByText('Çay ikramı');
    const shown = () => ['Ürün iadesi', 'Çay ikramı', 'Merkez ikramı'].filter(text => screen.queryByText(text));
    const choose = async (label: string, option: string) => {
      await userEvent.click(screen.getByLabelText(label));
      const options = (await screen.findAllByRole('option')).map(o => o.textContent);
      await userEvent.click(screen.getByRole('option', { name: option }));
      return options;
    };
    expect(shown()).toHaveLength(3);
    expect(await choose('İşlem', 'İkram')).toEqual(['Tümü', 'İkram', 'İndirim', 'Zayi', 'Kalem iptali', 'Adisyon iptali', 'Fiyat düşürme', 'Fiyat artırma',
      'Ödeme silme', 'Ödeme düzeltme', 'Yeniden açma', 'İade', 'Birleştirme', 'Ürün taşıma', 'Masa taşıma']);
    expect(shown()).toEqual(['Çay ikramı', 'Merkez ikramı']);
    expect(await choose('Şube', 'Sahil')).toEqual(['Tüm şubeler', 'Merkez', 'Sahil']);
    expect(shown()).toEqual(['Çay ikramı']);
    await choose('İşlem', 'Tümü');
    await choose('Şube', 'Merkez');
    expect(shown()).toEqual(['Ürün iadesi', 'Merkez ikramı']);
    expect(await choose('Durum', 'Bekliyor')).toEqual(['Tümü', 'Bekliyor', 'Onaylandı', 'Reddedildi', 'Geri çekildi', 'İptal edildi', 'Süresi doldu',
      'Uygulandı', 'Uygulanamadı', "POS'tan iptal bekleniyor"]);
  });

  it('geçmişte isteyen kişi özeti, ortanca karar süresi ve özetten kişiye süzme', async () => {
    const decided = (key: string, seconds: number, who = 'kimlik'): RequestRow => ({ ...row, id: key, decision: 'APPROVED', result: 'APPLIED', summary: key, requesterId: who,
      requesterName: who, decidedAt: new Date(Date.parse(time) + seconds * 1000).toISOString() });
    const requesters = [
      { requesterId: 'kimlik', name: 'Satıcı Bir', total: 5, approved: 3, rejected: 1, expired: 1, pending: 0, amount: 6170, approvalRate: 75 },
      { requesterId: 'ikinci', name: 'Satıcı İki', total: 1, approved: 0, rejected: 0, expired: 1, pending: 0, amount: 1234, approvalRate: null },
    ];
    // Ortanca 10 ve 30 saniyenin ortası; ortalama olsa 160 olurdu. Bekleyen ve süresi dolan sayılmaz.
    const rows = [decided('Uzun', 595), decided('Kısa', 5), decided('Orta', 30, 'ikinci'), decided('Az', 10), { ...decided('Dolan', 9000), decision: 'EXPIRED' }, row];
    panel(rows, '?sekme=gecmis', { 'GET /pos/approvals': { branches: [{ id: 'b', name: 'Şube' }], rows, requesters } });
    expect(await screen.findByText('Medyan karar süresi · 20 sn')).toBeVisible();
    const table = screen.getByRole('table', { name: 'Talep edene göre özet' });
    const cells = within(table).getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell').map(c => c.textContent));
    expect(cells).toEqual([['Satıcı Bir', '5', '3', '1', '1', '%75', '₺61,70'], ['Satıcı İki', '1', '0', '0', '1', '—', '₺12,34']]);
    await userEvent.click(within(table).getByRole('button', { name: 'Satıcı İki' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    expect(screen.getByRole('article')).toHaveTextContent('Orta');
  });

  it('şube seçilince isteyen kişi özeti de yalnız o şubeyi sayar', async () => {
    const branchRow = (key: string, branchId: string, who: string): RequestRow => ({ ...row, id: key, branchId, summary: key, requesterId: who, requesterName: who,
      decision: 'APPROVED', result: 'APPLIED', decidedAt: time });
    const total = (name: string) => ({ requesterId: name, name, total: 1, approved: 1, rejected: 0, expired: 0, pending: 0, amount: 100, approvalRate: 100 });
    panel([], '?sekme=gecmis&sube=b', { 'GET /pos/approvals': {
      branches: [{ id: 'b', name: 'Merkez', requesters: [total('Merkez Satıcı')] }, { id: 'c', name: 'Sahil', requesters: [total('Sahil Satıcı')] }],
      rows: [branchRow('Merkez işi', 'b', 'Merkez Satıcı'), branchRow('Sahil işi', 'c', 'Sahil Satıcı')],
      requesters: [total('Merkez Satıcı'), total('Sahil Satıcı')],
    } });
    expect(await screen.findByText('Merkez işi')).toBeVisible();
    expect(screen.queryByText('Sahil işi')).toBeNull();
    const table = screen.getByRole('table', { name: 'Talep edene göre özet' });
    expect(within(table).getByText('Merkez Satıcı')).toBeVisible();
    expect(within(table).queryByText('Sahil Satıcı')).toBeNull();
  });

  it('panel listesi canlı akıştan gelen olayla yenilenir', async () => {
    let send!: (text: string) => void;
    const stream = new ReadableStream<Uint8Array>({ start: c => { send = text => c.enqueue(new TextEncoder().encode(text)); } });
    let rows: RequestRow[] = [];
    const { api } = panel([], '', {
      'GET /pos/approvals': () => ({ branches: [{ id: 'b', name: 'Şube' }], rows }),
      'GET /pos/approvals/stream': () => new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    expect(await screen.findByText('Gösterilecek talep yok.')).toBeVisible();
    rows = [row];
    const before = api.find('GET', '/pos/approvals').length;
    await act(async () => { send('event: approval\ndata: {}\n\n'); });
    expect(await screen.findByText('Ürün iadesi')).toBeVisible();
    expect(api.find('GET', '/pos/approvals')).toHaveLength(before + 1);
    expect(api.find('GET', '/pos/approvals/stream')[0].headers).toMatchObject({ Authorization: 'Bearer oturum', 'X-Account-Id': ACCOUNT_ID });
  });

  it.each(['Bugün', 'Dün', 'Son 7 gün', 'Son 30 gün', 'Bu ay', 'Geçen ay'])('çift takvimde %s', async label => {
    panel([row, { ...row, id: 'dün', summary: 'Dünkü talep', createdAt: '2032-03-14T20:59:00Z' }]);
    await screen.findByText('Ürün iadesi');
    await userEvent.click(screen.getByRole('button', { name: /Tarih aralığı/ }));
    const calendar = within(screen.getByRole('dialog', { name: 'Tarih aralığı' }));
    expect(calendar.getAllByText('15').length).toBeGreaterThanOrEqual(2);
    await userEvent.click(calendar.getByText(label));
    expect(!!screen.queryByText('Ürün iadesi')).toBe(!['Dün', 'Geçen ay'].includes(label));
    expect(!!screen.queryByText('Dünkü talep')).toBe(!['Bugün', 'Geçen ay'].includes(label));
  });

  it.each([[2, '2032-01-16'], [3, '2031-12-16'], [6, '2031-09-16']] as const)('son %i ay yıl sınırında doğru başlar', async (n, from) => {
    expect(recentMonths('2032-03-15', n)).toEqual({ from, to: '2032-03-15' });
    panel([{ ...row, decision: 'REJECTED', createdAt: from + 'T00:00:00Z' }], '?sekme=gecmis');
    await screen.findByText('Son 30 günde gösterilecek talep yok.');
    await userEvent.click(screen.getByRole('button', { name: 'Son ' + n + ' ay' }));
    expect(await screen.findByText('Ürün iadesi')).toBeVisible();
  });

  it('merkezden iki kişi ile şube rolünü seçer ve birine kasa atar', async () => {
    const path = '/pos/approvals/settings/b';
    const settings = { roles: [], people: [], minutes: 5, timeout: 'WAIT', rules: [] };
    const response = { people: ['A', 'B'].map(name => ({ name, id: name, scope: 'ACCOUNT', roleId: 'merkez' })),
      roles: [{ id: 'şube', name: 'Müdür' }], settings, terminals: [{ id: 'kasa', name: 'Salon' }], limits: [], recent: [] };
    const view = panel([], '?sube=b', { ['GET ' + path]: response, ['PUT ' + path]: response });
    await userEvent.click(await screen.findByText('Onaycılar ve kanallar'));
    await userEvent.click(await screen.findByText(/Genel merkezden tümünü seç/));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Müdür' }));
    await userEvent.click(screen.getByLabelText('A'));
    await userEvent.click(screen.getByRole('option', { name: 'Salon' }));
    await userEvent.click(screen.getByText('Şube ayarlarını kaydet'));
    await waitFor(() => expect(view.api.find('PUT', path)[0].body).toMatchObject({
      roles: ['şube'], people: [{ membershipId: 'B' }, { membershipId: 'A', terminalId: 'kasa' }],
    }));
  });

  it('bir onaycıya telefon ile birden çok kasa seçilir; hepsi kaldırılınca kişi listeden çıkar', async () => {
    const path = '/pos/approvals/settings/b';
    const settings = { roles: ['şube'], people: [{ membershipId: 'A', terminalId: 'kasa' }], minutes: 5, timeout: 'WAIT', rules: [] };
    const response = { manyChannels: true, people: ['A', 'B'].map(name => ({ name, id: name, scope: 'ACCOUNT', roleId: 'merkez' })),
      roles: [{ id: 'şube', name: 'Müdür' }], settings, terminals: [{ id: 'kasa', name: 'Salon' }, { id: 'bar', name: 'Bar' }], limits: [], recent: [] };
    const view = panel([], '?sube=b', { ['GET ' + path]: response, ['PUT ' + path]: response });
    await userEvent.click(await screen.findByText('Onaycılar ve kanallar'));
    const box = async (who: string, name: string) => within(await screen.findByRole('group', { name: who })).getByRole('checkbox', { name });
    expect(await box('A', 'Salon')).toBeChecked();
    expect(await box('A', 'Telefon')).not.toBeChecked();
    await userEvent.click(await box('A', 'Bar'));
    await userEvent.click(await box('A', 'Telefon'));
    await userEvent.click(await box('B', 'Telefon'));
    await userEvent.click(screen.getByText('Şube ayarlarını kaydet'));
    await waitFor(() => expect(view.api.find('PUT', path)[0].body.people).toEqual([
      { membershipId: 'A', app: true, terminalIds: ['kasa', 'bar'] }, { membershipId: 'B', app: true, terminalIds: [] }]));
  });

  it('kaldırılan kasa temizlenince kişinin telefonu ve öteki kasası kalır', async () => {
    const path = '/pos/approvals/settings/b';
    const people = [{ membershipId: 'A', app: true, terminalIds: ['eski', 'kasa'] }, { membershipId: 'B', app: false, terminalIds: ['eski'] }, { membershipId: 'ayrılan', app: true, terminalIds: [] }];
    const response = { manyChannels: true, people: ['A', 'B'].map(name => ({ name, id: name, scope: 'ACCOUNT', roleId: 'merkez' })),
      roles: [{ id: 'şube', name: 'Müdür' }], settings: { roles: ['şube'], people, minutes: 5, timeout: 'WAIT', rules: [] }, terminals: [{ id: 'kasa', name: 'Salon' }], limits: [], recent: [] };
    const view = panel([], '?sube=b', { ['GET ' + path]: response, ['PUT ' + path]: response });
    await userEvent.click(await screen.findByText('Onaycılar ve kanallar'));
    await userEvent.click(await screen.findByRole('button', { name: 'Temizle' }));
    await userEvent.click(screen.getByText('Şube ayarlarını kaydet'));
    await waitFor(() => expect(view.api.find('PUT', path)[0].body.people).toEqual([{ membershipId: 'A', app: true, terminalIds: ['kasa'] }]));
  });

  it('iade bakiyesi, seçilen ödeme ve kalem, hedef ve başarısızlık aynı kartta görünür', () => {
    const card = (r: RequestRow) => <ApprovalCard expanded onToggle={vi.fn()} decide={vi.fn()} row={r} />;
    const view = render(card(row));
    expect(screen.getByText(/İade edilebilir/)).toHaveTextContent('₺30,00');
    expect(screen.getByText(/Seçilen ödeme/)).toHaveTextContent('Alındı');
    expect(screen.getByText(/Seçilen ödeme/)).toHaveTextContent('İade talebi ₺12,34');
    expect(screen.getByText(/İstenen 1/)).toBeVisible();
    expect(screen.getByLabelText('Karar notu')).toHaveAttribute('maxlength', '500');
    view.rerender(card({ ...row, decision: 'APPROVED', result: 'FAILED', failureCode: 'refund_device_failed' }));
    expect(screen.queryByText('İade izni verildi')).toBeNull();
    expect(screen.getByText(/Cihaz iadesi başarısız/)).toBeVisible();
    view.rerender(card({ ...row, action: 'MOVE_LINES', snapshot: { ...row.snapshot!, targetNumber: 8, targetVersion: 3, targetTable: 'Masa B', targetTotal: 700 } }));
    expect(screen.getByText(/Hedef ·/)).toHaveTextContent('Masa B #8 · sürüm 3');
  });

  it('ayrıntıda istenen fiyat, indirim ve sebep ile geçmişteki karar birlikte görünür', async () => {
    panel([{ ...row, decision: 'APPROVED', result: 'APPLIED', decidedVia: 'APP', decidedName: 'Onaycı', decidedAt: time,
      decisionNote: 'İncelendi', snapshot: { ...row.snapshot!, unitPrice: 900, discountType: 'PERCENT', discountValue: 1500 },
    }], '?id=' + id);
    const article = await screen.findByRole('article');
    for (const text of ['İade · ₺12,34', 'Şube · İlk masa · #5', 'Satıcı Bir', '15.03.2032', 'İade izni verildi',
      'Yeni birim fiyat ₺9,00', 'İstenen indirim %15', 'Ürün hatalı', 'Onaycı · Yönetici uygulaması', 'İncelendi']) {
      expect(article).toHaveTextContent(text);
    }
    expect(screen.queryByLabelText('Karar notu')).toBeNull();
  });

  it.each([true, false])('karar kanalı pencere genişliğinden bağımsızdır, kurulu görünüm %s', async installed => {
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({ matches: installed && q.includes('standalone'), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.stubGlobal('innerWidth', 360);
    const path = '/pos/approvals/' + id + '/decision';
    const view = panel([row], '?id=' + id, { ['POST ' + path]: {} });
    await userEvent.click(await screen.findByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(view.api.find('POST', path)[0].body).toMatchObject({ decision: 'APPROVED', channel: installed ? 'APP' : 'PANEL' }));
  });

  it('bildirimden başka hesapta kart açılmaz, bağlantı yerine doğrulanmış kimlik kullanılır', async () => {
    const n = { entityType: 'POS_APPROVAL', kind: 'POS_APPROVAL', entityId: id, link: 'https://ornek.invalid' };
    expect(notificationTarget(n, 'panel')).toBe('/panel/satis-ekrani/onaylar?id=' + id);
    expect(notificationTarget({ ...n, entityId: 'hatalı' }, 'staff')).toBeNull();
    panel([row], '?hesap=farkli&id=' + id);
    expect(await screen.findByText(/bu hesapta erişiminiz yok/)).toBeVisible();
    expect(screen.queryByText('Ürün iadesi')).toBeNull();
  });

  it('odak, aşağı çekme ve öndeki bildirim listeyi yeniler, kart açılmaz', async () => {
    const sw = new EventTarget();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
    const view = panel([row]);
    const el = await screen.findByText('Ürün iadesi');
    const count = () => view.api.find('GET', '/pos/approvals').length;
    let before = count();
    fireEvent.focus(window);
    await waitFor(() => expect(count()).toBeGreaterThan(before));
    before = count();
    fireEvent.touchStart(el, { touches: [{ clientY: 10 }] });
    fireEvent.touchEnd(el, { changedTouches: [{ clientY: 120 }] });
    await waitFor(() => expect(count()).toBeGreaterThan(before));
    before = count();
    act(() => { sw.dispatchEvent(new MessageEvent('message', { data: { kind: 'POS_APPROVAL', id, accountId: ACCOUNT_ID, refreshOnly: true } })); });
    await waitFor(() => expect(count()).toBeGreaterThan(before));
    expect(screen.queryByLabelText('Karar notu')).toBeNull();
  });

  it('kapalı panel için bir bağlantı açar, açık panelde aynı bildirimi üç saniye tekilleştirir', async () => {
    const clients = { matchAll: vi.fn().mockResolvedValue([]), openWindow: vi.fn() };
    const listeners: Record<string, (event: unknown) => void> = {};
    const self = { clients, addEventListener: (key: string, fn: (e: unknown) => void) => { listeners[key] = fn; } };
    runInNewContext(readFileSync(resolve(__dirname, '../../../public/sw.js'), 'utf8'), { self, Date, URL });
    const click = () => {
      let done: Promise<void> | undefined;
      listeners.notificationclick({ notification: { close: vi.fn(), data: { kind: 'POS_APPROVAL', accountId: ACCOUNT_ID, id } },
        waitUntil: (p: Promise<void>) => { done = p; } });
      return done;
    };
    await click();
    await click();
    expect(clients.openWindow).toHaveBeenCalledTimes(1);
    expect(clients.openWindow).toHaveBeenCalledWith('/panel/satis-ekrani/onaylar?id=' + id + '&hesap=' + ACCOUNT_ID);
    const tab = { visibilityState: 'visible', url: 'https://app.test/panel/satis-ekrani/onaylar', postMessage: vi.fn(), focus: vi.fn() };
    clients.matchAll.mockResolvedValue([tab]);
    const push = (data: object) => {
      let done: Promise<void> | undefined;
      listeners.push({ data: { json: () => ({ data }) }, waitUntil: (p: Promise<void>) => { done = p; } });
      return done;
    };
    await push({ kind: 'POS_APPROVAL', accountId: ACCOUNT_ID, id, link: 'https://ornek.invalid' });
    await push({ kind: 'POS_DELIVERY', accountId: ACCOUNT_ID, userId: id });
    await push({ kind: 'POS_DELIVERY', accountId: ACCOUNT_ID, userId: 'hatalı' });
    expect(tab.postMessage.mock.calls).toEqual([
      [{ kind: 'POS_APPROVAL', accountId: ACCOUNT_ID, id, refreshOnly: true }],
      [{ kind: 'POS_DELIVERY', accountId: ACCOUNT_ID, userId: id }],
    ]);
    expect(tab.focus).not.toHaveBeenCalled();
    vi.setSystemTime(Date.parse(time) + 3000);
    await click();
    expect(tab.postMessage).toHaveBeenCalledWith({ kind: 'POS_APPROVAL', accountId: ACCOUNT_ID, id });
    expect(tab.focus).toHaveBeenCalledOnce();
  });

  it.each([['Kasa açılışı', 'POS_DRAWER_OPEN'], ['Paket servis', 'POS_DELIVERY'], ['Şüpheli işlem', 'SALES_SUSPICIOUS']])('%s tercihi kişiye ve hesaba bağlı', async (label, kind) => {
    const sw = new EventTarget();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
    const show = (accountId: string) => render(<ApprovalNotices accountId={accountId} userId="kişi" />);
    const view = show(ACCOUNT_ID);
    const send = () => act(() => { sw.dispatchEvent(new MessageEvent('message', { data: { accountId: ACCOUNT_ID, userId: 'kişi', kind } })); });
    await userEvent.click(screen.getByText('Bildirim tercihleri'));
    await userEvent.click(screen.getByLabelText(label));
    send();
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByLabelText(label));
    send();
    expect(screen.getByRole('alert')).toHaveTextContent(label);
    view.unmount();
    show('başka');
    await userEvent.click(screen.getByText('Bildirim tercihleri'));
    expect(screen.getByLabelText(label)).toBeChecked();
    send();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(posRolePresets)('hazır $name rolü düzenlemeye açılır, onay yetkisi eklenmez', async preset => {
    const catalog = [...new Set(posRolePresets.flatMap(r => r.permissions.map(p => p.permission)))].map(key => ({
      key, label: key, group: 'Satış', scopes: ['BRANCH', 'OWN'],
    }));
    const view = renderApp('/panel/roller', { token: 'oturum', accountId: ACCOUNT_ID, routes: {
      ...signedInRoutes(access), 'GET /roles': [], 'GET /permissions': catalog, 'POST /roles': {},
    } });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni rol' }));
    await userEvent.click(await screen.findByLabelText('Şu rolden başla'));
    await userEvent.click(screen.getByRole('option', { name: preset.name }));
    expect(screen.getByLabelText('Rol adı')).toHaveValue(preset.name);
    expect(preset.permissions.some(p => p.permission === 'POS_APPROVE')).toBe(false);
    await userEvent.click(screen.getByText('Kaydet'));
    await waitFor(() => expect(view.api.find('POST', '/roles')[0].body).toEqual({ name: preset.name, permissions: preset.permissions }));
  });
});

it('gizli onayda sıfır tutar, ayrıntı ve karar düğmeleri gösterilmez', () => {
  render(<ApprovalCard row={{ ...row, hidden: true, amount: 0 }} decide={vi.fn()} expanded onToggle={vi.fn()} />);
  const card = screen.getByRole('article');
  expect(card).toHaveTextContent('Tutar gizli');
  expect(card).not.toHaveTextContent('0,00');
  expect(card).not.toHaveTextContent(row.summary);
  expect(within(card).queryAllByRole('button')).toHaveLength(0);
});

it('gizli açık adisyonu gerçek sıfır bakiyeden ayırır', () => {
  const item = { id: '1', name: 'Masa 1', openedAt: time, total: 0, unpaid: 0, stale: false };
  render(<OpenList rows={[{ ...item, hidden: true }, { ...item, id: '2', name: 'Masa 2' }]} />);
  const [hidden, visible] = screen.getAllByRole('alert');
  expect(hidden).toHaveTextContent('Tutar gizli');
  expect(hidden).not.toHaveTextContent('0,00');
  expect(visible).toHaveTextContent('0,00');
});

it.each(['EUR', 'USD', undefined, 'bad'])('uzaktan iade talebinin tutarlarında kayıtlı birimi kullanır (%s)', currency => {
  const snapshot = { ...row.snapshot!, currency, pending: 700 };
  const { container } = render(<ApprovalCard expanded row={{ ...row, snapshot }} decide={vi.fn()} onToggle={vi.fn()} />);
  expect(container.textContent).not.toContain('₺');
  const symbol = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : '';
  for (const value of ['12,34', '32,00', '17,50', '3,00', '7,00', '30,00', '2,00']) {
    expect(container.textContent).toContain(symbol + value);
  }
  if (!symbol) expect(container.textContent).not.toMatch(/[€$]/);
});

it.each([
  { unit: 'USD', total: 3, amount: 3702, expected: '€24,68 · $12,34' },
  { unit: 'EUR', total: 3, amount: 3702, expected: '€37,02' },
  { unit: null, total: 3, amount: 3702, expected: '—' },
  { unit: 'USD', total: 4, amount: 4936, expected: '—' },
  { unit: 'USD', total: 3, amount: 9999, expected: '—' },
])('onay özetinde yalnız tam ve doğrulanmış tutarlar birimlerine göre gösterilir (%#)', async ({ unit, total, amount, expected }) => {
  const rows = ['EUR', unit, 'EUR'].map((currency, index) => ({ ...row, id: String(index), decision: 'APPROVED', snapshot: { ...row.snapshot!, currency } }));
  const requesters = [{ requesterId: 'kimlik', name: 'Satıcı Bir', total, approved: total, rejected: 0, expired: 0, pending: 0, amount, approvalRate: 100 }];
  panel(rows, '?sekme=gecmis', { 'GET /pos/approvals': { branches: [{ id: 'b', name: 'Şube' }], rows, requesters } });
  const table = await screen.findByRole('table', { name: 'Talep edene göre özet' });
  expect(within(table).getAllByRole('cell').at(-1)?.textContent).toBe(expected);
});

it('günlük özette yalnız birimi doğrulanan tutar işlem sayısına eklenir', () => {
  const total = { count: 3, amount: 3000 };
  expect(dailyText(total)).toBe('3 işlem');
  expect(dailyText({ ...total, currency: 'bad' })).toBe('3 işlem');
  expect(dailyText({ ...total, currency: 'USD' })).toBe('3 işlem · $30,00');
});

it('aynı kişi iki şubede çalıştığında seçili şube tutarını kendi biriminde gösterir', async () => {
  const rows = ['EUR', 'USD'].map((currency, i) => ({ ...row, id: String(i), branchId: i ? 'c' : 'b', decision: 'APPROVED', snapshot: { ...row.snapshot!, currency } }));
  const requesters = [{ requesterId: 'kimlik', name: 'Satıcı Bir', total: 1, approved: 1, rejected: 0, expired: 0, pending: 0, amount: 1234, approvalRate: 100 }];
  panel(rows, '?sekme=gecmis&sube=c', { 'GET /pos/approvals': { branches: [{ id: 'b', name: 'Merkez', requesters }, { id: 'c', name: 'Sahil', requesters }], rows } });
  const table = await screen.findByRole('table', { name: 'Talep edene göre özet' });
  expect(within(table).getAllByRole('cell').at(-1)?.textContent).toBe('$12,34');
});
