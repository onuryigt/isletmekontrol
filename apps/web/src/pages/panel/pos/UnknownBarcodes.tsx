import { Alert, Autocomplete, Button, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtDate, fmtNumber } from '../../../lib/format';
import type { MenuAdmin, MenuItem as PosMenuItem } from '../../../lib/pos';
import { type UnknownBarcode, useUnknownBarcodes } from '../../../lib/posD1b';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';

const FEW = 3;

/** Kasada okutulup hiçbir üründe bulunamayan barkodlar: ürüne bağlanır ya da menüye eklenir. Liste boşsa hiçbir şey çizilmez. */
export function UnknownBarcodes({ businessId, menu, branchCount, onAdd }: { businessId: string; menu: MenuAdmin; branchCount: number; onAdd(row: UnknownBarcode): void }) {
  const { data } = useUnknownBarcodes(businessId);
  const [all, setAll] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const attach = useAccountMutation((api, v: { barcode: string; item: PosMenuItem }) => api.patch(`/pos/menu/items/${v.item.id}`, v.item.barcode ? { barcodes: [...v.item.barcodes, v.barcode] } : { barcode: v.barcode }), POS_MENU_INVALIDATE);
  const hide = useAccountMutation((api, barcode: string) => api.post('/pos/menu/unknown-barcodes/hide', { businessId, barcode }), POS_MENU_INVALIDATE);
  const items = menu.items.filter((i) => !i.archived);
  // Ürüne az önce yazılan barkod, liste yenilenene kadar yeniden sorulmaz.
  const known = new Set(items.flatMap((i) => [i.barcode, ...i.barcodes]));
  const found = data?.items.filter((x) => !known.has(x.barcode)) ?? [];
  const status = <Typography role="status" variant="body2" sx={{ mb: done ? 2 : 0 }}>{done}</Typography>;
  if (!found.length) return done ? status : null;
  const busy = attach.isPending || hide.isPending;
  const save = (barcode: string, item: PosMenuItem) => attach.mutate({ barcode, item }, { onSuccess: () => { setPicking(null); setDone(t('{barkod} barkodu {ad} ürününe bağlandı.', { barkod: barcode, ad: item.name })); } });
  return (
    <Alert severity="info" icon={false} sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}>
      <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('Kasada bulunamayan barkodlar')}</Typography>
      <Typography variant="body2">{t('Son {n} günde okutuldu ama hiçbir üründe yok. Ürüne bağlarsanız bir dahaki okutmada adisyona eklenir.', { n: data!.days })}</Typography>
      <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {(all ? found : found.slice(0, FEW)).map((x) => {
          const match = x.item && items.find((i) => i.id === x.item!.id);
          return (
            <Stack component="li" key={x.barcode} spacing={1}>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
                <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <strong dir="ltr">{x.barcode}</strong>
                  {' · '}{t('{n} kez okutuldu', { n: fmtNumber(x.scans) })}{' · '}{t('son {gun}', { gun: fmtDate(x.lastAt) })}
                  {branchCount > 1 && <>{' · '}<bdi>{x.branches.join(', ')}</bdi></>}
                  {x.stockName && <><br />{t('Stoktaki adı:')} <bdi>{x.stockName}</bdi></>}
                </Typography>
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  {match && <Button size="small" variant="contained" disabled={busy} onClick={() => save(x.barcode, match)}>{t('{ad} ürününe bağla', { ad: match.name })}</Button>}
                  <Button size="small" variant="outlined" disabled={busy} aria-expanded={picking === x.barcode} aria-label={t('{barkod} barkodunu bir ürüne bağla', { barkod: x.barcode })} onClick={() => setPicking(picking === x.barcode ? null : x.barcode)}>{match ? t('Başka ürün') : t('Ürüne bağla')}</Button>
                  {!match && <Button size="small" variant="outlined" disabled={busy} aria-label={t('{barkod} barkoduyla menüye ürün ekle', { barkod: x.barcode })} onClick={() => onAdd(x)}>{t('Menüye ekle')}</Button>}
                  <Button size="small" disabled={busy} aria-label={t('{barkod} barkodunu listede gösterme', { barkod: x.barcode })} onClick={() => hide.mutate(x.barcode)}>{t('Gösterme')}</Button>
                </Stack>
              </Stack>
              {picking === x.barcode && (
                <Autocomplete
                  options={items} getOptionLabel={(i) => i.name} getOptionKey={(i) => i.id} value={null} blurOnSelect openOnFocus disabled={busy}
                  onChange={(_, i) => { if (i) save(x.barcode, i); }} noOptionsText={t('Ürün bulunamadı.')}
                  renderInput={(p) => <TextField {...p} autoFocus size="small" label={t('Hangi ürün?')} />} sx={{ maxWidth: 420 }}
                />
              )}
            </Stack>
          );
        })}
      </Stack>
      {found.length > FEW && <Button size="small" onClick={() => setAll(!all)}>{all ? t('Daha az göster') : t('{n} barkod daha', { n: found.length - FEW })}</Button>}
      <ErrorAlert error={attach.error ?? hide.error} />
      {status}
    </Alert>
  );
}
