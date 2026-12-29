import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { POS_LANGUAGES, type PosLanguage } from '../../../lib/posFloor';
import { PaymentDialog, type PayStep } from '../PaymentDialog';
import { LanguageScope } from '../terminalLanguage';
import { translate } from '../terminalWords';

function payment(lang: PosLanguage, method: PayStep['method'], fields: Partial<PayStep> = {}) {
  const save = vi.fn();
  const step: PayStep = { method, mode: 'FULL', amount: 12000, remaining: 12000, tip: 0, ...fields };
  render(<LanguageScope.Provider value={{ id: 'confirm-' + lang, languages: [lang] }}>
    <PaymentDialog step={step} currency="TRY" onClose={vi.fn()} onConfirm={save} />
  </LanguageScope.Provider>);
  return save;
}

it.each(['ONLINE', 'OTHER'] as const)('%s işlemi kasiyeri kart cihazında tekrar tahsilata yönlendirmez', kind => {
  const save = payment('tr', { id: 'online', kind, name: 'Platform' });
  const message = screen.getByRole('alert');
  expect(message).not.toHaveTextContent(/Kart cihazından çekin|Çekilecek/);
  expect(message).toHaveTextContent('₺120,00');
  if (kind === 'ONLINE') {
    expect(message).toHaveTextContent('ödemeyi doğrulayın. Tekrar tahsil etmeyin.');
  } else {
    expect(message).toHaveTextContent('Kasa bu tutarı kendisi almaz. ₺120,00 alındıysa kaydedin.');
    expect(message).not.toHaveTextContent('Tekrar tahsil etmeyin');
  }
  expect(save).not.toHaveBeenCalled();
});

it.each(POS_LANGUAGES)('%s dilinde kısmi tutar, açık bakiye ve nakit onayı', lang => {
  const save = payment(lang, { id: 'cash', kind: 'CASH', name: 'Till' });
  const text = (key: string, tr: string) => translate(lang, tr, key);
  const dialog = screen.getByRole('dialog');
  if (lang !== 'tr') expect(dialog.textContent).not.toMatch(/ile ödeme|Nakit|Ödenecek|Para üstü|Ödemeyi al|Vazgeç|Boş bırakılırsa/);
  const input = screen.getByRole('textbox');
  expect(input).toHaveAccessibleName(text('Cash received', 'Alınan nakit'));
  fireEvent.change(input, { target: { value: '40' } });
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('₺40,00');
  expect(status).toHaveTextContent('₺80,00');
  if (lang !== 'tr') expect(dialog.textContent).not.toMatch(/kalan|ödenir|Kısmi ödeme/);
  const submit = screen.getByRole('button', { name: /40,00/ });
  fireEvent.click(submit);
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ amount: 4000, mode: 'AMOUNT', tendered: 4000 }));
});

it.each(POS_LANGUAGES.filter(lang => lang !== 'tr'))('%s dilinde bağımsız cihaz ile kesinti kaydı karışmaz', lang => {
  const save = payment(lang, { id: 'card', kind: 'CARD', name: 'Visa' }, { offline: true, matchLater: true, mode: 'AMOUNT' });
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).not.toMatch(/Çevrimdışı|Kredi|Kısmi ödeme|Bağımsız|Çekilecek|Vazgeç/);
  expect(screen.getByRole('status').textContent?.length).toBeGreaterThan(36);
  expect(screen.getByRole('alert')).toHaveTextContent('₺120,00');
  expect(save).not.toHaveBeenCalled();
});

it.each(POS_LANGUAGES)('%s kesinti sürse bile önceden çekilmiş kartta yeni çekim istemez', lang => {
  const save = payment(lang, { id: 'card', kind: 'CARD', name: 'Visa' }, {
    offline: true, recordedOffline: true, matchLater: true,
  });
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('₺120,00');
  expect(screen.getByRole('button', {
    name: name => name.includes(translate(lang, 'Cihaz kaydını doğruladım, kaydet', 'Device record verified, save')),
  })).toBeEnabled();
  expect(save).not.toHaveBeenCalled();
});
