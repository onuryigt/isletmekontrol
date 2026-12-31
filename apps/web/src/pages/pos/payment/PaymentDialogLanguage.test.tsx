import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DEFAULT_REASONS as SERVER_REASONS } from '../../../../../api/src/pos/ops-policy';
import { ApiError } from '../../../api/client';
import { format } from '../../../i18n';
import type { Ticket } from '../../../lib/pos';
import { opsErrorText } from '../../../lib/posTicketOps';
import type { PosApi } from '../posApi';
import { REASON_NAMES, reasonLabel } from '../reasonLabel';
import { LanguageScope } from '../terminalLanguage';
import { translate } from '../terminalWords';
import { LoyaltyPay } from './LoyaltyPay';
import { PendingPayments } from './PendingPayments';
import { payErrorText } from './paymentModel';
import { DEFAULT_REASONS } from './ReasonPrompt';
import { RefundDialog } from './RefundDialog';
import { UnpaidDialog } from './UnpaidDialog';

const ticket = { currency: 'TRY', number: 12, total: 4400, refundableTotal: 4400, lines: [{ id: 'a', name: 'Latte', quantity: 2, total: 4400, netTotal: 4400, refundedQuantity: 0 }], refunds: [], refundAttempts: [{ id: 'r', seq: 1, amount: 1500, status: 'PENDING' }] } as unknown as Ticket;
const show = (node: React.ReactNode) => render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'de'] }}>{node}</LanguageScope.Provider>);
/** Pencerede yazan ve ekran okuyucuya söylenen her şey. */
const words = () => {
  const dialog = screen.getByRole('dialog');
  return [dialog.textContent, ...[...dialog.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label'))].join(' | ');
};
const turkish = /[ğışİ]|iade|puan|Kapat|Vazgeç|adet|Diğer/i;

beforeEach(() => localStorage.setItem('ik.pos.language', 'de'));
afterEach(() => localStorage.removeItem('ik.pos.language'));

it('hazır sebeplerin hepsinin terminal dilinde adı var; işletmenin kendi sebebi değişmez', () => {
  const ready = [...Object.values(SERVER_REASONS), ...Object.values(DEFAULT_REASONS)].flat();
  expect(ready.filter(name => !Object.hasOwn(REASON_NAMES, name))).toEqual([]);
  expect(reasonLabel('Köpüğü az', () => 'x')).toBe('Köpüğü az');
  expect(reasonLabel('constructor', () => 'x')).toBe('constructor');
});

it('ödenmez penceresinde sebep terminalin dilinde görünür, kayda listedeki adıyla gider', async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  show(<UnpaidDialog amount={4400} name="Unbezahlt" reasons={['Personel yemeği', 'Köpüğü az']} onPay={submit} onClose={vi.fn()} />);
  expect(screen.getByText('Köpüğü az')).toBeVisible();
  fireEvent.click(screen.getByText('Personalessen'));
  fireEvent.click(screen.getByRole('button', { name: /^Als unbezahlt buchen/ }));
  await waitFor(() => expect(submit).toHaveBeenCalled());
  expect(submit.mock.calls[0][0]).toMatchObject({ reason: 'Personel yemeği' });
});

it('iade penceresi, bekleyen iade uyarısı ve kalem seçimiyle terminalin dilinde açılır', () => {
  show(<RefundDialog ticket={{ ...ticket, refundAttempts: [] } as unknown as Ticket} reasons={['Müşteri iade etti', 'Diğer']} onSubmit={vi.fn()} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Artikel wählen' }));
  expect(words()).toContain('Rechnung #12: Erstattung');
  expect(words()).toContain('2 erstattbar');
  expect(words()).toContain('Vom Kunden zurückgegeben');
  expect(words()).not.toMatch(turkish);
});

it('bekleyen iade uyarısı terminalin dilinde yazılır', () => {
  show(<RefundDialog ticket={ticket} reasons={[]} onSubmit={vi.fn()} onClose={vi.fn()} />);
  expect(words()).toMatch(/Eine Erstattung über .*15.* steht aus/);
  expect(words()).not.toMatch(turkish);
});

it('bekleyen ödemeler penceresi terminalin dilinde açılır', async () => {
  const api = { pendingPayments: vi.fn().mockResolvedValue({ payments: [{ id: 'p', ticketId: 't', amount: 1500, status: 'PENDING' }], refunds: [] }) } as unknown as PosApi;
  show(<PendingPayments api={api} open onClose={vi.fn()} />);
  expect(await screen.findByRole('button', { name: 'Zahlung abbrechen' })).toBeVisible();
  expect(words()).not.toMatch(turkish);
  expect(api.pendingPayments).toHaveBeenCalledTimes(1);
});

it('sadakat penceresi terminalin dilinde açılır', async () => {
  const quote = { ticketId: 'tk', member: { balance: 1500 }, program: { type: 'POINTS' }, canPay: true, remaining: 3000, suggestedAmount: 1500 };
  const loadQuote = vi.fn().mockResolvedValue(quote);
  show(<LoyaltyPay ticketId="tk" customer="Ayla" amount={2000} onPay={vi.fn()} onClose={vi.fn()} loadQuote={loadQuote} />);
  expect(await screen.findByRole('button', { name: /mit Punkten zahlen$/ })).toBeEnabled();
  expect(words()).toContain('Mit Treuepunkten zahlen');
  expect(words()).not.toMatch(turkish);
  expect(loadQuote).toHaveBeenCalledTimes(1);
});

it('hata iletisi terminalin dilinde yazılır; dil verilmezse Türkçe kalır, sunucunun ayrıntılı iletisi korunur', () => {
  const de = (tr: string, en: string, vars?: Record<string, string | number>) => format(translate('de', tr, en), vars);
  const err = (code: string, message = '', details?: unknown) => new ApiError(409, message, code, details as never);
  expect(payErrorText(err('TICKET_CLOSED'), de)).toBe('Die Rechnung ist geschlossen; der aktuelle Stand wurde geladen.');
  expect(payErrorText(err('TICKET_CLOSED'))).toBe('Adisyon kapanmış; güncel hali yüklendi.');
  expect(payErrorText(err('PAYMENT_EXCEEDS_REMAINING', 'Kalan 12,00'), de)).toBe('Kalan 12,00');
  expect(opsErrorText(err('POS_REASON_REQUIRED'), de)).toBe('Grund auswählen.');
  expect(opsErrorText(err('POS_APPROVER_PIN_INVALID', '', { attemptsLeft: 2 }), de)).toBe('Falsche Genehmigungs-PIN. Verbleibende Versuche: 2.');
  expect(opsErrorText(new TypeError('x'), de)).toMatch(/^Keine Verbindung/);
});
