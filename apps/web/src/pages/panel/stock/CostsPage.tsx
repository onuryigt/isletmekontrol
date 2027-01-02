/**
 * Birim maliyetler (50. aşama): reçetelerin malzeme maliyeti, opsiyonlarla
 * maliyet aralığı, satış fiyatı, brüt kâr ve marj. Malzemenin alış fiyatı
 * değişince reçete maliyeti yeniden hesaplanır ve geçmişe nedeniyle yazılır.
 */
import { Alert, Box, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { CardSortControl, ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtPct } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, stockQs } from '../../../lib/stock';
import { type CostLine, type CostRow, marginTone, type PriceTarget, STOCK2_INVALIDATE, useCost, useCosts } from '../../../lib/stock2';
import { BranchSelect, BusinessSelect, ExportButtons, Filters, Money, numCell, SearchField, sortRows, SortCell, useSort, useStockScope, useUrlParam } from './common';
import { CostWhyDialog } from './CostWhyDialog';
import { PriceRises } from './PriceRises';
import { extraRows, netGross, wasteText } from './recipeCosts';
import { currentLocale, t, tx, withSign } from '../../../i18n';

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '–' : fmtPct(v, 2));

/** Hedef marj: 1 ile 95 arası, en çok bir ondalık. Okunamayan yazı `null`. */
function marginOf(text: string): number | null {
  const s = text.trim().replace(',', '.');
  const n = /^\d{1,2}(\.\d)?$/.test(s) ? Number(s) : NaN;
  return n >= 1 && n <= 95 ? n : null;
}

const ROUND_TO = [1, 25, 50, 100, 250, 500, 1000];

/** Hedef marjı tutturan KDV dahil fiyat ve bugünkü fiyata farkı; önerilemiyorsa nedeni. */
function Suggestion({ row }: { row: CostRow }) {
  if (row.kind === 'SEMI') return <>–</>;
  if (row.suggestedPrice == null)
    return (
      <Typography variant="caption" color="text.secondary" display="block" sx={{ whiteSpace: 'normal' }}>
        {row.suggestionBlocked === 'TAX' ? t('KDV oranı bilinmiyor') : row.suggestionBlocked === 'COST' ? t('Maliyeti eksik') : '–'}
      </Typography>
    );
  const d = row.suggestedDifference;
  return (
    <>
      {fmtMoney(row.suggestedPrice)}
      <Typography variant="caption" color="text.secondary" display="block">
        {d == null ? t('Fiyatı yok') : d > 0 ? t('{tutar} artmalı', { tutar: fmtMoney(d) }) : t('Fiyat yeterli')}
      </Typography>
    </>
  );
}

function LinesTable({ lines, label }: { lines: CostLine[]; label: string }) {
  const branch = lines.some((l) => l.branchCost !== undefined);
  if (lines.length === 0) return <Typography variant="body2" color="text.secondary">{t('Bu reçetede malzeme yok.')}</Typography>;
  return (
    <TableContainer>
    <Table size="small" aria-label={label}>
      <TableHead>
        <TableRow>
          <TableCell>{t('Malzeme')}</TableCell>
          <TableCell align="right">{t('Miktar')}</TableCell>
          <TableCell align="right">{t('Birim maliyet')}</TableCell>
          <TableCell align="right">{t('Tutar')}</TableCell>
          {branch && <TableCell align="right">{t('Şube tutarı')}</TableCell>}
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
              {!!wasteText(l) && (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ whiteSpace: 'normal', minWidth: 130 }}>
                  {wasteText(l)} · {netGross(l.quantity, l.wastePercent, l.unit, l.wasteQuantity)}
                </Typography>
              )}
            </TableCell>
            <TableCell align="right" sx={numCell}>
              {l.unitCost === null ? t('Alış fiyatı yok') : `${fmtMoney(Math.round(l.unitCost))} / ${l.baseUnit}`}
            </TableCell>
            <TableCell align="right" sx={numCell}>
              <Money v={l.cost} />
            </TableCell>
            {branch && (
              <TableCell align="right" sx={numCell}>
                <Money v={l.branchCost ?? null} />
                {l.branchUnitCost != null && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    {l.branchPriced ? `${fmtMoney(Math.round(l.branchUnitCost))} / ${l.baseUnit}` : t('İşletmenin fiyatı')}
                  </Typography>
                )}
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </TableContainer>
  );
}

type History = { id: string; createdAt: string; grossProfit: number | null; salePrice: number | null; costMax: number; costMin: number; cost?: number; incomplete: boolean };

export function ProfitChart({ history }: { history: History[] }) {
  const [range, setRange] = useState(true);
  const rows = history.filter(h => !h.incomplete && h.grossProfit != null && h.salePrice != null).reverse();
  // Kâr KDV hariç fiyattandır; en düşük ve en yüksek kâr da aynı fiyattan bulunur.
  const net = (h: History) => (h.cost == null ? h.salePrice! : h.grossProfit! + h.cost);
  const values = rows.flatMap(h => range ? [net(h) - h.costMax, h.grossProfit!, net(h) - h.costMin] : [h.grossProfit!]);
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
          {range && <line x1={x(i)} x2={x(i)} y1={y(net(h) - h.costMax)} y2={y(net(h) - h.costMin)} stroke="currentColor" strokeWidth="6" opacity={0.35} />}
          <circle cx={x(i)} cy={y(h.grossProfit!)} r={4} fill="currentColor"><title>{fmtDateTime(h.createdAt)} · {fmtMoney(h.grossProfit!)}</title></circle>
        </g>)}
      </Box>
    </>}
  </SectionCard>;
}

function CostDetailDialog({ id, target, branchId, onClose, businessId }: { id: string; target: PriceTarget; branchId?: string; onClose(): void; businessId?: string }) {
  const run = useAccountMutation((api, _: void) => api.post<{ changed: number }>('/stock/costs/recalculate', { businessId, recipeId: id }), STOCK2_INVALIDATE);
  const detail = useCost(id, { ...target, branchId });
  const [why, setWhy] = useState(false);
  const d = detail.data;
  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} maxWidth="md" fullWidth>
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
                <StatTile label={t('Satış fiyatı')} value={d.salePrice === null ? '–' : fmtMoney(d.salePrice)} note={[d.salePriceSource === 'POS' ? t('Kasadaki son fiyat') : d.salePriceSource === 'RECIPE' ? t('Reçetede girilen') : null, d.netPrice != null && d.taxRateBp != null && d.netPrice !== d.salePrice ? t('KDV hariç {tutar}', { tutar: fmtMoney(d.netPrice) }) : null].filter(Boolean).join(' · ') || undefined} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Brüt kâr')} value={d.grossProfit === null ? '–' : fmtMoney(d.grossProfit)} note={d.grossProfit !== null && d.taxRateBp === null ? t('KDV oranı bilinmiyor') : undefined} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Marj')} value={pct(d.margin)} />
              </Grid>
              {branchId && d.branchCost !== undefined && (
                <Grid size={{ xs: 12, sm: 6 }}>
                  <StatTile label={t('Şube maliyeti')} value={<BranchCost row={d} />} />
                </Grid>
              )}
              {target.targetMargin !== undefined && d.kind === 'MENU' && (
                <Grid size={{ xs: 12, sm: 6 }}>
                  <StatTile
                    label={t('%{oran} marj için fiyat', { oran: target.targetMargin.toLocaleString(currentLocale()) })}
                    value={d.suggestedPrice == null ? '–' : fmtMoney(d.suggestedPrice)}
                    note={d.suggestionBlocked === 'COST' ? t('Maliyeti eksik') : d.suggestionBlocked === 'TAX' ? t('KDV oranı bilinmiyor') : t('KDV dahil. Fiyat kendiliğinden değişmez.')}
                  />
                </Grid>
              )}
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
              <SectionCard key={g.id} title={`${g.name}${g.required ? ` ${t('(zorunlu)')}` : ''}`} padding={1.5}>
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
                <TableContainer>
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
                </TableContainer>
              )}
            </SectionCard>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        {d?.kind === 'MENU' && <Button onClick={() => setWhy(true)}>{t('Neden değişti?')}</Button>}
        {businessId && <Button disabled={run.isPending} onClick={() => run.mutate()}>{t('Yeniden hesapla')}</Button>}
        <Button onClick={onClose} disabled={run.isPending}>{t('Kapat')}</Button>
      </DialogActions>
      {why && d && <CostWhyDialog recipeId={id} name={d.name} onClose={() => setWhy(false)} />}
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
        {difference ? t('Fark {tutar}', { tutar: withSign(difference > 0 ? '+' : '', fmtMoney(difference)) }) : t('Fark yok')}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block">
        {t('Şube fiyatı {bilinen} malzeme', { bilinen: row.branchPricedIngredients ?? '' })}
      </Typography>
    </>
  );
}

const SORT_KEYS = ['name', 'cost', 'salePrice', 'grossProfit', 'margin', 'markup', 'change'] as const;
const SORT_LABEL: Record<(typeof SORT_KEYS)[number], string> = { name: tx('Ürün'), cost: tx('Maliyet'), salePrice: tx('Satış fiyatı'), grossProfit: tx('Brüt kâr'), margin: tx('Marj'), markup: tx('Maliyet üzerine kâr'), change: tx('Son değişiklik') };

/** Maliyet listesi ile zamdan etkilenen ürünler aynı sayfanın iki görünümüdür. */
export function StockCostsPage() {
  const [view] = useUrlParam('gorunum');
  return view === 'zam' ? <PriceRisesView /> : <CostList />;
}

function CostViews() {
  const [params, setParams] = useSearchParams();
  const view = params.get('gorunum');
  // Uyarıdan gelen işletme yalnız bu görünümündür; öteki sekmede başka işletme seçilebilir.
  const setView = (v: string) => setParams((p) => { const next = new URLSearchParams(p); next.delete('isletme'); if (v) next.set('gorunum', v); else next.delete('gorunum'); return next; }, { replace: true });
  return (
    <Tabs value={view === 'zam' ? 'zam' : ''} onChange={(_, v: string) => setView(v)} sx={{ mb: 2 }} aria-label={t('Birim maliyetler')}>
      <Tab value="" label={t('Bütün ürünler')} />
      <Tab value="zam" label={t('Zamdan etkilenenler')} />
    </Tabs>
  );
}

function PriceRisesView() {
  const shared = useStockScope();
  // Ana sayfadaki uyarı hangi işletmeninse o açılır; seçili şube başka işletmede olsa da.
  const [linked, setLinked] = useUrlParam('isletme');
  const scope = { ...shared, businessId: shared.businesses.some((b) => b.id === linked) ? linked : shared.businessId, setBusinessId: setLinked };
  const [roundText, setRound] = useUrlParam('yuvarla', '100');
  return (
    <>
      <PageHeader title={t('Birim maliyetler')} subtitle={t('Malzemenin alış fiyatı arttığı için kârı düşen ürünler ve kaybı kapatan fiyat.')} />
      <CostViews />
      <Filters><BusinessSelect scope={scope} /></Filters>
      <ErrorAlert error={scope.list.error} />
      {scope.businessId && <PriceRises key={scope.businessId} businessId={scope.businessId} roundTo={ROUND_TO.includes(Number(roundText)) ? Number(roundText) : 100} roundOptions={ROUND_TO} onRound={(n) => setRound(String(n))} />}
    </>
  );
}

function CostList() {
  const scope = useStockScope();
  const [kind, setKind] = useUrlParam('tur');
  const [q, setQ] = useUrlParam('ara');
  const [archivedRaw, setArchived] = useUrlParam('arsiv');
  const [jumpRaw, setJump] = useUrlParam('artis');
  const [open, setOpen] = useState<string | null>(null);
  const [recalc, setRecalc] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [sort, onSort] = useSort(SORT_KEYS, { key: 'margin', dir: 'asc' });
  const [goalText, setGoalText] = useUrlParam('hedef');
  const [roundText, setRound] = useUrlParam('yuvarla', '100');
  const [goal, setGoal] = useState(goalText);
  // Kutudaki yazı okunamıyorsa eski hedefin önerisi gösterilmez.
  const parsedGoal = marginOf(goal) === null ? null : marginOf(goalText);
  const roundTo = ROUND_TO.includes(Number(roundText)) ? Number(roundText) : 100;
  // Yazarken her rakamda istek gitmesin.
  useEffect(() => {
    if (goal === goalText || (goal.trim() && marginOf(goal) === null)) return;
    const timer = setTimeout(() => setGoalText(goal.trim()), 400);
    return () => clearTimeout(timer);
  }, [goal, goalText, setGoalText]);
  const [canSuggest, setCanSuggest] = useState(false);
  const target: PriceTarget = canSuggest && parsedGoal !== null && kind !== 'SEMI' ? { targetMargin: parsedGoal, roundTo } : {};
  const suggesting = target.targetMargin !== undefined;
  const filter = { businessId: scope.businessId, branchId: scope.branchId || undefined, kind: kind || undefined, q: q.trim(), archived: archivedRaw === '1', jump: jumpRaw === '1' || undefined, ...target };
  const list = useCosts(filter);
  const waiting = list.isPlaceholderData;
  const run = useAccountMutation((api, _: void) => api.post<{ changed: number }>('/stock/costs/recalculate', { businessId: scope.businessId }), STOCK2_INVALIDATE);
  const data = list.data;
  // Eski sunucu hedef marjı bilmez; alan ancak bayrak görülünce gönderilir.
  useEffect(() => {
    if (data) setCanSuggest(!!data.priceSuggestion);
  }, [data]);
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
      <CostViews />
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
        {canSuggest && kind !== 'SEMI' && (
          <>
            <TextField
              size="small"
              label={t('Hedef marj (%)')}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              error={!!goal.trim() && marginOf(goal) === null}
              helperText={goal.trim() && marginOf(goal) === null ? t('1 ile 95 arasında yazın.') : undefined}
              placeholder={t('ör. 70')}
              sx={{ width: { xs: '100%', sm: 150 } }}
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 4 } }}
            />
            {suggesting && (
              <TextField select size="small" label={t('Fiyatı yukarı yuvarla')} value={roundTo} onChange={(e) => setRound(String(e.target.value))} sx={{ width: { xs: '100%', sm: 190 } }}>
                {ROUND_TO.map((n) => (
                  <MenuItem key={n} value={n}>
                    {n === 1 ? t('Yuvarlama') : t('{tutar} katına', { tutar: fmtMoney(n) })}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </>
        )}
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
      {data?.profitBase === 'NET' && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('Kâr ve marj, KDV hariç satış fiyatından hesaplanır.')}
          {suggesting && ` ${t('Önerilen fiyat KDV dahildir; hiçbir fiyat kendiliğinden değişmez.')}`}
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
            <ResponsiveTable
              label={t('Birim maliyetler')}
              rows={rows}
              rowKey={(r) => r.id}
              toolbar={<CardSortControl options={SORT_KEYS.map((key) => ({ key, label: t(SORT_LABEL[key]) }))} value={sort.key} dir={sort.dir} onSort={onSort} />}
              card={(r) => ({
                title: r.name,
                subtitle: `${r.kind === 'SEMI' ? t('Yarı mamul · {miktar} {deger} verim', { miktar: fmtQty(r.yieldQuantity), deger: r.yieldUnit ?? '' }) : (r.category ?? t('Menü ürünü'))}${r.incomplete ? t(' · eksik fiyat') : ''}`,
                amount: `${fmtMoney(r.kind === 'SEMI' ? r.unitCost : r.cost)}${r.kind === 'SEMI' ? ` / ${r.yieldUnit ?? ''}` : ''}`,
                amountLabel: t('Maliyet'),
                badge: r.costJump ? <StatusBadge status="critical" label={t('Maliyet %{oran} arttı', { oran: r.costChangePct == null ? '' : fmtNumber(r.costChangePct, 1) })} /> : undefined,
                fields: [
                  !!scope.branchId && { label: t('Şube maliyeti'), value: <BranchCost row={r} /> },
                  r.kind === 'MENU' && { label: t('Satış fiyatı'), value: <Money v={r.salePrice} /> },
                  r.kind === 'MENU' && { label: t('Brüt kâr'), value: <Money v={r.grossProfit} /> },
                  r.margin !== null && { label: t('Marj'), value: <StatusBadge status={marginTone(r.margin)} label={pct(r.margin)} /> },
                  suggesting && r.kind === 'MENU' && { label: t('Önerilen fiyat'), value: waiting ? '…' : <Suggestion row={r} /> },
                ],
                onOpen: () => setOpen(r.id),
              })}
            >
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
                    {suggesting && <TableCell align="right">{t('Önerilen fiyat')}</TableCell>}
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
                        {r.costJump && <StatusBadge status="critical" label={t('Maliyet %{oran} arttı', { oran: r.costChangePct == null ? '' : fmtNumber(r.costChangePct, 1) })} />}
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
                      {suggesting && (
                        <TableCell align="right" sx={numCell}>
                          {waiting ? '…' : <Suggestion row={r} />}
                        </TableCell>
                      )}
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
            </ResponsiveTable>
          )}
        </>
      )}
      {open && <CostDetailDialog id={open} target={target} branchId={scope.branchId || undefined} businessId={data?.canManage ? scope.businessId : undefined} onClose={() => setOpen(null)} />}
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
