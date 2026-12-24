/**
 * Birim maliyetler (50. aşama): reçetelerin malzeme maliyeti, opsiyonlarla
 * maliyet aralığı, satış fiyatı, brüt kâr ve marj. Malzemenin alış fiyatı
 * değişince reçete maliyeti yeniden hesaplanır ve geçmişe nedeniyle yazılır.
 */
import { Alert, Box, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, stockQs } from '../../../lib/stock';
import { type CostLine, type CostRow, marginTone, STOCK2_INVALIDATE, useCost, useCosts } from '../../../lib/stock2';
import { BranchSelect, BusinessSelect, ExportButtons, Filters, Money, numCell, SearchField, sortRows, SortCell, useSort, useStockScope, useUrlParam } from './common';
import { extraRows, netGross } from './recipeCosts';
import { currentLocale, t } from '../../../i18n';

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `%${v.toLocaleString(currentLocale())}`);

function LinesTable({ lines, label }: { lines: CostLine[]; label: string }) {
  if (lines.length === 0) return <Typography variant="body2" color="text.secondary">{t('Bu reçetede malzeme yok.')}</Typography>;
  return (
    <Table size="small" aria-label={label}>
      <TableHead>
        <TableRow>
          <TableCell>{t('Malzeme')}</TableCell>
          <TableCell align="right">{t('Miktar')}</TableCell>
          <TableCell align="right">{t('Birim maliyet')}</TableCell>
          <TableCell align="right">{t('Tutar')}</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {lines.map((l, i) => (
          <TableRow key={`${l.productId}-${i}`}>
            <TableCell>
              {l.productName}
              {l.semi ? t(' (yarı mamul)') : ''}
            </TableCell>
            <TableCell align="right" sx={numCell}>
              {fmtQty(l.quantity)} {l.unit}
              {!!l.wastePercent && (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ whiteSpace: 'normal', minWidth: 130 }}>
                  {t('%{oran} fire', { oran: fmtQty(l.wastePercent) })} · {netGross(l.quantity, l.wastePercent, l.unit)}
                </Typography>
              )}
            </TableCell>
            <TableCell align="right" sx={numCell}>
              {l.unitCost === null ? t('Alış fiyatı yok') : `${fmtMoney(Math.round(l.unitCost))} / ${l.baseUnit}`}
            </TableCell>
            <TableCell align="right" sx={numCell}>
              <Money v={l.cost} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

type History = { id: string; createdAt: string; grossProfit: number | null; salePrice: number | null; costMax: number; costMin: number; incomplete: boolean };

export function ProfitChart({ history }: { history: History[] }) {
  const [range, setRange] = useState(true);
  const rows = history.filter(h => !h.incomplete && h.grossProfit != null && h.salePrice != null).reverse();
  const values = rows.flatMap(h => range ? [h.salePrice! - h.costMax, h.grossProfit!, h.salePrice! - h.costMin] : [h.grossProfit!]);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const y = (v: number) => 138 - (v - low) * 124 / (high - low || 1);
  const x = (n: number) => rows.length === 1 ? 300 : 12 + 576 * n / (rows.length - 1);
  return <SectionCard title={t('Brüt kâr grafiği · ') + rows.length + t(' kayıt')} padding={1.5}>
    <FormControlLabel label={t('En düşük ve en yüksek kârı göster')} control={<Checkbox checked={range} onChange={e => setRange(e.target.checked)} />} />
    {!rows.length ? <Typography>{t('Satış fiyatı ve maliyeti tam olan kayıt yok.')}</Typography> : <>
      <Typography variant="caption" display="block">{fmtMoney(low)} – {fmtMoney(high)} · {fmtDateTime(rows[0].createdAt)} – {fmtDateTime(rows[rows.length - 1].createdAt)}</Typography>
      <Box component="svg" viewBox="0 0 600 150" role="img" aria-label={t('Brüt kâr geçmişi')} sx={{ width: '100%', color: 'primary.main' }}>
        <path d={'M0 ' + y(0) + ' h600'} stroke="currentColor" opacity={0.25} />
        <polyline fill="none" stroke="currentColor" strokeWidth="2" points={rows.map((h, i) => x(i) + ',' + y(h.grossProfit!)).join(' ')} />
        {rows.map((h, i) => <g key={h.id}>
          {range && <line x1={x(i)} x2={x(i)} y1={y(h.salePrice! - h.costMax)} y2={y(h.salePrice! - h.costMin)} stroke="currentColor" strokeWidth="6" opacity={0.35} />}
          <circle cx={x(i)} cy={y(h.grossProfit!)} r={4} fill="currentColor"><title>{fmtDateTime(h.createdAt)} · {fmtMoney(h.grossProfit!)}</title></circle>
        </g>)}
      </Box>
    </>}
  </SectionCard>;
}

function CostDetailDialog({ id, onClose, businessId }: { id: string; onClose(): void; businessId?: string }) {
  const run = useAccountMutation((api, _: void) => api.post<{ changed: number }>('/stock/costs/recalculate', { businessId, recipeId: id }), STOCK2_INVALIDATE);
  const detail = useCost(id);
  const d = detail.data;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{d ? t('Maliyet: {urun}', { urun: d.name }) : t('Maliyet')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={detail.error} />
        {detail.isPending && <Loading rows={3} />}
        {d && (
          <Stack spacing={2}>
            <StatTile label={t('Ürün tipi')} value={d.kind === 'SEMI' ? t('Yarı mamul') : t('Menü ürünü')}
              note={d.kind === 'SEMI' ? t('Verim {miktar}', { miktar: `${fmtQty(d.yieldQuantity)} ${d.yieldUnit ?? ''}`.trim() }) : d.category ?? undefined} />
            <Grid container spacing={2}>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Maliyet')} value={fmtMoney(d.cost)} note={d.costMax !== d.costMin ? `${fmtMoney(d.costMin)} – ${fmtMoney(d.costMax)}` : undefined} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Satış fiyatı')} value={d.salePrice === null ? '–' : fmtMoney(d.salePrice)} note={d.salePriceSource === 'POS' ? t('Kasadaki son fiyat') : d.salePriceSource === 'RECIPE' ? t('Reçetede girilen') : undefined} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Brüt kâr')} value={d.grossProfit === null ? '–' : fmtMoney(d.grossProfit)} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Marj')} value={pct(d.margin)} />
              </Grid>
            </Grid>
            {d.incomplete && <Alert severity="warning">{t('Alış fiyatı olmayan malzeme maliyete 0 olarak girdi:')}{' '}{d.missing.join(', ')}.</Alert>}
            <SectionCard title={t('Ana malzemeler')} padding={1.5}>
              <LinesTable lines={d.lines} label={t('Ana malzemeler')} />
            </SectionCard>
            {extraRows(d).length > 0 && (
              <SectionCard title={t('Ek maliyetler')} padding={1.5}>
                <Table size="small" aria-label={t('Ek maliyetler')}>
                  <TableBody>
                    {extraRows(d).map((e) => (
                      <TableRow key={e.key}>
                        <TableCell>{e.label}</TableCell>
                        <TableCell align="right" sx={numCell}>
                          {fmtMoney(e.amount)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </SectionCard>
            )}
            {!d.groups.length && <SectionCard title={t('Seçenekler')} padding={1.5}>
              <Typography variant="body2" color="text.secondary">{t('Bu reçetede seçenek grubu yok.')}</Typography>
            </SectionCard>}
            {!d.groups.some(g => g.options.length) && <SectionCard title={t('Opsiyonlar')} padding={1.5}>
              <Typography variant="body2" color="text.secondary">{t('Bu reçetede opsiyon yok.')}</Typography>
            </SectionCard>}
            {d.groups.map((g) => (
              <SectionCard key={g.id} title={`${g.name}${g.required ? ' (zorunlu)' : ''}`} padding={1.5}>
                <Stack spacing={1.5}>
                  {!g.options.length && <Typography variant="body2" color="text.secondary">{t('Bu grupta seçenek yok.')}</Typography>}
                  {g.options.map((o) => (
                    <Box key={o.id}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {o.name}
                        {o.isDefault ? t(' · varsayılan') : ''} · {fmtMoney(o.cost)}
                        {o.extraPrice ? t(' · ek fiyat {tutar}', { tutar: fmtMoney(o.extraPrice) }) : ''}
                      </Typography>
                      <LinesTable lines={o.lines} label={`${g.name}: ${o.name}`} />
                    </Box>
                  ))}
                </Stack>
              </SectionCard>
            ))}
            <ProfitChart history={d.history} />
            <ErrorAlert error={run.error} />
            {run.isSuccess && <Alert severity="success">{run.data.changed ? t('Maliyet güncellendi.') : t('Maliyet değişmedi.')}</Alert>}
            <SectionCard title={t('Maliyet geçmişi')} padding={1.5}>
              {d.history.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t('Henüz kayıt yok.')}
                </Typography>
              ) : (
                <Table size="small" aria-label={t('Maliyet geçmişi')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('Zaman')}</TableCell>
                      <TableCell>{t('Neden')}</TableCell>
                      <TableCell align="right">{t('Maliyet')}</TableCell>
                      <TableCell align="right">{t('Marj')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {d.history.map((h) => (
                      <TableRow key={h.id}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(h.createdAt)}</TableCell>
                        <TableCell>{h.reason}</TableCell>
                        <TableCell align="right" sx={numCell}>
                          {fmtMoney(h.cost)}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {pct(h.margin)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </SectionCard>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {businessId && <Button disabled={run.isPending} onClick={() => run.mutate()}>{t('Yeniden hesapla')}</Button>}
        <Button onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Şubenin kendi alış fiyatlarıyla maliyet, işletmenin maliyetinden farkı ve kaç malzemede şube fiyatı olduğu. */
function BranchCost({ row }: { row: CostRow }) {
  if (row.branchCost === null || row.branchCost === undefined) return <>–</>;
  const share = row.kind === 'SEMI' && row.yieldQuantity ? 1 / row.yieldQuantity : 1;
  const difference = Math.round((row.branchDifference ?? 0) * share);
  return (
    <>
      {fmtMoney(Math.round(row.branchCost * share))}
      {row.kind === 'SEMI' && ` / ${row.yieldUnit ?? ''}`}
      <Typography variant="caption" color="text.secondary" display="block">
        {difference ? t('Fark {tutar}', { tutar: `${difference > 0 ? '+' : ''}${fmtMoney(difference)}` }) : t('Fark yok')}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block">
        {t('Şube fiyatı {bilinen} malzeme', { bilinen: row.branchPricedIngredients ?? '' })}
      </Typography>
    </>
  );
}

const SORT_KEYS = ['name', 'cost', 'salePrice', 'grossProfit', 'margin', 'markup', 'change'] as const;

export function StockCostsPage() {
  const scope = useStockScope();
  const [kind, setKind] = useUrlParam('tur');
  const [q, setQ] = useUrlParam('ara');
  const [archivedRaw, setArchived] = useUrlParam('arsiv');
  const [jumpRaw, setJump] = useUrlParam('artis');
  const [open, setOpen] = useState<string | null>(null);
  const [recalc, setRecalc] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [sort, onSort] = useSort(SORT_KEYS, { key: 'margin', dir: 'asc' });
  const filter = { businessId: scope.businessId, branchId: scope.branchId || undefined, kind: kind || undefined, q: q.trim(), archived: archivedRaw === '1', jump: jumpRaw === '1' || undefined };
  const list = useCosts(filter);
  const run = useAccountMutation((api, _: void) => api.post<{ changed: number }>('/stock/costs/recalculate', { businessId: scope.businessId }), STOCK2_INVALIDATE);
  const data = list.data;
  const rows = sortRows<CostRow, (typeof SORT_KEYS)[number]>(data?.items ?? [], sort, (r, k) =>
    k === 'name' ? r.name : k === 'cost' ? r.cost : k === 'salePrice' ? r.salePrice : k === 'grossProfit' ? r.grossProfit : k === 'margin' ? r.margin : k === 'markup' ? r.markup : r.lastChangeAt,
  );
  return (
    <>
      <PageHeader
        title={t('Birim maliyetler')}
        subtitle={t('Reçetedeki malzemelerin son alış fiyatıyla ürün başına maliyet, opsiyonlarla maliyet aralığı, brüt kâr ve marj.')}
        action={
          data?.canManage && (
            <Button data-tour="stok-maliyet-hesapla" variant="outlined" onClick={() => setRecalc(true)}>
              {t('Yeniden hesapla')}
            </Button>
          )
        }
      />
      <Filters>
        <BusinessSelect scope={scope} />
        {scope.branches.length > 1 && <BranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={t('Bütün şubeler')} />}
        <TextField data-tour="stok-maliyet-tur" select size="small" label={t('Tür')} value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          <MenuItem value="MENU">{t('Menü ürünleri')}</MenuItem>
          <MenuItem value="SEMI">{t('Yarı mamuller')}</MenuItem>
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={t('Ürün ya da kategori')} />
        <FormControlLabel control={<Checkbox checked={archivedRaw === '1'} onChange={(e) => setArchived(e.target.checked ? '1' : '')} />} label={t('Arşivdekiler')} />
        <FormControlLabel control={<Checkbox checked={jumpRaw === '1'} onChange={(e) => setJump(e.target.checked ? '1' : '')} />} label={t('Yalnız maliyeti sıçrayanlar')} />
      </Filters>
      {done !== null && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {t('Maliyetler yeniden hesaplandı.')}{' '}{done ? t('{n} reçetenin maliyeti değişti; geçmişe yazıldı.', { n: done }) : t('Değişen maliyet yok.')}
        </Alert>
      )}
      {list.isPending && scope.businessId && <Loading />}
      <ErrorAlert error={list.error ?? scope.list.error} />
      {data && !!data.total.costJump && jumpRaw !== '1' && (
        <Alert severity="warning" sx={{ mb: 2 }} action={<Button size="small" onClick={() => setJump('1')}>{t('Göster')}</Button>}>
          {t('{n} ürünün birim maliyeti önceki hesaplamaya göre %{oran} ya da daha fazla arttı. Eşik, Muhasebe › KDV raporları › Beyanname kilidi ekranındaki denetim eşiklerinden değişir.', { n: data.total.costJump, oran: data.total.costJumpPct ?? '' })}
        </Alert>
      )}
      {scope.branchId && data && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('Şube maliyeti, şubenin kendi son alış fiyatıyla hesaplanır. Şubenin almadığı malzemede işletmenin fiyatı kullanılır.')}
        </Typography>
      )}
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={t('Reçete')} value={data.total.count} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={t('Ortalama marj')} value={pct(data.total.averageMargin)} note={t('Satış fiyatı olanlar')} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={t('Düşük marjlı')} value={data.total.lowMargin} note={t('%60\'ın altında')} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={t('Eksik fiyatlı')} value={data.total.incomplete} note={t('Alış fiyatı olmayan malzeme')} />
            </Grid>
          </Grid>
          <Stack data-tour="stok-maliyet-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/stock/costs/export${stockQs(filter)}`} name="birim-maliyetler" disabled={rows.length === 0} />
          </Stack>
          {rows.length === 0 ? (
            <EmptyState title={t('Maliyeti hesaplanacak reçete yok')} text={t('Reçeteler ekranından ürünlere reçete yazınca maliyetleri burada görünür.')} />
          ) : (
            <TableContainer component={Card}>
              <Table data-tour="stok-maliyet-tablo" size="small" aria-label={t('Birim maliyetler')}>
                <TableHead>
                  <TableRow>
                    <SortCell id="name" sort={sort} onSort={onSort}>
                      {t('Ürün')}
                    </SortCell>
                    <SortCell id="cost" sort={sort} onSort={onSort} align="right">
                      {t('Maliyet')}
                    </SortCell>
                    {scope.branchId && <TableCell align="right">{t('Şube maliyeti')}</TableCell>}
                    <SortCell id="salePrice" sort={sort} onSort={onSort} align="right">
                      {t('Satış fiyatı')}
                    </SortCell>
                    <SortCell id="grossProfit" sort={sort} onSort={onSort} align="right">
                      {t('Brüt kâr')}
                    </SortCell>
                    <SortCell id="margin" sort={sort} onSort={onSort} align="right">
                      {t('Marj')}
                    </SortCell>
                    <SortCell id="markup" sort={sort} onSort={onSort} align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {t('Maliyet üzerine kâr')}
                    </SortCell>
                    <SortCell id="change" sort={sort} onSort={onSort} sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {t('Son değişiklik')}
                    </SortCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(r.id)}>
                      <TableCell>
                        {r.name}
                        <Typography variant="caption" color="text.secondary" display="block">
                          {r.kind === 'SEMI' ? t('Yarı mamul · {miktar} {deger} verim', { miktar: fmtQty(r.yieldQuantity), deger: r.yieldUnit ?? '' }) : (r.category ?? t('Menü ürünü'))}
                          {r.incomplete ? t(' · eksik fiyat') : ''}
                        </Typography>
                        {r.costJump && <StatusBadge status="critical" label={t('Maliyet %{oran} arttı', { oran: r.costChangePct ?? '' })} />}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {fmtMoney(r.kind === 'SEMI' ? r.unitCost : r.cost)}
                        {r.kind === 'SEMI' && ` / ${r.yieldUnit ?? ''}`}
                        {r.costMax !== r.costMin && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {fmtMoney(r.costMin)} – {fmtMoney(r.costMax)}
                          </Typography>
                        )}
                      </TableCell>
                      {scope.branchId && (
                        <TableCell align="right" sx={numCell}>
                          <BranchCost row={r} />
                        </TableCell>
                      )}
                      <TableCell align="right" sx={numCell}>
                        <Money v={r.salePrice} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        <Money v={r.grossProfit} />
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {r.margin === null ? '–' : <StatusBadge status={marginTone(r.margin)} label={pct(r.margin)} />}
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                        {pct(r.markup)}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, maxWidth: 280 }}>
                        {r.lastChangeAt ? (
                          <>
                            {fmtDate(r.lastChangeAt)}
                            {r.previousCost !== null && r.previousCost !== r.cost && ` · ${fmtMoney(r.previousCost)} → ${fmtMoney(r.cost)}`}
                            <Typography variant="caption" color="text.secondary" display="block">
                              {r.lastChangeReason}
                            </Typography>
                          </>
                        ) : (
                          '–'
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
      {open && <CostDetailDialog id={open} businessId={data?.canManage ? scope.businessId : undefined} onClose={() => setOpen(null)} />}
      <ConfirmDialog
        open={recalc}
        title={t('Maliyetleri yeniden hesapla')}
        text={t('Bütün reçetelerin maliyeti malzemelerin şimdiki son alış fiyatıyla hesaplanır; değişenler maliyet geçmişine yazılır. Stok miktarlarına dokunulmaz.')}
        confirmLabel={t('Yeniden hesapla')}
        busy={run.isPending}
        error={run.error}
        onConfirm={() =>
          run.mutate(undefined, {
            onSuccess: (r) => {
              setDone(r.changed);
              setRecalc(false);
            },
          })
        }
        onClose={() => {
          run.reset();
          setRecalc(false);
        }}
      />
    </>
  );
}
