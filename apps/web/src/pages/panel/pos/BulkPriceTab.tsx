/**
 * POS-1b toplu fiyat görünümü: kategori kartlarında satır satır ad, barkod,
 * fiyat ve KDV düzenlenir; değişen satırlar işaretlenir ve tek "Kaydet" ile
 * gönderilir (fiyat/KDV: PUT /pos/menu/items/bulk; ad/barkod: ürün başına PATCH).
 */
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  InputAdornment,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert } from '../../../components/common';
import { filterRowSx, SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { type BulkPriceResult, type MenuAdmin, type MenuItem as PosMenuItem, taxLabel } from '../../../lib/pos';
import { applyAmount, applyPercent, bulkChanges, categoryTree, localToIso, parseAmount, parsePercent, ROUNDING_CHOICES } from '../../../lib/posCatalog';
import { matchesCatalogSearch } from '../../../lib/posD1b';
import { POS_MENU_INVALIDATE, TAX_CHOICES } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { PRICE_VERSIONS_PATH, usePriceVersioning } from '../../../lib/posPriceVersions';
import { srOnly } from '../srOnly';
import { barcodeTaken } from './CatalogExtras';
import { RecentIncreaseCheck } from './RecentIncreases';
import { t as translate } from '../../../i18n';

interface RowDraft {
  name: string;
  barcode: string;
  price: string;
  taxRateBp: number;
}

type Rename = { id: string; name: string; barcode: string | null; before: PosMenuItem };

function renamePatch(r: Rename) {
  return {
    ...(r.name !== r.before.name && { name: r.name }),
    ...((r.barcode ?? '') !== (r.before.barcode ?? '') && { barcode: r.barcode }),
  };
}

const NONE = '__none__';

const initialDraft = (i: PosMenuItem): RowDraft => ({ name: i.name, barcode: i.barcode ?? '', price: tlInput(i.price), taxRateBp: i.taxRateBp });

export function BulkPriceTab({ menu }: { menu: MenuAdmin }) {
  const ds = useDs();
  // Fiyat versiyonu açıksa fiyatlar açık taslağa yazılır.
  const versioning = !!usePriceVersioning(menu.business.id).data?.enabled;
  const [drafts, setDrafts] = useState<Map<string, Partial<RowDraft>>>(new Map());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [mode, setMode] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [percent, setPercent] = useState('');
  const [step, setStep] = useState<number>(50);
  const [percentProblem, setPercentProblem] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const [instant, setInstant] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const t = q.trim().toLocaleLowerCase('tr');
  const rates = [...new Set([...TAX_CHOICES, ...(menu.taxGroups ?? []).map(g => g.rateBp), ...menu.items.filter(i => !i.archived && i.kind !== 'SET').map(i => i.taxRateBp)])].sort((a, b) => a - b);
  const shown = menu.items.filter((i) => i.archived === showArchived && matchesCatalogSearch(i, t, menu.categories));
  /** Toplu değişikliğe girebilen ürünler; menü ürününün fiyatı tek tek yazılır. */
  const pickable = shown.filter((i) => i.kind !== 'SET').map((i) => i.id);
  const groups = useMemo(() => {
    const out: { id: string; title: string; items: PosMenuItem[] }[] = [];
    for (const { category: c, depth } of categoryTree(menu.categories)) {
      const items = shown.filter((i) => i.menuCategoryId === c.id);
      if (items.length) out.push({ id: c.id, title: depth ? `↳ ${c.name}` : c.name, items });
    }
    const known = new Set(menu.categories.map((c) => c.id));
    const loose = shown.filter((i) => !i.menuCategoryId || !known.has(i.menuCategoryId));
    if (loose.length) out.push({ id: NONE, title: translate('Kategorisiz'), items: loose });
    return out;
  }, [menu.categories, shown]);

  // Sorgu yenilenince dokunulmayan alanlar sunucunun güncel değerini izler.
  const draftOf = (i: PosMenuItem): RowDraft => ({ ...initialDraft(i), ...drafts.get(i.id) });
  const updateDraft = (next: Map<string, Partial<RowDraft>>, i: PosMenuItem, patch: Partial<RowDraft>) => {
    const base = initialDraft(i);
    const row = { ...next.get(i.id), ...patch };
    for (const key of Object.keys(patch) as (keyof RowDraft)[]) {
      if (row[key] === base[key]) delete row[key];
    }
    if (Object.keys(row).length) next.set(i.id, row);
    else next.delete(i.id);
  };
  const setDraft = (i: PosMenuItem, patch: Partial<RowDraft>) =>
    setDrafts((prev) => {
      const next = new Map(prev);
      updateDraft(next, i, patch);
      return next;
    });
  const priceOf = (d: RowDraft) => kurusOf(d.price);

  // Değişiklikler (geçersiz fiyat gönderilmez, satırda hata gösterilir).
  const byId = new Map(menu.items.map((i) => [i.id, i]));
  const changed: [string, RowDraft][] = [];
  for (const id of drafts.keys()) {
    const i = byId.get(id);
    if (!i) continue;
    const d = draftOf(i);
    if (d.name.trim() !== i.name || d.barcode.trim() !== (i.barcode ?? '') || priceOf(d) !== i.price || d.taxRateBp !== i.taxRateBp) {
      changed.push([id, d]);
    }
  }
  const invalid = changed.filter(([, d]) => priceOf(d) === null || !d.name.trim());
  const bulk = bulkChanges(
    changed.map(([id]) => byId.get(id)!),
    new Map(changed.map(([id, d]) => [id, { price: priceOf(d), taxRateBp: d.taxRateBp }])),
  );
  const renames = changed
    .map(([id, d]) => ({ item: byId.get(id)!, d }))
    .filter(({ item, d }) => d.name.trim() !== item.name || d.barcode.trim() !== (item.barcode ?? ''))
    .map(({ item, d }) => ({ id: item.id, name: d.name.trim(), barcode: d.barcode.trim() || null, before: item }));
  const priceCount = bulk.filter((b) => b.price !== undefined).length;
  const taxCount = bulk.filter((b) => b.taxRateBp !== undefined).length;

  const saveRow = useAccountMutation(async (api, id: string) => {
    const change = bulk.find((r) => r.id === id);
    const rename = renames.find((r) => r.id === id);
    if (rename) await api.patch(`/pos/menu/items/${id}`, renamePatch(rename));
    if (change) await api.put('/pos/menu/items/bulk', { businessId: menu.business.id, items: [change] });
  }, [...POS_MENU_INVALIDATE, 'pos-price-batch']);
  // Yavaş yanıtta bir sonraki satırın kaydı atlanmasın.
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const [rowErrors, setRowErrors] = useState<Map<string, unknown>>(new Map());
  const saveOne = async (i: PosMenuItem) => {
    if (savingIds.has(i.id)) return;
    const before = drafts.get(i.id);
    setSavingIds(prev => new Set(prev).add(i.id));
    setRowErrors(prev => { const next = new Map(prev); next.delete(i.id); return next; });
    try {
      await saveRow.mutateAsync(i.id);
      setDrafts((prev) => {
        if (prev.get(i.id) !== before) return prev;
        const next = new Map(prev);
        next.delete(i.id);
        return next;
      });
      setResult(translate('{ad} kaydedildi.', { ad: i.name }));
    } catch (error) {
      setRowErrors(prev => new Map(prev).set(i.id, error));
    } finally {
      setSavingIds(prev => { const next = new Set(prev); next.delete(i.id); return next; });
    }
  };

  const togglePick = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const applyBump = () => {
    // Art arda ikinci basış: kutu ilk uygulamada boşaldı.
    if (applied && !percent.trim()) return;
    setApplied(null);
    const value = mode === 'PERCENT' ? parsePercent(percent) : parseAmount(percent);
    if (value === null) return setPercentProblem(mode === 'PERCENT' ? translate('Yüzdeyi sayı olarak yazın (ör. 10 ya da -5).') : translate('Tutarı TL olarak yazın (ör. 5 ya da -2,50).'));
    if (!picked.size) return setPercentProblem(translate('Önce fiyatı değişecek ürünleri seçin.'));
    const next = new Map(drafts);
    const skipped: string[] = [];
    let done = 0;
    for (const id of picked) {
      const i = byId.get(id);
      if (!i) continue;
      const price = next.get(id)?.price;
      const base = price === undefined ? i.price : kurusOf(price) ?? i.price;
      const to = mode === 'PERCENT' ? applyPercent(base, value, step) : applyAmount(base, value, step);
      if (to === null) skipped.push(i.name);
      else {
        updateDraft(next, i, { price: tlInput(to) });
        done++;
      }
    }
    setDrafts(next);
    setPercent('');
    if (done) setApplied(translate('{adet} ürüne uygulandı: {degisim}. Kaydetmeden geçerli olmaz.', { adet: done, degisim: mode === 'PERCENT' ? `${value > 0 ? '+' : '-'}%${String(Math.abs(value)).replace('.', ',')}` : `${value > 0 ? '+' : ''}${tlInput(value)} TL` }));
    setPercentProblem(skipped.length ? translate('{adet} ürünün fiyatı sıfıra ya da altına ineceği için değişmedi: {urunler}', { adet: skipped.length, urunler: skipped.slice(0, 5).join(', ') + (skipped.length > 5 ? '…' : '') }) : null);
  };

  const setCategoryTax = (items: PosMenuItem[], bp: number) =>
    setDrafts((prev) => {
      const next = new Map(prev);
      for (const i of items) if (i.kind !== 'SET' && !i.fiscalTaxGroupId) updateDraft(next, i, { taxRateBp: bp });
      return next;
    });

  const reset = () => {
    setDrafts(new Map());
    setApplied(null);
    setResult(null);
  };

  return (
    <>
      <SectionCard
        title={translate('Toplu fiyat ve KDV')}
        subtitle={translate('Satırlarda ad, barkod, fiyat ve KDV\'yi değiştirin; değişen satırlar işaretlenir. Satırı hemen kaydedebilir veya tüm değişiklikleri neden ve tarih belirterek birlikte kaydedebilirsiniz.')}
      >
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2, ...filterRowSx }} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          <TextField size="small" label={translate('Ara')} placeholder={translate('Ad, kod ya da barkod')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
          <FormControlLabel control={<Checkbox checked={instant} onChange={e => setInstant(e.target.checked)} />} label={translate('Satırdan çıkınca kaydet')} />
          <FormControlLabel control={<Checkbox checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label={translate('Arşivdekileri göster')} />
        </Stack>
        {versioning && (
          <Alert severity="info" sx={{ mb: 2 }} action={<Button color="inherit" size="small" component={RouterLink} to={PRICE_VERSIONS_PATH}>{translate('Versiyonlara git')}</Button>}>
            {translate('Fiyat versiyonu açık: burada kaydettiğiniz fiyatlar hemen geçmez, açık taslağa yazılır. KDV, ad ve barkod hemen geçer.')}
          </Alert>
        )}
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={1.5}
          sx={{ mb: 2, p: 1.5, borderRadius: 2, bgcolor: ds.surface2 }}
          alignItems={{ md: 'center' }}
          flexWrap="wrap"
          useFlexGap
          role="group"
          aria-label={translate('Seçili ürünlerin fiyatını değiştir')}
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {translate('Seçili {adet} ürüne', { adet: picked.size })}
          </Typography>
          {pickable.length > 0 && (
            <Button size="small" onClick={() => setPicked(new Set(pickable))} sx={{ minHeight: 40 }}>
              {translate('Listelenen {adet} ürünü seç', { adet: pickable.length })}
            </Button>
          )}
          {picked.size > 0 && (
            <Button size="small" onClick={() => setPicked(new Set())} sx={{ minHeight: 40 }}>
              {translate('Seçimi temizle')}
            </Button>
          )}
          <TextField select size="small" label={translate('Değişiklik türü')} value={mode} onChange={(e) => { setMode(e.target.value as typeof mode); setPercent(''); setPercentProblem(null); setApplied(null); }} sx={{ minWidth: 150 }}>
            <MenuItem value="PERCENT">{translate('Yüzde (%)')}</MenuItem>
            <MenuItem value="AMOUNT">{translate('Tutar (TL)')}</MenuItem>
          </TextField>
          <TextField
            size="small"
            label={mode === 'PERCENT' ? translate('Yüzde') : translate('Tutar')}
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
            placeholder={mode === 'PERCENT' ? translate('10 ya da -5') : translate('5 ya da -2,50')}
            slotProps={{ htmlInput: { inputMode: 'text', maxLength: 10 }, input: { endAdornment: <InputAdornment position="end">{mode === 'PERCENT' ? '%' : translate('TL')}</InputAdornment> } }}
            sx={{ maxWidth: 140 }}
          />
          <TextField select size="small" label={translate('Yuvarla')} value={step} onChange={(e) => setStep(Number(e.target.value))} sx={{ minWidth: 160 }}>
            {ROUNDING_CHOICES.map((r) => (
              <MenuItem key={r.value} value={r.value}>
                {r.label}
              </MenuItem>
            ))}
          </TextField>
          <Button variant="outlined" onClick={applyBump} sx={{ minHeight: 40 }}>
            {translate('Uygula')}
          </Button>
          <Typography variant="body2" aria-live="polite" sx={{ '&:empty': { display: 'none' } }}>
            {applied}
          </Typography>
          {percentProblem && (
            <Typography role="alert" variant="body2" sx={{ color: 'error.main' }}>
              {percentProblem}
            </Typography>
          )}
        </Stack>
        <Box aria-live="polite">
          {result && (
            <Alert severity="success" sx={{ mb: 2 }} onClose={() => setResult(null)}>
              {result}
            </Alert>
          )}
        </Box>
        {[...rowErrors].map(([id, error]) => <ErrorAlert key={id} error={error} />)}
        {groups.length === 0 ? (
          <EmptyState title={showArchived ? translate('Arşivde ürün yok') : translate('Ürün bulunamadı')} text={t ? translate('Aramayı değiştirin.') : undefined} />
        ) : (
          <Stack spacing={2}>
            {groups.map((g) => (
              <CategoryBlock
                key={g.id}
                title={g.title}
                onSave={saveOne}
                instant={instant}
                savingIds={savingIds}
                items={g.items}
                draftOf={draftOf}
                onDraft={setDraft}
                picked={picked}
                onPick={togglePick}
                onPickAll={(ids, on) =>
                  setPicked((prev) => {
                    const next = new Set(prev);
                    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
                    return next;
                  })
                }
                rates={rates}
                onCategoryTax={(bp) => setCategoryTax(g.items, bp)}
              />
            ))}
          </Stack>
        )}
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          alignItems={{ sm: 'center' }}
          justifyContent="flex-end"
          sx={{ position: 'sticky', bottom: 0, mt: 2, py: 1.5, bgcolor: 'background.paper', borderTop: `1px solid ${ds.line}`, zIndex: 1 }}
        >
          <Typography variant="body2" aria-live="polite" sx={{ mr: 'auto' }}>
            {changed.length ? translate('{adet} üründe değişiklik', { adet: changed.length }) : translate('Değişiklik yok')}
            {invalid.length ? translate(' · {adet} satırda hata', { adet: invalid.length }) : ''}
          </Typography>
          <Button onClick={reset} disabled={!drafts.size}>
            {translate('Değişiklikleri geri al')}
          </Button>
          <Button variant="contained" onClick={() => setConfirm(true)} disabled={!!savingIds.size || !changed.length || invalid.length > 0}>
            {translate('Kaydet')}
          </Button>
        </Stack>
      </SectionCard>
      {confirm && (
        <SaveDialog
          menu={menu}
          bulk={bulk}
          renames={renames}
          priceCount={priceCount}
          taxCount={taxCount}
          versioning={versioning}
          onClose={() => setConfirm(false)}
          onDone={(text) => {
            setConfirm(false);
            setDrafts(new Map());
            setApplied(null);
            setResult(text);
          }}
        />
      )}
    </>
  );
}

function CategoryBlock({
  title,
  items,
  draftOf,
  onDraft,
  picked,
  onPick,
  onPickAll,
  rates,
  onCategoryTax,
  onSave,
  instant,
  savingIds,
}: {
  onSave(item: PosMenuItem): void;
  instant: boolean;
  savingIds: Set<string>;
  title: string;
  items: PosMenuItem[];
  draftOf(i: PosMenuItem): RowDraft;
  onDraft(i: PosMenuItem, patch: Partial<RowDraft>): void;
  picked: ReadonlySet<string>;
  onPick(id: string): void;
  onPickAll(ids: string[], on: boolean): void;
  rates: number[];
  onCategoryTax(bp: number): void;
}) {
  const ds = useDs();
  const [tax, setTax] = useState<string>('');
  const pickable = items.filter((i) => i.kind !== 'SET').map((i) => i.id);
  const all = pickable.length > 0 && pickable.every((id) => picked.has(id));
  return (
    <SectionCard
      title={title}
      subtitle={translate('{adet} ürün', { adet: items.length })}
      padding={0}
      action={
        pickable.length > 0 && (
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField select size="small" label={translate('Kategoriye KDV')} value={tax} onChange={(e) => setTax(e.target.value)} sx={{ minWidth: 150 }} slotProps={{ htmlInput: { 'aria-label': translate('{title} kategorisine KDV', { title }) } }}>
              <MenuItem value="">{translate('Oran seçilmedi')}</MenuItem>
              {rates.map((bp) => (
                <MenuItem key={bp} value={String(bp)}>
                  {taxLabel(bp)}
                </MenuItem>
              ))}
            </TextField>
            <Button size="small" variant="outlined" disabled={tax === ''} onClick={() => onCategoryTax(Number(tax))} aria-label={translate('{title} kategorisindeki ürünlere KDV uygula', { title })}>
              {translate('Uygula')}
            </Button>
          </Stack>
        )
      }
    >
      {/* Gizli başlık bu kutuya göre yerleşsin; yoksa telefonda sayfa yana kayar. */}
      <TableContainer sx={{ position: 'relative' }}>
        <Table size="small" aria-label={translate('{title} ürünleri', { title })}>
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox">
                <Checkbox
                  checked={all}
                  indeterminate={!all && pickable.some((id) => picked.has(id))}
                  onChange={() => onPickAll(pickable, !all)}
                  slotProps={{ input: { 'aria-label': translate('{title}: hepsini seç', { title }) } }}
                  disabled={!pickable.length}
                />
              </TableCell>
              <TableCell>{translate('Ürün')}</TableCell>
              <TableCell>{translate('Barkod')}</TableCell>
              <TableCell>{translate('Fiyat (KDV dahil)')}</TableCell>
              <TableCell>{translate('KDV')}</TableCell>
              <TableCell>
                <Box component="span" sx={srOnly}>
                  {translate('Durum')}
                </Box>
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((i) => {
              const d = draftOf(i);
              const priceK = kurusOf(d.price);
              const dirty = d.name.trim() !== i.name || d.barcode.trim() !== (i.barcode ?? '') || priceK !== i.price || d.taxRateBp !== i.taxRateBp;
              const saving = savingIds.has(i.id);
              const isSet = i.kind === 'SET';
              const taxChoices = rates.includes(d.taxRateBp) ? rates : [...rates, d.taxRateBp];
              return (
                <TableRow key={i.id} onBlur={e => {
                  if (instant && !saving && dirty && priceK !== null && d.name.trim() && !e.currentTarget.contains(e.relatedTarget)) onSave(i);
                }} data-changed={dirty || undefined} sx={{ bgcolor: dirty ? ds.accentSoft : undefined, boxShadow: dirty ? `inset 3px 0 0 ${ds.accent}` : undefined }}>
                  <TableCell padding="checkbox">
                    <Checkbox checked={picked.has(i.id)} onChange={() => onPick(i.id)} disabled={isSet} slotProps={{ input: { 'aria-label': translate('{ad} seç', { ad: i.name }) } }} />
                  </TableCell>
                  <TableCell sx={{ minWidth: 180 }}>
                    <TextField
                      size="small"
                      disabled={saving}
                      value={d.name}
                      onChange={(e) => onDraft(i, { name: e.target.value })}
                      error={!d.name.trim()}
                      fullWidth
                      slotProps={{ htmlInput: { 'aria-label': translate('{ad}: ad', { ad: i.name }), maxLength: 120 } }}
                    />
                    {isSet && <StatusBadge status="info" label={translate('Menü')} />}
                    {i.saleUnit === 'KG' && (
                      <Typography variant="caption" color="text.secondary">
                        {translate('Kilogramla satılır')}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ minWidth: 150 }}>
                    <TextField size="small" disabled={saving} value={d.barcode} onChange={(e) => onDraft(i, { barcode: e.target.value })} fullWidth slotProps={{ htmlInput: { 'aria-label': translate('{ad}: barkod', { ad: i.name }), maxLength: 40 } }} />
                  </TableCell>
                  <TableCell sx={{ minWidth: 130 }}>
                    <TextField
                      size="small"
                      disabled={saving}
                      value={d.price}
                      onChange={(e) => onDraft(i, { price: e.target.value })}
                      error={priceK === null}
                      helperText={priceK === null ? translate('Geçersiz') : priceK !== i.price ? translate('Önce {fiyat}', { fiyat: fmtMoney(i.price) }) : undefined}
                      slotProps={{ htmlInput: { 'aria-label': translate('{ad}: fiyat', { ad: i.name }), inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">{translate('TL')}</InputAdornment> } }}
                    />
                  </TableCell>
                  <TableCell sx={{ minWidth: 100 }}>
                    {isSet ? (
                      <Typography variant="body2" color="text.secondary">
                        {translate('Bileşenlerden')}
                      </Typography>
                    ) : (
                      <TextField select size="small" disabled={saving || !!i.fiscalTaxGroupId} helperText={i.fiscalTaxGroupId ? translate('KDV grubuna bağlı') : undefined} value={String(d.taxRateBp)} onChange={(e) => onDraft(i, { taxRateBp: Number(e.target.value) })} slotProps={{ htmlInput: { 'aria-label': translate('{ad}: KDV', { ad: i.name }) } }}>
                        {taxChoices.map((bp) => (
                          <MenuItem key={bp} value={String(bp)}>
                            {taxLabel(bp)}
                          </MenuItem>
                        ))}
                      </TextField>
                    )}
                  </TableCell>
                  <TableCell>
                    {dirty && (
                      <Stack alignItems="flex-start">
                        <StatusBadge status="info" label={translate('Değişti')} />
                        <Button size="small" disabled={saving || priceK === null || !d.name.trim()} aria-label={translate('{ad} satırını kaydet', { ad: i.name })} onClick={() => onSave(i)}>
                          {translate('Şimdi kaydet')}
                        </Button>
                      </Stack>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </SectionCard>
  );
}

function SaveDialog({
  menu,
  bulk,
  renames,
  priceCount,
  taxCount,
  versioning = false,
  onClose,
  onDone,
}: {
  menu: MenuAdmin;
  bulk: { id: string; price?: number; taxRateBp?: number }[];
  renames: Rename[];
  priceCount: number;
  taxCount: number;
  versioning?: boolean;
  onClose(): void;
  onDone(text: string): void;
}) {
  const [reason, setReason] = useState('');
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useAccountMutation(async (api, v: { effectiveFrom: string | null }) => {
    let res: BulkPriceResult = { updated: 0, scheduled: 0, unchanged: 0 };
    if (bulk.length) res = await api.put<BulkPriceResult>('/pos/menu/items/bulk', { businessId: menu.business.id, items: bulk, priceReason: reason.trim() || null, effectiveFrom: v.effectiveFrom });
    let renamed = 0;
    for (const r of renames) {
      await api.patch(`/pos/menu/items/${r.id}`, renamePatch(r));
      renamed++;
    }
    return { ...res, renamed };
    // D1b: son toplu değişiklik (geri alma çubuğu) da tazelenir.
  }, [...POS_MENU_INVALIDATE, 'pos-price-batch']);
  const submit = () => {
    let iso: string | null = null;
    if (later) {
      iso = localToIso(when);
      if (!iso || new Date(iso).getTime() <= Date.now()) return setProblem(translate('Uygulama zamanı ileri bir tarih ve saat olmalı.'));
    }
    setProblem(null);
    save.mutate(
      { effectiveFrom: iso },
      {
        onSuccess: (r) => {
          const parts: string[] = [];
          if (r.updated) parts.push(translate('{adet} ürün güncellendi', { adet: r.updated }));
          if (r.drafted) parts.push(translate('{adet} fiyat açık taslağa eklendi', { adet: r.drafted }));
          if (r.scheduled) parts.push((iso ? translate('{adet} fiyat {tarih} için planlandı', { adet: r.scheduled, tarih: fmtDateTime(iso) }) : translate('{adet} fiyat planlandı', { adet: r.scheduled })));
          if (r.renamed) parts.push(translate('{adet} ürünün adı ya da barkodu değişti', { adet: r.renamed }));
          if (r.unchanged) parts.push(translate('{adet} ürün zaten aynıydı', { adet: r.unchanged }));
          onDone(parts.length ? `${parts.join(', ')}.` : translate('Kaydedildi.'));
        },
      },
    );
  };
  const taken = barcodeTaken(save.error);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="pos-bulk-title">
      <DialogTitle id="pos-bulk-title">{translate('Değişiklikleri kaydet')}</DialogTitle>
      <DialogContent>
        <DialogContentText component="div" sx={{ mb: 2 }}>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }} aria-label={translate('Değişiklik özeti')}>
            {priceCount > 0 && <li>{translate('{adet} ürünün fiyatı', { adet: priceCount })}</li>}
            {taxCount > 0 && <li>{translate('{adet} ürünün KDV oranı', { adet: taxCount })}</li>}
            {renames.length > 0 && <li>{translate('{adet} ürünün adı ya da barkodu', { adet: renames.length })}</li>}
          </Box>
        </DialogContentText>
        <Stack spacing={2}>
          {priceCount > 0 && (
            <TextField label={translate('Fiyat değişikliğinin nedeni')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={translate('Örn. yıllık zam')} helperText={translate('Fiyat değişikliği raporunda görünür.')} slotProps={{ htmlInput: { maxLength: 200 } }} />
          )}
          {priceCount > 0 && versioning && <Alert severity="info">{translate('Fiyatlar açık fiyat versiyonu taslağına eklenir; yayın zamanını fiyat versiyonları sayfasında seçersiniz.')}</Alert>}
          {priceCount > 0 && !versioning && (
            <Box>
              <FormControlLabel control={<Checkbox checked={later} onChange={(e) => setLater(e.target.checked)} />} label={translate('Fiyatları şu tarihte uygula')} />
              {later && (
                <TextField type="datetime-local" size="small" label={translate('Uygulama zamanı')} value={when} onChange={(e) => setWhen(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} sx={{ display: 'block', mt: 1 }} helperText={translate('KDV ve ad/barkod değişiklikleri hemen geçer.')} />
              )}
            </Box>
          )}
          <RecentIncreaseCheck menu={menu} items={bulk} />
          {problem && <Alert severity="error">{problem}</Alert>}
          {taken ? (
            <Alert severity="error" role="alert">
              {taken}
            </Alert>
          ) : (
            <ErrorAlert error={save.error} />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
