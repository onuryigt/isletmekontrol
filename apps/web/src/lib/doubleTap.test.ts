import { fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { dropRepeat } from './doubleTap';

afterEach(() => vi.useRealTimers());

it('aynı yere gelen ikinci dokunuşu yutar; başka yere, süresi geçince ve klavyeyle basılanı yutmaz', () => {
  vi.useFakeTimers();
  const button = document.body.appendChild(document.createElement('button'));
  const hit = vi.fn();
  button.addEventListener('click', hit);
  const click = (clientX: number, clientY: number) => { fireEvent.click(button, { clientX, clientY }); return hit.mock.calls.length; };
  dropRepeat({ clientX: 300, clientY: 400 });
  expect(click(305, 395)).toBe(0);
  expect(click(360, 400)).toBe(1);
  vi.advanceTimersByTime(500);
  expect(click(300, 400)).toBe(2);
  dropRepeat({ clientX: 0, clientY: 0 });
  expect(click(0, 0)).toBe(3);
  button.remove();
});
