import { Box, Button, MenuItem, TextField } from '@mui/material';

import { ErrorAlert } from '../../../components/common';
import { t as translate } from '../../../i18n';
import type { PaymentMethodKey } from '../../../lib/finance';

type MethodQuery = {
  data?: { paymentMethods: { key: PaymentMethodKey; label: string }[] };
  isError: boolean;
  isFetching: boolean;
  isPending: boolean;
  error: unknown;
  refetch(): Promise<unknown>;
};

// Liste beklenirken kayıtlı yöntem okunabilir, ancak seçilebilir değildir.
const methodLabels: Record<PaymentMethodKey, () => string> = {
  CASH_REGISTER: () => translate('Nakit') + ' (' + translate('Kasa') + ')',
  CASH: () => translate('Nakit') + ' (' + translate('Kasa dışı') + ')',
  CARD: () => translate('Kart'),
  BANK_TRANSFER: () => translate('Havale / EFT'),
  OTHER: () => translate('Diğer'),
};

function methodLabel(key: PaymentMethodKey) {
  return Object.hasOwn(methodLabels, key) ? methodLabels[key]() : translate('Bilinmiyor');
}

// Varsayılan yöntem listede yoksa kendiliğinden başka bir hesaba geçme.
export function paymentChoice(meta: MethodQuery, method: PaymentMethodKey, change: (key: PaymentMethodKey) => void) {
  const methods = meta.data?.paymentMethods;
  const options = meta.isError || meta.isPending || !Array.isArray(methods)
    ? [] : methods.filter(m => m && Object.hasOwn(methodLabels, m.key));
  const valid = options.some(m => m.key === method);
  const retry = !meta.isPending && !options.length;
  const field = (
    <Box sx={{ width: '100%', minWidth: 0 }}>
      <TextField select size="small" label={translate('Ödeme şekli')} value={method}
        onChange={e => change(e.target.value as PaymentMethodKey)} fullWidth disabled={!options.length}
        error={!meta.isPending && !valid}
        helperText={meta.isPending ? translate('Yükleniyor…') : meta.isError ? undefined : retry ? translate('Kayıt yok') : !valid ? translate('Seçin') : undefined}>
        {!valid && <MenuItem disabled value={method}>{methodLabel(method)}</MenuItem>}
        {options.map(m => <MenuItem key={m.key} value={m.key}>{m.label?.trim() || methodLabel(m.key)}</MenuItem>)}
      </TextField>
      {retry && <>
        <ErrorAlert error={meta.error} />
        <Button disabled={meta.isFetching} onClick={() => void meta.refetch()}>{translate('Yeniden dene')}</Button>
      </>}
    </Box>
  );
  return { valid, field };
}
