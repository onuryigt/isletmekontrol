import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { RegisterWorkspace, useRegister } from './RegisterWorkspace';

function Mode() {
  const register = useRegister()!;
  return <button onClick={register.toggle}>{register.mode}</button>;
}
const show = () => render(<RegisterWorkspace><Mode /></RegisterWorkspace>);

afterEach(() => localStorage.removeItem('ik.pos.appearance'));

it('kasa açık görünümle başlar; koyuyu seçenin seçimi hatırlanır', () => {
  const first = show();
  act(() => screen.getByRole('button', { name: 'light' }).click());
  expect(screen.getByRole('button', { name: 'dark' })).toBeInTheDocument();
  first.unmount();
  show();
  expect(screen.getByRole('button', { name: 'dark' })).toBeInTheDocument();
});

it('önceden açık görünümü seçmiş kişi açıkta kalır', () => {
  localStorage.setItem('ik.pos.appearance', 'light');
  show();
  expect(screen.getByRole('button', { name: 'light' })).toBeInTheDocument();
});
