import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Reports } from './DeliveryPanel';
import { FeedbackForms, FormEditor, FormResults } from './FeedbackForms';

const range = { from: '2026-11-01', to: '2026-11-30' };
const asOf = '2026-11-20T09:15:00.000Z';
const seen = { seenAt: '2026-11-19T10:00:00Z', seenBy: 'Ayşe Kaya' };
const fresh = { seenAt: null, seenBy: null };
const entry = (id: string, comment: string, mark: object) => ({ id, stars: 4, comment, createdAt: '2026-11-18T10:00:00Z', table: 'M2', complaint: null, ...mark });
const report = (feedback: object[], unseen: number) => ({
  timezone: 'UTC', range, asOf, items: [], answerSeconds: null, products: [], categories: [], hours: [], feedback,
  totals: { opens: 1, clicks: 1, sessions: 1, feedback: 2, unseen, avgStars: 4, recommendBp: null, moods: { GOOD: 0, OK: 0, BAD: 0 }, complaints: 0 },
});
const all = report([entry('f1', 'Yeni yorum', fresh), entry('f2', 'Eski yorum', seen)], 1);
const show = (api: { get: unknown; post: unknown }) => render(<MemoryRouter><Reports api={api as never} /></MemoryRouter>);
const card = (text: string) => within(screen.getByText(text).closest('article')!);

it('görüşü kimin ne zaman gördüğü yazar; tek görüş listenin okunduğu andaki hâliyle işaretlenir', async () => {
  const get = vi.fn().mockResolvedValue(all);
  const post = vi.fn().mockResolvedValue({ updated: 1, unseen: 0, items: [{ id: 'f1', ...seen }] });
  show({ get, post });
  await screen.findByText('Yeni yorum');
  expect(screen.getByText(/Ayşe Kaya/)).toBeVisible();
  expect(card('Eski yorum').queryByRole('button', { name: 'Görüldü yap' })).toBeNull();
  get.mockResolvedValue(report([entry('f1', 'Yeni yorum', seen), entry('f2', 'Eski yorum', seen)], 0));
  fireEvent.click(card('Yeni yorum').getByRole('button', { name: 'Görüldü yap' }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith('/feedback/seen', { ids: ['f1'], asOf }));
  await waitFor(() => expect(screen.getAllByText(/Ayşe Kaya/)).toHaveLength(2));
});

it('işaret geri alınır', async () => {
  const post = vi.fn().mockResolvedValue({ updated: 1, unseen: 2, items: [{ id: 'f2', ...fresh }] });
  show({ get: vi.fn().mockResolvedValue(all), post });
  await screen.findByText('Eski yorum');
  fireEvent.click(card('Eski yorum').getByRole('button', { name: 'Görülmedi yap' }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith('/feedback/seen', { ids: ['f2'], asOf, seen: false }));
});

it('görülmemişler sunucudan süzülür, toplam sayı düğmede yazar ve hepsi birlikte işaretlenir', async () => {
  const waiting = report([entry('f1', 'Yeni yorum', fresh), entry('f9', 'Listeye sığmayan yorum', fresh)], 2);
  const get = vi.fn(async (path: string) => path.includes('seen=false') ? waiting : report(all.feedback, 2));
  const post = vi.fn().mockResolvedValue({ updated: 1, unseen: 1, items: [{ id: 'f1', ...seen }, { id: 'f9', ...fresh }] });
  show({ get, post });
  fireEvent.click(await screen.findByRole('button', { name: 'Görülmemiş (2)' }));
  await screen.findByText('Listeye sığmayan yorum');
  expect(get).toHaveBeenCalledWith('/report?from=2026-11-01&to=2026-11-30&seen=false');
  expect(screen.queryByText('Eski yorum')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Listedekileri görüldü yap (2)' }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith('/feedback/seen', { ids: ['f1', 'f9'], asOf }));
  // Misafir bu arada yanıtını değiştirdiyse o görüş işaretlenmez; bu söylenir.
  expect(await screen.findByText('1 görüş işaretlenmedi: misafir yanıtını bu arada değiştirdi. Yeniden okuyun.')).toBeVisible();
});

it('işaretlenemezse hata yazar, görüş görülmemiş kalır', async () => {
  show({ get: vi.fn().mockResolvedValue(all), post: vi.fn().mockRejectedValue(new Error('Kesinti')) });
  await screen.findByText('Yeni yorum');
  fireEvent.click(card('Yeni yorum').getByRole('button', { name: 'Görüldü yap' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(card('Yeni yorum').getByRole('button', { name: 'Görüldü yap' })).toBeEnabled();
});

it('eski sunucuda görüldü düğmesi ve süzgeci çıkmaz', async () => {
  const old = report([{ ...entry('f1', 'Yeni yorum', {}) }], 0);
  const { unseen: _, ...totals } = old.totals;
  show({ get: vi.fn().mockResolvedValue({ ...old, asOf: undefined, totals }), post: vi.fn() });
  await screen.findByText('Yeni yorum');
  expect(screen.queryByRole('button', { name: /Görül/ })).toBeNull();
});

it('form listesi görülmemiş sayısını, sonuçlar ise yanıtları tek tek gösterir ve işaretler', async () => {
  const forms = [{ id: 'f1', name: 'Akşam', active: true, questions: 1, responses: 2, lastResponseAt: null, unseen: 2 }];
  const list = render(<FeedbackForms api={{ get: vi.fn().mockResolvedValue({ forms, unseen: 5, timezone: 'UTC' }), post: vi.fn() }} />);
  expect(await screen.findByRole('article', { name: 'Akşam' })).toHaveTextContent('2 görülmemiş');
  expect(screen.getByText(/Bu şubede görülmemiş 5 görüş var/)).toBeVisible();
  list.unmount();

  const results = {
    form: { id: 'f1', name: 'Akşam', active: true, archived: false }, range, timezone: 'UTC', asOf, unseen: 1, responses: 2,
    questions: [{ id: 't', kind: 'TEXT', label: 'Notunuz', required: false, archived: false, count: 2, latest: [] }, { id: 'y', kind: 'YES_NO', label: 'Tekrar?', required: false, archived: false, count: 1, yes: 1, no: 0, yesBp: 10000 }],
    rows: [{ id: 'r1', createdAt: '2026-11-18T10:00:00Z', table: 'M2', answers: { t: 'Çorba soğuktu', y: 'Evet' }, ...fresh }, { id: 'r2', createdAt: '2026-11-17T10:00:00Z', table: null, answers: { t: 'Güzeldi' }, ...seen }],
  };
  const post = vi.fn().mockResolvedValue({ updated: 1, unseen: 0, items: [{ id: 'r1', ...seen }] });
  render(<FormResults api={{ get: vi.fn().mockResolvedValue(results), post }} id="f1" back={vi.fn()} />);
  const answers = within(await screen.findByRole('region', { name: 'Tek tek yanıtlar' }));
  expect(answers.getByText('Çorba soğuktu').closest('article')).toHaveTextContent('Notunuz: Çorba soğuktu');
  expect(answers.getAllByRole('article')).toHaveLength(2);
  fireEvent.click(answers.getByRole('button', { name: 'Görüldü yap' }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith('/feedback/seen', { ids: ['r1'], asOf }));
});

it('uzun yanıt listesinde yalnız ekrana gelen yanıtlar birlikte işaretlenir', async () => {
  const rows = Array.from({ length: 51 }, (_, i) => ({ id: `r${i + 1}`, createdAt: '2026-11-19T12:00:00.000Z', table: null, answers: { q1: `Yanıt ${i + 1}` }, ...fresh }));
  const post = vi.fn().mockResolvedValue({ updated: 50, unseen: 1, items: [] });
  const results = { form: { id: 'f1', name: 'Akşam', active: true, archived: false }, range, timezone: 'UTC', asOf, unseen: 51, responses: 51,
    questions: [{ id: 'q1', kind: 'TEXT', label: 'Notunuz', required: false, archived: false, count: 51, latest: [] }], rows };
  render(<FormResults api={{ get: vi.fn().mockResolvedValue(results), post }} id="f1" back={vi.fn()} />);
  await screen.findByText('Yanıt 50');
  expect(screen.queryByText('Yanıt 51')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Listedekileri görüldü yap (50)' }));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(post.mock.calls[0][1].ids).toEqual(rows.slice(0, 50).map(r => r.id));
  fireEvent.click(screen.getByRole('button', { name: '1 yanıt daha göster' }));
  expect(await screen.findByRole('button', { name: 'Listedekileri görüldü yap (51)' })).toBeVisible();
});

it('sorular tutamaçla sıralanır ve yeni sırayla kaydedilir', async () => {
  const detail = { id: 'f1', name: 'Akşam', welcome: '', active: true, i18n: { name: {}, welcome: {} }, archived: [],
    questions: ['Puan', 'Not', 'Öneri'].map((label, i) => ({ id: 'q' + i, kind: 'TEXT', label, i18n: {}, required: false, answers: 0, options: [] })) };
  const post = vi.fn().mockResolvedValue({});
  render(<FormEditor api={{ get: vi.fn().mockResolvedValue(detail), post }} id="f1" done={vi.fn()} />);
  const handle = await screen.findByRole('button', { name: 'Puan: sırasını değiştir' });
  for (const key of [' ', 'ArrowDown', 'ArrowDown', ' ']) fireEvent.keyDown(screen.getByRole('button', { name: 'Puan: sırasını değiştir' }), { key });
  expect(handle).toBeInTheDocument();
  await waitFor(() => expect(within(screen.getByRole('listitem', { name: '3. soru' })).getByLabelText('Soru metni')).toHaveValue('Puan'));
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0][1].questions.map((q: { id: string }) => q.id)).toEqual(['q1', 'q2', 'q0']);
});
