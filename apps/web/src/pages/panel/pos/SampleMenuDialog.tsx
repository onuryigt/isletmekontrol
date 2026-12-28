/**
 * Boş kataloğa sektörün örnek menüsünden başlama (docs/sozlesme/ornek-menu.md).
 * Ürünler satışa kapalı taslak olarak eklenir; istenirse yalnız fiyatı
 * yazılanlar aynı onayla satışa açılır. Var olan ürüne dokunulmaz.
 */
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { useBulkEdit } from '../../../lib/posCatalogBulk';
import { kurusOf } from '../../../lib/posOps';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { useSafePost } from '../../../lib/safePost';

interface Samples {
  suggested: string | null;
  sectors: { key: string; name: string; items: number; categories: string[] }[];
}
interface SampleRow {
  key: string;
  name: string;
  category: string;
  newCategory: boolean;
  status: 'create' | 'exists' | 'error';
  message: string | null;
  price: number | null;
  itemId: string | null;
}
interface SampleResult {
  sector: string;
  summary: { create: number; exists: number; errors: number; newCategories: number };
  created: number;
  categoriesCreated: number;
  rows: SampleRow[];
}

/** Sunucu bu bölümü bilmiyorsa (404) `data` boş kalır ve düğme çıkmaz. */
export const useMenuSamples = (businessId: string, enabled = true) =>
  useAccountQuery<Samples>('pos-menu-samples', `/pos/menu/samples?businessId=${encodeURIComponent(businessId)}`, enabled && !!businessId, [businessId]);

export function SampleMenuDialog({ businessId, onClose }: { businessId: string; onClose(): void }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const samples = useMenuSamples(businessId);
  const [sector, setSector] = useState('');
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [sell, setSell] = useState(true);
  const [done, setDone] = useState<SampleResult | null>(null);
  const [opened, setOpened] = useState(0);
  const safe = useSafePost();
  const send = useAccountMutation(
    (api, v: { sector: string; items: { key: string; price?: number }[] }) => safe.post<SampleResult>(api, '/pos/menu/samples/import', { businessId, dryRun: false, ...v }),
    POS_MENU_INVALIDATE,
  );
  const preview = useAccountMutation((api, key: string) => api.post<SampleResult>('/pos/menu/samples/import', { businessId, sector: key, dryRun: true }), []);
  const activate = useBulkEdit();
  const busy = send.isPending || activate.isPending;
  // Yanıtı kaybolan ekleme yazılmış olabilir: seçim değişmeden aynı istek yinelenir.
  const uncertain = send.isError && safe.uncertain();
  const locked = busy || uncertain;

  const pick = (key: string) => {
    setSector(key);
    setSkipped(new Set());
    setPrices({});
    send.reset();
    preview.mutate(key);
  };
  // İşletmenin sektörü biliniyorsa örneği hemen gösterilir.
  const suggested = samples.data?.suggested;
  const started = useRef(false);
  useEffect(() => {
    if (!suggested || started.current) return;
    started.current = true;
    pick(suggested);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggested]);

  // Sektör değişirken geç gelen eski yanıt gösterilmez.
  const rows = preview.data?.sector === sector ? preview.data.rows : null;
  const fresh = rows?.filter((r) => r.status === 'create') ?? [];
  const chosen = fresh.filter((r) => !skipped.has(r.key));
  const priceOf = (key: string) => (prices[key]?.trim() ? kurusOf(prices[key]) : 0);
  const badPrice = (key: string) => {
    const k = priceOf(key);
    return k === null || k > 100_000_000;
  };
  const invalid = chosen.some((r) => badPrice(r.key));
  const priced = chosen.filter((r) => (priceOf(r.key) ?? 0) > 0).length;
  const categories = [...new Set(rows?.map((r) => r.category))];

  const openForSale = (ids: string[]) => activate.mutate({ businessId, ids, expected: ids.length, set: { active: true } }, { onSuccess: () => setOpened(ids.length) });
  const salable = (r: SampleResult) => r.rows.filter((x) => x.itemId && (x.price ?? 0) > 0).map((x) => x.itemId!);
  const add = () =>
    send.mutate(
      { sector, items: chosen.map((r) => ({ key: r.key, ...(priceOf(r.key) ? { price: priceOf(r.key)! } : {}) })) },
      {
        onSuccess: (r) => {
          setDone(r);
          const ids = salable(r);
          if (sell && ids.length) openForSale(ids);
        },
      },
    );
  const waiting = done ? done.created - opened : 0;

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={narrow} fullWidth maxWidth="sm" aria-labelledby="sample-menu-title">
      <DialogTitle id="sample-menu-title">{t('Örnek menüyle başla')}</DialogTitle>
      <DialogContent dividers>
        {samples.isPending ? (
          <Loading />
        ) : samples.isError ? (
          <ErrorAlert error={samples.error} onRetry={() => void samples.refetch()} />
        ) : done ? (
          <Stack spacing={2} aria-live="polite">
            <Alert severity="success">{t('{n} ürün eklendi.', { n: done.created })}{opened > 0 && ` ${t('{n} ürün satışa açıldı.', { n: opened })}`}</Alert>
            {activate.isPending && <Typography role="status">{t('Fiyatı yazılan ürünler satışa açılıyor…')}</Typography>}
            {activate.isError && (
              <>
                <ErrorAlert error={activate.error} />
                <Alert severity="warning" action={<Button color="inherit" onClick={() => openForSale(salable(done))}>{t('Yeniden dene')}</Button>}>
                  {t('Ürünler eklendi ama satışa açılamadı.')}
                </Alert>
              </>
            )}
            {!activate.isPending && !activate.isError && waiting > 0 && (
              <Typography variant="body2">{t('{n} ürün satışa kapalı bekliyor. Fiyatını yazıp ürün kartından satışa açın.', { n: waiting })}</Typography>
            )}
          </Stack>
        ) : (
          <Stack spacing={2}>
            <TextField
              select
              label={t('İşletme türü')}
              value={sector}
              disabled={locked}
              onChange={(e) => e.target.value && pick(e.target.value)}
              slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
              helperText={t('Ürün adları hazır gelir; istemediğinizi çıkarın, fiyatları siz yazın.')}
            >
              <option value="">{t('Seçin')}</option>
              {samples.data.sectors.map((s) => (
                <option key={s.key} value={s.key}>{t('{ad} · {n} ürün', { ad: s.name, n: s.items })}</option>
              ))}
            </TextField>
            {preview.isPending && <Loading />}
            <ErrorAlert error={preview.error} onRetry={() => preview.mutate(sector)} />
            {rows && !fresh.length && <Alert severity="info">{t('Bu örnekten eklenecek ürün kalmadı.')}</Alert>}
            {categories.map((c) => (
              <Box key={c} role="group" aria-label={c}>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{c}</Typography>
                {rows!.filter((r) => r.category === c).map((r) => r.status === 'create' ? (
                  <Stack key={r.key} direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ minHeight: 48 }}>
                    <FormControlLabel
                      sx={{ minWidth: 0, mr: 0 }}
                      control={<Checkbox checked={!skipped.has(r.key)} disabled={locked} onChange={(e) => setSkipped((s) => { const next = new Set(s); if (e.target.checked) next.delete(r.key); else next.add(r.key); return next; })} />}
                      label={r.name}
                    />
                    <TextField
                      size="small"
                      sx={{ width: 120, flexShrink: 0 }}
                      placeholder={t('Fiyat')}
                      value={prices[r.key] ?? ''}
                      disabled={locked || skipped.has(r.key)}
                      error={!skipped.has(r.key) && badPrice(r.key)}
                      onChange={(e) => setPrices((p) => ({ ...p, [r.key]: e.target.value }))}
                      slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12, 'aria-label': t('{ad} fiyatı (TL)', { ad: r.name }) } }}
                    />
                  </Stack>
                ) : (
                  <Typography key={r.key} variant="body2" color="text.secondary" sx={{ py: 1 }}>{r.message ?? r.name}</Typography>
                ))}
              </Box>
            ))}
            {fresh.length > 0 && (
              <FormControlLabel
                control={<Checkbox checked={sell} disabled={locked} onChange={(e) => setSell(e.target.checked)} />}
                label={t('Fiyatını yazdığım ürünleri hemen satışa aç ({n})', { n: priced })}
              />
            )}
            {invalid && <Alert severity="error">{t('Fiyatı TL olarak yazın (ör. 85 ya da 85,50).')}</Alert>}
            <ErrorAlert error={send.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {done ? (
          <Button variant="contained" disabled={busy} onClick={onClose}>{t('Kapat')}</Button>
        ) : (
          <>
            <Button disabled={busy} onClick={onClose}>{t('Vazgeç')}</Button>
            <Button variant="contained" disabled={busy || invalid || !chosen.length} onClick={add}>{uncertain ? t('Yeniden dene') : t('{n} ürünü ekle', { n: chosen.length })}</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
