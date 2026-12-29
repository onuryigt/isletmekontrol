import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fmtMoney } from '../../../lib/format';
import { POS_LANGUAGES } from '../../../lib/posFloor';
import { LanguageScope } from '../terminalLanguage';
import { additionalLocales } from '../terminalAdditional';
import { translate } from '../terminalWords';
import { PaymentDialog, type PayStep } from '../PaymentDialog';

const warning = 'Do not charge the card again. Verify the previous transaction for {amount} on the device. Save only an approved transaction for matching.';
const choices = ['Device record verified, save', 'Card charged, match later', 'Approved on device, save', 'Send to terminal', 'Collect anyway'];

it.each([...new Set([...POS_LANGUAGES, ...additionalLocales])].filter(code => code !== 'tr'))('kartın yeniden çekilmemesi uyarısı ve kayıt seçenekleri ayrı (%s)', lang => {
  const text = (key: string) => translate(lang, '', key);
  expect(text(warning).match(/\{amount\}/g)).toHaveLength(1);
  expect(choices.map(text)).not.toContain('');
  expect(new Set(choices.map(text)).size).toBe(choices.length);
});

it.each(POS_LANGUAGES)('kesintide çekilmiş kart için yalnız doğrulanmış kaydı önerir (%s)', lang => {
  const step: PayStep = {
    method: { id: 'card', kind: 'CARD', name: 'Visa' },
    mode: 'FULL', amount: 12345, remaining: 12345, tip: 0, matchLater: true, recordedOffline: true,
  };
  const save = vi.fn();
  render(<LanguageScope.Provider value={{ id: 'test-' + lang, languages: [lang] }}>
    <PaymentDialog step={step} currency="TRY" onClose={vi.fn()} onConfirm={save} />
  </LanguageScope.Provider>);
  const text = translate(lang, 'Kartı yeniden çekmeyin.', warning).replace('{amount}', fmtMoney(12345, 'TRY'));
  expect(screen.getByRole('alert').textContent).toContain(text);
  const button = translate(lang, 'Cihaz kaydını doğruladım, kaydet', choices[0]);
  expect(screen.getByRole('dialog').textContent).toContain(button);
  expect(screen.getByRole('dialog').textContent).not.toContain(translate(lang, 'Terminale gönder', choices[3]));
  expect(save).not.toHaveBeenCalled();
});
