import { Alert, Snackbar } from '@mui/material';
import { useEffect, useState } from 'react';

import { t as translate } from '../i18n';

// Tarayıcı tek satırlı kutuda satır sonunu boşluğa çevirebilir.
// onChange aşamasında iki hücre ile "1 200" gibi tek bir tutar ayırt edilemez.
export function NumberPasteGuard() {
  const [warning, setWarning] = useState(0);

  useEffect(() => {
    function checkPaste(event: ClipboardEvent) {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.disabled || input.readOnly) return;
      // Kasa tuş takımı açıkken inputMode 'none' olur. Not ve PIN de bu modu kullanır.
      const decimal = input.inputMode === 'decimal' || input.closest('[data-pos-decimal]') !== null;
      if (input.type !== 'number' && !(input.type === 'text' && decimal)) return;
      const text = event.clipboardData?.getData('text/plain').trim();
      if (!text || !/[\t\r\n\u2028\u2029]/.test(text)) return;
      event.preventDefault();
      setWarning((previous) => previous + 1);
    }

    document.addEventListener('paste', checkPaste, true);
    return () => document.removeEventListener('paste', checkPaste, true);
  }, []);

  if (!warning) return null;
  return (
    <Snackbar
      key={warning}
      open
      anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      autoHideDuration={4500}
      onClose={() => setWarning(0)}
    >
      <Alert severity="warning">{translate('Geçerli bir sayı girin.')}</Alert>
    </Snackbar>
  );
}
