/**
 * Tedarikçi fiyatları: her tedarikçinin ürüne belirli günler için verdiği
 * anlaşma ya da teklif fiyatı ve aynı ürünü verenlerin kıyası. Fiyatlar KDV
 * hariçtir. Sözleşme: docs/sozlesme/tedarikci-fiyat-ve-siparis-postasi.md
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { fmtDate, fmtPct } from '../../../lib/format';
import { apiCode, apiDetails, type PriceComparison, PURCHASE_INVALIDATE, type SupplierPrice, type SupplierPriceStatus, unitPriceInput, unitPriceOf, usePriceComparison, useSupplierPrices } from '../../../lib/purchasing';
import { fmtUnitCost, type LookupProduct, stockQs, type UnitRef, useProductLookup } from '../../../lib/stock';
import { DayField, Filters, ImportDialog, MoneyField, ProductPicker, SearchField, todayKey, unitsOfFamily, useUrlParam } from '../stock/common';
import { type Column, ResponsiveTable, SectionBar, SupplierSelect, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';
import { QuoteRequestDialog } from './QuoteRequestDialog';
import { t, tx } from '../../../i18n';

const STATUS_FILTERS: { key: SupplierPriceStatus | 'ALL'; label: string }[] = [
  { key: 'ACTIVE', label: tx('Geçerli olanlar') },
  { key: 'UPCOMING', label: tx('Başlayacaklar') },
  { key: 'EXPIRED', label: tx('Süresi geçenler') },
  { key: 'ALL', label: tx('Tümü') },
];

/** Fiyat listesi dosyasının sütunları (sunucudaki PRICE_COLUMNS ile aynı). */
const PRICE_COLUMNS = [
  { key: 'code', header: tx('Stok kodu') },
  { key: 'supplierCode', header: tx('Tedarikçi ürün kodu') },
  { key: 'barcode', header: tx('Barkod') },
  { key: 'name', header: tx('Ürün adı') },
  { key: 'unit', header: tx('Birim') },
  { key: 'unitPrice', header: tx('Birim fiyat (TL, KDV hariç)') },
  { key: 'note', header: tx('Not') },
];

const perUnit = (price: number | null, unit: string) => (price === null ? '–' : `${fmtUnitCost(price)} / ${unit}`);
const periodText = ({ validFrom: from, validTo: to, status }: Pick<SupplierPrice, 'validFrom' | 'validTo' | 'status'>) =>
  to
    ? `${fmtDate(from)} – ${fmtDate(to)}`
    : status === 'UPCOMING'
      ? t('{tarih} gününden itibaren, süresiz', { tarih: fmtDate(from) })
      : t('{tarih} gününden beri, süresiz', { tarih: fmtDate(from) });

export function PricesTab({ ctx }: { ctx: PurchasingCtx }) {
  const { meta } = ctx;
  const [view, setView] = useUrlParam('gorunum');
  const compare = view === 'karsilastir';
  const [supplierId, setSupplierId] = useUrlParam('tedarikci');
  const [text, setText] = useUrlParam('ara');
  const [status, setStatus] = useUrlParam('durum', 'ACTIVE');
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState<SupplierPrice | null>(null);
  const [removing, setRemoving] = useState<SupplierPrice | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const suppliers = meta.suppliers.filter((s) => !ctx.businessId || s.businessId === ctx.businessId);
  const supplier = suppliers.some((s) => s.id === supplierId) ? supplierId : '';
  const filter = STATUS_FILTERS.some((s) => s.key === status) ? (status as SupplierPriceStatus | 'ALL') : 'ACTIVE';
  const list = useSupplierPrices({ businessId: ctx.businessId, supplierId: supplier || undefined, q: text.trim() || undefined, status: filter }, !compare);
  const offers = usePriceComparison({ businessId: ctx.businessId, supplierId: supplier || undefined }, compare);
  const remove = usePurchaseMutation((api, id: string) => api.delete(`/purchasing/prices/${id}`));
  const writable = meta.businesses.filter((b) => b.canManage && (!ctx.businessId || b.id === ctx.businessId));

  const columns: Column<SupplierPrice>[] = [
    { id: 'product', header: t('Ürün'), primary: true, cell: (r) => <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.product.name}</Typography> },
    { id: 'supplier', header: t('Tedarikçi'), cell: (r) => (r.supplier.archived ? t('{ad} (arşivde)', { ad: r.supplier.name }) : r.supplier.name) },
    {
      id: 'price',
      header: t('Fiyat'),
      align: 'right',
      cell: (r) => (
        <>
          {perUnit(r.unitPrice, r.unit.abbreviation)}
          {r.unit.id !== r.baseUnit.id && r.basePrice !== null && (
            <Typography variant="caption" color="text.secondary" display="block">
              {perUnit(r.basePrice, r.baseUnit.abbreviation)}
            </Typography>
          )}
        </>
      ),
    },
    {
      id: 'period',
      header: t('Geçerlilik'),
      cell: (r) => (
        <>
          <Typography variant="body2" sx={{ minWidth: { sm: 150 } }}>
            {periodText(r)}
          </Typography>
          <PriceState row={r} />
        </>
      ),
    },
    ...(list.data?.items.some((r) => r.note) ? [{ id: 'note', header: t('Not'), cell: (r: SupplierPrice) => r.note ?? '–' }] : []),
    ...(list.data?.items.some((r) => r.canManage)
      ? [
          {
            id: 'edit',
            header: t('İşlem|eylem'),
            cell: (r: SupplierPrice) =>
              r.canManage ? (
                <Stack direction="row" spacing={0.5}>
                  <Button size="small" onClick={() => setEditing(r)} aria-label={t('{tedarikci} {urun} fiyatını düzenle', { tedarikci: r.supplier.name, urun: r.product.name })}>
                    {t('Düzenle')}
                  </Button>
                  <Button size="small" color="error" onClick={() => setRemoving(r)} aria-label={t('{tedarikci} {urun} fiyatını sil', { tedarikci: r.supplier.name, urun: r.product.name })}>
                    {t('Sil')}
                  </Button>
                </Stack>
              ) : (
                '–'
              ),
          },
        ]
      : []),
  ];

  return (
    <Box>
      <SectionBar title={t('Tedarikçi fiyatları')}>
        <ToggleButtonGroup exclusive size="small" value={compare ? 'karsilastir' : 'liste'} onChange={(_, v: string | null) => v && setView(v === 'liste' ? '' : v)} aria-label={t('Görünüm')}>
          <ToggleButton sx={{ minHeight: 44, px: 2 }} value="liste">{t('Fiyat listesi')}</ToggleButton>
          <ToggleButton sx={{ minHeight: 44, px: 2 }} value="karsilastir">{t('Karşılaştır')}</ToggleButton>
        </ToggleButtonGroup>
        {writable.length > 0 && meta.acceptsQuoteRequest && (
          <Button variant="outlined" onClick={() => setAsking(true)}>
            {t('Teklif iste')}
          </Button>
        )}
        {writable.length > 0 && meta.acceptsPriceImport && (
          <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setImporting(true)}>
            {t('Dosyadan al')}
          </Button>
        )}
        {writable.length > 0 && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
            {t('Fiyat ekle')}
          </Button>
        )}
      </SectionBar>
      <Filters>
        <SupplierSelect suppliers={suppliers} value={supplier} onChange={setSupplierId} allLabel={t('Bütün tedarikçiler')} />
        <SearchField value={text} onChange={setText} placeholder={t('Ürün ya da tedarikçi')} />
        {!compare && (
          <TextField select size="small" label={t('Durum')} value={filter} onChange={(e) => setStatus(e.target.value)}>
            {STATUS_FILTERS.map((s) => (
              <MenuItem key={s.key} value={s.key}>
                {t(s.label)}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Filters>
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {compare ? (
        !ctx.businessId ? (
          <EmptyState title={t('İşletme seçin')} text={t('Tedarikçi fiyatları işletme içinde karşılaştırılır.')} />
        ) : offers.isPending ? (
          <Loading label={t('Fiyatlar karşılaştırılıyor')} />
        ) : offers.isError || !offers.data ? (
          <ErrorAlert error={offers.error} onRetry={() => void offers.refetch()} />
        ) : (
          <CompareList data={offers.data} text={text} />
        )
      ) : list.isPending ? (
        <Loading label={t('Fiyatlar yükleniyor')} />
      ) : list.isError || !list.data ? (
        <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data.items.length ? (
        <EmptyState
          title={text || supplier || filter !== 'ACTIVE' ? t('Bu süzgece uyan fiyat yok') : t('Geçerli tedarikçi fiyatı yok')}
          text={t('Tedarikçinin verdiği fiyatı yazın; siparişe kendiliğinden gelir ve en ucuz tedarikçi görünür.')}
        />
      ) : (
        <>
          <ResponsiveTable label={t('Tedarikçi fiyatları')} rows={list.data.items} columns={columns} rowKey={(r) => r.id} />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {list.data.truncated ? t('{n} fiyatın ilk {m} satırı görünüyor; aramayı daraltın.', { n: list.data.count, m: list.data.items.length }) + ' ' : ''}
            {t('Fiyatlar KDV hariçtir.')}
          </Typography>
        </>
      )}
      {asking && <QuoteRequestDialog ctx={ctx} businesses={writable} onClose={() => setAsking(false)} />}
      {importing && <ImportPricesDialog ctx={ctx} businesses={writable} supplierId={supplier} onClose={() => setImporting(false)} />}
      {adding && (
        <AddPricesDialog
          ctx={ctx}
          businesses={writable}
          supplierId={supplier}
          onClose={() => setAdding(false)}
          onSaved={(n) => {
            setAdding(false);
            setNotice(t('{n} fiyat kaydedildi.', { n }));
          }}
          onFix={(id) => {
            const row = list.data?.items.find((r) => r.id === id);
            if (!row) return false;
            setAdding(false);
            setEditing(row);
            return true;
          }}
        />
      )}
      {editing && (
        <EditPriceDialog
          key={editing.id}
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice(t('Fiyat güncellendi.'));
          }}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        title={t('Fiyatı sil')}
        text={removing ? t('{tedarikci} tedarikçisinin {urun} fiyatı silinir. Yazılmış siparişlerin fiyatı değişmez.', { tedarikci: removing.supplier.name, urun: removing.product.name }) : ''}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => {
          remove.reset();
          setRemoving(null);
        }}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => {
              setRemoving(null);
              setNotice(t('Fiyat silindi.'));
            },
          })
        }
      />
    </Box>
  );
}

function PriceState({ row }: { row: SupplierPrice }) {
  if (row.status === 'EXPIRED') return <StatusBadge status="locked" label={t('Süresi geçti')} />;
  if (row.status === 'UPCOMING') return <StatusBadge status="info" label={t('Henüz başlamadı')} />;
  if (!row.current) return <StatusBadge status="info" label={t('Yerine yeni fiyat geçti')} />;
  return null;
}

/** Ürün başına teklifler, ucuzdan pahalıya; en uygunu yazıyla da belirtilir. */
function CompareList({ data, text }: { data: PriceComparison; text: string }) {
  const q = text.trim().toLocaleLowerCase('tr');
  const items = data.items.filter((i) => !q || i.product.name.toLocaleLowerCase('tr').includes(q) || (i.product.code ?? '').toLocaleLowerCase('tr').includes(q) || i.offers.some((o) => o.supplierName.toLocaleLowerCase('tr').includes(q)));
  if (!items.length) return <EmptyState title={data.items.length ? t('Bu süzgece uyan fiyat yok') : t('Karşılaştırılacak fiyat yok')} text={t('En az iki tedarikçinin aynı ürüne verdiği fiyat girilince en uygunu burada görünür.')} />;
  return (
    <Stack spacing={1.5}>
      {items.map((i) => (
        <Card key={i.product.id} variant="outlined" component="section" aria-label={i.product.name} sx={{ p: 2 }}>
          <Stack direction="row" columnGap={2} useFlexGap flexWrap="wrap" alignItems="baseline" justifyContent="space-between">
            <Typography component="h3" sx={{ fontWeight: 600 }}>
              {i.product.name}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {i.lastCost !== null ? t('Son alış {fiyat}', { fiyat: perUnit(i.lastCost, i.unit.abbreviation) }) : t('Henüz alınmadı')}
            </Typography>
          </Stack>
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
            {i.offers.map((o) => (
              <Box
                component="li"
                key={o.priceId}
                sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr auto', sm: '2fr 1.5fr 1.2fr 1fr' }, columnGap: 2, py: 0.75, borderTop: 1, borderColor: 'divider', alignItems: 'baseline' }}
              >
                <Typography variant="body2" sx={{ fontWeight: i.comparable && o.best ? 600 : 400, overflowWrap: 'anywhere' }}>
                  {o.supplierName}
                </Typography>
                <Typography variant="body2" sx={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: i.comparable && o.best ? 600 : 400 }}>
                  {o.basePrice === null ? perUnit(o.unitPrice, o.unit) : perUnit(o.basePrice, i.unit.abbreviation)}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {o.basePrice === null ? t('Birimi çevrilemiyor') : !i.comparable ? t('Tek teklif') : o.best ? t('En uygun') : o.diffPct ? t('{oran} pahalı', { oran: fmtPct(o.diffPct) }) : ''}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'right' }}>
                  {o.validTo ? t('{tarih} gününe kadar', { tarih: fmtDate(o.validTo) }) : t('Süresiz')}
                </Typography>
              </Box>
            ))}
          </Box>
        </Card>
      ))}
      {data.truncated && (
        <Typography variant="caption" color="text.secondary">
          {t('Liste uzun olduğu için hepsi görünmüyor; tedarikçi seçerek daraltın.')}
        </Typography>
      )}
    </Stack>
  );
}

interface PriceLine {
  key: number;
  productId: string;
  unitId: string;
  price: string;
}
let seq = 0;
const newPrice = (): PriceLine => ({ key: ++seq, productId: '', unitId: '', price: '' });

function UnitSelect({ product, units, value, onChange, label }: { product?: LookupProduct; units: UnitRef[]; value: string; onChange(id: string): void; label: string }) {
  const options = product ? unitsOfFamily(units, product.family, product.displayUnitId ?? product.unitId) : [];
  return (
    <TextField select size="small" fullWidth label={label} value={options.some((u) => u.id === value) ? value : ''} onChange={(e) => onChange(e.target.value)} disabled={!product}>
      {options.map((u) => (
        <MenuItem key={u.id} value={u.id}>
          {u.abbreviation}
        </MenuItem>
      ))}
    </TextField>
  );
}

function AddPricesDialog({
  ctx,
  businesses,
  supplierId: initial,
  onClose,
  onSaved,
  onFix,
}: {
  ctx: PurchasingCtx;
  businesses: { id: string; name: string }[];
  supplierId: string;
  onClose(): void;
  onSaved(count: number): void;
  /** Aynı gün başlayan kaydı düzeltmeye açar; listede yoksa false. */
  onFix(id: string): boolean;
}) {
  const first = ctx.meta.suppliers.find((s) => s.id === initial && businesses.some((b) => b.id === s.businessId));
  const [businessId, setBusinessId] = useState(first?.businessId ?? (businesses.length === 1 ? businesses[0].id : ''));
  const [supplierId, setSupplierId] = useState(first?.id ?? '');
  const [from, setFrom] = useState(todayKey());
  const [to, setTo] = useState('');
  const [lines, setLines] = useState<PriceLine[]>(() => [newPrice()]);
  const [formError, setFormError] = useState<string | null>(null);
  const [notListed, setNotListed] = useState(false);
  const lookup = useProductLookup(businessId || undefined, !!businessId);
  const save = usePurchaseMutation((api, body: object) => api.post<{ items: SupplierPrice[] }>('/purchasing/prices', body));
  const products = lookup.data?.items ?? [];
  const set = (key: number, patch: Partial<PriceLine>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const clash = apiCode(save.error) === 'SUPPLIER_PRICE_EXISTS' ? apiDetails<{ priceIds?: string[] }>(save.error)?.priceIds?.[0] : undefined;

  const submit = () => {
    setFormError(null);
    setNotListed(false);
    if (!businessId) return setFormError(t('İşletmeyi seçin.'));
    if (!supplierId) return setFormError(t('Tedarikçiyi seçin.'));
    if (!from) return setFormError(t('Fiyatın başlayacağı günü seçin.'));
    if (to && to < from) return setFormError(t('Son gün, başlangıçtan önce olamaz.'));
    const filled = lines.filter((l) => l.productId || l.price.trim());
    if (!filled.length) return setFormError(t('En az bir ürün ekleyin.'));
    const out = [];
    const seen = new Set<string>();
    for (const [n, l] of filled.entries()) {
      if (!l.productId) return setFormError(t('{sira}. satırda ürün seçin.', { sira: n + 1 }));
      if (seen.has(l.productId)) return setFormError(t('{sira}. satırdaki ürün listede iki kez var.', { sira: n + 1 }));
      seen.add(l.productId);
      const unitPrice = unitPriceOf(l.price);
      if (unitPrice === null) return setFormError(t('{sira}. satırda fiyat geçersiz. Bin beş yüz için 1500 ya da 1.500,00 yazın.', { sira: n + 1 }));
      out.push({ productId: l.productId, unitId: l.unitId, unitPrice });
    }
    save.mutate({ businessId, supplierId, validFrom: from, validTo: to || null, lines: out }, { onSuccess: (r) => onSaved(r.items.length) });
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="fiyat-ekle">
      <DialogTitle id="fiyat-ekle">{t('Tedarikçi fiyatı ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {businesses.length > 1 && (
              <TextField
                select
                size="small"
                label={t('İşletme')}
                value={businessId}
                onChange={(e) => {
                  setBusinessId(e.target.value);
                  setSupplierId('');
                  setLines([newPrice()]);
                }}
                sx={{ gridColumn: '1 / -1' }}
              >
                {businesses.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <Box sx={{ gridColumn: '1 / -1' }}>
              <SupplierSelect suppliers={ctx.meta.suppliers.filter((s) => s.businessId === businessId)} value={supplierId} onChange={setSupplierId} required fullWidth />
            </Box>
            <DayField label={t('İlk gün')} value={from} onChange={setFrom} required fullWidth />
            <Box>
              <DayField label={t('Son gün')} value={to} onChange={setTo} min={from} fullWidth />
              <Typography variant="caption" color="text.secondary">
                {t('Boşsa süresiz sürer.')}
              </Typography>
            </Box>
          </Box>
          {lookup.isError ? (
            <ErrorAlert error={lookup.error} onRetry={() => void lookup.refetch()} />
          ) : businessId && lookup.isPending ? (
            <Loading label={t('Ürünler yükleniyor')} rows={1} />
          ) : (
            lines.map((l, n) => (
              <Box key={l.key} role="group" aria-label={t('{sira}. satır', { sira: n + 1 })} sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr auto', sm: '2.4fr 1fr 1.2fr auto' }, alignItems: 'start' }}>
                <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
                  <ProductPicker fullWidth label={t('{sira}. ürün', { sira: n + 1 })} products={products} value={l.productId} onChange={(p) => set(l.key, { productId: p?.id ?? '', unitId: p ? (p.displayUnitId ?? p.unitId) : '' })} />
                </Box>
                <UnitSelect label={t('{sira}. satır birim', { sira: n + 1 })} product={products.find((p) => p.id === l.productId)} units={lookup.data?.units ?? []} value={l.unitId} onChange={(unitId) => set(l.key, { unitId })} />
                <MoneyField fullWidth label={t('{sira}. satır birim fiyat', { sira: n + 1 })} value={l.price} onChange={(price) => set(l.key, { price })} />
                <IconButton aria-label={t('{sira}. satırı sil', { sira: n + 1 })} disabled={lines.length < 2} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}>
                  <DeleteOutlineIcon />
                </IconButton>
              </Box>
            ))
          )}
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
            <Button size="small" startIcon={<AddIcon />} disabled={!businessId || lines.length >= 300} onClick={() => setLines((all) => [...all, newPrice()])}>
              {t('Satır ekle')}
            </Button>
            <Typography variant="caption" color="text.secondary">
              {t('Fiyatları KDV hariç yazın.')}
            </Typography>
          </Stack>
          {formError && <Alert severity="warning">{formError}</Alert>}
          <ErrorAlert error={save.error} />
          {clash && !notListed && (
            <Box>
              <Button size="small" variant="outlined" onClick={() => setNotListed(!onFix(clash))}>
                {t('Var olan fiyatı düzelt')}
              </Button>
            </Box>
          )}
          {notListed && <Alert severity="info">{t('Var olan fiyat şu anki süzgeçte görünmüyor. Bu pencereyi kapatıp durum süzgecini "Tümü" yapın.')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Önce tedarikçi ve geçerlilik günleri sorulur, sonra dosya okunup önizlenir. */
function ImportPricesDialog({ ctx, businesses, supplierId: initial, onClose }: { ctx: PurchasingCtx; businesses: { id: string; name: string }[]; supplierId: string; onClose(): void }) {
  const first = ctx.meta.suppliers.find((s) => s.id === initial && businesses.some((b) => b.id === s.businessId));
  const [businessId, setBusinessId] = useState(first?.businessId ?? (businesses.length === 1 ? businesses[0].id : ''));
  const [supplierId, setSupplierId] = useState(first?.id ?? '');
  const [from, setFrom] = useState(todayKey());
  const [to, setTo] = useState('');
  const [ready, setReady] = useState(false);
  const supplier = ctx.meta.suppliers.find((s) => s.id === supplierId);
  if (ready && supplier)
    return (
      <ImportDialog
        title={t('{ad} fiyat listesini al', { ad: supplier.name })}
        intro={t('Ürünler stok kodu, barkod ya da adla bulunur; bu tedarikçinin faturalarından öğrenilen adlar ve kodlar da tanınır. Listeyi tedarikçiye doldurtmak için şablonu indirip gönderin.')}
        columns={PRICE_COLUMNS}
        required={['unitPrice']}
        endpoint="/purchasing/prices/import"
        body={{ businessId, supplierId, validFrom: from, validTo: to || null }}
        templatePath={`/purchasing/prices/template${stockQs({ businessId, supplierId, format: 'xlsx' })}`}
        templateName="tedarikci-fiyat-listesi.xlsx"
        invalidate={PURCHASE_INVALIDATE}
        onClose={onClose}
      />
    );
  const badRange = !!to && to < from;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="fiyat-dosya">
      <DialogTitle id="fiyat-dosya">{t('Fiyat listesini dosyadan al')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {businesses.length > 1 && (
            <TextField select size="small" label={t('İşletme')} value={businessId} onChange={(e) => { setBusinessId(e.target.value); setSupplierId(''); }}>
              {businesses.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <SupplierSelect suppliers={ctx.meta.suppliers.filter((s) => s.businessId === businessId)} value={supplierId} onChange={setSupplierId} required fullWidth />
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <DayField label={t('İlk gün')} value={from} onChange={setFrom} required fullWidth />
            <Box>
              <DayField label={t('Son gün')} value={to} onChange={setTo} min={from} fullWidth />
              <Typography variant="caption" color="text.secondary">
                {t('Boşsa süresiz sürer.')}
              </Typography>
            </Box>
          </Box>
          {badRange && <Alert severity="warning">{t('Son gün, başlangıçtan önce olamaz.')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!supplier || !from || badRange} onClick={() => setReady(true)}>
          {t('Dosya seçmeye geç')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function EditPriceDialog({ row, onClose, onSaved }: { row: SupplierPrice; onClose(): void; onSaved(): void }) {
  const [unitId, setUnitId] = useState(row.unit.id);
  const [price, setPrice] = useState(unitPriceInput(row.unitPrice));
  const [from, setFrom] = useState(row.validFrom);
  const [to, setTo] = useState(row.validTo ?? '');
  const [note, setNote] = useState(row.note ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const lookup = useProductLookup(row.businessId);
  const save = usePurchaseMutation((api, body: object) => api.put<SupplierPrice>(`/purchasing/prices/${row.id}`, body));
  const product = lookup.data?.items.find((p) => p.id === row.product.id);
  const submit = () => {
    setFormError(null);
    const unitPrice = unitPriceOf(price);
    if (unitPrice === null) return setFormError(t('Fiyat geçersiz. Bin beş yüz için 1500 ya da 1.500,00 yazın.'));
    if (!from) return setFormError(t('Fiyatın başlayacağı günü seçin.'));
    if (to && to < from) return setFormError(t('Son gün, başlangıçtan önce olamaz.'));
    save.mutate({ ...(unitId !== row.unit.id ? { unitId } : {}), unitPrice, validFrom: from, validTo: to || null, note: note.trim() || null }, { onSuccess: onSaved });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="fiyat-duzenle">
      <DialogTitle id="fiyat-duzenle">{t('Fiyatı düzenle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography>
            {row.product.name} · {row.supplier.name}
          </Typography>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: '1fr 1fr' }}>
            <MoneyField label={t('Birim fiyat')} value={price} onChange={setPrice} helperText={t('KDV hariç')} />
            {product ? <UnitSelect label={t('Birim')} product={product} units={lookup.data?.units ?? []} value={unitId} onChange={(id) => { setUnitId(id); setPrice(id === row.unit.id ? unitPriceInput(row.unitPrice) : ''); }} /> : <TextField size="small" label={t('Birim')} value={row.unit.abbreviation} disabled />}
            <DayField label={t('İlk gün')} value={from} onChange={setFrom} required fullWidth />
            <DayField label={t('Son gün')} value={to} onChange={setTo} min={from} fullWidth />
          </Box>
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline slotProps={{ htmlInput: { maxLength: 300 } }} />
          {formError && <Alert severity="warning">{formError}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
