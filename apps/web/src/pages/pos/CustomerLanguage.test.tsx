import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { CustomerDialog } from './CustomerDialog';
import { SplitCountDialog } from './payment/PaymentScreen';
import { LanguageScope } from './terminalLanguage';

afterEach(() => localStorage.clear());
const german = (node: React.ReactNode) => {
  localStorage.setItem('ik.pos.language', 'de');
  return render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'de'] }}>{node}</LanguageScope.Provider>);
};

it('müşteri penceresi terminalin dilinde açılır', () => {
  german(<CustomerDialog open current="Ayşe" onClose={vi.fn()} onSave={vi.fn()} />);
  const dialog = screen.getByRole('dialog', { name: 'Kunde hinzufügen' });
  expect(dialog).toHaveTextContent('Aktueller Kunde: Ayşe');
  expect(screen.getByRole('textbox', { name: 'Telefonnummer oder Kundenkartencode' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Kunden entfernen' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Abbrechen' })).toBeVisible();
});

it('bölme sayısının hatası terminalin dilinde', async () => {
  german(<SplitCountDialog remaining={10000} currency="TRY" onClose={vi.fn()} onSubmit={vi.fn()} />);
  await userEvent.type(screen.getByRole('textbox'), '1{Enter}');
  expect(screen.getByText('Auf mindestens 2 Personen aufteilen.')).toBeVisible();
});
