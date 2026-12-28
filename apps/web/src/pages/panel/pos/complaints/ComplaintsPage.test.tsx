import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { ComplaintsPage as Page } from './ComplaintsPage';

const { read, post, put, patch, del, upload, download } = vi.hoisted(() => ({ read: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn(), upload: vi.fn(), download: vi.fn() }));
vi.mock('../KitchenPanel', () => ({
  KitchenPanel: ({ children }: { children: (p: { branchId: string }) => ReactNode }) => children({ branchId: 'sube' }),
  useRead: read,
  useSave: () => ({ busy: false, feedback: null, run: async (action: (api: object) => Promise<unknown>) => {
    try { return await action({ post, put, patch, delete: del, upload }); } catch { return undefined; }
  } }),
}));
const access = vi.hoisted(() => ({ current: { permissions: { PERSONNEL_MANAGE: true } } as { permissions: Record<string, boolean> } }));
vi.mock('../../../../lib/session', () => ({ useSession: () => ({ api: { download }, accountId: 'h' }), useAccess: () => ({ data: access.current }) }));
vi.mock('../../../../lib/download', () => ({ saveBlob: vi.fn() }));
const ComplaintsPage = ({ url = '/' }: { url?: string }) => <MemoryRouter initialEntries={[url]}><Page /></MemoryRouter>;
vi.mock('../../../../lib/posPanel', () => ({ usePosFloorPlan: () => ({ data: { areas: [{ tables: [{ id: 't1', name: 'Bahçe 4' }] }] } }) }));

const row = { id: 'c1', number: 7, source: 'QR', category: 'UNCLASSIFIED', critical: false, status: 'NEW', summary: 'Çorba soğuktu', stars: 2, table: 'Bahçe 4',
  assignee: null, createdAt: '2026-01-01T10:00:00Z', dueAt: '2026-01-02T10:00:00Z', overdue: true, responseMinutes: null };
const detail = { ...row, explanation: null, satisfied: null, contact: null, consent: 'NONE', assigneeId: null, firstResponseAt: null, closedAt: null,
  events: [{ id: 'e1', kind: 'OPENED', note: null, data: { source: 'QR', automatic: true }, actor: null, createdAt: '2026-01-01T10:00:00Z' }] };
const counts = { NEW: 1, IN_PROGRESS: 0, AWAITING_CLOSURE: 0, CRITICAL: 0, OVERDUE: 1, ESCALATED: 0, CLOSED: 0, ALL: 1 };
const templates = { canBusiness: false, placeholders: ['şube', 'işletme', 'şikâyet no', 'tarih'], items: [
  { id: 'tp1', name: 'Bekleme özrü', usage: 'EXPLAIN', category: null, body: '{Şube} ekibi olarak {şikâyet no} için özür dileriz.', scope: 'BRANCH', usedCount: 2, archived: false },
  { id: 'tp2', name: 'Arşivdeki', usage: 'ANY', category: null, body: 'Eski', scope: 'BRANCH', usedCount: 0, archived: true },
  { id: 'tp3', name: 'Hesap dönüşü', usage: 'REPLY', category: null, body: 'Hesap düzeltildi.', scope: 'BUSINESS', usedCount: 0, archived: false },
] };
const settings = { model: 'MULTI_BRANCH', staff: [{ membershipId: 'm1', name: 'Örnek Görevli' }], managers: [{ membershipId: 'm2', name: 'Bölge Sorumlusu', hq: false }],
  settings: { responseHours: 24, criticalHours: 4, autoEscalate: true, escalateTo: 'HQ', escalateMemberId: null, defaultAssignees: {} } };

function serve(items: object[], d: object = detail, extra: { model?: string; tpl?: object; escalated?: object; settings?: object } = {}) {
  read.mockImplementation((path: string) => {
    if (path.startsWith('complaints/sube?')) return { data: { counts: items.length ? counts : { ...counts, NEW: 0, OVERDUE: 0, ALL: 0 }, responseHours: 24, criticalHours: 4, model: extra.model ?? 'MULTI_BRANCH', items }, isPending: false };
    if (path === 'complaints/sube/staff') return { data: [{ membershipId: 'm1', name: 'Örnek Görevli' }] };
    if (path === 'complaints/sube/templates') return { data: extra.tpl ?? templates };
    if (path === 'complaints/sube/settings') return { data: extra.settings ?? settings };
    if (path === 'complaints-escalated') return { data: extra.escalated ?? { model: 'MULTI_BRANCH', hq: true, items: [] } };
    if (path === 'complaints/sube/c1' || path === 'complaints/diger/c9') return { data: d };
    return {};
  });
}
beforeEach(() => {
  read.mockReset(); post.mockReset().mockResolvedValue({ id: 'yeni' }); put.mockReset(); patch.mockReset(); del.mockReset(); upload.mockReset().mockResolvedValue({}); download.mockReset();
});

it('boş durumda şikâyetin nereden geleceğini anlatır', () => {
  serve([]);
  render(<ComplaintsPage />);
  expect(screen.getByText(/QR menüde yorumlu olumsuz görüşler buraya kendiliğinden düşer/)).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Tümü · 0' })).toBeVisible();
});

it('sekme sayılarını ve süre aşımını gösterir; sınıflandırmadan açıklama ve iletişimsiz telefon dönüşü kapalıdır', async () => {
  serve([row]);
  render(<ComplaintsPage />);
  expect(screen.getByRole('tab', { name: 'Süresi geçen · 1' })).toBeVisible();
  const list = screen.getByRole('list', { name: 'Şikâyet listesi' });
  expect(within(list).getByText('Süresi geçti')).toBeVisible();
  expect(within(list).getByText(/Masa Bahçe 4/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Şikâyet 7 ayrıntısı' }));
  const panel = screen.getByRole('region', { name: 'Şikâyet 7' });
  expect(within(panel).getByText(/verilen süre doldu/)).toBeVisible();
  expect(within(panel).getByText('Sistem', { exact: false })).toBeVisible();
  fireEvent.change(within(panel).getByLabelText('Şube açıklaması'), { target: { value: 'Ocak arızası' } });
  expect(within(panel).getByRole('button', { name: 'Açıklamayı kaydet' })).toBeDisabled();
  fireEvent.mouseDown(within(panel).getByLabelText('Sınıf'));
  fireEvent.click(await screen.findByRole('option', { name: 'Ürün' }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Sınıflandır' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pos/complaints/sube/c1/action', { action: 'CLASSIFY', category: 'PRODUCT' }));
});

it('müşteriye dönüşte kayıtlı iletişim yoksa yalnız yüz yüze ve izinsiz kayıt seçilebilir', async () => {
  serve([{ ...row, status: 'IN_PROGRESS', category: 'PRODUCT', overdue: false }], { ...detail, status: 'IN_PROGRESS', category: 'PRODUCT', overdue: false, explanation: 'Ocak arızası' });
  render(<ComplaintsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Şikâyet 7 ayrıntısı' }));
  const panel = screen.getByRole('region', { name: 'Şikâyet 7' });
  fireEvent.mouseDown(within(panel).getByLabelText('Müşteriye nasıl dönüldü'));
  expect(await screen.findByRole('option', { name: 'Telefonla arandı' })).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(screen.getByRole('option', { name: 'Yüz yüze konuşuldu' }));
  fireEvent.change(within(panel).getByLabelText('Müşteriye verilen yanıt ya da açıklama'), { target: { value: 'Özür dilendi' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Dönüşü kaydet' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pos/complaints/sube/c1/action', { action: 'REPLY', channel: 'IN_PERSON', note: 'Özür dilendi' }));
});

it('elle kayıtta iletişim girilince hukuki dayanak sorulur ve masa seçilebilir', async () => {
  serve([]);
  render(<ComplaintsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Şikâyet kaydet' }));
  const dialog = screen.getByRole('dialog', { name: 'Şikâyet kaydet' });
  expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText(/Şikâyet özeti/), { target: { value: 'Hesapta fazla ürün' } });
  expect(within(dialog).queryByLabelText('Hukuki dayanak')).toBeNull();
  fireEvent.change(within(dialog).getByLabelText(/Müşteri iletişim bilgisi/), { target: { value: 'ornek@example.invalid' } });
  expect(within(dialog).getByLabelText('Hukuki dayanak')).toBeVisible();
  fireEvent.mouseDown(within(dialog).getByLabelText('Masa (isteğe bağlı)'));
  fireEvent.click(await screen.findByRole('option', { name: 'Bahçe 4' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pos/complaints/sube', {
    source: 'PHONE', summary: 'Hesapta fazla ürün', category: 'UNCLASSIFIED', tableId: 't1', contact: 'ornek@example.invalid', consent: 'EXPLICIT_CONSENT',
  }));
});

it('şablon seçilince güvenli yer tutucular doldurulup metne eklenir ve işlemle şablon kimliği gider', async () => {
  serve([{ ...row, category: 'WAITING' }], { ...detail, category: 'WAITING', branchName: 'Kadıköy', businessName: 'Örnek Lokanta', model: 'MULTI_BRANCH', attachments: [] });
  render(<ComplaintsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Şikâyet 7 ayrıntısı' }));
  const panel = screen.getByRole('region', { name: 'Şikâyet 7' });
  fireEvent.mouseDown(within(panel).getByLabelText('Şablondan ekle'));
  expect(screen.queryByRole('option', { name: 'Arşivdeki' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Hesap dönüşü' })).toBeNull();
  fireEvent.click(await screen.findByRole('option', { name: 'Bekleme özrü' }));
  expect(within(panel).getByLabelText('Şube açıklaması')).toHaveValue('Kadıköy ekibi olarak #7 için özür dileriz.');
  fireEvent.click(within(panel).getByRole('button', { name: 'Açıklamayı kaydet' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pos/complaints/sube/c1/action', { action: 'EXPLAIN', note: 'Kadıköy ekibi olarak #7 için özür dileriz.', templateId: 'tp1' }));
});

it('ekler: fotoğraf ya da PDF yüklenir, indirilir; devredilen şikâyette bilgi ve zaman çizelgesi görünür', async () => {
  download.mockResolvedValue({ blob: new Blob(['x']), filename: 'ek.pdf' });
  serve([{ ...row, escalatedAt: '2026-01-02T10:00:00Z', escalatedTo: 'HQ' }], { ...detail, model: 'MULTI_BRANCH', escalatedAt: '2026-01-02T10:00:00Z', escalatedTo: 'HQ',
    attachments: [{ id: 'a1', mimeType: 'application/pdf', sizeBytes: 100, uploadedBy: 'Örnek', createdAt: '2026-01-01T11:00:00Z' }],
    events: [...detail.events, { id: 'e2', kind: 'ESCALATED', note: null, data: { to: 'HQ', hours: 24 }, actor: null, createdAt: '2026-01-02T10:00:00Z' },
      { id: 'e3', kind: 'ATTACHED', note: null, data: { mimeType: 'application/pdf' }, actor: 'Örnek', createdAt: '2026-01-02T11:00:00Z' }] });
  render(<ComplaintsPage />);
  expect(screen.getByText('Devredildi')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Şikâyet 7 ayrıntısı' }));
  const panel = screen.getByRole('region', { name: 'Şikâyet 7' });
  expect(within(panel).getAllByText(/Genel merkeze devredildi/).length).toBeGreaterThan(0);
  expect(within(panel).getByText(/24 saatlik süre/)).toBeVisible();
  fireEvent.click(within(panel).getByRole('button', { name: 'PDF 1: indir' }));
  await waitFor(() => expect(download).toHaveBeenCalledWith('/pos/complaints/sube/c1/attachments/a1', 'sikayet-7-ek-1.pdf'));
  const input = within(panel).getByLabelText('Eklenecek dosya') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['%PDF-'], 'fis.pdf', { type: 'application/pdf' })] } });
  await waitFor(() => expect(upload).toHaveBeenCalledWith('/pos/complaints/sube/c1/attachments', expect.any(FormData)));
});

it('tek işletmede "genel merkez" dili yerine sahibe yükseltme yazar', () => {
  serve([], detail, { model: 'SINGLE' });
  render(<ComplaintsPage />);
  expect(screen.getByRole('tab', { name: /Sahibe yükseltilen/ })).toBeVisible();
  expect(screen.queryByText(/genel merkez/i)).toBeNull();
  expect(screen.getByText(/işletme sahibine yükseltilir/)).toBeVisible();
});

it('çok şubeli hesapta devredilen sekmesi yönetilen bütün şubeleri listeler ve satır başka şubenin ayrıntısını açar', async () => {
  serve([], { ...detail, id: 'c9', number: 9, model: 'MULTI_BRANCH', attachments: [] }, { escalated: { model: 'MULTI_BRANCH', hq: true, items: [
    { id: 'c9', branchId: 'diger', branch: 'Moda', number: 9, source: 'PHONE', category: 'SERVICE', critical: false, status: 'NEW', summary: 'Garson gelmedi', createdAt: '2026-01-01T10:00:00Z', dueAt: '2026-01-02T10:00:00Z', escalatedAt: '2026-01-02T10:00:00Z', escalatedTo: 'HQ' }] } });
  render(<ComplaintsPage url="/?tab=ESCALATED" />);
  const list = screen.getByRole('list', { name: 'Devredilen şikâyetler' });
  expect(within(list).getByText('Moda')).toBeVisible();
  fireEvent.click(within(list).getByRole('button', { name: 'Moda şikâyet 9 ayrıntısı' }));
  expect(screen.getByRole('region', { name: 'Şikâyet 9' })).toBeVisible();
  expect(read).toHaveBeenCalledWith('complaints/diger/c9');
});

it('ayarlar: süreleri ve devir hedefini kaydeder; kritik süre genel süreden uzunsa kaydetmez', async () => {
  serve([]);
  put.mockResolvedValue(settings);
  render(<ComplaintsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Ayarlar' }));
  const form = screen.getByRole('region', { name: 'Şikâyet ayarları' });
  fireEvent.change(within(form).getByLabelText('Açıklama süresi (saat)'), { target: { value: '12' } });
  fireEvent.change(within(form).getByLabelText('Kritik ve gıda güvenliği (saat)'), { target: { value: '20' } });
  expect(within(form).getByRole('button', { name: 'Ayarları kaydet' })).toBeDisabled();
  fireEvent.change(within(form).getByLabelText('Kritik ve gıda güvenliği (saat)'), { target: { value: '2' } });
  fireEvent.mouseDown(within(form).getByLabelText('Kime'));
  fireEvent.click(await screen.findByRole('option', { name: 'Belirli bir kişi' }));
  expect(within(form).getByRole('button', { name: 'Ayarları kaydet' })).toBeDisabled();
  fireEvent.mouseDown(within(form).getByLabelText('Devredilecek kişi'));
  fireEvent.click(await screen.findByRole('option', { name: 'Bölge Sorumlusu' }));
  fireEvent.mouseDown(within(form).getByLabelText('Gıda güvenliği'));
  fireEvent.click(await screen.findByRole('option', { name: 'Örnek Görevli' }));
  fireEvent.click(within(form).getByRole('button', { name: 'Ayarları kaydet' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/pos/complaints/sube/settings', {
    responseHours: 12, criticalHours: 2, autoEscalate: true, escalateTo: 'MEMBER', escalateMemberId: 'm2', defaultAssignees: { FOOD_SAFETY: 'm1' },
  }));
});

it('şablonlar: liste, arşiv süzgeci, yeni şablon; işletme geneli yetkisizse seçilemez', async () => {
  serve([]);
  render(<ComplaintsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Yanıt şablonları' }));
  const list = screen.getByRole('list', { name: 'Şablon listesi' });
  expect(within(list).getByText('Bekleme özrü')).toBeVisible();
  expect(within(list).queryByText('Arşivdeki')).toBeNull();
  // İşletme geneli şablonu bu kişi düzenleyemez.
  expect(within(list).queryByRole('button', { name: 'Hesap dönüşü şablonunu düzenle' })).toBeNull();
  fireEvent.click(screen.getByLabelText('Arşivdekiler (1)'));
  expect(within(list).getByText('Arşivdeki')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Yeni şablon' }));
  const dialog = screen.getByRole('dialog', { name: 'Yeni yanıt şablonu' });
  fireEvent.mouseDown(within(dialog).getByLabelText('Geçerli olduğu yer'));
  expect(await screen.findByRole('option', { name: 'İşletmenin bütün şubeleri' })).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(screen.getByRole('option', { name: 'Yalnız bu şube' }));
  fireEvent.change(within(dialog).getByLabelText(/Şablon adı/), { target: { value: 'Teşekkür' } });
  fireEvent.change(within(dialog).getByLabelText(/Metin/), { target: { value: 'Geri bildiriminiz için teşekkürler.' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'şube yer tutucusunu ekle' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pos/complaints/sube/templates', {
    name: 'Teşekkür', usage: 'ANY', category: null, scope: 'BRANCH', body: 'Geri bildiriminiz için teşekkürler. {şube}',
  }));
});

it('şablon yoksa boş durumu anlatır', () => {
  serve([], detail, { tpl: { canBusiness: true, placeholders: [], items: [] } });
  render(<ComplaintsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Yanıt şablonları' }));
  expect(screen.getByText(/Henüz şablon yok/)).toBeVisible();
});

it('"Eğitim ihtiyacı aç" bağlantısı yalnız personel yönetimi yetkisi olana görünür', () => {
  serve([row]);
  const { unmount } = render(<ComplaintsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Şikâyet 7 ayrıntısı' }));
  expect(within(screen.getByRole('region', { name: 'Şikâyet 7' })).getByRole('link', { name: 'Eğitim ihtiyacı aç' })).toBeVisible();
  unmount();
  access.current = { permissions: {} };
  try {
    render(<ComplaintsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Şikâyet 7 ayrıntısı' }));
    expect(within(screen.getByRole('region', { name: 'Şikâyet 7' })).queryByRole('link', { name: 'Eğitim ihtiyacı aç' })).toBeNull();
  } finally {
    access.current = { permissions: { PERSONNEL_MANAGE: true } };
  }
});

it('uygulama önerisi: gönderen üye yazar, açıklama beklemeden uygulamadan yanıtlanır', async () => {
  serve([{ ...row, source: 'OTHER', fromApp: true }], { ...detail, source: 'OTHER', fromApp: true, memberName: 'Ayşe', canReplyInApp: true, events: [{ id: 'e2', kind: 'REPLIED', note: 'Merhaba', data: { toApp: true }, actor: 'Sahip', createdAt: '2026-01-01T11:00:00Z' }] });
  render(<ComplaintsPage />);
  fireEvent.click(within(screen.getByRole('list', { name: 'Şikâyet listesi' })).getByRole('button'));
  const card = await screen.findByRole('region', { name: 'Şikâyet 7' });
  expect(within(card).getByText(/Uygulama önerisi.*Ayşe/)).toBeVisible();
  expect(within(card).getByText(/Uygulamadan yanıtlandı/)).toBeVisible();
  const send = within(card).getByRole('button', { name: 'Üyeye uygulamadan yanıtla' });
  expect(send).toBeDisabled();
  fireEvent.change(within(card).getByLabelText('Şube açıklaması'), { target: { value: 'Teşekkürler' } });
  fireEvent.click(send);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pos/complaints/sube/c1/action', { action: 'REPLY', channel: 'APP', note: 'Teşekkürler' }));
});
