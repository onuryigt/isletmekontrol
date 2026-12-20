/**
 * Satış ekranı çizim yalıtımı: geri sayım yalnız kendi bildirimini, aramaya
 * yazmak ürün ızgarasını, ilgisiz değişiklikler kalem listesini çizmez.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SaleItem } from '../../lib/pos';
import { ALL, CatalogPane } from './CatalogPane';
import { RemoveUndoSnack, type RemoveUndoNotice } from './RemoveUndoSnack';
import { TicketPanel } from './TicketPanel';
import type { TicketView, ViewLine } from './ticketModel';

// Çizim sayaçları: ürün ızgarası useFocusRing'i, kalem satırı useLongPress'i her çizimde bir kez çağırır.
const counts = vi.hoisted(() => ({ ring: 0, longPress: 0 }));
vi.mock('./ui', async (importOriginal) => {
  const real = await importOriginal<typeof import('./ui')>();
  return { ...real, useFocusRing: () => { counts.ring++; return real.useFocusRing(); } };
});
vi.mock('./useLongPress', async (importOriginal) => {
  const real = await importOriginal<typeof import('./useLongPress')>();
  return { ...real, useLongPress: (...args: Parameters<typeof real.useLongPress>) => { counts.longPress++; return real.useLongPress(...args); } };
});

afterEach(() => {
  vi.useRealTimers();
});

describe('kalem çıkarma geri sayımı', () => {
  function Host({ notice, onUndo, onExpire, renders }: { notice: RemoveUndoNotice; onUndo(): void; onExpire(): void; renders: { n: number } }) {
    renders.n++;
    const [shown, setShown] = useState<RemoveUndoNotice | null>(notice);
    return (
      <RemoveUndoSnack
        notice={shown}
        busy={false}
        onUndo={onUndo}
        onClose={() => {
          setShown(null);
          onExpire();
        }}
      />
    );
  }

  it('sayaç yalnız bildirimi çizer; süre dolunca bildirim kalkar, Geri al çalışır', () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T10:00:00Z') });
    const renders = { n: 0 };
    const onUndo = vi.fn();
    const onExpire = vi.fn();
    render(<Host notice={{ text: '1 × Tost çıkarıldı.', until: Date.now() + 5000 }} onUndo={onUndo} onExpire={onExpire} renders={renders} />);
    expect(screen.getByText(/1 × Tost çıkarıldı\./)).toBeInTheDocument();
    expect(screen.getByText('· 5 sn')).toBeInTheDocument();
    const before = renders.n;

    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('· 4 sn')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2750));
    expect(screen.getByText('· 2 sn')).toBeInTheDocument();
    // 15 sayaç adımı geçti; üst bileşen bir kez bile çizilmedi.
    expect(renders.n).toBe(before);
    expect(onExpire).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Geri al' }));
    expect(onUndo).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(1250));
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Geri al' })).not.toBeInTheDocument();
    // Süre dolunca yalnız kapatma (bir çizim) — sayaç çizimleri yok.
    expect(renders.n).toBe(before + 1);
  });

  it('süresi geçmiş bildirim hiç gösterilmez', () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T10:00:00Z') });
    render(<RemoveUndoSnack notice={{ text: 'Çay çıkarıldı.', until: Date.now() - 1 }} busy={false} onUndo={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByText(/Çay çıkarıldı/)).not.toBeInTheDocument();
  });
});

describe('ürün ızgarası', () => {
  const tea = { id: '1', categoryId: 'c', name: 'Çay', price: 3500 } as SaleItem;
  const toast = { id: '2', categoryId: 'c', name: 'Tost', price: 9000 } as SaleItem;
  const all = [tea, toast];
  const props = {
    items: all, allItems: all, colors: new Map<string, string>(), categoryNames: new Map<string, string>(),
    onQuery: vi.fn(), onAdd: vi.fn(), onSearchEnter: vi.fn(), searchRef: createRef<HTMLInputElement>(),
    inTicket: new Map<string, number>(), loading: false, error: null, showImages: false, category: ALL,
  };

  it('ilgisiz değişiklikler ızgarayı çizmez; aramada ızgara yazılan harf başına en çok bir kez çizilir', () => {
    const { rerender } = render(<CatalogPane {...props} query="" />);
    const start = counts.ring;
    // Çarpan yazımı, yeni kamera düğmesi, yeni işleyici kimliği: kutucuklar aynı.
    rerender(<CatalogPane {...props} query="" multiplierDraft="2" />);
    rerender(<CatalogPane {...props} query="" multiplierDraft="23" camera={<span>kamera</span>} onQuery={vi.fn()} />);
    expect(counts.ring - start).toBe(0);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    // Harf yazıldı: kutu yeni değeri gösterir, ızgara (ertelenmiş arama ile) bir kez çizilir.
    rerender(<CatalogPane {...props} items={[toast]} query="to" />);
    expect(screen.getByRole('textbox', { name: 'Ürün ara' })).toHaveValue('to');
    expect(counts.ring - start).toBe(1);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Tost/ })).toBeInTheDocument();
  });

  it('adisyondaki adet değişince ızgara güncellenir', () => {
    const { rerender } = render(<CatalogPane {...props} query="" />);
    rerender(<CatalogPane {...props} query="" inTicket={new Map([[tea.id, 2]])} />);
    expect(screen.getByRole('button', { name: /^Çay.*adisyonda 2/ })).toBeInTheDocument();
  });
});

describe('adisyon kalem listesi', () => {
  const lines = [
    { id: 'cay', name: 'Çay', quantity: 2, unitPrice: 1000, total: 2000, sent: false },
    { id: 'tost', name: 'Tost', quantity: 1, unitPrice: 9000, total: 9000, sent: false },
  ] as ViewLine[];
  const ticket = { id: 'a', number: 4, status: 'OPEN', itemCount: 3, total: 11000, taxTotal: 900, lines } as TicketView;
  const base = {
    ticket, methods: [], selectedLineId: null, onSelectLine: vi.fn(), onQuantity: vi.fn(), onRemove: vi.fn(),
    onPay: vi.fn(), onCustomer: vi.fn(), onHold: vi.fn(), onClear: vi.fn(), busy: false,
  };

  it('üst bileşenin ilgisiz değişikliği kalem satırlarını çizmez; seçim değişince çizer', () => {
    const { rerender } = render(<TicketPanel {...base} quickActions={<span>a</span>} />);
    const start = counts.longPress;
    // Her çizimde yeni JSX ve ilgisiz değerler: kalemler aynı.
    rerender(<TicketPanel {...base} quickActions={<span>b</span>} offlineHint="İnternet yok" />);
    rerender(<TicketPanel {...base} quickActions={<span>c</span>} offlineHint={null} />);
    expect(counts.longPress - start).toBe(0);

    rerender(<TicketPanel {...base} selectedLineId="tost" quickActions={<span>c</span>} />);
    expect(counts.longPress - start).toBe(2);
    expect(screen.getByRole('button', { name: /^Tost, 1 adet.*\(seçili\)/ })).toBeInTheDocument();
  });
});
