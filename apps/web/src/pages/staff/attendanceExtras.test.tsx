import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { OperationalRequest, OvertimeRow } from '../../api/phase41';
import type { AttendanceRecord } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { visibleCards } from './StaffHome';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const DEVICE = '66666666-6666-4666-8666-666666666666';

const rec = (over: Partial<AttendanceRecord> = {}): AttendanceRecord => ({
  id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe', clockInAt: new Date(Date.now() - 9 * 3_600_000).toISOString(), clockOutAt: null,
  clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', clockInMethod: 'APP', clockOutMethod: null, note: null, edited: false,
  grossMinutes: 540, breakMinutes: 0, unpaidBreakMinutes: 0, netMinutes: 540, breaks: [], openBreak: null, longBreaks: 0, ...over,
});
const branches = [{ id: BRANCH_ID, businessId: 'b1', name: 'Kadıköy', businessName: 'Yılmaz Kafe', requiresLocation: false, radiusM: null }];
const me = (over: object = {}) => ({ open: null, breakTypes: [], upcomingShifts: [], branches, recent: [], ...over });
const allowance = { source: 'BUSINESS', dailyMinutes: 30, maxBreaks: 2, extraMinutes: 10, extraBreaks: 1, usedMinutes: 12, usedCount: 1, remainingMinutes: 28, exceededMinutes: 0, exhausted: false };
const need = (over: object = {}) =>
  reply(409, {
    statusCode: 409, code: 'CONFIRM_REQUIRED', kind: 'LATE_OUT', minutes: 47, message: 'Vardiyanız 18:00 itibarıyla bitti; 47 dk geç çıkış yapıyorsunuz.',
    shift: { startsAt: '2026-12-12T06:00:00Z', endsAt: '2026-12-12T15:00:00Z' }, ticket: null, ...over,
  });
const opReq = (over: Partial<OperationalRequest> = {}): OperationalRequest => ({
  id: 'op1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe', kind: 'EXTRA_BREAK', kindLabel: 'Ek mola', status: 'PENDING', statusLabel: 'Yanıt bekliyor',
  workDate: '2026-12-12', minutes: 15, grantedMinutes: null, note: null, decisionNote: null, decidedByName: null, decidedAt: null, expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
  createdAt: new Date().toISOString(), own: true, canDecide: false, canCancel: true, ...over,
});
const overtime = (over: Partial<OvertimeRow> = {}): OvertimeRow => ({
  id: 'o1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe', attendanceRecordId: 'r0', workDate: '2026-12-10', plannedEndAt: null, declaredMinutes: 40, approvedMinutes: 30,
  adjusted: true, status: 'APPROVED', statusLabel: 'Onaylandı', source: 'SELF', sourceLabel: 'Sonradan bildirim', note: null, decisionNote: 'Yarım saat sayıldı', decidedByName: 'Müdür', decidedAt: '2026-12-11T08:00:00Z',
  createdAt: '2026-12-10T18:00:00Z', own: true, canDecide: false, canCancel: false, ...over,
});
const base = (meData: object, extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(staffAccess()),
  'GET /attendance/me': meData,
  'GET /operational-requests/mine': [],
  'GET /overtime/mine': [],
  'GET /attendance-corrections': [],
  ...extra,
});

describe('giriş-çıkış: ikinci onay ve mola hakkı', () => {
  it('geç çıkışta sorar; onaylanınca fazla mesai bildirimiyle yeniden gönderir', async () => {
    let calls = 0;
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: base(me({ open: rec(), breakAllowance: allowance, policy: { breakBlockOnExhausted: false, secondConfirmEnabled: true, codeEntryEnabled: true } }), {
        'POST /attendance/clock-out': () => (calls++ === 0 ? need() : reply(201, { ...rec({ clockOutAt: new Date().toISOString() }), overtime: { id: 'o9', declaredMinutes: 47, status: 'PENDING' } })),
      }),
    });
    expect(await screen.findByRole('status', { name: 'Mola hakkı' })).toHaveTextContent('Bugünkü mola hakkı 40 dk (10 dk ek onaylı) · kalan 28 dk · 1/3 mola');
    await userEvent.click(screen.getByRole('button', { name: 'Çıkış yap' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Geç çıkış: emin misiniz?');
    expect(dialog).toHaveTextContent('47 dk geç çıkış yapıyorsunuz.');
    expect(within(dialog).getByLabelText('47 dk fazla mesai olarak bildir')).toBeChecked();
    await userEvent.type(within(dialog).getByLabelText('Fazla mesai notu'), 'Kapanış uzadı');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Evet, çıkış yap' }));
    await waitFor(() => expect(api.find('POST', '/attendance/clock-out')).toHaveLength(2));
    expect(api.find('POST', '/attendance/clock-out')[0].body).toEqual({});
    expect(api.find('POST', '/attendance/clock-out')[1].body).toEqual({ confirm: 'LATE_OUT', overtime: true, overtimeNote: 'Kapanış uzadı' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('erken girişte sorar; vazgeçilince giriş yapılmaz', async () => {
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: base(me(), { 'POST /attendance/clock-in': need({ kind: 'EARLY_IN', minutes: 90, message: 'Vardiyanız 14:00 itibarıyla başlıyor; 1 sa 30 dk erken giriş yapıyorsunuz.' }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Giriş yap' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Erken giriş: emin misiniz?');
    expect(within(dialog).queryByLabelText(/fazla mesai olarak bildir/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('POST', '/attendance/clock-in')).toHaveLength(1);
    // Onay sorusu hata kutusunda ayrıca gösterilmez.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('giriş-çıkış: kiosk kodu', () => {
  it('mola bitince kiosk kodunun eski başarı mesajı kalkar', async () => {
    const pause = { id: 'b1', attendanceRecordId: 'r1', membershipId: 'm-staff', breakTypeId: null, open: true, long: false, source: 'SELF' as const, edited: false, startedAt: '2026-12-12T13:00:00Z', endedAt: null, minutes: 0, typeName: null, paid: false, limitMinutes: 30 };
    let active = false;
    renderApp('/m/giris-cikis', { ...signedIn, routes: base(me(), {
      'GET /attendance/me': () => me({ open: rec({ openBreak: active ? pause : null }) }),
      'POST /attendance/code': () => { active = true; return { action: 'break-start', break: pause }; },
      'POST /attendance/break/end': () => { active = false; return { ...pause, endedAt: '2026-12-12T13:01:00Z' }; },
    }) });
    await userEvent.type(await screen.findByLabelText('Kiosk kodu'), '4321');
    await userEvent.click(screen.getByRole('button', { name: 'Kodu gönder' }));
    await screen.findByText('Mola başladı.');
    await userEvent.click(await screen.findByRole('button', { name: /Molayı bitir/ }));
    await waitFor(() => expect(screen.queryByText('Mola başladı.')).toBeNull());
  });

  it('dört haneli kodu gönderir; yanlış kodda kalan hakkı, kilitte bekleme süresini gösterir', async () => {
    let n = 0;
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: base(me(), {
        'POST /attendance/code': () =>
          n++ === 0
            ? reply(400, { code: 'CODE_INVALID', message: 'Kod yanlış ya da süresi dolmuş. Ekrandaki güncel kodu girin. Kalan deneme: 2.', remaining: 2 })
            : reply(429, { code: 'CODE_LOCKED', message: 'Çok fazla yanlış deneme. 60 sn sonra tekrar deneyin.', retryAfterSeconds: 60 }),
      }),
    });
    const input = await screen.findByLabelText('Kiosk kodu');
    const send = screen.getByRole('button', { name: 'Kodu gönder' });
    await userEvent.type(input, '12a3');
    expect(send).toBeDisabled();
    await userEvent.type(input, '4');
    await userEvent.click(send);
    expect(await screen.findByText(/Kalan deneme: 2/)).toBeInTheDocument();
    expect(api.find('POST', '/attendance/code')[0].body).toEqual({ code: '1234' });
    await userEvent.click(send);
    expect(await screen.findByText('Çok fazla yanlış deneme. 60 sn sonra tekrar deneyin.')).toBeInTheDocument();
  });

  it('işletme sayısal kodu kapattıysa kod alanı görünmez', async () => {
    renderApp('/m/giris-cikis', { ...signedIn, routes: base(me({ policy: { breakBlockOnExhausted: false, secondConfirmEnabled: false, codeEntryEnabled: false } })) });
    expect(await screen.findByRole('button', { name: 'Giriş yap' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Kiosk kodu')).not.toBeInTheDocument();
  });

  it('QR sayfasında kodla mola başlar; ikinci onay biletiyle yinelenir', async () => {
    let n = 0;
    const { api } = renderApp('/m/qr', {
      ...signedIn,
      routes: base(me(), {
        'POST /attendance/code': (req: FakeRequest) =>
          n++ === 0
            ? need({ kind: 'EARLY_OUT', minutes: 120, message: 'Vardiyanız 18:00 itibarıyla bitiyor; 2 sa erken çıkış yapıyorsunuz.', ticket: `T1.${DEVICE}.abc.sig0123456789` })
            : req.body.ticket
              ? { action: 'out', record: rec({ clockOutAt: '2026-12-12T13:00:00Z' }) }
              : { action: 'break-start', break: { id: 'b1', startedAt: new Date().toISOString(), endedAt: null, minutes: 0, typeName: null, paid: false, limitMinutes: 30 }, allowance, breakTypes: [] },
      }),
    });
    await userEvent.type(await screen.findByLabelText('Kiosk kodu'), '4321');
    await userEvent.click(screen.getByRole('button', { name: 'Kodu gönder' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Erken çıkış: emin misiniz?');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Evet, çıkış yap' }));
    expect(await screen.findByText('Çıkış yapıldı')).toBeInTheDocument();
    expect(api.find('POST', '/attendance/code')[1].body).toEqual({ ticket: `T1.${DEVICE}.abc.sig0123456789`, confirm: 'EARLY_OUT' });
  });
});

describe('giriş-çıkış: talepler', () => {
  it('gecikme bildirimi gönderir; neden yazılmadan gönderilemez', async () => {
    const { api } = renderApp('/m/giris-cikis', { ...signedIn, routes: base(me(), { 'POST /operational-requests': (req: FakeRequest) => reply(201, opReq({ kind: 'LATE_EXCUSE', kindLabel: 'Gecikme mazereti', ...req.body })) }) });
    // Giriş yapılmamışken yalnızca gecikme bildirimi sunulur.
    expect(await screen.findByRole('button', { name: 'Gecikeceğimi bildir' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ek mola iste' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fazla mesai bildir' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Gecikeceğimi bildir' }));
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', { name: 'Talebi gönder' });
    expect(send).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Kaç dakika/), '20');
    await userEvent.type(within(dialog).getByLabelText(/Neden/), 'Vapur iptal');
    await userEvent.click(send);
    await waitFor(() => expect(api.find('POST', '/operational-requests')).toHaveLength(1));
    expect(api.find('POST', '/operational-requests')[0].body).toEqual({ clientRequestId: expect.any(String), kind: 'LATE_EXCUSE', minutes: 20, note: 'Vapur iptal', branchId: BRANCH_ID });
  });

  it('taleplerini durumuyla listeler; bekleyeni geri çeker; içerideyken ek mola ister', async () => {
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: base(me({ open: rec(), recent: [rec({ id: 'r0', clockOutAt: new Date().toISOString() })] }), {
        'GET /operational-requests/mine': [opReq()],
        'GET /overtime/mine': [overtime()],
        'POST /operational-requests/op1/cancel': opReq({ status: 'CANCELLED', statusLabel: 'Geri çekildi', canCancel: false }),
        'POST /overtime/declare': reply(201, overtime({ id: 'o2', status: 'PENDING', statusLabel: 'Onay bekliyor' })),
      }),
    });
    const list = await screen.findByRole('list', { name: 'Taleplerim' });
    expect(list).toHaveTextContent('Ek mola · 15 dk');
    expect(list).toHaveTextContent('Yanıt bekliyor');
    expect(list).toHaveTextContent('Fazla mesai · 40 dk (onaylanan 30 dk)');
    expect(list).toHaveTextContent('Yarım saat sayıldı');
    expect(screen.getByRole('button', { name: 'Ek mola iste' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Molamı uzat' })).not.toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Geri çek' }));
    await waitFor(() => expect(api.find('POST', '/operational-requests/op1/cancel')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Fazla mesai bildir' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bildir' }));
    await waitFor(() => expect(api.find('POST', '/overtime/declare')).toHaveLength(1));
    expect(api.find('POST', '/overtime/declare')[0].body).toEqual({ attendanceRecordId: 'r0', minutes: 30 });
  });
});

describe('personel ana ekranı: onay kutusu kartı', () => {
  it('onay yetkisi olan görür, personel görmez', () => {
    expect(visibleCards(ownerAccess()).map((c) => c.key)).toContain('approvals');
    expect(visibleCards(staffAccess()).map((c) => c.key)).not.toContain('approvals');
    const lead = { ...staffAccess(), permissions: { ...staffAccess().permissions, LEAVE_APPROVE: 'BRANCH' as const } };
    expect(visibleCards(lead).find((c) => c.key === 'approvals')?.to).toBe('/panel/onaylar');
  });
});

describe('vardiyaya göre şube', () => {
  const other = {...branches[0], id:'b2', name:'Alsancak'};
  const multi = {branches:[...branches,other], suggestedBranchId:'b2'};
  it('tek dokunuşla vardiya şubesini kullanır, vardiya değişince tekrar onay bekler',async()=>{
    let changed=false;
    const {api}=renderApp('/m/giris-cikis',{...signedIn,routes:base(me(multi),{
      'GET /attendance/me':()=>me({...multi, suggestedBranchId:changed?BRANCH_ID:'b2'}),
      'POST /attendance/clock-in':()=>{
        changed=true;
        return reply(409,{code:'ATTENDANCE_BRANCH_CHANGED',message:'Vardiya değişti.'});
      },
    })});
    expect(await screen.findByText('Yılmaz Kafe · Alsancak')).toBeVisible();
    expect(screen.queryByRole('combobox',{name:'Şube'})).toBeNull();
    await userEvent.click(screen.getByRole('button',{name:'Giriş yap'}));
    expect(await screen.findByText('Yılmaz Kafe · Kadıköy')).toBeVisible();
    const calls=api.find('POST','/attendance/clock-in');
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({branchId:'b2',automaticBranch:true});
  });
  it('belirsiz vardiyada ilk şubeyi seçmez, yetkili şube seçimini kiosk koduna taşır',async()=>{
    const {api}=renderApp('/m/giris-cikis',{...signedIn,routes:base(me({...multi,suggestedBranchId:null}),{
      'POST /attendance/code':reply(400,{message:'Hatalı kod'}),
    })});
    expect(await screen.findByRole('button',{name:'Giriş yap'})).toBeDisabled();
    await userEvent.click(screen.getByRole('combobox',{name:'Şube'}));
    await userEvent.click(await screen.findByRole('option',{name:/Alsancak/}));
    await userEvent.type(screen.getByLabelText('Kiosk kodu'),'1234');
    await userEvent.click(screen.getByRole('button',{name:'Kodu gönder'}));
    expect(api.find('POST','/attendance/code')[0].body).toEqual({code:'1234',branchId:'b2'});
  });
  it('öneri değiştirilebilir ve seçilen şubenin konum ve kiosk kuralı uygulanır', async()=>{
    renderApp('/m/giris-cikis',{...signedIn,routes:base(me({...multi, branches:[{...branches[0],requiresLocation:true,radiusM:80,codeEntryEnabled:false},other]}))});
    await userEvent.click(await screen.findByRole('button',{name:'Şubeyi değiştir'}));
    await userEvent.click(screen.getByRole('combobox',{name:'Şube'}));
    await userEvent.click(await screen.findByRole('option',{name:/Kadıköy/}));
    expect(await screen.findByText(/80 m yakınında/)).toBeVisible();
    expect(screen.queryByLabelText('Kiosk kodu')).toBeNull();
  });
});
