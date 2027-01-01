import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ProductImportStep } from './ProductImportStep';

const country = vi.hoisted(() => ({ code: 'AT' }));
vi.mock('../../../lib/queries', () => ({ useAccountMutation: () => ({}), useBusinesses: () => ({ data: [{ id: 'b1', country: country.code }] }) }));
vi.mock('../../../lib/countries', () => ({ useCountries: () => ({ data: [{ code: 'TR', defaultRate: 1000 }, { code: 'AT', defaultRate: 2000 }] }) }));
vi.mock('../../../lib/session', () => ({ useSession: () => ({ api: {} }) }));

it('oran yazılmayan ürünün oranı işletmenin ülkesinden söylenir', () => {
  const first = render(<ProductImportStep businessId="b1" />);
  expect(screen.getByText(/KDV \(%; boşsa %20\)/)).toBeVisible();
  first.unmount();
  country.code = 'TR';
  render(<ProductImportStep businessId="b1" />);
  expect(screen.getByText(/KDV \(%; boşsa %10\)/)).toBeVisible();
});
