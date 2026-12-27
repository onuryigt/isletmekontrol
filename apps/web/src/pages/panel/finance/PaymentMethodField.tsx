import { Box, Button, MenuItem, TextField } from '@mui/material';

import { t } from '../../../i18n';
import type { FinanceMeta, PaymentMethodKey } from '../../../lib/finance';

type MethodSource = {
  data?: Pick<FinanceMeta, 'paymentMethods'>;
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
};

// Sunucunun sabit yöntemleri. Liste yokken yalnızca formdaki mevcut seçimi
// gösteririz. Sunucudan boş liste gelmesi, listenin gelmemesinden farklıdır.
const labels: Record<PaymentMethodKey, string> = {
  CASH_REGISTER: 'Kasadan nakit',
  CASH: 'Nakit (kasa dışı)',
  CARD: 'Kart',
  BANK_TRANSFER: 'Havale / EFT',
  OTHER: 'Diğer',
};

export function paymentSelection(source: MethodSource, value: PaymentMethodKey, ledger = false) {
  const known = (key: PaymentMethodKey) => Object.hasOwn(labels, key) && !(ledger && key === 'CASH_REGISTER');
  const list = source.data?.paymentMethods;
  const options = Array.isArray(list) ? list.filter(m => m && known(m.key)) : [];
  const present = options.some(m => m.key === value);
  const unavailable = !known(value) || (!present && !!source.data);
  return {
    value, options, present, unavailable, source,
    blocked: unavailable || source.isPending || (source.isError && source.isFetching),
  };
}

export function PaymentMethodField({ selection, onChange }: {
  selection: ReturnType<typeof paymentSelection>;
  onChange: (value: PaymentMethodKey) => void;
}) {
  const { value, options, present, unavailable, source } = selection;
  const retry = source.isError || (!source.isPending && !options.length);
  const hint = unavailable && !options.length ? t('Ödeme yöntemi bulunamadı. Listeyi yenilemek için Tekrar dene’ye basın.')
    : unavailable ? t('Ödeme şekli kullanılamıyor. Başka bir yöntem seçin.')
    : source.isPending ? t('Yükleniyor…')
    : retry ? t('Liste yüklenemedi. Seçili ödeme şeklini kontrol edin.') : undefined;
  return (
    <Box sx={{ width: '100%', minWidth: 0 }}>
      <TextField select size="small" fullWidth label={t('Ödeme şekli')} value={value}
        disabled={!options.length} error={unavailable} helperText={hint}
        onChange={e => onChange(e.target.value as PaymentMethodKey)}>
        {!present && <MenuItem disabled value={value}>{Object.hasOwn(labels, value) ? t(labels[value]) : t('Bilinmiyor')}</MenuItem>}
        {options.map(m => <MenuItem key={m.key} value={m.key}>{t(m.label?.trim() || labels[m.key])}</MenuItem>)}
      </TextField>
      {retry && <Button size="small" disabled={source.isFetching} onClick={() => void source.refetch()}>{t('Tekrar dene')}</Button>}
    </Box>
  );
}
