import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Task } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { completionGap, sortByUrgency } from './myTaskInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function task(id: string, over: Partial<Task> = {}): Task {
  return {
    id, branchId: BRANCH_ID, branchName: 'Kadıköy', assigneeId: null, assigneeName: null, title: id, description: null, checklist: [], dueAt: null,
    status: 'OPEN', completedAt: null, completedByName: null, canComplete: true, canManage: false, photoRequired: false, photos: [], recurrenceId: null,
    occurrenceDate: null, recurrenceLabel: null, createdAt: '2026-12-01T00:00:00Z', targetKind: 'TEAM', noteRequired: false, urgent: false, completionNote: null,
    ...over,
  };
}

const photo = (id: string, itemId: string | null) => ({ id, createdAt: '2026-12-13T08:00:00Z', uploadedByName: 'Ayşe Yılmaz', mine: true, itemId });

describe('görevlerim: 43. aşama yardımcıları', () => {
  it('acil görev son zamanı ne olursa olsun en üste gelir', () => {
    const now = new Date('2026-12-10T10:00:00');
    const list = [task('geçti', { dueAt: '2026-12-10T08:00:00' }), task('acil', { urgent: true }), task('bugün', { dueAt: '2026-12-10T18:00:00' })];
    expect(sortByUrgency(list, now).map((t) => t.id)).toEqual(['acil', 'geçti', 'bugün']);
  });

  it('tamamlamayı neyin engellediğini söyler: fotoğraf, madde fotoğrafı, açıklama', () => {
    expect(completionGap(task('a'), '')).toBeNull();
    expect(completionGap(task('a', { photoRequired: true }), '')).toBe('Tamamlamak için önce fotoğraf ekleyin.');
    expect(completionGap(task('a', { photoRequired: true, photos: [photo('p', 'i1')] }), '')).toBeNull();
    const withItem = task('a', { checklist: [{ id: 'i1', text: 'Vitrin', done: false, photoRequired: true }] });
    expect(completionGap(withItem, '')).toBe('"Vitrin" maddesine fotoğraf ekleyin.');
    expect(completionGap({ ...withItem, photos: [photo('p', 'i1')] }, '')).toBeNull();
    expect(completionGap(task('a', { noteRequired: true }), '   ')).toBe('Tamamlamak için açıklama yazın.');
    expect(completionGap(task('a', { noteRequired: true }), 'Yapıldı')).toBeNull();
  });
});

describe('görevlerim: 43. aşama ekranı', () => {
  it('acil görev özet satırında ve kartta işaretlenir, en üstte durur', async () => {
    renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': [task('Vitrin', { dueAt: new Date(Date.now() - 3_600_000).toISOString() }), task('Su kaçağı', { urgent: true })],
      },
    });
    expect(await screen.findByLabelText('Görev özeti')).toHaveTextContent('1 acil');
    const cards = screen.getAllByRole('region');
    expect(cards[0]).toHaveAccessibleName('Su kaçağı');
    expect(within(cards[0]).getByText('Acil')).toBeInTheDocument();
  });

  it('açıklama zorunluysa açıklama yazılmadan tamamlanmaz; açıklama tamamlarken gönderilir', async () => {
    const { api } = renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': [task('k1', { title: 'Kasa sayımı', noteRequired: true })],
        'POST /tasks/k1/complete': task('k1', { title: 'Kasa sayımı', status: 'DONE' }),
      },
    });
    const card = await screen.findByRole('region', { name: 'Kasa sayımı' });
    expect(within(card).getByText('Açıklama gerekli')).toBeInTheDocument();
    const button = within(card).getByRole('button', { name: 'Tamamladım' });
    expect(button).toBeDisabled();
    expect(within(card).getByText('Tamamlamak için açıklama yazın.')).toBeInTheDocument();
    fireEvent.change(within(card).getByLabelText('Kasa sayımı açıklaması'), { target: { value: ' Kasa tam çıktı ' } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(api.find('POST', '/tasks/k1/complete')).toHaveLength(1));
    expect(api.find('POST', '/tasks/k1/complete')[0].body).toEqual({ done: true, note: 'Kasa tam çıktı' });
  });

  it('fotoğraf isteyen madde fotoğrafsız işaretlenemez; maddeye not eklenir', async () => {
    const items = [
      { id: 'i1', text: 'Vitrini sil', done: false, photoRequired: true, note: null },
      { id: 'i2', text: 'Kasayı aç', done: false, photoRequired: false, note: null },
    ];
    const { api } = renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': [task('t1', { title: 'Açılış', checklist: items })],
        'POST /tasks/t1/checklist/1': task('t1', { title: 'Açılış', checklist: items }),
      },
    });
    const card = await screen.findByRole('region', { name: 'Açılış' });
    expect(within(card).getByRole('checkbox', { name: 'Vitrini sil' })).toBeDisabled();
    expect(within(card).getByText('"Vitrini sil" maddesine fotoğraf ekleyin.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Tamamladım' })).toBeDisabled();
    // Maddeye bağlı fotoğraf alanı görev fotoğraflarından ayrıdır.
    expect(within(card).getByTestId('foto-t1-i1')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Kasayı aç not ekle' }));
    fireEvent.change(within(card).getByLabelText('Kasayı aç notu'), { target: { value: 'Bozuk para az' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/tasks/t1/checklist/1')).toHaveLength(1));
    expect(api.find('POST', '/tasks/t1/checklist/1')[0].body).toEqual({ note: 'Bozuk para az' });

    fireEvent.click(within(card).getByRole('checkbox', { name: 'Kasayı aç' }));
    await waitFor(() => expect(api.find('POST', '/tasks/t1/checklist/1')).toHaveLength(2));
    expect(api.find('POST', '/tasks/t1/checklist/1')[1].body).toEqual({ done: true });
  });

  it('fotoğrafı eklenmiş madde işaretlenebilir ve görev tamamlanabilir', async () => {
    renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': [task('t1', { title: 'Açılış', photos: [photo('p1', 'i1')], checklist: [{ id: 'i1', text: 'Vitrini sil', done: false, photoRequired: true, note: 'Cam çizik' }] })],
      },
    });
    const card = await screen.findByRole('region', { name: 'Açılış' });
    expect(within(card).getByRole('checkbox', { name: 'Vitrini sil' })).toBeEnabled();
    expect(within(card).getByText('Fotoğraflı')).toBeInTheDocument();
    expect(within(card).getByText('Not: Cam çizik')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Tamamladım' })).toBeEnabled();
  });

  it('yöneticinin puanı ve yorumu tamamlanan görevde görünür; değerlendirilen görev yeniden açılamaz', async () => {
    renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': [
          task('Kapanış', {
            status: 'DONE',
            completedAt: '2026-12-12T20:00:00Z',
            completedByName: 'Ayşe Yılmaz',
            completedByMe: true,
            completionNote: 'Her şey tamam',
            review: { rating: 4, comment: 'Eline sağlık', reviewedByName: 'Deniz Kaya', reviewedAt: '2026-12-13T07:00:00Z' },
          }),
          task('Vitrin', { status: 'DONE', completedAt: '2026-12-12T21:00:00Z', completedByName: 'Ayşe Yılmaz', completedByMe: true, reviewPending: true }),
        ],
      },
    });
    const card = await screen.findByRole('region', { name: 'Kapanış' });
    const review = within(card).getByRole('group', { name: 'Kapanış değerlendirmesi' });
    expect(within(review).getByRole('img', { name: '5 üzerinden 4 puan' })).toBeInTheDocument();
    expect(review).toHaveTextContent('Eline sağlık');
    expect(review).toHaveTextContent('Deniz Kaya değerlendirdi');
    expect(card).toHaveTextContent('Açıklama: Her şey tamam');
    expect(within(card).queryByRole('button', { name: 'Yeniden aç' })).not.toBeInTheDocument();

    const waiting = screen.getByRole('region', { name: 'Vitrin' });
    expect(within(waiting).getByText('Yönetici değerlendirmesi bekleniyor.')).toBeInTheDocument();
    expect(within(waiting).getByRole('button', { name: 'Yeniden aç' })).toBeInTheDocument();
  });
});
