import { Alert, Box, Stack, Typography } from '@mui/material';

import { ApiError } from '../api/client';
import { t } from '../i18n';
import { fmtMoney, fmtNumber } from '../lib/format';

export function isMixedCurrency(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409 && error.code === 'MIXED_CURRENCY';
}

type NoticeProps = { error?: unknown; currencies?: readonly string[]; compact?: boolean };

export function MixedCurrencyNotice({ error, currencies, compact }: NoticeProps) {
  const details = isMixedCurrency(error) ? error.details as { currencies?: unknown } | undefined : undefined;
  const list = currencies ?? details?.currencies;
  const codes = Array.isArray(list)
    ? [...new Set(list.filter((c): c is string => typeof c === 'string' && /^[A-Z]{3}$/.test(c)))].sort()
    : [];
  return (
    <Alert severity="info" sx={{ my: 1, overflowWrap: 'anywhere' }}>
      {t('Birden çok para birimi. Toplam hesaplanmadı.')}
      {!!codes.length && <> <bdi dir="ltr">({codes.join(', ')})</bdi></>}
      {!compact && <Typography variant="body2">{t('Tek para birimi içeren bir işletme, şube veya tarih aralığı seçin.')}</Typography>}
    </Alert>
  );
}

type Total = { currency: string; net: number; receipts: number };

export function CurrencyTotals({ totals }: { totals?: readonly Total[] }) {
  return (
    <Stack spacing={1} sx={{ minWidth: 0 }}>
      <Typography variant="subtitle2">{t('Birden çok para birimi')}</Typography>
      {totals?.map(({ currency, net, receipts }) => (
        <Box key={currency} sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 1 }}>
          <Typography variant="body2"><bdi>{currency}</bdi> · {t('{n} fiş', { n: fmtNumber(receipts) })}</Typography>
          <Typography fontWeight={700} sx={{ marginInlineStart: 'auto', fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
            <bdi>{fmtMoney(net, currency)}</bdi>
          </Typography>
        </Box>
      ))}
      <Typography variant="body2" color="text.secondary">{t('Tek toplam için şube seçin.')}</Typography>
    </Stack>
  );
}
