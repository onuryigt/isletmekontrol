/**
 * Ürün kartında maliyet sekmesi (50. aşama): son alış fiyatı, ağırlıklı ve
 * 90 günlük ortalama, reçetelerde kullanım ve maliyet geçmişi. Stok yönetimi yetkisi
 * olan kişi elle maliyet girebilir; giriş ayrı bir kayıt olarak geçmişe
 * düşer ve reçete maliyetleri yeniden hesaplanır.
 */
import { Alert, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatTile } from '../../../components/ui';
import { fmtChange, fmtDate, fmtDateTime, fmtMoney, fmtPct } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, fmtUnitCost, type Product, useProductLookup } from '../../../lib/stock';
import { STOCK2_INVALIDATE, STOCK2_PATHS, type ProductCosts, useProductCosts, useProductInsights } from '../../../lib/stock2';
import { DayField, kurusOf, ReasonDialog, MoneyField, numCell, todayKey, unitsOfFamily } from './common';
import { t, withSign } from '../../../i18n';

function ManualCostDialog({ product, onClose }: { product: Product; onClose(): void }) {
  const lookup = useProductLookup(product.businessId);
  const units = unitsOfFamily(lookup.data?.units ?? [], product.unit.family, product.unit.id);
  const [unitId, setUnitId] = useState(product.unit.id);
  const [cost, setCost] = useState('');
  const [date, setDate] = useState(todayKey());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post(`/stock/products/${product.id}/costs`, body), STOCK2_INVALIDATE);
  const submit = () => {
    const unitCost = kurusOf(cost);
    if (!unitCost || unitCost <= 0) return setError(t('Maliyeti sıfırdan büyük bir tutar olarak girin.'));
    setError(null);
    save.mutate({ unitId, unitCost, effectiveDate: date, note: note.trim() || undefined }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Elle maliyet gir')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {t('Girdiğiniz maliyet ürünün son alış fiyatı olur; stok miktarı değişmez. Ürünü kullanan reçetelerin maliyeti yeniden hesaplanır.')}
          </Typography>
          <Stack direction="row" spacing={1}>
            <MoneyField label={t('Birim maliyet')} value={cost} onChange={setCost} required fullWidth />
            <TextField select size="small" label={t('Birim')} value={units.some((u) => u.id === unitId) ? unitId : ''} onChange={(e) => setUnitId(e.target.value)} sx={{ minWidth: 100 }}>
              {units.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <DayField label={t('Geçerlilik günü')} value={date} onChange={setDate} max={todayKey()} required fullWidth />
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Maliyeti kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Geçmişte işaretlenen iki kaydın farkı: eski günden yeni güne. */
function CostDifference({ picked, unit }: { picked: ProductCosts['items']; unit: string }) {
  if (picked.length < 2) {
    return (
      <Typography variant="body2" color="text.secondary">
        {picked.length ? t('Farkı görmek için bir kayıt daha işaretleyin.') : t('Farkı görmek için iki kayıt işaretleyin.')}
      </Typography>
    );
  }
  const [from, to] = [...picked].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.createdAt.localeCompare(b.createdAt));
  const diff = to.unitCost - from.unitCost;
  const pct = from.unitCost > 0 && diff ? ` (${fmtChange((diff / from.unitCost) * 100)})` : '';
  return (
    <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
      {fmtDate(from.effectiveDate)}: {fmtUnitCost(from.unitCost)} → {fmtDate(to.effectiveDate)}: {fmtUnitCost(to.unitCost)}
      <br />
      <strong>
        {t('Fark: {fark} / {birim}', { fark: withSign(diff > 0 ? '+' : '', fmtUnitCost(diff)), birim: unit })}
        {pct}
      </strong>
    </Typography>
  );
}

export function ProductCostTab({ product }: { product: Product }) {
  const costs = useProductCosts(product.id);
  const insights = useProductInsights(product.id);
  const [adding, setAdding] = useState(false);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reverted, setReverted] = useState<{ reverted: boolean; lastCost: number | null } | null>(null);
  const cancel = useAccountMutation((api, v: { id: string; reason: string }) => api.post<{ reverted: boolean; lastCost: number | null }>(`/stock/cost-records/${v.id}/cancel`, { reason: v.reason }), STOCK2_INVALIDATE);
  const c = costs.data;
  const i = insights.data;
  const average = i?.movingAverageCost ?? null;
  if (costs.isPending || insights.isPending) return <Loading />;
  return (
    <>
      <ErrorAlert error={costs.error ?? insights.error} />
      {i && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Son alış fiyatı')} value={i.lastCost === null ? '–' : `${fmtUnitCost(i.lastCost)} / ${i.unit}`} note={[i.lastCostAt && fmtDate(i.lastCostAt), i.costMethod === 'LAST' && i.lastCost !== null && t('Kâr hesabında kullanılıyor')].filter(Boolean).join(' · ') || undefined} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={t('Ağırlıklı ortalama')}
              value={average === null ? '–' : `${fmtUnitCost(average)} / ${i.unit}`}
              note={average === null ? t('Fiyatlı alış yok') : i.costMethod === 'AVERAGE' ? t('Kâr hesabında kullanılıyor') : undefined}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('90 günlük ortalama')} value={i.averageCost90 === null ? '–' : `${fmtUnitCost(i.averageCost90)} / ${i.unit}`} note={t('{miktar} {unit} alış', { miktar: fmtQty(i.purchaseQuantity90), unit: i.unit })} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Reçete maliyeti')} value={i.recipeCost === null ? '–' : fmtMoney(i.recipeCost)} note={i.semiRecipeId ? t('Yarı mamul reçetesinden') : t('Reçetesi yok')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Kullanıldığı reçete')} value={i.usedIn.length} />
          </Grid>
        </Grid>
      )}
      {i && i.usedIn.length > 0 && (
        <SectionCard title={t('Reçetelerde kullanım')} subtitle={t('Son 90 günde satışlardan düşen miktar')}>
          <TableContainer>
            <Table size="small" aria-label={t('Reçetelerde kullanım')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Reçete')}</TableCell>
                  <TableCell align="right">{t('Miktar')}</TableCell>
                  <TableCell align="right">{t('Satılan')}</TableCell>
                  <TableCell align="right">{t('Tüketilen')}</TableCell>
                  <TableCell align="right">{t('Pay')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {i.usedIn.map((u) => (
                  <TableRow key={`${u.recipeId}-${u.option ?? ''}`}>
                    <TableCell>
                      <RouterLink to={`${STOCK2_PATHS.recipes}?tur=${u.kind}&ara=${encodeURIComponent(u.recipeName)}`}>{u.recipeName}</RouterLink>
                      {u.option && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {t('Seçenek:')}{' '}{u.option}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      {fmtQty(u.quantity)} {u.unit}
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      {fmtQty(u.soldQuantity)}
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      {fmtQty(u.consumed)} {i.unit}
                    </TableCell>
                    <TableCell align="right" sx={numCell}>
                      {u.share === null ? '–' : fmtPct(u.share, 2)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </SectionCard>
      )}
      {c && (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 2, mb: 1 }}>
            <Typography variant="subtitle1">{t('Maliyet geçmişi')}</Typography>
            {c.canManage && !product.archived && (
              <Button variant="outlined" onClick={() => setAdding(true)}>
                {t('Elle maliyet gir')}
              </Button>
            )}
          </Stack>
          {reverted && (
            <Alert severity="success" sx={{ mb: 1 }} onClose={() => setReverted(null)}>
              {!reverted.reverted
                ? t('Kayıt iptal edildi. Kartta daha yeni bir maliyet olduğu için maliyet değişmedi.')
                : reverted.lastCost === null
                  ? t('Kayıt iptal edildi. Kartın başka maliyeti yok.')
                  : t('Kayıt iptal edildi. Kartın maliyeti {tutar} / {birim} oldu.', { tutar: fmtUnitCost(reverted.lastCost), birim: c.unit })}
            </Alert>
          )}
          {c.items.length === 0 ? (
            <EmptyState title={t('Maliyet kaydı yok')} text={t('Onaylı stok girişi, alış faturası ya da elle maliyet girişi burada görünür.')} />
          ) : (
            <>
            {c.items.length > 1 && (
              <Stack role="status" direction="row" spacing={2} alignItems="center" sx={{ mb: 1, minHeight: 44 }}>
                <CostDifference picked={c.items.filter((r) => pickedIds.includes(r.id))} unit={c.unit} />
                {pickedIds.length > 0 && <Button onClick={() => setPickedIds([])} sx={{ minHeight: 44 }}>{t('Seçimi temizle')}</Button>}
              </Stack>
            )}
            <TableContainer component={Card}>
              <Table size="small" aria-label={t('Maliyet geçmişi')}>
                <TableHead>
                  <TableRow>
                    {c.items.length > 1 && <TableCell padding="checkbox">{t('Seç')}</TableCell>}
                    <TableCell>{t('Gün')}</TableCell>
                    <TableCell>{t('Kaynak')}</TableCell>
                    <TableCell align="right">{t('Birim maliyet')}</TableCell>
                    <TableCell align="right">{t('Önceki|değer')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Giren')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {c.items.map((r) => (
                    <TableRow key={r.id} selected={pickedIds.includes(r.id)}>
                      {c.items.length > 1 && (
                        <TableCell padding="checkbox">
                          <Checkbox
                            checked={pickedIds.includes(r.id)}
                            onChange={(e) => setPickedIds((ids) => (e.target.checked ? [...ids, r.id].slice(-2) : ids.filter((x) => x !== r.id)))}
                            slotProps={{ input: { 'aria-label': t('{gun} · {tutar} kaydını karşılaştır', { gun: fmtDate(r.effectiveDate), tutar: fmtUnitCost(r.unitCost) }) } }}
                            sx={{ width: 44, height: 44 }}
                          />
                        </TableCell>
                      )}
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.effectiveDate)}</TableCell>
                      <TableCell sx={{ minWidth: 170 }}>
                        {r.sourceLabel}
                        {r.status === 'CANCELLED' && ` (${t('iptal')})`}
                        {r.note && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {r.note}
                          </Typography>
                        )}
                        {r.cancelReason && (
                          <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>
                            {[t('İptal nedeni: {neden}', { neden: r.cancelReason }), r.cancelledByName, r.cancelledAt && fmtDateTime(r.cancelledAt)].filter(Boolean).join(' · ')}
                          </Typography>
                        )}
                        {r.cancellable && (
                          <Button size="small" color="error" sx={{ display: 'block', minHeight: 44, px: 0 }} aria-label={t('{gun} tarihli maliyeti iptal et', { gun: fmtDate(r.effectiveDate) })} onClick={() => setCancelling(r.id)}>
                            {t('İptal et')}
                          </Button>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtUnitCost(r.unitCost)} / {c.unit}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {r.previousCost === null ? '–' : fmtUnitCost(r.previousCost)}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        {r.createdByName ?? '–'}
                        <Typography variant="caption" color="text.secondary" display="block">
                          {fmtDateTime(r.createdAt)}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            </>
          )}
        </>
      )}
      {cancelling && (
        <ReasonDialog
          title={t('Maliyet kaydı iptal edilsin mi?')}
          text={t('Kayıt silinmez, listede iptal edilmiş görünür. Kartın maliyeti bu kayıttan geliyorsa önceki maliyete döner ve reçete maliyetleri yeniden hesaplanır.')}
          confirmLabel={t('Maliyeti iptal et')}
          minLength={5}
          busy={cancel.isPending}
          error={cancel.error}
          onConfirm={(reason) =>
            cancel.mutate(
              { id: cancelling, reason },
              {
                onSuccess: (r) => {
                  setReverted(r);
                  setCancelling(null);
                },
              },
            )
          }
          onClose={() => {
            cancel.reset();
            setCancelling(null);
          }}
        />
      )}
      {adding && <ManualCostDialog product={product} onClose={() => setAdding(false)} />}
    </>
  );
}
