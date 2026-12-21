/**
 * Ürün ayrıntısı: özet (bakiye, değer, kart bilgileri), zaman grafiği,
 * hareketler, girişler ve depo bakiyeleri sekmeleri.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Box, Button, Card, Chip, Grid, Link, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { costChangePct, fmtQty, fmtUnitCost, type ProductDetail, showQty, STOCK_PATHS, stockQs, useEntries, useMovements, useProduct } from '../../../lib/stock';
import { ExportButtons, Filters, Money, numCell, Pager, RangeFields, shiftDayKey, todayKey, useUrlParam } from './common';
import { MovementTable } from './MovementsPage';
import { ProductCostTab } from './ProductCostTab';
import { ProductDialog } from './ProductsPage';
import { ProductTimelineTab } from './ProductTimelineChart';

const TABS = [
  { key: 'ozet', label: 'Özet' },
  { key: 'grafik', label: 'Zaman grafiği' },
  { key: 'hareketler', label: 'Hareketler' },
  { key: 'girisler', label: 'Girişler' },
  { key: 'depolar', label: 'Depo bakiyeleri' },
  { key: 'maliyet', label: 'Maliyet' },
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
  const p = data.product;
  const s = data.summary;
  return (
    <>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Toplam miktar" value={showQty(s.quantity, p.unit, p.displayUnit)} note={p.displayUnit ? `${fmtQty(s.quantity)} ${p.unit.abbreviation}` : undefined} trend={s.critical ? 'bad' : 'neutral'} change={s.critical ? 'Kritik seviyede' : undefined} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Stok değeri" value={s.stockValue === null ? '–' : fmtMoney(s.stockValue)} note="Son alış fiyatıyla" />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Son alış fiyatı" value={p.lastCost === null ? '–' : `${fmtUnitCost(p.lastCost)} / ${p.unit.abbreviation}`} note={p.lastCostAt ? fmtDate(p.lastCostAt) : 'Fiyatlı giriş yok'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Son 30 gün zayi" value={`${fmtQty(s.waste30.quantity)} ${p.unit.abbreviation}`} note={`${s.waste30.count} kayıt · ${fmtMoney(s.waste30.cost)}`} />
        </Grid>
      </Grid>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 7 }}>
          <SectionCard title="Kart bilgileri">
            <Grid container columnSpacing={3}>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Stok kodu">{p.code}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Kategori">{p.category.name}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Tip">{p.typeLabel}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Stok birimi">
                  {p.unit.name} ({p.unit.abbreviation})
                </Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Gösterim birimi">{p.displayUnit ? `${p.displayUnit.name} (${p.displayUnit.abbreviation})` : 'Stok birimiyle aynı'}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Marka">{p.brand ?? '–'}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Kritik seviye">{p.criticalLevel === null ? 'Tanımlı değil' : showQty(p.criticalLevel, p.unit, p.displayUnit)}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Azami seviye">{p.maxLevel === null ? 'Tanımlı değil' : showQty(p.maxLevel, p.unit, p.displayUnit)}</Field>
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <Field label="Liste fiyatı">{p.listPrice === null ? '–' : `${fmtMoney(p.listPrice)} / ${p.unit.abbreviation}`}</Field>
              </Grid>
              <Grid size={12}>
                <Field label="Barkodlar">
                  {p.barcodes.length === 0 ? (
                    'Barkod eklenmemiş'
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
                  <Field label="Not">{p.notes}</Field>
                </Grid>
              )}
              <Grid size={12}>
                <Typography variant="caption" color="text.secondary">
                  {p.createdByName} tarafından {fmtDate(p.createdAt.slice(0, 10))} günü eklendi · {s.movementCount} hareket{s.lastMovementAt ? ` · Son hareket ${fmtDateTime(s.lastMovementAt)}` : ''}
                </Typography>
              </Grid>
            </Grid>
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 5 }}>
          <Stack spacing={2}>
            <SectionCard title="Şubelere göre">
              {data.byBranch.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Bu ürün için henüz hareket yok.
                </Typography>
              ) : (
                data.byBranch.map((b) => (
                  <Stack key={b.branchId} direction="row" justifyContent="space-between" alignItems="center" spacing={2} sx={{ py: 0.5 }}>
                    <Typography variant="body2">{b.branchName}</Typography>
                    <Stack direction="row" spacing={1} alignItems="center">
                      {b.critical && <StatusBadge status="critical" label="Kritik" />}
                      <Typography variant="body2" sx={numCell}>
                        {showQty(b.quantity, p.unit, p.displayUnit)}
                      </Typography>
                    </Stack>
                  </Stack>
                ))
              )}
            </SectionCard>
            <SectionCard title="Son giriş">
              {s.lastEntry ? (
                <>
                  <Typography variant="body2">
                    {fmtDate(s.lastEntry.entryDate)} · {fmtQty(s.lastEntry.quantity)} {s.lastEntry.unit}
                    {s.lastEntry.unitPrice !== null ? ` · ${fmtMoney(s.lastEntry.unitPrice)} / ${s.lastEntry.unit}` : ''}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {[s.lastEntry.supplierName, s.lastEntry.invoiceNo ? `Fatura ${s.lastEntry.invoiceNo}` : null].filter(Boolean).join(' · ') || 'Tedarikçi yazılmamış'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Toplam {s.entryCount} giriş
                  </Typography>
                </>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  Bu ürün için stok girişi yapılmamış.
                </Typography>
              )}
            </SectionCard>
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
  const filter = { productId, from: range.from, to: range.to };
  const list = useMovements({ ...filter, page }, range.from <= range.to);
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
              {fmtDate(data.from)} – {fmtDate(data.to)} · {data.count} hareket
            </Typography>
            <ExportButtons path={`/stock/movements/export${stockQs(filter)}`} name="urun-hareketleri" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title="Bu aralıkta hareket yok" text="Tarih aralığını genişletin." />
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
              {fmtDate(data.from)} – {fmtDate(data.to)} · {data.total.lineCount} satır · {fmtMoney(data.total.amount)}
            </Typography>
            <ExportButtons path={`/stock/entries/export${stockQs(filter)}`} name="urun-girisleri" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title="Bu aralıkta giriş yok" text="Tarih aralığını genişletin ya da stok girişi ekranından yeni giriş yapın." />
          ) : (
            <>
              <TableContainer component={Card}>
                <Table size="small" aria-label="Ürünün stok girişleri">
                  <TableHead>
                    <TableRow>
                      <TableCell>Gün</TableCell>
                      <TableCell>Depo</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Tedarikçi</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Fatura no</TableCell>
                      <TableCell align="right">Miktar</TableCell>
                      <TableCell align="right">Birim fiyat</TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        Fiyat değişimi
                      </TableCell>
                      <TableCell align="right">Tutar</TableCell>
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
                                İptal edildi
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
  if (data.levels.length === 0) return <EmptyState title="Bu ürün hiçbir depoda yok" text="İlk stok girişi ya da açılış miktarıyla depo bakiyesi oluşur." />;
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label="Depo bakiyeleri">
        <TableHead>
          <TableRow>
            <TableCell>Depo</TableCell>
            <TableCell>Şube</TableCell>
            <TableCell align="right">Miktar</TableCell>
            <TableCell align="right">Stok değeri</TableCell>
            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Son hareket</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.levels.map((l) => (
            <TableRow key={l.warehouseId} hover>
              <TableCell>
                {l.warehouseName}
                {l.isSales && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    Satış deposu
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
        <ArrowBackIcon fontSize="inherit" /> Ürün kartları
      </Link>
      {detail.isPending && <Loading />}
      <ErrorAlert error={detail.error} />
      {data && id && (
        <>
          <PageHeader
            title={data.product.name}
            subtitle={`${data.product.code} · ${data.product.category.name} · ${data.product.typeLabel}${data.product.archived ? ' · Arşivli' : ''}`}
            action={
              data.canManage &&
              !data.product.archived && (
                <Button variant="outlined" onClick={() => setEditing(true)}>
                  Kartı düzenle
                </Button>
              )
            }
          />
          <Tabs value={tab} onChange={(_, v: string) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile aria-label="Ürün ayrıntısı">
            {TABS.map((t) => (
              <Tab key={t.key} value={t.key} label={t.label} />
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
