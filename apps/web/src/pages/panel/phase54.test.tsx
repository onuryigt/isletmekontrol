import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AuditChangeRow, AuditTrailItem, SupportTicketDetail } from '../../api/phase54';
import type { MyAccess } from '../../api/types';
import { notificationTarget } from '../../components/NotificationBell';
import { auditEntityLink, auditFiltersFromSearch, auditFiltersToSearch, auditQuery, supportContext, supportLink } from '../../lib/phase54';
import { ACCOUNT_ID, accountSummary, BRANCH_ID, ownerAccess, reply, signedInRoutes, staffAccess, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from '../platform/platformApi';
import { auditSubject } from './AuditTrailPage';
import { NAV_GROUPS } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const TICKET = 'aaaaaaaa-0000-4000-8000-000000000001';

/** Sunucunun hesap sahibine verdiği 54. aşama izinleriyle. */
function owner(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, AUDIT_VIEW: 'ACCOUNT', SUPPORT_CREATE: 'ACCOUNT' } };
}

function auditItem(over: Partial<AuditTrailItem> = {}): AuditTrailItem {
  return {
    id: 'a1',
    action: 'role.update',
    label: 'Rol güncellendi',
    entityType: 'ROLE',
    entityId: 'bbbbbbbb-0000-4000-8000-000000000001',
    meta: { name: 'Şube Müdürü' },
    actor: { id: 'u1', fullName: 'Ayşe Yılmaz', email: null },
    branch: null,
    ip: null,
    createdAt: '2026-12-13T08:00:00Z',
    ...over,
  };
}

function ticket(over: Partial<SupportTicketDetail> = {}): SupportTicketDetail {
  return {
    id: TICKET,
    number: 12,
    category: 'TECHNICAL',
    categoryLabel: 'Teknik destek',
    subject: 'Puantaj açılmıyor',
    status: 'OPEN',
    phone: null,
    createdByName: 'Ayşe Yılmaz',
    createdByEmail: 'ayse@ornek.com',
    createdByMembershipId: 'm-owner',
    context: { page: '/panel/puantaj', screen: '1280x800', language: 'tr', appVersion: 'web' },
    messageCount: 1,
    lastMessageAt: '2026-12-13T08:00:00Z',
    lastSupportReplyAt: null,
    closedAt: null,
    closedBySupport: false,
    createdAt: '2026-12-13T08:00:00Z',
    messages: [{ id: 'msg1', fromSupport: false, authorName: 'Ayşe Yılmaz', channel: 'WEB', body: 'Puantaj ekranı boş geliyor.', createdAt: '2026-12-13T08:00:00Z', attachments: [] }],
    ...over,
  };
}

describe('işlem geçmişi', () => {
  it('süzgeçler adres ile sunucu sorgusu arasında doğru çevrilir', () => {
    const f = auditFiltersFromSearch(new URLSearchParams('kisi=u1&eylem=role.&sube=b1&baslangic=2026-12-01&bitis=2026-12-02&ara=kafe&bilinmeyen=x'));
    expect(f).toEqual({ actorUserId: 'u1', action: 'role.', branchId: 'b1', from: '2026-12-01', to: '2026-12-02', q: 'kafe' });
    expect(auditFiltersToSearch(f).toString()).toBe('kisi=u1&eylem=role.&sube=b1&baslangic=2026-12-01&bitis=2026-12-02&ara=kafe');
    const q = new URLSearchParams(auditQuery(f, { limit: '50' }).slice(1));
    expect(new Date(q.get('from')!).getTime()).toBe(new Date('2026-12-01T00:00:00').getTime());
    expect(new Date(q.get('to')!).getTime()).toBe(new Date('2026-12-03T00:00:00').getTime() - 1);
    expect(q.get('limit')).toBe('50');
    expect(auditEntityLink('MEMBER', 'bbbbbbbb-0000-4000-8000-000000000001')).toBe('/panel/kisiler/bbbbbbbb-0000-4000-8000-000000000001');
    expect(auditEntityLink('MEMBER', 'javascript:alert(1)')).toBeNull();
    expect(auditEntityLink('UNKNOWN', 'bbbbbbbb-0000-4000-8000-000000000001')).toBeNull();
    expect(auditSubject(auditItem({ meta: { number: 7 } }))).toBe('#7');
    expect(auditSubject(auditItem({ meta: null }))).toBeNull();
  });

  it('kayıtları listeler, süzgeci adrese yazar, daha eskileri getirir ve dışa aktarır', async () => {
    const { api } = renderApp('/panel/islem-gecmisi?sube=' + BRANCH_ID, {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        'GET /audit-trail/facets': { actions: [{ action: 'role.update', label: 'Rol güncellendi', count: 3 }], actionGroups: ['role.'], entityTypes: [{ entityType: 'ROLE,Role', label: 'Rol', count: 3 }], actors: [{ id: 'u1', fullName: 'Ayşe Yılmaz' }] },
        'GET /audit-trail': (req: { query: URLSearchParams }) =>
          req.query.get('before') ? { items: [auditItem({ id: 'a2', label: 'Şube eklendi', meta: { name: 'Moda' } })], nextBefore: null } : { items: [auditItem()], nextBefore: 'imlec-1' },
        'GET /audit-trail/export': 'csv',
      },
    });
    const table = await screen.findByRole('table', { name: 'İşlem geçmişi' });
    expect(await within(table).findByRole('link', { name: 'Şube Müdürü' })).toHaveAttribute('href', '/panel/roller');
    expect(api.find('GET', '/audit-trail')[0].query.get('branchId')).toBe(BRANCH_ID);

    await userEvent.click(within(table).getByRole('button', { name: 'Daha eski kayıtlar' }));
    expect(await within(table).findByText('Şube eklendi')).toBeInTheDocument();
    expect(api.find('GET', '/audit-trail').some((c) => c.query.get('before') === 'imlec-1')).toBe(true);

    await userEvent.click(screen.getByRole('combobox', { name: 'Eylem' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Roller (hepsi)' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', `?eylem=role.&sube=${BRANCH_ID}`));
    await waitFor(() => expect(api.find('GET', '/audit-trail').some((c) => c.query.get('action') === 'role.')).toBe(true));

    await userEvent.click(screen.getByRole('combobox', { name: 'Kayıt türü' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Rol' }));
    await waitFor(() => expect(api.find('GET', '/audit-trail').some((c) => c.query.get('entityType') === 'ROLE,Role')).toBe(true));

    await userEvent.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(api.find('GET', '/audit-trail/export')).toHaveLength(1));
    const exp = api.find('GET', '/audit-trail/export')[0].query;
    expect(exp.get('format')).toBe('csv');
    expect(exp.get('action')).toBe('role.');
    expect(exp.get('branchId')).toBe(BRANCH_ID);

    await userEvent.click(screen.getByRole('button', { name: 'Süzgeçleri temizle' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', ''));
  });

  it('değişen alanların eski ve yeni değerini türüne göre yazar; uzun listeyi kapalı tutar', async () => {
    const c = (over: Partial<AuditChangeRow>): AuditChangeRow => ({ field: 'price', label: 'Fiyat', kind: 'money', item: null, branchId: null, branchName: null, channel: null, from: null, to: null, fromText: null, toText: null, ...over });
    renderApp('/panel/islem-gecmisi', {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        'GET /audit-trail/facets': { actions: [], actionGroups: [], entityTypes: [], actors: [] },
        'GET /audit-trail': {
          items: [
            auditItem({
              id: 'a1',
              label: 'Fiyatlar değişti',
              changes: [
                c({ item: 'Çay', from: 2500, to: 2600 }),
                c({ item: 'Çay', branchId: BRANCH_ID, branchName: 'Kadıköy', channel: 'GETIR', from: 3000, to: null }),
                c({ field: 'discountRateBp', label: 'İndirim oranı', kind: 'rateBp', from: 1000, to: 1250 }),
                c({ field: 'effectType', label: 'Etki', kind: 'code', from: 'PERCENT', to: 'AMOUNT', fromText: 'Yüzde', toText: 'Tutar' }),
                c({ field: 'weekdays', label: 'Haftanın günleri', kind: 'list', from: [], to: [1, 7] }),
                c({ field: 'gizemli', label: 'gizemli', kind: 'text', from: { a: 1 }, to: true }),
              ],
              changesTotal: 240,
            }),
            auditItem({ id: 'a2', label: 'Rol değişti', changes: [], changesTotal: 0 }),
          ],
          nextBefore: null,
        },
      },
    });
    const open = await screen.findByRole('button', { name: 'Değişiklikleri göster (240)' });
    expect(screen.queryByText('₺26,00')).toBeNull();
    await userEvent.click(open);
    const rows = within(document.getElementById(open.getAttribute('aria-controls')!)!).getAllByRole('listitem').map((x) => x.textContent);
    expect(rows).toEqual([
      'Çay, Fiyat: eski değer ₺25,00 yeni değer ₺26,00',
      'Çay · Kadıköy · Getir, Fiyat: eski değer ₺30,00 yeni değer Merkez fiyatı',
      'İndirim oranı: eski değer %10 yeni değer %12,5',
      'Etki: eski değer Yüzde yeni değer Tutar',
      'Haftanın günleri: eski değer Boş yeni değer Pazartesi, Pazar',
      'gizemli: eski değer Ayrıntılı değer yeni değer Evet',
      've 234 satır daha',
    ]);
    expect(screen.getAllByRole('button', { name: /Değişiklikleri/ })).toHaveLength(1);
  });

  it('POS menüsünde klavye ayarları ve teslimat yönetimi aranabilir ve doğrudan açılır', () => {
    const items = NAV_GROUPS.flatMap((g) => g.items);
    const payment = items.find((i) => i.to === '/panel/satis-ekrani/odeme-yontemleri');
    const settings = items.find((i) => i.to === '/panel/satis-ekrani/ayarlar');
    expect(payment?.keywords).toMatch(/klavye.*kısayol/);
    expect(settings?.keywords).toMatch(/ekran klavyesi/);
    expect(items.find((i) => i.to === '/panel/satis-ekrani/paket/ayarlar')?.label).toBe('Teslimat ayarları');
    expect(items.find((i) => i.to === '/panel/satis-ekrani/paket/fiyatlar')?.label).toBe('Kanal fiyatları');
  });

  it('izni olmayan sayfaya giremez ve menüde görmez', async () => {
    renderApp('/panel/islem-gecmisi', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
    const items = NAV_GROUPS.flatMap((g) => g.items);
    expect(items.find((i) => i.to === '/panel/islem-gecmisi')?.permission).toBe('AUDIT_VIEW');
    expect(items.find((i) => i.to === '/panel/destek')?.permission).toBe('SUPPORT_CREATE');
    expect(items.find((i) => i.to === '/panel/ik-karnesi')?.permission).toBe('REPORT_VIEW');
    expect(items.find((i) => i.to === '/panel/ayarlar')?.permission).toBeUndefined();
  });
});

describe('destek talebi', () => {
  it('bağlantı ve ortam bilgisi; bildirim talebi açar', () => {
    expect(supportLink('/panel/puantaj?ay=2026-12')).toBe('/panel/destek?yeni=1&sayfa=%2Fpanel%2Fpuantaj%3Fay%3D2026-12');
    const ctx = supportContext('/panel/puantaj', { innerWidth: 1280, innerHeight: 800 });
    expect(ctx).toMatchObject({ page: '/panel/puantaj', screen: '1280x800', language: 'tr', appVersion: 'web' });
    expect(notificationTarget({ kind: 'SUPPORT_REPLY', entityType: 'SUPPORT_TICKET', entityId: TICKET }, 'panel')).toBe(`/panel/destek/${TICKET}`);
    expect(notificationTarget({ kind: 'SUPPORT_REPLY', entityType: 'SUPPORT_TICKET', entityId: '../kotu' }, 'panel')).toBe('/panel/destek');
    expect(notificationTarget({ kind: 'SUPPORT_REPLY', entityType: 'SUPPORT_TICKET', entityId: TICKET }, 'staff')).toBeNull();
  });

  it('başka bir ekrandan açılan talep sayfayı ve dosyayı birlikte gönderir', async () => {
    const { api } = renderApp(supportLink('/panel/puantaj'), {
      ...signedIn,
      routes: { ...signedInRoutes(owner()), 'GET /support/limits': { supportFileMb: 2 }, 'GET /support/tickets': { items: [], seesAll: true }, 'POST /support/tickets': ticket(), [`GET /support/tickets/${TICKET}`]: ticket() },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Yeni destek talebi' });
    expect(dialog).toHaveTextContent('açık olan sayfa (/panel/puantaj)');
    await waitFor(() => expect(dialog).toHaveTextContent('en fazla 2 MB'));
    fireEvent.change(within(dialog).getByTestId('support-file'), { target: { files: [{ size: 3 * 1024 ** 2 }] } });
    expect(dialog).toHaveTextContent('Dosya en fazla 2 MB olabilir.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Talebi gönder' }));
    expect(within(dialog).getByText('Konu 3 ile 150 karakter arasında olmalı.')).toBeInTheDocument();
    expect(api.find('POST', '/support/tickets')).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Talep türü' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Acil' }));
    await userEvent.type(within(dialog).getByLabelText('Konu'), 'Puantaj açılmıyor');
    await userEvent.type(within(dialog).getByLabelText('Açıklama'), 'Puantaj ekranı boş geliyor.');
    fireEvent.change(within(dialog).getByTestId('support-file'), { target: { files: [new File(['png'], 'ekran.png', { type: 'image/png' })] } });
    expect(await within(dialog).findByText(/ekran.png/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Talebi gönder' }));
    await waitFor(() => expect(api.find('POST', '/support/tickets')).toHaveLength(1));
    const form = api.find('POST', '/support/tickets')[0].body as FormData;
    expect(form.get('category')).toBe('URGENT');
    expect(form.get('subject')).toBe('Puantaj açılmıyor');
    expect(JSON.parse(form.get('context') as string)).toMatchObject({ page: '/panel/puantaj', language: 'tr' });
    expect(form.get('file')).toBeInstanceOf(File);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/panel/destek/${TICKET}`));
  });

  it('yeni talep teknik destekle açılır, altı tür sunar; sınır bildirilmezse 10 MB uygulanır', async () => {
    renderApp(supportLink('/panel/puantaj'), {
      ...signedIn,
      routes: { ...signedInRoutes(owner()), 'GET /support/tickets': { items: [], seesAll: true } },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Yeni destek talebi' });
    const type = within(dialog).getByRole('combobox', { name: 'Talep türü' });
    expect(type).toHaveTextContent('Teknik destek');
    await userEvent.click(type);
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Acil', 'Teknik destek', 'Kurulum', 'Eğitim', 'Yeni özellik isteği', 'Muhasebe ve ödeme']);
    await userEvent.click(options[1]);
    expect(dialog).toHaveTextContent('en fazla 10 MB');
    const pick = (size: number) => fireEvent.change(within(dialog).getByTestId('support-file'), { target: { files: [{ name: 'ekran.png', size }] } });
    pick(10 * 1024 ** 2 + 1);
    expect(dialog).toHaveTextContent('Dosya en fazla 10 MB olabilir.');
    pick(10 * 1024 ** 2);
    expect(within(dialog).getByText('ekran.png (10,0 MB)')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('Dosya en fazla 10 MB olabilir.');
  });

  const destekYollari = () => ({ ...signedInRoutes(owner()), 'GET /support/tickets': { items: [], seesAll: true } });

  it('bağlantı türü, konuyu ve açıklamayı doldurur; kişi gönderene dek talep açılmaz, vazgeçince form boş açılır', async () => {
    const { api } = renderApp(`/panel/destek?yeni=1&tur=training&konu=${encodeURIComponent('Stok eğitimi')}&aciklama=${encodeURIComponent('Sayım nasıl yapılır?')}`, { ...signedIn, routes: destekYollari() });
    let dialog = await screen.findByRole('dialog', { name: 'Yeni destek talebi' });
    expect(within(dialog).getByRole('combobox', { name: 'Talep türü' })).toHaveTextContent('Eğitim');
    expect(within(dialog).getByLabelText('Konu')).toHaveValue('Stok eğitimi');
    expect(within(dialog).getByLabelText('Açıklama')).toHaveValue('Sayım nasıl yapılır?');
    expect(api.find('POST', '/support/tickets')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Yeni destek talebi' }));
    dialog = await screen.findByRole('dialog', { name: 'Yeni destek talebi' });
    expect(within(dialog).getByRole('combobox', { name: 'Talep türü' })).toHaveTextContent('Teknik destek');
    expect(within(dialog).getByLabelText('Konu')).toHaveValue('');
    expect(within(dialog).getByLabelText('Açıklama')).toHaveValue('');
  });

  it('bağlantıdaki bilinmeyen tür teknik destek sayılır, uzun metin sınırda kesilir', async () => {
    renderApp(`/panel/destek?yeni=1&tur=baska&konu=${'k'.repeat(200)}&aciklama=${'a'.repeat(5100)}`, { ...signedIn, routes: destekYollari() });
    const dialog = await screen.findByRole('dialog', { name: 'Yeni destek talebi' });
    expect(within(dialog).getByRole('combobox', { name: 'Talep türü' })).toHaveTextContent('Teknik destek');
    expect(within(dialog).getByLabelText('Konu')).toHaveValue('k'.repeat(150));
    expect(within(dialog).getByLabelText('Açıklama')).toHaveValue('a'.repeat(5000));
  });

  it('talebe yazar ve onayla kapatır', async () => {
    const { api } = renderApp(`/panel/destek/${TICKET}`, {
      ...signedIn,
      routes: {
        ...signedInRoutes(owner()),
        [`GET /support/tickets/${TICKET}`]: ticket(),
        [`POST /support/tickets/${TICKET}/messages`]: ticket(),
        [`POST /support/tickets/${TICKET}/close`]: ticket({ status: 'CLOSED' }),
      },
    });
    expect(await screen.findByText('Puantaj ekranı boş geliyor.')).toBeInTheDocument();
    expect(screen.getByLabelText('Talep bilgileri')).toHaveTextContent('/panel/puantaj');
    await userEvent.type(screen.getByLabelText('Mesajınız'), 'Tarayıcıyı yeniledim, aynı.');
    await userEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', `/support/tickets/${TICKET}/messages`)).toHaveLength(1));
    expect((api.find('POST', `/support/tickets/${TICKET}/messages`)[0].body as FormData).get('body')).toBe('Tarayıcıyı yeniledim, aynı.');

    await userEvent.click(screen.getByRole('button', { name: 'Talebi kapat' }));
    const confirm = await screen.findByRole('dialog', { name: 'Talep kapatılsın mı?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(api.find('POST', `/support/tickets/${TICKET}/close`)).toHaveLength(1));
  });

  it('izni olmayan personel destek sayfasına giremez', async () => {
    renderApp('/panel/destek', { ...signedIn, routes: signedInRoutes({ ...staffAccess(), permissions: { ...staffAccess().permissions, MEMBER_VIEW: 'BRANCH' } }) });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('/panel/destek'));
  });
});

describe('platform destek kutusu', () => {
  const future = new Date(Date.now() + 3_600_000).toISOString();
  beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: future })));
  afterEach(() => sessionStorage.clear());

  const platformRoutes = {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role: 'SUPPORT', twoFactorEnabled: true, sessionMinutes: 120 },
  };

  it('talepleri listeler, yanıtlar ve kapatır; istekler yönetici oturumuyla gider', async () => {
    const row = {
      id: TICKET, account_id: ACCOUNT_ID, account_name: 'Yılmaz Gıda', number: 12, category: 'URGENT', subject: 'Puantaj açılmıyor', status: 'OPEN',
      created_by_name: 'Ayşe Yılmaz', created_by_email: 'ayse@ornek.com', phone: null, message_count: 1, last_message_at: '2026-12-13T08:00:00Z', last_support_reply_at: null, created_at: '2026-12-13T08:00:00Z',
    };
    const { api } = renderApp('/yonetim/destek', {
      token: 'tok',
      routes: {
        ...platformRoutes,
        'GET /platform/support/limits': { supportFileMb: 2 },
        'GET /platform/support/tickets': { items: [row], total: 1, limit: 25, offset: 0, openCount: 1, urgentOpenCount: 1 },
        [`GET /platform/support/tickets/${TICKET}`]: ticket({ category: 'URGENT', account: { id: ACCOUNT_ID, name: 'Yılmaz Gıda', status: 'ACTIVE' } }),
        [`POST /platform/support/tickets/${TICKET}/reply`]: {},
        [`POST /platform/support/tickets/${TICKET}/status`]: {},
      },
    });
    expect(await screen.findByText('1 yanıt bekliyor')).toBeInTheDocument();
    expect(screen.getByText('1 acil')).toBeInTheDocument();
    expect(api.find('GET', '/platform/support/tickets')[0].headers['X-Platform-Session']).toBe('psess');
    await userEvent.click(screen.getByRole('link', { name: /Puantaj açılmıyor/ }));

    expect(await screen.findByText('Puantaj ekranı boş geliyor.')).toBeInTheDocument();
    expect(await screen.findByText(/Müşteri en fazla 2 MB/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Dosya ekle' })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Yanıt'), 'Önbelleği temizleyip tekrar dener misiniz?');
    await userEvent.click(screen.getByRole('button', { name: 'Yanıtla' }));
    await waitFor(() => expect(api.find('POST', `/platform/support/tickets/${TICKET}/reply`)).toHaveLength(1));
    const sent = api.find('POST', `/platform/support/tickets/${TICKET}/reply`)[0];
    expect(sent.body).toEqual({ body: 'Önbelleği temizleyip tekrar dener misiniz?' });
    expect(sent.headers['X-Platform-Session']).toBe('psess');
    expect(await screen.findByText(/Yanıt gönderildi/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Talebi kapat' }));
    await waitFor(() => expect(api.find('POST', `/platform/support/tickets/${TICKET}/status`)[0]?.body).toEqual({ status: 'CLOSED' }));
  });

  it('yönetici oturumu düşerse yönetici girişine döner, kullanıcı oturumu kapanmaz', async () => {
    renderApp('/yonetim/destek', {
      token: 'tok',
      routes: { ...platformRoutes, 'GET /platform/support/tickets': reply(401, { message: 'Yönetici oturumu gerekli.', code: 'PLATFORM_SESSION_REQUIRED' }) },
    });
    await waitFor(() => expect(sessionStorage.getItem(PLATFORM_SESSION_KEY)).toBeNull());
    expect(localStorage.getItem('ik.token')).toBe('tok');
  });
});

describe('51. aşamanın kabuğuyla bağlar', () => {
  it('komut paleti ayar dizinindeki kartları da bulur ve açar', async () => {
    const u = userEvent.setup();
    renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(owner()) });
    await screen.findByRole('heading', { name: 'Kişiler', level: 1 });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Komut paleti' });
    await u.type(within(dialog).getByRole('combobox', { name: 'Komut paletinde ara' }), 'kesim saati');
    expect(within(dialog).getByText('Ayarlar')).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: /Çalışma saatleri/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: /İş günü kuralı/ })).toBeInTheDocument();

    await u.clear(within(dialog).getByRole('combobox'));
    await u.type(within(dialog).getByRole('combobox'), 'parola');
    expect(within(dialog).getAllByRole('option')[0]).toHaveTextContent('Hesabım');
    await u.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/hesabim'));
  });

  it('yardım menüsünden açılan sayfayla destek talebi açılır', async () => {
    const u = userEvent.setup();
    renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(owner()) });
    await screen.findByRole('heading', { name: 'Kişiler', level: 1 });
    await u.click(screen.getByRole('button', { name: 'Yardım menüsü' }));
    await u.click(await screen.findByRole('menuitem', { name: /Destek talebi aç/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/destek'));
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', `?yeni=1&sayfa=${encodeURIComponent('/panel/kisiler')}`);
  });

  it('yardım sayfasındaki destek kartı talep açar; izni olmayana yönlendirme yazar', async () => {
    const view = renderApp('/panel/yardim', { ...signedIn, routes: signedInRoutes(owner()) });
    expect(await screen.findByRole('heading', { name: 'Yardım', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Destek talebi aç' })).toHaveAttribute('href', `/panel/destek?yeni=1&sayfa=${encodeURIComponent('/panel/yardim')}`);
    expect(screen.getByRole('link', { name: 'Taleplerim' })).toHaveAttribute('href', '/panel/destek');
    view.unmount();

    const noSupport: MyAccess = { ...ownerAccess(), role: { id: 'r-acc', name: 'Muhasebe', isOwner: false }, permissions: { BUSINESS_VIEW: 'ACCOUNT', BRANCH_VIEW: 'ACCOUNT', MEMBER_VIEW: 'ACCOUNT', REPORT_VIEW: 'ACCOUNT' } };
    renderApp('/panel/yardim', { ...signedIn, routes: signedInRoutes(noSupport) });
    expect(await screen.findByRole('heading', { name: 'Yardım', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Destek talebi aç' })).not.toBeInTheDocument();
    expect(screen.getByText('Destek talebini hesap sahibi ya da yöneticiler açabilir.')).toBeInTheDocument();
  });
});
