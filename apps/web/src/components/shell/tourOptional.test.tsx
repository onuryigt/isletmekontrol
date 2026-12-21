/**
 * Rehber balonu: sayfada bulunmayan öğeyi gösteren isteğe bağlı adım
 * sessizce atlanır; geri dönerken de atlanır.
 */
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { ownerAccess } from '../../test/fakeApi';
import { startTour } from './events';
import { TourHost } from './TourHost';

const mutate = vi.fn();
vi.mock('../../lib/guides', async (orig) => {
  const real = await orig<typeof import('../../lib/guides')>();
  return {
    ...real,
    useGuideProgress: () => ({ data: { suggestionsOff: true, items: [], done: 0 } }),
    useGuideMutations: () => ({ set: { mutate, isPending: false }, reset: { mutate: vi.fn(), isPending: false } }),
  };
});

describe('rehber balonu: isteğe bağlı adım', () => {
  it('sayfada olmayan öğenin adımı atlanır, geri dönerken de atlanır', async () => {
    const groups = [{ id: 'genel', label: 'Genel', items: [{ to: '/panel/akis', label: 'Durum akışı' }] }];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(
      <MemoryRouter initialEntries={['/panel/akis']}>
        <main>
          <h1>Durum akışı</h1>
        </main>
        <span data-tour="help">?</span>
        <TourHost access={ownerAccess()} groups={groups} />
      </MemoryRouter>,
    );
    act(() => startTour('sayfa-akis'));
    expect(await screen.findByRole('heading', { name: 'Durum akışı', level: 2 })).toBeInTheDocument();
    await act(async () => {
      screen.getByRole('button', { name: 'İleri' }).click();
    });
    // Ana işlem, sekme ve liste sayfada yok: üçü de atlanıp son adıma gelinir.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(await screen.findByRole('heading', { name: 'Takılırsanız' })).toBeInTheDocument();
    expect(screen.getByText(/Adım 5 \/ 5/)).toBeInTheDocument();
    await act(async () => {
      screen.getByRole('button', { name: 'Geri' }).click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(await screen.findByText(/Adım 1 \/ 5/)).toBeInTheDocument();
    vi.useRealTimers();
  });
});
