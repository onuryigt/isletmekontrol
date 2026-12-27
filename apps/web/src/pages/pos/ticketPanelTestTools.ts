import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

async function expand(name: string | RegExp) {
  const button = await screen.findByRole('button', { name });
  if (button.getAttribute('aria-expanded') !== 'true') await userEvent.click(button);
}

export const openBasketTools = () => expand('Sepet araçları');
/** Adet, not, çıkar ve öbür kalem düğmeleri yalnız dokunulan satırda açılır. */
export const openLineTools = (name: string) => expand(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, .*(adet|gece|kg), `));
