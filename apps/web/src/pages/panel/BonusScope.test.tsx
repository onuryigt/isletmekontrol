import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

it('prim planında seçim yapılmayınca kapsamın herkes olduğu görünür', async () => {
  renderApp('/panel/prim', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(ownerAccess()), 'GET /bonus/plans': [],
      'GET /roles': [{ id: 'r', name: 'Garson', isOwner: false }], 'GET /members': [],
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Yeni plan' }));
  await userEvent.click(await screen.findByText('Kademeli hedef primi'));
  const roles = await screen.findByRole('combobox', { name: /Roller \(pozisyon\)/ });
  const people = screen.getByRole('combobox', { name: /Yalnızca bu kişiler/ });
  for (const field of [roles, people]) {
    expect(field).toHaveTextContent('Hepsi');
    expect(field.closest('.MuiFormControl-root')?.querySelector('label')).toHaveAttribute('data-shrink', 'true');
  }
  await userEvent.click(roles);
  await userEvent.click(await screen.findByRole('option', { name: 'Garson' }));
  expect(roles).toHaveTextContent('Garson');
  await userEvent.click(screen.getByRole('option', { name: 'Garson' }));
  expect(roles).toHaveTextContent('Hepsi');
});
