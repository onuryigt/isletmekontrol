import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

async function expand(name: string) {
  const button = await screen.findByRole('button', { name });
  if (button.getAttribute('aria-expanded') !== 'true') await userEvent.click(button);
}

export const openBasketTools = () => expand('Sepet araçları');
export const openLineTools = (name: string) => expand(`${name} araçları`);
