/**
 * Fiyat listeleri: "Bahçe", "Sahil şubeleri" gibi bir listeye yalnız farklı
 * fiyatlar yazılır; liste şubelere, salon bölümlerine ya da işletmenin kendi
 * sipariş türlerine bağlanır. `?liste=<kimlik>` listenin ayrıntısını açar.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  Alert, Box, Button, Checkbox, Collapse, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, InputAdornment, Link, MenuItem, Radio, RadioGroup, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { type FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { signedKurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { categoryPath } from '../../../lib/menuTree';
import type { MenuAdmin } from '../../../lib/pos';
import { categoryTree, parsePercent, ROUNDING_CHOICES } from '../../../lib/posCatalog';
import { usePosFloorPlan, usePosMenu, usePosOptionGroups, usePosSettings } from '../../../lib/posPanel';
import { foreignOf, localPrice, placesText, PRICE_LISTS_INVALIDATE, PRICE_LISTS_PATH, type PriceListDetail, type PriceListRow, type PriceTarget, readPrice, usePriceList, usePriceLists } from '../../../lib/posPriceLists';
import { useAccountMutation } from '../../../lib/queries';
import { searchKey } from '../../../lib/searchKey';
import { t } from '../../../i18n';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { useLeaveGuard } from './leaveGuard';

/** Bir kerede çizilen fiyat satırı; büyük katalogda sayfa takılmasın. */
const PAGE = 100;
const NONE = '__none__';

export function PosPriceListsPage() {
  const [params] = useSearchParams();
  const id = params.get('liste');
  return id ? <PriceListPage key={id} id={id} /> : <PriceListIndex />;
}

function PriceListIndex() {
  const [, setParams] = useSearchParams();
  const { units, businessId, setBusinessId } = usePosBusiness();
  const q = usePriceLists(businessId);
  const [naming, setNaming] = useState(false);
  const [removing, setRemoving] = useState<PriceListRow | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/pos-admin/price-lists/${id}`), PRICE_LISTS_INVALIDATE);
  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const data = q.data;
  return (
    <>
      <PageHeader
        title={t('Fiyat listeleri')}
        subtitle={t('Bahçe ya da sahil şubesi gibi yerlere ayrı fiyat verin. Listeye yalnız farklı olan fiyatları yazarsınız; kalanlar bugünkü fiyatıyla satılır.')}
        action={data?.canEdit ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => setNaming(true)}>{t('Yeni liste')}</Button> : undefined}
      />
      {!businessId ? <NoUnits /> : (
        <>
          <Box sx={{ mb: 2 }}><BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} /></Box>
          {q.isPending ? <Loading /> : !data ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !data.lists.length ? (
            <EmptyState title={t('Henüz fiyat listesi yok')} text={data.canEdit ? t('Bir liste açın, farklı fiyatları yazın, sonra şubelere ya da salon bölümlerine bağlayın.') : undefined} />
          ) : (
            <Stack component="ul" data-tour="menu-fiyat-listeleri" spacing={1} aria-label={t('Fiyat listeleri')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {data.lists.map((l) => (
                <Stack key={l.id} component="li" aria-label={l.name} direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper' }}>
                  <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
                    {data.canEdit ? <Link component={RouterLink} to={`${PRICE_LISTS_PATH}?liste=${l.id}`} color="inherit" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{l.name}</Link> : <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{l.name}</Typography>}
                    <Typography variant="body2" color="text.secondary">{t('{n} fiyat', { n: l.priceCount })} · {l.currency ? `${l.currency} · ` : ''}{placesText(l) || t('henüz bir yere bağlı değil')}</Typography>
                  </Box>
                  {data.canEdit && <Button color="error" onClick={() => { remove.reset(); setRemoving(l); }} aria-label={t('{ad} listesini sil', { ad: l.name })} sx={{ minHeight: 40 }}>{t('Sil')}</Button>}
                </Stack>
              ))}
            </Stack>
          )}
          {naming && data && <NameDialog businessId={businessId} lists={data.lists} onClose={() => setNaming(false)} onSaved={(id) => setParams({ liste: id })} />}
          <ConfirmDialog
            open={!!removing}
            title={t('Fiyat listesi silinsin mi?')}
            text={t('"{ad}" silinir. Bağlı olduğu yerler önceki fiyatlarına döner. Bu işlem geri alınamaz.', { ad: removing?.name ?? '' })}
            confirmLabel={t('Sil')}
            danger
            busy={remove.isPending}
            error={remove.error}
            onClose={() => setRemoving(null)}
            onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
          />
        </>
      )}
    </>
  );
}

/** Yeni liste ya da ad değiştirme. */
function NameDialog({ businessId, lists = [], list, onClose, onSaved }: { businessId: string; lists?: PriceListRow[]; list?: PriceListDetail; onClose(): void; onSaved?(id: string): void }) {
  const [name, setName] = useState(list?.name ?? '');
  const [from, setFrom] = useState('');
  const [problem, setProblem] = useState('');
  const save = useAccountMutation(
    (api, n: string) => (list ? api.put<PriceListDetail>(`/pos-admin/price-lists/${list.id}`, { name: n }) : api.post<PriceListDetail>('/pos-admin/price-lists', { businessId, name: n, ...(from ? { copyFromId: from } : {}) })),
    PRICE_LISTS_INVALIDATE,
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setProblem(t('Listenin adını yazın.'));
    save.mutate(name.trim(), { onSuccess: (r) => { onClose(); onSaved?.(r.id); } });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-pl-name">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-pl-name">{list ? t('Listenin adını değiştir') : t('Yeni fiyat listesi')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={t('Liste adı')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus error={!!problem} helperText={problem || t('Örn. Bahçe, Sahil şubeleri')} slotProps={{ htmlInput: { maxLength: 60 } }} />
            {!list && lists.length > 0 && (
              <TextField select label={t('Fiyatları kopyala')} value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}>
                <MenuItem value="">{t('Boş liste')}</MenuItem>
                {lists.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
              </TextField>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>{list ? t('Kaydet') : t('Oluştur')}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function PriceListPage({ id }: { id: string }) {
  const q = usePriceList(id);
  const menu = usePosMenu(q.data?.businessId);
  const back = <Button component={RouterLink} to={PRICE_LISTS_PATH} startIcon={<ArrowBackIcon />} sx={{ mb: 1, minHeight: 44 }}>{t('Fiyat listeleri')}</Button>;
  if (q.isPending || (q.data && menu.isPending)) return <Loading />;
  if (!q.data || !menu.data) return <>{back}<ErrorAlert error={q.error ?? menu.error} /></>;
  return <>{back}<PriceListEditor list={q.data} menu={menu.data} reload={() => void q.refetch()} /></>;
}

const staleOf = (e: unknown) => (e instanceof ApiError && e.code === 'POS_PRICE_LIST_STALE' ? ((e.details as { prices?: { target: string; price: number | null }[] } | undefined)?.prices ?? []) : null);

function PriceListEditor({ list, menu, reload }: { list: PriceListDetail; menu: MenuAdmin; reload(): void }) {
  const [tab, setTab] = useState<'item' | 'option'>('item');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [onlyListed, setOnlyListed] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [draft, setDraft] = useState<Record<string, string>>({});
  /** Taslağın yazıldığı birim: liste arkada başka birime geçerse yazılan sayı o birimle gönderilir, sunucu geri çevirir. */
  const [draftUnit, setDraftUnit] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  /** Yazmaya başlarken görülen fiyat; arkada yenilenen liste bunu değiştirmez. */
  const [seen, setSeen] = useState<Record<string, number | null>>({});
  /** Kayıt sırasında başkasının değiştirdiği anlaşılan fiyatlar. */
  const [moved, setMoved] = useState<Record<string, number | null>>({});
  const [dialog, setDialog] = useState<'name' | 'fill' | 'links' | 'currency' | null>(null);
  const groups = usePosOptionGroups(list.businessId, tab === 'option' || Object.keys(draft).some((k) => k.startsWith('option:')));
  const { currency, rate } = list, step = list.roundTo ?? 1;
  const saved = useMemo(() => new Map(list.prices.flatMap((p) => { const v = list.currency ? p.foreignPrice : p.price; return v == null ? [] : [[p.target, v] as const]; })), [list]);
  /** Kutudaki döviz fiyatının kasadaki karşılığı. */
  const localOf = (r: PriceTarget) => {
    const read = currency && rate && (!(r.target in draft) || draftUnit === currency) ? readPrice(r, text(r), currency) : null;
    return read && 'price' in read && read.price !== null ? localPrice(read.price, rate!, step) : null;
  };
  const items = useMemo<(PriceTarget & { categoryId: string })[]>(
    () => menu.items.filter((i) => !i.archived).map((i) => ({ target: `item:${i.id}`, name: i.name, group: i.menuCategoryId ? categoryPath(menu.categories, i.menuCategoryId) : t('Kategorisiz'), categoryId: i.menuCategoryId ?? NONE, centerPrice: i.price, negative: false, delta: false })),
    [menu],
  );
  const options = useMemo<PriceTarget[]>(
    () => (groups.data?.groups ?? []).filter((g) => !g.archived).flatMap((g) => g.options.map((o) => ({ target: `option:${o.id}`, name: `${g.name} · ${o.name}`, group: '', centerPrice: o.priceDelta, negative: g.kind === 'PORTION', delta: true }))),
    [groups.data],
  );
  const changed = Object.keys(draft);
  const guard = useLeaveGuard(changed.length > 0);
  const save = useAccountMutation((api, prices: { target: string; price: number | null; was?: number | null }[]) => api.put(`/pos-admin/price-lists/${list.id}/prices`, { prices, ...(draftUnit ? { currency: draftUnit } : {}) }), PRICE_LISTS_INVALIDATE);
  const key = searchKey(query);
  const rows = (tab === 'item' ? items.filter((r) => !category || r.categoryId === category) : options).filter((r) => (!key || searchKey(r.name).includes(key)) && (!onlyListed || saved.has(r.target) || r.target in draft));
  const text = (r: PriceTarget) => draft[r.target] ?? tlInput(saved.get(r.target));
  const edit = (r: PriceTarget, v: string) => {
    save.reset();
    setProblems(({ [r.target]: _, ...rest }) => rest);
    setSeen((p) => (r.target in draft && r.target in p ? p : { ...p, [r.target]: saved.get(r.target) ?? null }));
    if (!changed.length) setDraftUnit(currency ?? null);
    setDraft(({ [r.target]: _, ...rest }) => (v === tlInput(saved.get(r.target)) ? rest : { ...rest, [r.target]: v }));
  };
  const clear = () => { setDraft({}); setProblems({}); setSeen({}); setMoved({}); };
  /** Satır başka sekmede ya da süzgeç dışında kalmışsa görünür olsun. */
  const reveal = (r: PriceTarget) => {
    setTab(r.delta ? 'option' : 'item');
    if (!rows.slice(0, limit).includes(r)) { setCategory(''); setOnlyListed(false); setQuery(r.name); }
  };
  const submit = () => {
    const bad: Record<string, string> = {};
    const prices = [...items, ...options].filter((r) => r.target in draft).flatMap((r) => {
      const read = readPrice(r, draft[r.target], draftUnit);
      if ('problem' in read) { bad[r.target] = read.problem; return []; }
      return [{ target: r.target, price: read.price, ...(list.acceptsWas && { was: seen[r.target] ?? null }) }];
    });
    setProblems(bad);
    const first = [...items, ...options].find((r) => bad[r.target]);
    if (first) {
      reveal(first);
      return;
    }
    save.mutate(prices, {
      onSuccess: clear,
      onError: (e) => {
        const now = staleOf(e);
        if (!now) return;
        // Yazılanlar durur; yeni fiyat satırın altında yazar ve bir sonraki kayıt onu görmüş sayılır.
        const map = Object.fromEntries(now.map((p) => [p.target, p.price]));
        setMoved(map);
        setSeen((p) => ({ ...p, ...map }));
        const row = [...items, ...options].find((r) => r.target in map);
        if (row) reveal(row);
        reload();
      },
    });
  };
  const places = placesText(list);

  return (
    <>
      <PageHeader
        title={list.name}
        subtitle={t('Son değişiklik {tarih}', { tarih: fmtDateTime(list.updatedAt) }) + (list.updatedByName ? ` · ${list.updatedByName}` : '')}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {list.currencies && <Button disabled={changed.length > 0} onClick={() => setDialog('currency')}>{t('Para birimi: {birim}', { birim: currency ?? 'TRY' })}</Button>}
            <Button onClick={() => setDialog('name')}>{t('Adını değiştir')}</Button>
            <Button variant="outlined" onClick={() => setDialog('links')}>{t('Nerede geçerli?')}</Button>
          </Stack>
        }
      />
      <Alert severity={places ? 'info' : 'warning'} sx={{ mb: 2 }}>
        {places ? t('Geçerli olduğu yer: {yer}. Kaydettiğiniz fiyat bu yerlerde hemen geçer; fiyat taslağına girmez.', { yer: places }) : t('Bu liste henüz bir yere bağlı değil; bağlayınca fiyatları orada hemen geçer. "Nerede geçerli?" ile bağlayın.')}
      </Alert>
      {currency && (
        <Alert severity={rate ? 'info' : 'warning'} sx={{ mb: 2 }}>
          {rate ? t('Fiyatlar {birim} ile yazılır, kasada TL ile satılır. Kur: 1 {birim} = {kur} TL. Kur değişince TL fiyatları kendiliğinden yenilenir.', { birim: currency, kur: fmtNumber(rate, 6) })
            : t('{birim} kuru kapalı; fiyatlar son kurla kaldı.', { birim: currency })}
        </Alert>
      )}
      <SectionCard
        title={t('Fiyatlar')}
        subtitle={t('Boş bırakılan satır bugünkü fiyatıyla satılır.')}
        action={<Button variant="outlined" disabled={changed.length > 0} onClick={() => setDialog('fill')} sx={{ minHeight: 40 }}>{t('Toplu doldur')}</Button>}
      >
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          <ToggleButtonGroup size="small" exclusive value={tab} onChange={(_, v: 'item' | 'option' | null) => { if (v) { setTab(v); setLimit(PAGE); } }} aria-label={t('Fiyat türü')}>
            <ToggleButton value="item">{t('Ürünler')}</ToggleButton>
            <ToggleButton value="option">{t('Seçenekler')}</ToggleButton>
          </ToggleButtonGroup>
          <TextField size="small" label={t('Ara')} value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} sx={{ flex: '1 1 180px' }} />
          {tab === 'item' && (
            <TextField select size="small" label={t('Kategori')} value={category} onChange={(e) => { setCategory(e.target.value); setLimit(PAGE); }} sx={{ flex: '1 1 180px' }}>
              <MenuItem value="">{t('Bütün kategoriler')}</MenuItem>
              {categoryTree(menu.categories.filter((c) => !c.archived)).map(({ category: c }) => <MenuItem key={c.id} value={c.id} sx={{ whiteSpace: 'normal' }}>{categoryPath(menu.categories, c.id)}</MenuItem>)}
              <MenuItem value={NONE}>{t('Kategorisiz')}</MenuItem>
            </TextField>
          )}
          <FormControlLabel control={<Checkbox checked={onlyListed} onChange={(e) => setOnlyListed(e.target.checked)} />} label={t('Yalnız fiyatı yazılanlar')} />
        </Stack>
        {tab === 'option' && groups.isPending ? <Loading /> : tab === 'option' && groups.isError ? <ErrorAlert error={groups.error} /> : !rows.length ? (
          <Typography color="text.secondary">{tab === 'item' ? t('Bu süzgece uyan ürün yok.') : t('Bu süzgece uyan seçenek yok.')}</Typography>
        ) : (
          <Stack component="ul" aria-label={t('Fiyatlar')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {rows.slice(0, limit).map((r) => (
              <Stack key={r.target} component="li" direction="row" spacing={1.5} alignItems="center" sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{r.name}</Typography>
                  <Typography variant="body2" color="text.secondary">{[r.group, t('Merkez {fiyat}', { fiyat: fmtMoney(r.centerPrice) }), localOf(r) === null ? '' : t('Kasada {fiyat}', { fiyat: fmtMoney(localOf(r)!) })].filter(Boolean).join(' · ')}</Typography>
                </Box>
                <TextField
                  size="small"
                  placeholder={currency ? (rate ? tlInput(foreignOf(r.centerPrice, rate)) : '') : tlInput(r.centerPrice)}
                  value={text(r)}
                  onChange={(e) => edit(r, e.target.value)}
                  disabled={save.isPending}
                  error={!!problems[r.target]}
                  helperText={problems[r.target] ?? (r.target in draft && r.target in moved ? (moved[r.target] === null ? t('Bu arada listeden çıkarıldı') : t('Bu arada {fiyat} oldu', { fiyat: fmtMoney(moved[r.target]!, currency) })) : undefined)}
                  sx={{ width: { xs: 128, sm: 180 }, flex: 'none' }}
                  slotProps={{ htmlInput: { inputMode: r.negative ? 'text' : 'decimal', maxLength: 14, 'aria-label': t('{ad}: liste fiyatı', { ad: r.name }) }, input: { endAdornment: <InputAdornment position="end">{(r.target in draft ? draftUnit : currency) ?? t('TL')}</InputAdornment> } }}
                />
              </Stack>
            ))}
          </Stack>
        )}
        {rows.length > limit && <Button onClick={() => setLimit(limit + PAGE)} sx={{ mt: 1, minHeight: 40 }}>{t('Daha fazla göster ({n})', { n: rows.length - limit })}</Button>}
        {staleOf(save.error) ? <Alert severity="warning" sx={{ mt: 1 }}>{t('Bazı fiyatlar siz düzenlerken değişti. Yeni fiyatlar kutuların altında yazar; kontrol edip yeniden kaydedin.')}</Alert> : <ErrorAlert error={save.error} />}
        {changed.length > 0 && (
          <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ position: 'sticky', bottom: 0, py: 1.5, bgcolor: 'background.paper', zIndex: 1 }}>
            <Button disabled={save.isPending} onClick={() => { clear(); save.reset(); }}>{t('Değişiklikleri at')}</Button>
            <Button variant="contained" disabled={save.isPending} onClick={submit}>{t('{n} fiyatı kaydet', { n: changed.length })}</Button>
          </Stack>
        )}
      </SectionCard>
      {guard.dialog}
      {dialog === 'name' && <NameDialog businessId={list.businessId} list={list} onClose={() => setDialog(null)} />}
      {dialog === 'currency' && <CurrencyDialog list={list} onClose={() => setDialog(null)} />}
      {dialog === 'fill' && <FillDialog list={list} menu={menu} onClose={() => setDialog(null)} />}
      {dialog === 'links' && <LinksDialog list={list} menu={menu} onClose={() => setDialog(null)} />}
    </>
  );
}

/** Listenin yazıldığı para birimi ve TL karşılığının yuvarlanması. */
function CurrencyDialog({ list, onClose }: { list: PriceListDetail; onClose(): void }) {
  const [currency, setCurrency] = useState(list.currency ?? '');
  const [roundTo, setRoundTo] = useState(list.roundTo ?? 1);
  const save = useAccountMutation((api, body: object) => api.put(`/pos-admin/price-lists/${list.id}/currency`, body), PRICE_LISTS_INVALIDATE);
  const codes = [...new Set([...(list.currencies ?? []), ...(list.currency ? [list.currency] : [])])];
  const changes = currency !== (list.currency ?? '') && list.prices.length > 0;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-pl-currency">
      <DialogTitle id="pos-pl-currency">{t('Listenin para birimi')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label={t('Fiyatlar hangi parayla yazılsın?')} value={currency} onChange={(e) => setCurrency(e.target.value)} slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}>
            <MenuItem value="">{t('Türk lirası')}</MenuItem>
            {codes.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
          </TextField>
          {!codes.length && <Alert severity="info">{t('Önce Ödeme yöntemleri sayfasındaki "Döviz kurları" ile bir döviz ekleyin.')}</Alert>}
          {currency && (
            <TextField select label={t('TL fiyatı yuvarlansın')} value={roundTo} onChange={(e) => setRoundTo(Number(e.target.value))} helperText={t('Satış, fiş ve raporlar TL ile kalır.')}>
              {ROUNDING_CHOICES.map((r) => <MenuItem key={r.value} value={r.value}>{t(r.label)}</MenuItem>)}
            </TextField>
          )}
          {changes && <Alert severity="warning">{currency ? t('Yazılı {n} fiyat bugünkü kurla {birim} olur. Çevirirken birkaç kuruş değişebilir.', { n: list.prices.length, birim: currency }) : t('Yazılı {n} fiyat son TL karşılığıyla kalır ve artık kurla değişmez.', { n: list.prices.length })}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate({ currency: currency || null, ...(currency ? { roundTo } : {}) }, { onSuccess: onClose })}>{t('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Döviz fiyatının yuvarlama katları; adım listenin birimindedir. */
const FOREIGN_STEPS = [1, 10, 50, 100];

function FillDialog({ list, menu, onClose }: { list: PriceListDetail; menu: MenuAdmin; onClose(): void }) {
  // Pencere açıkken arkada yenilenen liste sürümü değiştirmesin: zam, görülen fiyatlara yapılır.
  const [seenAt] = useState(list.updatedAt);
  const [from, setFrom] = useState<'CENTER' | 'LIST'>('CENTER');
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  const [roundTo, setRoundTo] = useState(list.currency ? 10 : 50);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const fill = useAccountMutation((api, body: object) => api.post(`/pos-admin/price-lists/${list.id}/fill`, body), PRICE_LISTS_INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = percent.trim() ? parsePercent(percent) : undefined;
    const a = amount.trim() ? signedKurusOf(amount) : undefined;
    if (p === null) return setProblem(t('Yüzdeyi sayı olarak yazın (ör. 10 ya da -5).'));
    if (a === null) return setProblem(list.currency ? t('Tutarı {birim} olarak yazın (ör. 5 ya da -2,50).', { birim: list.currency }) : t('Tutarı TL olarak yazın (ör. 5 ya da -2,50).'));
    if (p === undefined && a === undefined) return setProblem(t('Yüzde ya da tutar girin.'));
    setProblem('');
    fill.mutate({
      from,
      ...(p !== undefined ? { percentBp: Math.round(p * 100) } : {}),
      ...(a !== undefined ? { amount: a } : {}),
      roundTo,
      ...(list.currency ? { currency: list.currency } : {}),
      ...(categoryIds.length ? { categoryIds } : {}),
      ...(from === 'LIST' ? { expectedUpdatedAt: seenAt } : {}),
    }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={fill.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-pl-fill">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-pl-fill">{t('Toplu doldur')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{t('Seçtiğiniz ürünlerin liste fiyatı hesaplanıp yazılır; önceki liste fiyatının yerine geçer. Seçenekler ve açık fiyatlı ürünler değişmez.')}</DialogContentText>
          <Stack spacing={2}>
            <RadioGroup value={from} onChange={(e) => setFrom(e.target.value as 'CENTER' | 'LIST')} aria-label={t('Hangi fiyattan?')}>
              <FormControlLabel value="CENTER" control={<Radio />} label={t('Merkez fiyatından')} />
              <FormControlLabel value="LIST" control={<Radio />} label={t('Listedeki fiyattan (listede yoksa merkezden)')} />
            </RadioGroup>
            <Stack direction="row" spacing={1.5}>
              <TextField label={t('Yüzde')} value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="10" fullWidth slotProps={{ htmlInput: { maxLength: 8 } }} />
              <TextField label={list.currency ? t('Tutar ({birim})', { birim: list.currency }) : t('Tutar (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="5" fullWidth slotProps={{ htmlInput: { maxLength: 14 } }} />
            </Stack>
            <Typography variant="body2" color="text.secondary">{t('Önce yüzde, sonra tutar uygulanır. İndirim için eksi yazın.')}</Typography>
            <TextField select label={t('Yuvarlama')} value={roundTo} onChange={(e) => setRoundTo(Number(e.target.value))}>
              {list.currency ? FOREIGN_STEPS.map((s) => <MenuItem key={s} value={s}>{s === 1 ? t('Yuvarlama yok') : fmtMoney(s, list.currency)}</MenuItem>) : ROUNDING_CHOICES.map((r) => <MenuItem key={r.value} value={r.value}>{t(r.label)}</MenuItem>)}
            </TextField>
            <TextField select label={t('Kategoriler')} value={categoryIds} onChange={(e) => setCategoryIds(e.target.value as unknown as string[])} helperText={categoryIds.length ? undefined : t('Seçmezseniz bütün ürünler.')} slotProps={{ select: { multiple: true } }}>
              {categoryTree(menu.categories.filter((c) => !c.archived)).map(({ category: c }) => <MenuItem key={c.id} value={c.id} sx={{ whiteSpace: 'normal' }}>{categoryPath(menu.categories, c.id)}</MenuItem>)}
            </TextField>
            {problem && <Alert severity="error">{problem}</Alert>}
            <ErrorAlert error={fill.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={fill.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={fill.isPending}>{t('Uygula')}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

const flip = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

function LinksDialog({ list, menu, onClose }: { list: PriceListDetail; menu: MenuAdmin; onClose(): void }) {
  const [branchIds, setBranchIds] = useState(list.branchIds);
  const [areaIds, setAreaIds] = useState(list.areaIds);
  const [types, setTypes] = useState(list.orderTypes ?? []);
  const settings = usePosSettings(list.orderTypes ? list.businessId : undefined);
  const known = (settings.data?.settings as { orderTypes?: string[] } | undefined)?.orderTypes ?? [];
  const typeChoices = [...new Set([...known, ...(list.orderTypes ?? [])])];
  // Kasa fiyatı adı birebir eşleştirir. Büyük/küçük harf değişikliği bile eski bağı geçersiz kılar.
  const staleTypes = settings.isSuccess ? types.filter(name => !known.includes(name)) : [];
  const save = useAccountMutation((api, body: object) => api.put(`/pos-admin/price-lists/${list.id}/links`, body), PRICE_LISTS_INVALIDATE);
  // Adı değişmiş türün eski bağı gönderilirse sunucu reddeder; değişmeyen tür listesi hiç gönderilmez.
  const typesChanged = !!list.orderTypes && (types.length !== list.orderTypes.length || types.some((x) => !list.orderTypes!.includes(x)));
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="pos-pl-links">
      <DialogTitle id="pos-pl-links">{t('Nerede geçerli?')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 1 }}>{t('Bir yer tek listeye bağlanır; başka listedeyse bu listeye geçer. Sıra: sipariş türü, bölüm, kanal fiyatı, şube.')}</DialogContentText>
        <Typography component="h3" fontWeight={600} sx={{ mt: 1 }}>{t('Şubeler ve bölümler')}</Typography>
        {menu.branches.map((b) => (
          <BranchPlaces key={b.id} branch={b} checked={branchIds.includes(b.id)} onToggle={() => setBranchIds((v) => flip(v, b.id))} areaIds={areaIds} onArea={(id) => setAreaIds((v) => flip(v, id))} />
        ))}
        {typeChoices.length > 0 && (
          <>
            <Typography component="h3" fontWeight={600} sx={{ mt: 2 }}>{t('Kendi sipariş türleriniz')}</Typography>
            {staleTypes.length > 0 && (
              <Alert severity="warning" sx={{ my: 1 }}>
                {t('Artık tanımlı olmayan sipariş türleri: {adlar}. Bu adlar yeni siparişlerde fiyatı değiştirmez. Türleri güncellemek için eski seçimleri kaldırın.', { adlar: staleTypes.join(', ') })}
              </Alert>
            )}
            {typeChoices.map((x) => <Box key={x}><FormControlLabel control={<Checkbox checked={types.includes(x)} onChange={() => setTypes((v) => flip(v, x))} />} label={x} /></Box>)}
          </>
        )}
        <ErrorAlert error={save.error ?? settings.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending || (typesChanged && (!settings.isSuccess || staleTypes.length > 0))} onClick={() => save.mutate({ branchIds, areaIds, ...(typesChanged ? { orderTypes: types } : {}) }, { onSuccess: onClose })}>{t('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Şubenin tamamı ya da tek tek bölümleri; bölümler yalnız açılınca okunur. */
function BranchPlaces({ branch, checked, onToggle, areaIds, onArea }: { branch: { id: string; name: string }; checked: boolean; onToggle(): void; areaIds: string[]; onArea(id: string): void }) {
  const [open, setOpen] = useState(false);
  const plan = usePosFloorPlan(open ? branch.id : undefined);
  const areas = (plan.data?.areas ?? []).filter((a) => !a.archived);
  return (
    <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
        <FormControlLabel control={<Checkbox checked={checked} onChange={onToggle} slotProps={{ input: { 'aria-label': t('{ad}: bütün şube', { ad: branch.name }) } }} />} label={branch.name} />
        <Button size="small" endIcon={<ExpandMoreIcon />} aria-expanded={open} aria-label={t('{ad}: bölümler', { ad: branch.name })} onClick={() => setOpen(!open)} sx={{ minHeight: 40 }}>{t('Bölümler')}</Button>
      </Stack>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ pl: 4, pb: 1 }}>
          {plan.isPending ? <Loading /> : plan.isError ? <ErrorAlert error={plan.error} /> : !areas.length ? <Typography variant="body2" color="text.secondary">{t('Bu şubede salon bölümü yok.')}</Typography> : areas.map((a) => (
            <Box key={a.id}><FormControlLabel control={<Checkbox checked={areaIds.includes(a.id)} onChange={() => onArea(a.id)} />} label={a.name} /></Box>
          ))}
        </Box>
      </Collapse>
    </Box>
  );
}
