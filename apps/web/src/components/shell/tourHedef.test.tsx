/** Tur vurgusu: sayfa değişince ya da liste yüklenince öğe yenilenir; vurgu eski yerinde kalmaz. */
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { useTargetRect } from './TourHost';

const button = (left: number) => {
  const el = document.createElement('button');
  el.className = 'hedef';
  el.getBoundingClientRect = () => ({ left, right: left + 10, top: 0, bottom: 10, width: 10, height: 10, x: left, y: 0 }) as DOMRect;
  document.body.append(el);
  return el;
};

afterEach(() => document.querySelectorAll('.hedef').forEach((e) => e.remove()));

it('öğe sayfadan kalkıp yenisi gelince vurgu yenisine geçer', async () => {
  const old = button(5);
  const { result } = renderHook(() => useTargetRect('.hedef', 0));
  await waitFor(() => expect(result.current.rect?.left).toBe(5));
  old.remove();
  button(90);
  await waitFor(() => expect(result.current.rect?.left).toBe(90));
});

it('öğe yer değiştirince vurgu onu izler', async () => {
  const el = button(5);
  const { result } = renderHook(() => useTargetRect('.hedef', 0));
  await waitFor(() => expect(result.current.rect?.left).toBe(5));
  el.getBoundingClientRect = () => ({ left: 40, right: 50, top: 0, bottom: 10, width: 10, height: 10, x: 40, y: 0 }) as DOMRect;
  await waitFor(() => expect(result.current.rect?.left).toBe(40));
});
