import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { PosBoardsPage } from './PosBoardsPage';

const { read, patch, post, sound } = vi.hoisted(() => ({ read: vi.fn(), patch: vi.fn(), post: vi.fn(), sound: vi.fn() }));
vi.mock('../../../../lib/boardLook', async importOriginal => ({ ...(await importOriginal<object>()), playBoardSound: sound }));
const { sessionApi } = vi.hoisted(() => ({ sessionApi: { download: async () => ({ blob: new Blob([]), filename: 'logo' }) } }));
vi.mock('../../../../lib/session', () => ({ useSession: () => ({ api: sessionApi }) }));
vi.mock('../KitchenPanel', () => ({
  KitchenPanel: ({ children }: { children: (p: { branchId: string; businessId: string }) => ReactNode }) => children({ branchId: 'şube', businessId: 'iş' }),
  Section: ({ title, children }: { title: string; children: ReactNode }) => <section aria-label={title}>{children}</section>,
  Row: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pick: ({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Record<string, string> }) =>
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>{Object.entries(options).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>,
  Check: ({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) =>
    <label><input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)} />{label}</label>,
  Count: ({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) =>
    <input aria-label={label} value={value} onChange={e => onChange(+e.target.value)} />,
  Multi: () => null,
  channels: {},
  date: () => '',
  names: () => ({}),
  useRead: read,
  useSave: () => ({ busy: false, feedback: null, run: async (action: (api: { patch: typeof patch; post: typeof post }) => Promise<unknown>) => action({ patch, post }) }),
}));

const board = {
  id: 'p1', name: 'Kasa TV', theme: 'DARK', readyMinutes: 10, sound: true, active: true, stationIds: [], channels: [], connection: 'ONLINE', lastSeenAt: '',
  colors: null, showLogo: false, soundKind: 'BELL', showTables: false, badges: null, deliveryMode: 'INLINE',
};
read.mockImplementation((path: string) => path.startsWith('order-boards') ? { data: { boards: [board], hasKds: true, warnings: [] } } : { data: path.startsWith('stations') ? { stations: [] } : [] });

it('görünüm ayarları düzenlenir, önizlemede görünür ve kaydedilir', async () => {
  render(<MemoryRouter><PosBoardsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Düzenle' }));
  const form = screen.getByRole('region', { name: 'Ekranı düzenle' });
  const preview = screen.getByRole('img', { name: /Numaratör önizlemesi/ });

  // Masa adı önizlemeye gelir.
  expect(preview).not.toHaveTextContent('Bahçe 4');
  fireEvent.click(screen.getByLabelText(/masa adını göster/));
  expect(preview).toHaveTextContent('Bahçe 4');

  // Paket şeridi.
  fireEvent.change(screen.getByLabelText('Paket siparişler'), { target: { value: 'STRIP' } });
  expect(screen.getByRole('region', { name: 'Hazır paket siparişleri' })).toHaveTextContent('104');

  // Rozetler yalnız konum seçilince düzenlenir; etiket önizlemeye yansır.
  expect(screen.queryByLabelText('Gel-al etiketi')).toBeNull();
  fireEvent.change(screen.getByLabelText('Rozet nerede görünsün'), { target: { value: 'ALL' } });
  fireEvent.change(screen.getByLabelText('Gel-al etiketi'), { target: { value: 'Al-götür' } });
  expect(preview).toHaveTextContent('Al-götür');
  fireEvent.click(screen.getByRole('switch', { name: 'Kiosk rozeti' }));

  // Ses türü ve dinleme.
  fireEvent.change(screen.getByLabelText('Ses türü'), { target: { value: 'CHIME' } });
  fireEvent.click(screen.getByRole('button', { name: 'Dinle' }));
  expect(sound).toHaveBeenCalledWith('CHIME', 80, 1);

  // Okunmayan özel renk kaydı engeller; temaya dönünce açılır.
  fireEvent.change(screen.getByLabelText('Yazı'), { target: { value: '#101010' } });
  expect(form).toHaveTextContent('Yazı rengi zemin üzerinde okunmuyor.');
  expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Tema renklerine dön' }));
  fireEvent.change(screen.getByLabelText('Zemin'), { target: { value: '#0b1f3a' } });
  expect(screen.getByRole('button', { name: 'Kaydet' })).toBeEnabled();

  fireEvent.click(screen.getByRole('checkbox', { name: 'TV’de logo göster' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(patch).toHaveBeenCalled());
  const [path, body] = patch.mock.calls.at(-1)!;
  expect(path).toBe('/pos/order-boards/p1');
  expect(body).toMatchObject({
    showTables: true, deliveryMode: 'STRIP', soundKind: 'CHIME', showLogo: true,
    colors: { bg: '#0B1F3A' },
    badges: { placement: 'ALL', items: { TAKEAWAY: { label: 'Al-götür', enabled: true }, KIOSK: { enabled: false } } },
  });
});

it('listede özel renk ve ses türü özetlenir; sessiz ekranda ses türü sorulmaz', () => {
  read.mockImplementation((path: string) => path.startsWith('order-boards')
    ? { data: { boards: [{ ...board, colors: { bg: '#000000', ink: '#FFFFFF', ready: '#FFD166' }, soundKind: 'TRIPLE' }], hasKds: true, warnings: [] } }
    : { data: path.startsWith('stations') ? { stations: [] } : [] });
  render(<MemoryRouter><PosBoardsPage /></MemoryRouter>);
  expect(screen.getByRole('region', { name: 'TV ekranları' })).toHaveTextContent('Özel renkler · 10 dk · Üç kısa bip');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sipariş hazır olunca ses çal' }));
  expect(screen.queryByLabelText('Ses türü')).toBeNull();
});
