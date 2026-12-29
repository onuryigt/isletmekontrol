/**
 * Ürün ayrıntısı: özet (bakiye, değer, kart bilgileri), zaman grafiği,
 * hareketler, girişler ve depo bakiyeleri sekmeleri.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Box, Button, Card, Chip, Grid, Link, MenuItem, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { costChangePct, fmtQty, fmtUnitCost, type ProductDetail, showQty, STOCK_PATHS, stockQs, useEntries, useMovements, useProduct } from '../../../lib/stock';
import { basisText, type ProductNutrition } from '../../../lib/nutrition';
import { stockAmount, ExportButtons, Filters, Money, numCell, Pager, RangeFields, shiftDayKey, todayKey, useUrlParam } from './common';
import { MovementTable } from './MovementsPage';
import { NutritionList } from './Nutrition';
import { ProductCostTab } from './ProductCostTab';
import { ProductDialog } from './ProductsPage';
import { percentText } from './TransferPrices';
import { ProductTimelineTab } from './ProductTimelineChart';
import { t as translate, tx } from '../../../i18n';

const TABS = [
  { key: 'ozet', label: tx('Özet') },
  { key: 'grafik', label: tx('Zaman grafiği') },
  { key: 'hareketler', label: tx('Hareketler') },
  { key: 'girisler', label: tx('Girişler') },
  { key: 'depolar', label: tx('Depo bakiyeleri') },
  { key: 'maliyet', label: tx('Maliyet') },
] as const;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box sx={{ py: 0.75 }}>
      <Typography variant="caption" color="text.secondary" display="block">
        {label}
      </Typography>
      <Typography variant="body2" component="div">
        {children}
      </Typography>
    </Box>
  );
}

function Summary({ data }: { data: ProductDetail }) {
  const p: ProductDetail['product'] & ProductNutrition = data.product;
  const s = data.summary;
  return (
    <>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Toplam miktar')} value={showQty(s.quantity, p.unit, p.displayUnit)} note={p.displayUnit ? `${fmtQty(s.quantity)} ${p.unit.abbreviation}` : undefined} trend={s.critical ? 'bad' : 'neutral'} change={s.critical ? translate('Kritik seviyede') : undefined} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Stok değeri')} value={s.stockValue === null ? '–' : fmtMoney(s.stockValue)} note={translate('Son alış fiyatıyla')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Son alış fiyatı')} value={p.lastCost === null ? '–' : `${fmtUnitCost(p.lastCost)} / ${p.unit.abbreviation}`} note={p.lastCostAt ? fmtDate(p.lastCostAt) : translate('Fiyatlı giriş yok')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Son 30 gün zayi')} value={`${fmtQty(s.waste30.quantity)} ${p.unit.abbreviation}`} note={translate('{count} kayıt · {tutar}', { count: s.waste30.count, tutar: fmtMoney(s.waste30.cost) })} />
        </Grid>
      </Grid>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 7 }}>
          <SectionCard title={translate('Kart bilgileri')}>
            <Grid container columnSpacing={3}>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Stok kodu')}>{p.code}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Kategori')}>{p.category.name}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Tip')}>{p.typeLabel}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Stok birimi')}>
                  {p.unit.name} ({p.unit.abbreviation})
                </Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Gösterim birimi')}>{p.displayUnit ? `${p.displayUnit.name} (${p.displayUnit.abbreviation})` : translate('Stok birimiyle aynı')}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Marka')}>{p.brand ?? '–'}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Kritik seviye')}>{p.criticalLevel === null ? translate('Tanımlı değil') : showQty(p.criticalLevel, p.unit, p.displayUnit)}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Azami seviye')}>{p.maxLevel === null ? translate('Tanımlı değil') : showQty(p.maxLevel, p.unit, p.displayUnit)}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label={translate('Liste fiyatı')}>{p.listPrice === null ? '–' : `${fmtMoney(p.listPrice)} / ${p.unit.abbreviation}`}</Field>
              </Grid>
              {p.branchPrice != null && (
                <Grid size={{ xs: 6, sm: 4 }}>
                  <Field label={translate('Şube fiyatı')}>
                    {fmtUnitCost(p.branchPrice)} / {p.unit.abbreviation}
                    {p.branchDiscountBp ? ` · −%${percentText(p.branchDiscountBp)}` : ''}
                  </Field>
                </Grid>
              )}
              <Grid size={12}>
                <Field label={translate('Barkodlar')}>
                  {p.barcodes.length === 0 ? (
                    translate('Barkod eklenmemiş')
                  ) : (
                    <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
                      {p.barcodes.map((b) => (
                        <Chip key={b} size="small" label={b} />
                      ))}
                    </Stack>
                  )}
                </Field>
              </Grid>
              {p.notes && (
                <Grid size={12}>
                  <Field label={translate('Not')}>{p.notes}</Field>
                </Grid>
              )}
              <Grid size={12}>
                <Typography variant="caption" color="text.secondary">
                  {translate('{kisi} tarafından {tarih} günü eklendi · {n} hareket', { kisi: p.createdByName ?? '', tarih: fmtDate(p.createdAt.slice(0, 10)), n: s.movementCount })}{s.lastMovementAt ? translate(' · Son hareket {zaman}', { zaman: fmtDateTime(s.lastMovementAt) }) : ''}
                </Typography>
              </Grid>
            </Grid>
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 5 }}>
          <Stack spacing={2}>
            <SectionCard title={translate('Şubelere göre')}>
              {data.byBranch.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {translate('Bu ürün için henüz hareket yok.')}
                </Typography>
              ) : (
                data.byBranch.map((b) => (
                  <Stack key={b.branchId} direction="row" justifyContent="space-between" alignItems="center" spacing={2} sx={{ py: 0.5 }}>
                    <Typography variant="body2">{b.branchName}</Typography>
                    <Stack direction="row" spacing={1} alignItems="center">
                      {b.critical && <StatusBadge status="critical" label={translate('Kritik')} />}
                      <Typography variant="body2" sx={numCell}>
                        {showQty(b.quantity, p.unit, p.displayUnit)}
                      </Typography>
                    </Stack>
                  </Stack>
                ))
              )}
            </SectionCard>
            <SectionCard title={translate('Son giriş')}>
              {s.lastEntry ? (
                <>
                  <Typography variant="body2">
                    {fmtDate(s.lastEntry.entryDate)} · {fmtQty(s.lastEntry.quantity)} {s.lastEntry.unit}
                    {s.lastEntry.unitPrice !== null ? ` · ${fmtMoney(s.lastEntry.unitPrice)} / ${s.lastEntry.unit}` : ''}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {[s.lastEntry.supplierName, s.lastEntry.invoiceNo ? translate('Fatura {belge}', { belge: s.lastEntry.invoiceNo }) : null].filter(Boolean).join(' · ') || translate('Tedarikçi yazılmamış')}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {translate('Toplam {n} giriş', { n: s.entryCount })}
                  </Typography>
                </>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  {translate('Bu ürün için stok girişi yapılmamış.')}
                </Typography>
              )}
            </SectionCard>
            {p.nutrition && (
              <SectionCard title={translate('Besin değeri')} subtitle={translate('{olcu} için', { olcu: basisText(p.unit.family) ?? '' })}>
                <NutritionList values={p.nutrition} />
              </SectionCard>
            )}
          </Stack>
        </Grid>
      </Grid>
    </>
  );
}

function useTabRange() {
  const today = todayKey();
  const [range, setRange] = useState(() => ({ from: shiftDayKey(today, -89), to: today }));
  return { range, setRange, today };
}

function MovementsTab({ productId }: { productId: string }) {
  const { range, setRange, today } = useTabRange();
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  const filter = { productId, types: type || undefined, from: range.from, to: range.to };
  const list = useMovements({ ...filter, page }, range.from <= range.to);
  // Süzgeç ya da sayfa değişince önceki yanıt yalnız tür listesini besler, satırları yeni seçimin altında durmaz.
  const types = list.data?.types ?? [];
  const data = list.isPlaceholderData ? undefined : list.data;
  return (
    <>
      <Filters>
        <RangeFields
          range={range}
          onRange={(r) => {
            setRange(r);
            setPage(1);
          }}
          today={today}
        />
        <TextField
          select
          size="small"
          label={translate('Hareket türü')}
          value={types.some((x) => x.type === type) ? type : ''}
          onChange={(e) => {
            setType(e.target.value);
            setPage(1);
          }}
          sx={{ minWidth: 190 }}
        >
          <MenuItem value="">{translate('Bütün türler')}</MenuItem>
          {types.map((x) => (
            <MenuItem key={x.type} value={x.type}>
              {x.label}
            </MenuItem>
          ))}
        </TextField>
      </Filters>
      {(list.isPending || list.isPlaceholderData) && range.from <= range.to && <Loading />}
      <ErrorAlert error={list.error} />
      {data && (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(data.from)} – {fmtDate(data.to)} · {translate('{n} hareket', { n: data.count })}
            </Typography>
            <ExportButtons path={`/stock/movements/export${stockQs(filter)}`} name="urun-hareketleri" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title={translate('Bu aralıkta hareket yok')} text={translate('Tarih aralığını genişletin ya da süzgeçleri değiştirin.')} />
          ) : (
            <>
              <MovementTable items={data.items} showProduct={false} showBranch />
              <Pager page={data.page} pageSize={data.pageSize} count={data.count} onPage={setPage} />
            </>
          )}
        </>
      )}
    </>
  );
}

function EntriesTab({ productId }: { productId: string }) {
  const { range, setRange, today } = useTabRange();
  const [page, setPage] = useState(1);
  const filter = { productId, from: range.from, to: range.to };
  const list = useEntries({ ...filter, page }, range.from <= range.to);
  const data = list.data;
  return (
    <>
      <Filters>
        <RangeFields
          range={range}
          onRange={(r) => {
            setRange(r);
            setPage(1);
          }}
          today={today}
        />
      </Filters>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {data && (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(data.from)} – {fmtDate(data.to)} · {translate('{n} satır · {tutar}', { n: data.total.lineCount, tutar: stockAmount(data.total.amount) })}
            </Typography>
            <ExportButtons path={`/stock/entries/export${stockQs(filter)}`} name="urun-girisleri" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title={translate('Bu aralıkta giriş yok')} text={translate('Tarih aralığını genişletin ya da stok girişi ekranından yeni giriş yapın.')} />
          ) : (
            <>
              <TableContainer component={Card}>
                <Table size="small" aria-label={translate('Ürünün stok girişleri')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Gün')}</TableCell>
                      <TableCell>{translate('Depo')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Tedarikçi')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Fatura no')}</TableCell>
                      <TableCell align="right">{translate('Miktar')}</TableCell>
                      <TableCell align="right">{translate('Birim fiyat')}</TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {translate('Fiyat değişimi')}
                      </TableCell>
                      <TableCell align="right">{translate('Tutar')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.items.map((e) => {
                      const change = costChangePct(e.previousCost, e.baseCost);
                      return (
                        <TableRow key={e.id} hover sx={e.status === 'CANCELLED' ? { opacity: 0.55 } : undefined}>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            {fmtDate(e.entryDate)}
                            {e.status === 'CANCELLED' && (
                              <Typography variant="caption" color="error" display="block">
                                {translate('İptal edildi')}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell>
                            {e.warehouseName}
                            <Typography variant="caption" color="text.secondary" display="block">
                              {e.branchName}
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{e.supplierName ?? '–'}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{e.invoiceNo ?? '–'}</TableCell>
                          <TableCell align="right" sx={numCell}>
                            {fmtQty(e.quantity)} {e.unit}
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            <Money v={e.unitPrice} />
                          </TableCell>
                          <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' }, color: change !== null && change > 0 ? 'error.main' : undefined }}>
                            {change === null ? '–' : `${change > 0 ? '+' : ''}%${fmtQty(change)}`}
                          </TableCell>
                          <TableCell align="right" sx={numCell}>
                            <Money v={e.lineTotal} />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
              <Pager page={data.page} pageSize={data.pageSize} count={data.count} onPage={setPage} />
            </>
          )}
        </>
      )}
    </>
  );
}

function LevelsTab({ data }: { data: ProductDetail }) {
  const p = data.product;
  if (data.levels.length === 0) return <EmptyState title={translate('Bu ürün hiçbir depoda yok')} text={translate('İlk stok girişi ya da açılış miktarıyla depo bakiyesi oluşur.')} />;
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={translate('Depo bakiyeleri')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Depo')}</TableCell>
            <TableCell>{translate('Şube')}</TableCell>
            <TableCell align="right">{translate('Miktar')}</TableCell>
            <TableCell align="right">{translate('Stok değeri')}</TableCell>
            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Son hareket')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.levels.map((l) => (
            <TableRow key={l.warehouseId} hover>
              <TableCell>
                {l.warehouseName}
                {l.isSales && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    {translate('Satış deposu')}
                  </Typography>
                )}
              </TableCell>
              <TableCell>{l.branchName}</TableCell>
              <TableCell align="right" sx={{ ...numCell, color: l.quantity < 0 ? 'error.main' : undefined }}>
                {showQty(l.quantity, p.unit, p.displayUnit)}
              </TableCell>
              <TableCell align="right" sx={numCell}>
                <Money v={l.stockValue} />
              </TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{l.updatedAt ? fmtDateTime(l.updatedAt) : '–'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export function StockProductDetailPage() {
  const { id } = useParams();
  const detail = useProduct(id);
  const [tabRaw, setTab] = useUrlParam('sekme', 'ozet');
  const tab = TABS.some((t) => t.key === tabRaw) ? tabRaw : 'ozet';
  const [editing, setEditing] = useState(false);
  const data = detail.data;
  return (
    <>
      <Link component={RouterLink} to={STOCK_PATHS.products} underline="hover" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, mb: 1, fontSize: 14 }}>
        <ArrowBackIcon fontSize="inherit" />{' '}{translate('Ürün kartları')}
      </Link>
      {detail.isPending && <Loading />}
      <ErrorAlert error={detail.error} />
      {data && id && (
        <>
          <PageHeader
            title={data.product.name}
            subtitle={`${data.product.code} · ${data.product.category.name} · ${data.product.typeLabel}${data.product.archived ? translate(' · Arşivli') : ''}`}
            action={
              data.canManage &&
              !data.product.archived && (
                <Button variant="outlined" onClick={() => setEditing(true)}>
                  {translate('Kartı düzenle')}
                </Button>
              )
            }
          />
          <Tabs value={tab} onChange={(_, v: string) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Ürün ayrıntısı')}>
            {TABS.map((t) => (
              <Tab key={t.key} value={t.key} label={translate(t.label)} />
            ))}
          </Tabs>
          {tab === 'ozet' && <Summary data={data} />}
          {tab === 'grafik' && <ProductTimelineTab product={data.product} />}
          {tab === 'hareketler' && <MovementsTab productId={id} />}
          {tab === 'girisler' && <EntriesTab productId={id} />}
          {tab === 'depolar' && <LevelsTab data={data} />}
          {tab === 'maliyet' && <ProductCostTab product={data.product} />}
          {editing && <ProductDialog product={data.product} businessId={data.product.businessId} onClose={() => setEditing(false)} />}
        </>
      )}
    </>
  );
}
