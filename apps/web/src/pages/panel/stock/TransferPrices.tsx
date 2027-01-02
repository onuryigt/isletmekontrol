/**
 * Transferde şube fiyatı: satıra gelen öneri (kural, şube fiyatı, maliyet) ve
 * depo çiftinin fiyat kuralları. Sözleşme:
 * docs/sozlesme/sevkiyat-asamalari-ve-sube-fiyati.md, 3. ve 4. bölüm.
 */
import { Alert, Autocomplete, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { t } from '../../../i18n';
import { fmtDateTime } from '../../../lib/format';
import { readMoney } from '../../../lib/numberInput';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { fmtUnitCost } from '../../../lib/stock';
import { discountBpOf, type PriceSource, STOCK2_INVALIDATE, type TransferDetail, type TransferPriceRule, type TransferPrices, useTransferPriceRules, useTransferTargets } from '../../../lib/stock2';
import { numCell, type StockScope, WarehouseSelect } from './common';

const SOURCE_LABEL: Record<PriceSource, () => string> = {
  RULE: () => t('Fiyat kuralı'),
  CARD: () => t('Şube fiyatı'),
  COST: () => t('Maliyet'),
  MANUAL: () => t('Elle yazıldı'),
};

/** Kuruşun en çok altı ondalığı saklanır. */
export const roundPrice = (kurus: number) => Math.round(kurus * 1e6) / 1e6;
/** Birim fiyat kutusu: TL, küsuratlı kuruş yazılabilir ("0,0145" → 1,45 kuruş). */
export function readUnitPrice(text: string): number | null {
  const tl = readMoney(text, 8);
  return tl === null || tl < 0 ? null : roundPrice(tl * 100);
}
export const unitPriceInput = (kurus: number) => (Number.isInteger(kurus) ? (kurus / 100).toFixed(2) : String(Number((kurus / 100).toFixed(8)))).replace('.', ',');
export const percentText = (bp: number) => String(bp / 100).replace('.', ',');

export type Suggestion = TransferPrices['items'][number];
const keyOf = (productId: string, unitId: string) => `${productId}|${unitId}`;

/**
 * Satırların önerilen fiyatı. Aynı depo çiftinde yeni satır eklenince eldeki
 * öneriler ekranda kalır; hedef ya da gün değişince eskisi gösterilmez.
 */
export function useSuggestedPrices(route: { sourceWarehouseId: string; targetWarehouseId: string; transferDate: string }, lines: { productId: string; unitId: string }[], enabled: boolean) {
  const { api, accountId } = useSession();
  const pairs = [...new Map(lines.filter((l) => l.productId && l.unitId).map((l) => [keyOf(l.productId, l.unitId), { productId: l.productId, unitId: l.unitId }])).values()];
  const routeKey = `${route.sourceWarehouseId}|${route.targetWarehouseId}|${route.transferDate}`;
  const query = useQuery({
    queryKey: ['stock-transfer-prices', accountId, routeKey, pairs],
    queryFn: () => api.post<TransferPrices>('/stock/transfers/prices', { ...route, lines: pairs }),
    enabled: enabled && !!accountId && !!route.sourceWarehouseId && !!route.targetWarehouseId && !!route.transferDate && pairs.length > 0,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === routeKey ? prev : undefined),
  });
  const byKey = new Map((query.data?.items ?? []).map((i) => [keyOf(i.productId, i.unitId), i]));
  return {
    of: (l: { productId: string; unitId: string }): Suggestion | undefined => byKey.get(keyOf(l.productId, l.unitId)),
    hidden: !!query.data?.priceHidden,
    markupBp: query.data?.markupBp ?? null,
    error: query.error,
  };
}

/** Satırın altındaki açıklama: fiyat nereden geldi, elle yazıldıysa öneri neydi. */
export function suggestionNote(s: Suggestion | undefined, touched: boolean, markupBp: number | null): string | undefined {
  if (!s || s.unitPrice === null || !s.source) return undefined;
  const price = fmtUnitCost(s.exactUnitPrice ?? s.unitPrice);
  if (touched) return t('Öneri {fiyat}', { fiyat: price });
  const from = s.source === 'RULE' && s.unitCost != null && markupBp !== null ? t('Maliyet {maliyet} + %{oran}', { maliyet: fmtUnitCost(s.unitCost), oran: percentText(markupBp) }) : SOURCE_LABEL[s.source]();
  return s.exactUnitPrice !== null ? `${from} · ${price}` : from;
}

/** Ayrıntıda satır fiyatının kaynağı; yalnız gönderen şubeyi görene gelir. */
export function PriceOrigin({ line: l }: { line: TransferDetail['lines'][number] }) {
  if (!l.priceSource) return null;
  const suggested = l.suggestedUnitPrice != null ? t(' (öneri {fiyat})', { fiyat: `${fmtUnitCost(l.suggestedUnitPrice)}${l.suggestedDiscountBp ? ` −%${percentText(l.suggestedDiscountBp)}` : ''}` }) : '';
  return (
    <Typography variant="caption" color="text.secondary" display="block">
      {t('Fiyat: {kaynak}', { kaynak: SOURCE_LABEL[l.priceSource]() })}
      {suggested}
    </Typography>
  );
}

// ---------------------------------------------------------------------------
// Fiyat kuralları
// ---------------------------------------------------------------------------

const targetText = (r: TransferPriceRule) => `${r.crossBusiness ? `${r.targetBusinessName} · ` : ''}${r.targetBranchName} · ${r.targetWarehouseName}`;
const markupText = (r: TransferPriceRule) => (r.markupBp === null ? '–' : r.markupBp === 0 ? t('Maliyetine') : t('Maliyet + %{oran}', { oran: percentText(r.markupBp) }));

export function PriceRulesDialog({ scope, onClose }: { scope: StockScope; onClose(): void }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const rules = useTransferPriceRules();
  const [sourceId, setSourceId] = useState('');
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [markup, setMarkup] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TransferPriceRule | null>(null);
  const targets = useTransferTargets(sourceId);
  const options = targets.data?.items ?? [];
  const items = rules.data?.items ?? [];
  const replaced = items.filter((r) => r.sourceWarehouseId === sourceId && targetIds.includes(r.targetWarehouseId));
  const save = useAccountMutation((api, body: object) => api.put('/stock/transfer-price-rules', body), STOCK2_INVALIDATE);
  const remove = useAccountMutation((api, id: string) => api.delete(`/stock/transfer-price-rules/${id}`), STOCK2_INVALIDATE);
  // Kuralı yalnız gönderen deponun şubesinde stok yöneten yazar.
  const sources = scope.warehouses.filter((w) => w.canManage);

  const submit = () => {
    const markupBp = markup.trim() ? discountBpOf(markup, 1000) : null;
    if (!sourceId) return setError(t('Kaynak depoyu seçin.'));
    if (!targetIds.length) return setError(t('En az bir hedef depo seçin.'));
    if (markupBp === null) return setError(t('Maliyete eklenecek oranı 0 ile 1000 arasında yüzde olarak girin.'));
    setError(null);
    save.mutate(
      { sourceWarehouseId: sourceId, targetWarehouseIds: targetIds, markupBp, ...(note.trim() ? { note: note.trim() } : {}) },
      {
        onSuccess: () => {
          setTargetIds([]);
          setMarkup('');
          setNote('');
        },
      },
    );
  };
  const edit = (r: TransferPriceRule) => {
    save.reset();
    setError(null);
    setSourceId(r.sourceWarehouseId);
    setTargetIds([r.targetWarehouseId]);
    setMarkup(r.markupBp === null ? '' : percentText(r.markupBp));
    setNote(r.note ?? '');
  };
  const actions = (r: TransferPriceRule) =>
    r.canEdit && (
      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
        <Button size="small" onClick={() => edit(r)} disabled={r.targetArchived} aria-label={t('{depo} kuralını düzenle', { depo: targetText(r) })}>
          {t('Düzenle')}
        </Button>
        <Button size="small" color="error" onClick={() => setRemoving(r)} aria-label={t('{depo} kuralını sil', { depo: targetText(r) })}>
          {t('Sil')}
        </Button>
      </Stack>
    );

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth fullScreen={narrow}>
      <DialogTitle>{t('Transfer fiyat kuralları')}</DialogTitle>
      <DialogContent inert={save.isPending}>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t('Seçtiğiniz depodan hedef depoya giden malın fiyatı, maliyetine bu oran eklenerek önerilir. Kural değişince eski, hazırlanan ve yoldaki sevkiyatlar değişmez.')}
          </Typography>
          {sources.length > 0 && (
            <Stack spacing={1.5} role="group" aria-label={t('Kural yaz')}>
              <Grid container spacing={1.5}>
                <Grid size={{ xs: 12, sm: 5 }}>
                  <WarehouseSelect
                    label={t('Kaynak depo')}
                    warehouses={sources}
                    value={sourceId}
                    onChange={(id) => {
                      setSourceId(id);
                      setTargetIds([]);
                    }}
                    required
                    fullWidth
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 7 }}>
                  <Autocomplete
                    multiple
                    size="small"
                    disableCloseOnSelect
                    options={options}
                    value={options.filter((o) => targetIds.includes(o.id))}
                    onChange={(_, v) => setTargetIds(v.map((x) => x.id))}
                    disabled={!sourceId}
                    getOptionLabel={(o) => (o.sameBranch ? o.name : `${o.crossBusiness ? `${o.businessName} · ` : ''}${o.branchName} · ${o.name}`)}
                    getOptionKey={(o) => o.id}
                    renderOption={({ key, ...props }, o, { selected }) => (
                      <li key={key} {...props}>
                        <Checkbox checked={selected} sx={{ mr: 1 }} />
                        {o.sameBranch ? o.name : `${o.crossBusiness ? `${o.businessName} · ` : ''}${o.branchName} · ${o.name}`}
                        {o.hasPriceRule ? t(' (kuralı var)') : ''}
                      </li>
                    )}
                    renderInput={(p) => <TextField {...p} label={t('Hedef depolar')} />}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 5 }}>
                  <TextField size="small" label={t('Maliyete eklenecek oran (%)')} value={markup} onChange={(e) => setMarkup(e.target.value)} required fullWidth helperText={t('0 yazarsanız mal maliyetine gider.')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                </Grid>
                <Grid size={{ xs: 12, sm: 7 }}>
                  <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 200 } }} />
                </Grid>
              </Grid>
              {replaced.length > 0 && <Alert severity="info">{t('{n} hedefin kuralı var; kaydedince yeni oranla değişir.', { n: replaced.length })}</Alert>}
              {error && <Alert severity="error">{error}</Alert>}
              <ErrorAlert error={save.error ?? targets.error} />
              <Button variant="contained" onClick={submit} disabled={save.isPending} sx={{ alignSelf: 'flex-end' }}>
                {t('Kuralı kaydet')}
              </Button>
              <Divider />
            </Stack>
          )}
          {rules.isPending && <Loading />}
          <ErrorAlert error={rules.error} />
          {rules.data && items.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              {t('Kural yok. Transferde ürün kartındaki şube fiyatı, o da yoksa maliyet önerilir.')}
            </Typography>
          )}
          {items.length > 0 && (
            <ResponsiveTable
              label={t('Fiyat kuralları')}
              rows={items}
              rowKey={(r) => r.id}
              card={(r) => ({
                label: targetText(r),
                title: targetText(r),
                subtitle: `${r.sourceBranchName} · ${r.sourceWarehouseName}`,
                amount: markupText(r),
                amountLabel: t('Fiyat'),
                fields: [r.note ? { label: t('Not'), value: r.note } : null, { label: t('Değiştiren'), value: `${r.updatedByName} · ${fmtDateTime(r.updatedAt)}` }].filter((f) => f !== null),
                actions: actions(r),
              })}
            >
              <TableContainer>
                <Table size="small" aria-label={t('Fiyat kuralları')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('Kaynak')}</TableCell>
                      <TableCell>{t('Hedef|varış')}</TableCell>
                      <TableCell align="right">{t('Fiyat')}</TableCell>
                      <TableCell>{t('Değiştiren')}</TableCell>
                      <TableCell />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {items.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>
                          {r.sourceBranchName} · {r.sourceWarehouseName}
                        </TableCell>
                        <TableCell>
                          {targetText(r)}
                          {r.targetArchived ? t(' (arşivde)') : ''}
                          {r.note && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {r.note}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {markupText(r)}
                        </TableCell>
                        <TableCell>
                          {r.updatedByName}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {fmtDateTime(r.updatedAt)}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">{actions(r)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending || remove.isPending}>{t('Kapat')}</Button>
      </DialogActions>
      {removing && (
        <Dialog open onClose={remove.isPending ? undefined : () => setRemoving(null)} maxWidth="xs" fullWidth>
          <DialogTitle>{t('Fiyat kuralını sil')}</DialogTitle>
          <DialogContent>
            <Typography variant="body2">{t('{depo} için artık ürün kartındaki şube fiyatı, o da yoksa maliyet önerilir.', { depo: targetText(removing) })}</Typography>
            <ErrorAlert error={remove.error} />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRemoving(null)} disabled={remove.isPending}>{t('Vazgeç')}</Button>
            <Button color="error" variant="contained" disabled={remove.isPending} onClick={() => remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}>
              {t('Sil')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  );
}
