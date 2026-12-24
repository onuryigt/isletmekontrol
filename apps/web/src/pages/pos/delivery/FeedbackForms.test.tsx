import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { answersTable, FeedbackForms, FormEditor, FormResults, summaryTable, type FormReport } from './FeedbackForms';
import { Feedback } from './GuestActions';

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('liste: boş durum, misafire açma ve iki adımlı arşiv', async () => {
  const forms = [
    { id: 'f1', name: 'Akşam', welcome: 'Hoş geldiniz', active: true, questions: 3, responses: 12, lastResponseAt: '2026-01-02T10:00:00Z' },
    { id: 'f2', name: 'Öğle', active: false, questions: 1, responses: 0, lastResponseAt: null },
  ];
  const get = vi.fn().mockResolvedValueOnce({ forms: [] }).mockResolvedValue({ forms, timezone: 'UTC' });
  const post = vi.fn().mockResolvedValue({});
  const view = render(<FeedbackForms api={{ get, post }} />);
  expect(await screen.findByText(/Henüz form yok/)).toBeVisible();
  expect(screen.getByRole('note')).toHaveTextContent('standart form');
  view.unmount();
  render(<FeedbackForms api={{ get, post }} />);
  expect(await screen.findByRole('note')).toHaveTextContent('Misafire gösterilen form: Akşam');
  const second = screen.getByRole('article', { name: 'Öğle' });
  fireEvent.click(within(second).getByRole('button', { name: 'Misafire aç' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/feedback-forms/f2/active', { active: true }));
  expect(await screen.findByRole('status')).toHaveTextContent('misafire açıldı');
  fireEvent.click(within(second).getByRole('button', { name: 'Arşivle' }));
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(within(second).getByRole('button', { name: 'Arşivlemeyi onayla' }));
  await waitFor(() => expect(post).toHaveBeenLastCalledWith('/feedback-forms/f2/archive', {}));
});

it('liste yüklenemezse hata ve yeniden deneme gösterir', async () => {
  const get = vi.fn().mockRejectedValueOnce(new Error('Ağ hatası')).mockResolvedValue({ forms: [] });
  render(<FeedbackForms api={{ get, post: vi.fn() }} />);
  expect(await screen.findByRole('alert')).toBeVisible();
  click('Yeniden dene');
  expect(await screen.findByText(/Henüz form yok/)).toBeVisible();
});

it('düzenleyici: soru türleri, sıralama, zorunlu, seçenekler, çeviri ve doğrulama', async () => {
  const post = vi.fn().mockResolvedValue({});
  const done = vi.fn();
  render(<FormEditor api={{ get: vi.fn(), post }} done={done} />);
  click('Kaydet');
  expect(screen.getByRole('alert')).toHaveTextContent('Form adını yazın.');
  fireEvent.change(screen.getByLabelText('Form adı'), { target: { value: 'Akşam formu' } });
  click('+ Çoktan seçmeli (tek seçim)');
  click('Kaydet');
  expect(screen.getByRole('alert')).toHaveTextContent('2. sorunun metnini yazın.');
  fireEvent.change(within(screen.getByRole('listitem', { name: '2. soru' })).getByLabelText('Soru metni'), { target: { value: 'Nereden duydunuz?' } });
  fireEvent.change(screen.getByLabelText('2. soru 1. seçenek'), { target: { value: 'Arkadaş' } });
  click('Kaydet');
  expect(screen.getByRole('alert')).toHaveTextContent('2. soruya en az iki seçenek yazın.');
  fireEvent.change(screen.getByLabelText('2. soru 2. seçenek'), { target: { value: 'İnternet' } });
  click('+ Evet / Hayır');
  const third = screen.getByRole('listitem', { name: '3. soru' });
  fireEvent.change(within(third).getByLabelText('Soru metni'), { target: { value: 'Tekrar gelir misiniz?' } });
  fireEvent.click(within(third).getByLabelText('Zorunlu'));
  click('3. soruyu yukarı taşı');
  fireEvent.change(screen.getByLabelText('İngilizce — Form adı'), { target: { value: 'Evening form' } });
  click('Kaydet');
  await waitFor(() => expect(done).toHaveBeenCalledWith(expect.stringContaining('oluşturuldu')));
  const [path, body] = post.mock.calls[0];
  expect(path).toBe('/feedback-forms');
  expect(body.i18n.name).toEqual({ en: 'Evening form' });
  expect(body.questions.map((q: { kind: string }) => q.kind)).toEqual(['STARS', 'YES_NO', 'CHOICE']);
  expect(body.questions[1]).toMatchObject({ label: 'Tekrar gelir misiniz?', required: true });
  expect(body.questions[2].options).toEqual([{ label: 'Arkadaş', i18n: {} }, { label: 'İnternet', i18n: {} }]);
});

it('yanıtı olan sorunun türü kilitli, kaldırma arşive alma olarak gösterilir', async () => {
  const detail = {
    id: 'f1', name: 'Akşam', welcome: '', active: true, i18n: { name: {}, welcome: {} }, archived: [{ id: 'old', label: 'Eski soru', answers: 4 }],
    questions: [{ id: 'q1', kind: 'STARS', label: 'Puan', i18n: {}, required: true, answers: 5, options: [] }, { id: 'q2', kind: 'TEXT', label: 'Not', i18n: {}, required: false, answers: 0, options: [] }],
  };
  const post = vi.fn().mockResolvedValue({});
  render(<FormEditor api={{ get: vi.fn().mockResolvedValue(detail), post }} id="f1" done={vi.fn()} />);
  const first = await screen.findByRole('listitem', { name: '1. soru' });
  expect(within(first).getByLabelText('Soru türü')).toBeDisabled();
  expect(within(first).getByRole('button', { name: 'Arşive al' })).toBeVisible();
  expect(within(screen.getByRole('listitem', { name: '2. soru' })).getByRole('button', { name: 'Soruyu kaldır' })).toBeVisible();
  expect(screen.getByText(/Arşivdeki sorular \(1\)/)).toBeInTheDocument();
  click('2. soruyu yukarı taşı');
  click('Kaydet');
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0][0]).toBe('/feedback-forms/f1');
  expect(post.mock.calls[0][1].questions.map((q: { id: string }) => q.id)).toEqual(['q2', 'q1']);
});

const report: FormReport = {
  form: { id: 'f1', name: 'Akşam', active: true, archived: false }, range: { from: '2026-01-01', to: '2026-01-30' }, timezone: 'UTC', responses: 3,
  questions: [
    { id: 's', kind: 'STARS', label: 'Puan', required: true, archived: false, count: 3, average: 3.3, distribution: [1, 2, 3, 4, 5].map(star => ({ star, count: star === 1 || star >= 4 ? 1 : 0, shareBp: star === 1 || star >= 4 ? 3333 : 0 })) },
    { id: 'y', kind: 'YES_NO', label: 'Tekrar?', required: false, archived: false, count: 2, yes: 1, no: 1, yesBp: 5000 },
    { id: 'c', kind: 'CHOICE', label: 'Nereden?', required: false, archived: false, count: 3, options: [{ id: 'o1', label: 'Arkadaş', archived: true, count: 1, shareBp: 3333 }, { id: 'o2', label: 'İnternet', archived: false, count: 2, shareBp: 6667 }] },
    { id: 't', kind: 'TEXT', label: 'Not', required: false, archived: true, count: 2, latest: [{ text: 'Çorba soğuktu', createdAt: '2026-01-03T10:00:00Z' }] },
  ],
  rows: [{ id: 'r1', createdAt: '2026-01-03T10:00:00Z', table: 'M2', answers: { s: '1', y: 'Hayır', c: 'İnternet', t: 'Çorba soğuktu' } }],
};

it('sonuçlar: yıldız ortalaması ve dağılımı, evet oranı, seçenek dağılımı, metin sayısı, tarih süzgeci ve dışa aktarma tabloları', async () => {
  const get = vi.fn().mockResolvedValue(report);
  render(<FormResults api={{ get, post: vi.fn() }} id="f1" back={vi.fn()} />);
  const stars = await screen.findByRole('article', { name: 'Puan' });
  expect(stars).toHaveTextContent('3,3 / 5');
  expect(within(stars).getByLabelText('5 yıldız: 1')).toBeInTheDocument();
  expect(screen.getByRole('article', { name: 'Tekrar?' })).toHaveTextContent('%50');
  expect(screen.getByRole('article', { name: 'Nereden?' })).toHaveTextContent('Arkadaş (kaldırıldı)');
  expect(screen.getByRole('article', { name: 'Not' })).toHaveTextContent('Arşivde');
  expect(get).toHaveBeenCalledWith('/feedback-forms/f1/report');
  fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-01-10' } });
  await waitFor(() => expect(get).toHaveBeenCalledWith('/feedback-forms/f1/report?from=2026-01-10&to=2026-01-30'));
  expect(screen.getByRole('button', { name: 'Özeti dışa aktar' })).toBeEnabled();
  const summary = summaryTable(report);
  expect(summary.headers).toEqual(['Sıra', 'Soru', 'Tür', 'Durum', 'Yanıt sayısı', 'Sonuç']);
  expect(summary.rows[0][5]).toContain('Ortalama 3,3 / 5');
  expect(summary.rows[1][5]).toContain('Evet oranı %50');
  expect(summary.rows[3][3]).toBe('Arşivde');
  expect(answersTable(report).rows[0]).toEqual([expect.any(String), 'M2', '1', 'Hayır', 'İnternet', 'Çorba soğuktu']);
});

const guestForm = {
  id: 'f1', name: 'Akşam formu', welcome: 'Hoş geldiniz', i18n: { name: { en: 'Evening form' }, welcome: { en: 'Welcome' } },
  questions: [
    { id: 'q1', kind: 'STARS', label: 'Yemekler', i18n: { en: 'Food' }, required: true },
    { id: 'q2', kind: 'YES_NO', label: 'Tekrar gelir misiniz?', required: false },
    { id: 'q3', kind: 'CHOICE', label: 'Nereden duydunuz?', required: false, options: [{ id: 'o1', label: 'Arkadaş', i18n: { en: 'Friend' } }, { id: 'o2', label: 'İnternet' }] },
    { id: 'q4', kind: 'TEXT', label: 'Notunuz', required: false },
  ],
};

it('misafir: etkin form sorularını misafir dilinde gösterir, zorunluyu denetler ve yanıtları gönderir', async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  const get = vi.fn().mockResolvedValue({ form: guestForm });
  render(<Feedback api={{ get, post }} session="oturum" lang="en" />);
  expect(await screen.findByText('Evening form')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/feedback-form');
  fireEvent.click(screen.getByText('Give feedback'));
  fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
  click('Send feedback');
  expect(screen.getByRole('alert')).toHaveTextContent('Please answer the required questions.');
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Food: 4 of 5 stars'));
  click('Friend');
  fireEvent.change(screen.getByLabelText(/Notunuz/), { target: { value: 'Teşekkürler' } });
  click('Send feedback');
  expect(await screen.findByRole('status')).toHaveTextContent('Thank you for your feedback.');
  expect(post).toHaveBeenCalledWith('/feedback', { session: 'oturum', formId: 'f1', answers: [
    { questionId: 'q1', value: 4 }, { questionId: 'q2', value: true }, { questionId: 'q3', value: 'o1' }, { questionId: 'q4', value: 'Teşekkürler' },
  ] });
});

it('misafir: etkin form yoksa ya da okunamazsa sabit form aynen çalışır', async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  render(<Feedback api={{ get: vi.fn().mockRejectedValue(new Error('yok')), post }} session="oturum" />);
  fireEvent.click(screen.getByText('Geri bildirim ver'));
  fireEvent.click(screen.getByLabelText('2 yıldız'));
  click('Görüşümü gönder');
  expect(await screen.findByRole('status')).toHaveTextContent('teşekkür');
  expect(post).toHaveBeenCalledWith('/feedback', expect.objectContaining({ stars: 2 }));
  expect(post.mock.calls[0][1]).not.toHaveProperty('formId');
});

it('form sonuçlarında dönem değişirken tarih alanı yerinde kalır; eski dönemin sonuçları gösterilmez', async () => {
  let answer!: (r: FormReport) => void;
  const get = vi.fn().mockResolvedValueOnce(report).mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  render(<FormResults api={{ get, post: vi.fn() }} id="f1" back={vi.fn()} />);
  await screen.findByRole('article', { name: 'Puan' });
  const start = screen.getByLabelText('Başlangıç');
  start.focus();
  fireEvent.change(start, { target: { value: '2026-01-10' } });
  expect(screen.getByLabelText('Başlangıç')).toBe(start);
  expect(start).toHaveFocus();
  expect(screen.getByText('Seçilen tarih aralığı yükleniyor…')).toBeVisible();
  expect(screen.queryByRole('article', { name: 'Puan' })).toBeNull();
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  await act(async () => { answer({ ...report, range: { from: '2026-01-10', to: '2026-01-30' } }); });
  expect(await screen.findByRole('article', { name: 'Puan' })).toBeVisible();
  expect(start).toHaveFocus();
});

it('form sonuçları yeni dönemde alınamazsa tarih değiştirilebilir ve yeniden denenir', async () => {
  const get = vi.fn().mockResolvedValueOnce(report).mockRejectedValueOnce(new Error('Kesinti'))
    .mockResolvedValue({ ...report, range: { from: '2026-01-10', to: '2026-01-30' } });
  render(<FormResults api={{ get, post: vi.fn() }} id="f1" back={vi.fn()} />);
  await screen.findByRole('article', { name: 'Puan' });
  fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-01-10' } });
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByLabelText('Başlangıç')).toHaveValue('2026-01-10');
  fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
  expect(await screen.findByRole('article', { name: 'Puan' })).toBeVisible();
});
