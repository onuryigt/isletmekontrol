import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ComplaintsPage } from './ComplaintsPage';

const { read, post } = vi.hoisted(() => ({ read: vi.fn(), post: vi.fn() }));
vi.mock('../KitchenPanel', () => ({
  KitchenPanel: ({ children }: { children: (p: { branchId: string }) => ReactNode }) => children({ branchId: 'sube' }),
  useRead: read,
  useSave: () => ({ busy: false, feedback: null, run: async (action: (api: { post: typeof post }) => Promise<unknown>) => {
    try { return await action({ post }); } catch { return undefined; }
  } }),
}));
vi.mock('../../../../lib/posPanel', () => ({ usePosFloorPlan: () => ({ data: { areas: [{ tables: [{ id: 't1', name: 'Bahçe 4' }] }] } }) }));

const row = { id: 'c1', number: 7, source: 'QR', category: 'UNCLASSIFIED', critical: false, status: 'NEW', summary: 'Çorba soğuktu', stars: 2, table: 'Bahçe 4',
  assignee: null, createdAt: '2026-01-01T10:00:00Z', dueAt: '2026-01-02T10:00:00Z', overdue: true, responseMinutes: null };
const detail = { ...row, explanation: null, satisfied: null, contact: null, consent: 'NONE', assigneeId: null, firstResponseAt: null, closedAt: null,
  events: [{ id: 'e1', kind: 'OPENED', note: null, data: { source: 'QR', automatic: true }, actor: null, createdAt: '2026-01-01T10:00:00Z' }] };
const counts = { NEW: 1, IN_PROGRESS: 0, AWAITING_CLOSURE: 0, CRITICAL: 0, OVERDUE: 1, CLOSED: 0, ALL: 1 };

function serve(items: object[], d: object = detail) {
  read.mockImplementation((path: string) => {
    if (path.startsWith('complaints/sube?')) return { data: { counts: items.length ? counts : { ...counts, NEW: 0, OVERDUE: 0, ALL: 0 }, responseHours: 24, items }, isPending: false };
    if (path === 'complaints/sube/staff') return { data: [{ membershipId: 'm1', name: 'Örnek Görevli' }] };
    if (path === 'complaints/sube/c1') return { data: d };
    return {};
  });
}
beforeEach(() => { read.mockReset(); post.mockReset().mockResolvedValue({ id: 'yeni' }); });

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
