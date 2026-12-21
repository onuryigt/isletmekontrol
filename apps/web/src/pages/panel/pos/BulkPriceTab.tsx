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
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { type BulkPriceResult, type MenuAdmin, type MenuItem as PosMenuItem, taxLabel } from '../../../lib/pos';
import { applyPercent, bulkChanges, categoryTree, localToIso, parsePercent, ROUNDING_CHOICES } from '../../../lib/posCatalog';
import { matchesCatalogSearch } from '../../../lib/posD1b';
import { POS_MENU_INVALIDATE, TAX_CHOICES } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { PRICE_VERSIONS_PATH, usePriceVersioning } from '../../../lib/posPriceVersions';
import { srOnly } from '../srOnly';
import { barcodeTaken } from './CatalogExtras';

interface RowDraft {
  name: string;
  barcode: string;
  price: string;
  taxRateBp: number;
}

const NONE = '__none__';

const initialDraft = (i: PosMenuItem): RowDraft => ({ name: i.name, barcode: i.barcode ?? '', price: tlInput(i.price), taxRateBp: i.taxRateBp });

export function BulkPriceTab({ menu }: { menu: MenuAdmin }) {
  const ds = useDs();
  // Fiyat versiyonu açıksa fiyatlar açık taslağa yazılır.
  const versioning = !!usePriceVersioning(menu.business.id).data?.enabled;
  const [drafts, setDrafts] = useState<Map<string, RowDraft>>(new Map());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [percent, setPercent] = useState('');
  const [step, setStep] = useState<number>(50);
  const [percentProblem, setPercentProblem] = useState<string | null>(null);
  const [instant, setInstant] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const t = q.trim().toLocaleLowerCase('tr');
  const rates = [...new Set([...TAX_CHOICES, ...(menu.taxGroups ?? []).map(g => g.rateBp), ...menu.items.filter(i => !i.archived && i.kind !== 'SET').map(i => i.taxRateBp)])].sort((a, b) => a - b);
  const shown = menu.items.filter((i) => i.archived === showArchived && matchesCatalogSearch(i, t, menu.categories));
  const groups = useMemo(() => {
    const out: { id: string; title: string; items: PosMenuItem[] }[] = [];
    for (const { category: c, depth } of categoryTree(menu.categories)) {
      const items = shown.filter((i) => i.menuCategoryId === c.id);
      if (items.length) out.push({ id: c.id, title: depth ? `↳ ${c.name}` : c.name, items });
    }
    const known = new Set(menu.categories.map((c) => c.id));
    const loose = shown.filter((i) => !i.menuCategoryId || !known.has(i.menuCategoryId));
    if (loose.length) out.push({ id: NONE, title: 'Kategorisiz', items: loose });
    return out;
  }, [menu.categories, shown]);

  const draftOf = (i: PosMenuItem) => drafts.get(i.id) ?? initialDraft(i);
  const setDraft = (i: PosMenuItem, patch: Partial<RowDraft>) =>
    setDrafts((prev) => {
      const next = new Map(prev);
      next.set(i.id, { ...draftOf(i), ...patch });
      return next;
    });
  const priceOf = (d: RowDraft) => kurusOf(d.price);

  // Değişiklikler (geçersiz fiyat gönderilmez, satırda hata gösterilir).
  const byId = new Map(menu.items.map((i) => [i.id, i]));
  const changed = [...drafts].filter(([id, d]) => {
    const i = byId.get(id);
    if (!i) return false;
    return d.name.trim() !== i.name || d.barcode.trim() !== (i.barcode ?? '') || priceOf(d) !== i.price || d.taxRateBp !== i.taxRateBp;
  });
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
    if (rename) await api.patch(`/pos/menu/items/${id}`, { name: rename.name, barcode: rename.barcode });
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
      setResult(`${i.name} kaydedildi.`);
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
    const pct = parsePercent(percent);
    if (pct === null) return setPercentProblem('Yüzdeyi sayı olarak yazın (ör. 10 ya da -5).');
    if (!picked.size) return setPercentProblem('Önce fiyatı değişecek ürünleri seçin.');
    setPercentProblem(null);
    setDrafts((prev) => {
      const next = new Map(prev);
      for (const id of picked) {
        const i = byId.get(id);
        if (!i) continue;
        const d = next.get(id) ?? initialDraft(i);
        const base = kurusOf(d.price) ?? i.price;
        next.set(id, { ...d, price: tlInput(applyPercent(base, pct, step)) });
      }
      return next;
    });
  };

  const setCategoryTax = (items: PosMenuItem[], bp: number) =>
    setDrafts((prev) => {
      const next = new Map(prev);
      for (const i of items) if (i.kind !== 'SET' && !i.fiscalTaxGroupId) next.set(i.id, { ...(next.get(i.id) ?? initialDraft(i)), taxRateBp: bp });
      return next;
    });

  const reset = () => {
    setDrafts(new Map());
    setResult(null);
  };

  return (
    <>
      <SectionCard
        title="Toplu fiyat ve KDV"
        subtitle="Satırlarda ad, barkod, fiyat ve KDV'yi değiştirin; değişen satırlar işaretlenir. Satırı hemen kaydedebilir veya tüm değişiklikleri neden ve tarih belirterek birlikte kaydedebilirsiniz."
      >
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          <TextField size="small" label="Ara" placeholder="Ad, kod ya da barkod" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
          <FormControlLabel control={<Checkbox checked={instant} onChange={e => setInstant(e.target.checked)} />} label="Satırdan çıkınca kaydet" />
          <FormControlLabel control={<Checkbox checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label="Arşivdekileri göster" />
        </Stack>
        {versioning && (
          <Alert severity="info" sx={{ mb: 2 }} action={<Button color="inherit" size="small" component={RouterLink} to={PRICE_VERSIONS_PATH}>Versiyonlara git</Button>}>
            Fiyat versiyonu açık: burada kaydettiğiniz fiyatlar hemen geçmez, açık taslağa yazılır. KDV, ad ve barkod hemen geçer.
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
          aria-label="Seçili ürünlere yüzde uygula"
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            Seçili {picked.size} ürüne
          </Typography>
          <TextField
            size="small"
            label="Yüzde"
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
            placeholder="10 ya da -5"
            slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 7 }, input: { endAdornment: <InputAdornment position="end">%</InputAdornment> } }}
            sx={{ maxWidth: 140 }}
          />
          <TextField select size="small" label="Yuvarla" value={step} onChange={(e) => setStep(Number(e.target.value))} sx={{ minWidth: 160 }}>
            {ROUNDING_CHOICES.map((r) => (
              <MenuItem key={r.value} value={r.value}>
                {r.label}
              </MenuItem>
            ))}
          </TextField>
          <Button variant="outlined" onClick={applyBump} sx={{ minHeight: 40 }}>
            Uygula
          </Button>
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
          <EmptyState title={showArchived ? 'Arşivde ürün yok' : 'Ürün bulunamadı'} text={t ? 'Aramayı değiştirin.' : undefined} />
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
            {changed.length ? `${changed.length} üründe değişiklik` : 'Değişiklik yok'}
            {invalid.length ? ` · ${invalid.length} satırda hata` : ''}
          </Typography>
          <Button onClick={reset} disabled={!drafts.size}>
            Değişiklikleri geri al
          </Button>
          <Button variant="contained" onClick={() => setConfirm(true)} disabled={!!savingIds.size || !changed.length || invalid.length > 0}>
            Kaydet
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
      subtitle={`${items.length} ürün`}
      padding={0}
      action={
        pickable.length > 0 && (
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField select size="small" label="Kategoriye KDV" value={tax} onChange={(e) => setTax(e.target.value)} sx={{ minWidth: 150 }} slotProps={{ htmlInput: { 'aria-label': `${title} kategorisine KDV` } }}>
              <MenuItem value="">Oran seçilmedi</MenuItem>
              {rates.map((bp) => (
                <MenuItem key={bp} value={String(bp)}>
                  {taxLabel(bp)}
                </MenuItem>
              ))}
            </TextField>
            <Button size="small" variant="outlined" disabled={tax === ''} onClick={() => onCategoryTax(Number(tax))} aria-label={`${title} kategorisindeki ürünlere KDV uygula`}>
              Uygula
            </Button>
          </Stack>
        )
      }
    >
      <TableContainer>
        <Table size="small" aria-label={`${title} ürünleri`}>
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox">
                <Checkbox
                  checked={all}
                  indeterminate={!all && pickable.some((id) => picked.has(id))}
                  onChange={() => onPickAll(pickable, !all)}
                  slotProps={{ input: { 'aria-label': `${title}: hepsini seç` } }}
                  disabled={!pickable.length}
                />
              </TableCell>
              <TableCell>Ürün</TableCell>
              <TableCell>Barkod</TableCell>
              <TableCell>Fiyat (KDV dahil)</TableCell>
              <TableCell>KDV</TableCell>
              <TableCell>
                <Box component="span" sx={srOnly}>
                  Durum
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
                    <Checkbox checked={picked.has(i.id)} onChange={() => onPick(i.id)} disabled={isSet} slotProps={{ input: { 'aria-label': `${i.name} seç` } }} />
                  </TableCell>
                  <TableCell sx={{ minWidth: 180 }}>
                    <TextField
                      size="small"
                      disabled={saving}
                      value={d.name}
                      onChange={(e) => onDraft(i, { name: e.target.value })}
                      error={!d.name.trim()}
                      fullWidth
                      slotProps={{ htmlInput: { 'aria-label': `${i.name}: ad`, maxLength: 120 } }}
                    />
                    {isSet && <StatusBadge status="info" label="Menü" />}
                    {i.saleUnit === 'KG' && (
                      <Typography variant="caption" color="text.secondary">
                        Kilogramla satılır
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ minWidth: 150 }}>
                    <TextField size="small" disabled={saving} value={d.barcode} onChange={(e) => onDraft(i, { barcode: e.target.value })} fullWidth slotProps={{ htmlInput: { 'aria-label': `${i.name}: barkod`, maxLength: 40 } }} />
                  </TableCell>
                  <TableCell sx={{ minWidth: 130 }}>
                    <TextField
                      size="small"
                      disabled={saving}
                      value={d.price}
                      onChange={(e) => onDraft(i, { price: e.target.value })}
                      error={priceK === null}
                      helperText={priceK === null ? 'Geçersiz' : priceK !== i.price ? `Önce ${fmtMoney(i.price)}` : undefined}
                      slotProps={{ htmlInput: { 'aria-label': `${i.name}: fiyat`, inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">TL</InputAdornment> } }}
                    />
                  </TableCell>
                  <TableCell sx={{ minWidth: 100 }}>
                    {isSet ? (
                      <Typography variant="body2" color="text.secondary">
                        Bileşenlerden
                      </Typography>
                    ) : (
                      <TextField select size="small" disabled={saving || !!i.fiscalTaxGroupId} helperText={i.fiscalTaxGroupId ? 'KDV grubuna bağlı' : undefined} value={String(d.taxRateBp)} onChange={(e) => onDraft(i, { taxRateBp: Number(e.target.value) })} slotProps={{ htmlInput: { 'aria-label': `${i.name}: KDV` } }}>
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
                        <StatusBadge status="info" label="Değişti" />
                        <Button size="small" disabled={saving || priceK === null || !d.name.trim()} aria-label={`${i.name} satırını kaydet`} onClick={() => onSave(i)}>
                          Şimdi kaydet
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
  renames: { id: string; name: string; barcode: string | null; before: PosMenuItem }[];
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
      const body: Record<string, unknown> = {};
      if (r.name !== r.before.name) body.name = r.name;
      if ((r.barcode ?? '') !== (r.before.barcode ?? '')) body.barcode = r.barcode;
      await api.patch(`/pos/menu/items/${r.id}`, body);
      renamed++;
    }
    return { ...res, renamed };
    // D1b: son toplu değişiklik (geri alma çubuğu) da tazelenir.
  }, [...POS_MENU_INVALIDATE, 'pos-price-batch']);
  const submit = () => {
    let iso: string | null = null;
    if (later) {
      iso = localToIso(when);
      if (!iso || new Date(iso).getTime() <= Date.now()) return setProblem('Uygulama zamanı ileri bir tarih ve saat olmalı.');
    }
    setProblem(null);
    save.mutate(
      { effectiveFrom: iso },
      {
        onSuccess: (r) => {
          const parts: string[] = [];
          if (r.updated) parts.push(`${r.updated} ürün güncellendi`);
          if (r.drafted) parts.push(`${r.drafted} fiyat açık taslağa eklendi`);
          if (r.scheduled) parts.push(`${r.scheduled} fiyat${iso ? ` ${fmtDateTime(iso)} için` : ''} planlandı`);
          if (r.renamed) parts.push(`${r.renamed} ürünün adı ya da barkodu değişti`);
          if (r.unchanged) parts.push(`${r.unchanged} ürün zaten aynıydı`);
          onDone(parts.length ? `${parts.join(', ')}.` : 'Kaydedildi.');
        },
      },
    );
  };
  const taken = barcodeTaken(save.error);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="pos-bulk-title">
      <DialogTitle id="pos-bulk-title">Değişiklikleri kaydet</DialogTitle>
      <DialogContent>
        <DialogContentText component="div" sx={{ mb: 2 }}>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }} aria-label="Değişiklik özeti">
            {priceCount > 0 && <li>{priceCount} ürünün fiyatı</li>}
            {taxCount > 0 && <li>{taxCount} ürünün KDV oranı</li>}
            {renames.length > 0 && <li>{renames.length} ürünün adı ya da barkodu</li>}
          </Box>
        </DialogContentText>
        <Stack spacing={2}>
          {priceCount > 0 && (
            <TextField label="Fiyat değişikliğinin nedeni" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Örn. yıllık zam" helperText="Fiyat değişikliği raporunda görünür." slotProps={{ htmlInput: { maxLength: 200 } }} />
          )}
          {priceCount > 0 && versioning && <Alert severity="info">Fiyatlar açık fiyat versiyonu taslağına eklenir; yayın zamanını fiyat versiyonları sayfasında seçersiniz.</Alert>}
          {priceCount > 0 && !versioning && (
            <Box>
              <FormControlLabel control={<Checkbox checked={later} onChange={(e) => setLater(e.target.checked)} />} label="Fiyatları şu tarihte uygula" />
              {later && (
                <TextField type="datetime-local" size="small" label="Uygulama zamanı" value={when} onChange={(e) => setWhen(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} sx={{ display: 'block', mt: 1 }} helperText="KDV ve ad/barkod değişiklikleri hemen geçer." />
              )}
            </Box>
          )}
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
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
