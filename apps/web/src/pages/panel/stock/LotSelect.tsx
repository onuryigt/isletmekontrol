/** Parti takipli üründe çıkışın düşeceği partiyi seçtirir (boş: en yakın son kullanma tarihli partiden). */
import { MenuItem, TextField } from '@mui/material';

import { fmtQty } from '../../../lib/stock';
import { expiryText, fmtDay, useLots } from '../../../lib/stock-lots';
import { t } from '../../../i18n';

export function LotSelect({ warehouseId, productId, value, onChange, label, ariaLabel }: { warehouseId: string; productId: string; value: string; onChange(id: string): void; label?: string; ariaLabel?: string }) {
  const lots = useLots({ warehouseId, productId, state: 'ACTIVE' }, !!warehouseId && !!productId);
  const items = lots.data?.items ?? [];
  return (
    <TextField
      select
      size="small"
      label={label ?? t('Parti|stok')}
      value={items.some((l) => l.id === value) ? value : ''}
      onChange={(e) => onChange(e.target.value)}
      disabled={lots.isPending}
      helperText={lots.isError ? t('Partiler yüklenemedi.') : undefined}
      slotProps={{ htmlInput: { 'aria-label': ariaLabel ?? label } }}
    >
      <MenuItem value="">{t('Otomatik (ilk biten ilk çıkar)')}</MenuItem>
      {items.map((l) => (
        <MenuItem key={l.id} value={l.id}>
          {t('{parti} · SKT {tarih}', { parti: l.lotNo, tarih: fmtDay(l.expiryDate) })} · {fmtQty(l.remaining)} {l.product.unit}
          {l.recalled ? t(' · geri çağrıldı') : l.expiryState === 'EXPIRED' || l.expiryState === 'SOON' ? ` · ${t(expiryText(l).label)}` : ''}
        </MenuItem>
      ))}
    </TextField>
  );
}
