/**
 * POS-2b: stok kartından "ürünlere seçenek olarak ekle". Bir stok kartı
 * (ör. Cheddar), seçenek başına miktar ve birim, ek fiyat, grup (var olan ya
 * da adıyla bulunan/açılan, varsayılan "Ekstralar") ve ürünler seçilir.
 * Sunucu seçeneği ekler (aynı adla varsa günceller), ürünlere bağlar ve her
 * ürünün menü reçetesine (yoksa açar) stok satırını yazar: satışta stok düşer.
 */
import {
  Alert,
  Autocomplete,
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
  Link,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { kurusOf } from '../../../lib/finance';
import type { MenuAdmin, OptionGroupAdmin, StockOptionResult } from '../../../lib/pos';
import { POS_LINKS_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { STOCK_PATHS, useProductLookup } from '../../../lib/stock';
import { ProductPicker, unitsOfFamily } from '../stock/common';
import { useNarrow } from './common';
import { t as translate } from '../../../i18n';
import { mark, richText } from './richText';

const DEFAULT_GROUP = 'Ekstralar';

/** "30", "0,5", "1.25" → sayı (en çok 4 ondalık, sıfırdan büyük); geçersizse null. */
export function stockQuantityOf(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,4})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 && n <= 100_000 ? n : null;
}

/** Sonuç cümlesi: kaç ürüne eklendi, grup kaç ürüne yeni bağlandı, kaç reçete açıldı, kaç üründen kaldırıldı. */
export function stockOptionResultText(name: string, r: Pick<StockOptionResult, 'items' | 'linked' | 'recipesCreated' | 'removed'>): string {
  const removed = r.removed ? translate('"{secenek}" {n} üründen kaldırıldı.', { secenek: name, n: r.removed }) : '';
  if (removed && !r.items) return removed;
  const linked = r.linked ? translate('grup {n} ürüne yeni bağlandı', { n: r.linked }) : translate('grup ürünlere zaten bağlıydı');
  const recipes = r.recipesCreated ? translate('{n} menü reçetesi açıldı.', { n: r.recipesCreated }) : translate('Yeni reçete açılmadı; mevcut reçetelere eklendi.');
  return [translate('"{secenek}" {n} ürüne eklendi; {grup}. {receteler}', { secenek: name, n: r.items, grup: linked, receteler: recipes }), removed].filter(Boolean).join(' ');
}

export function StockOptionDialog({ menu, groups, canRemove = false, onClose }: { menu: MenuAdmin; groups: OptionGroupAdmin[]; /** Sunucu `removeItemIds` alanını destekliyor. */ canRemove?: boolean; onClose(): void }) {
  const narrow = useNarrow();
  const businessId = menu.business.id;
  const lookup = useProductLookup(businessId);
  const [productId, setProductId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [qty, setQty] = useState('');
  const [optionName, setOptionName] = useState('');
  const [price, setPrice] = useState('');
  const [groupMode, setGroupMode] = useState<'new' | 'existing'>('new');
  const [groupName, setGroupName] = useState(DEFAULT_GROUP);
  const [groupId, setGroupId] = useState('');
  const [itemIds, setItemIds] = useState<string[]>([]);
  const [removeIds, setRemoveIds] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const products = lookup.data?.items ?? [];
  const card = products.find((p) => p.id === productId) ?? null;
  const units = card ? unitsOfFamily(lookup.data?.units ?? [], card.family, card.displayUnitId ?? card.unitId) : [];
  // Porsiyon grubuna stok seçeneği eklenmez.
  const optionGroups = groups.filter((g) => !g.archived && g.kind === 'OPTION');
  const items = useMemo(() => menu.items.filter((i) => i.kind !== 'SET' && !i.archived), [menu.items]);
  const categoryOf = (id: string | null) => menu.categories.find((c) => c.id === id)?.name ?? translate('Kategorisiz');

  // Kaldırma: seçenek seçili (ya da adı yazılı) grupta varsa, grubu kullanan ürünler arasından.
  const same = (a: string, b: string) => a.trim().toLocaleLowerCase('tr') === b.trim().toLocaleLowerCase('tr');
  const target = groupMode === 'existing' ? optionGroups.find((g) => g.id === groupId) : optionGroups.find((g) => same(g.name, groupName));
  const current = card && target?.options.find(o => same(o.name, (optionName.trim() || card.name).slice(0, 80)));
  const inTarget = canRemove && !!current;
  const usedBy = new Set(inTarget ? target!.items.map((i) => i.id) : []);
  const removable = items.filter((i) => usedBy.has(i.id) && !itemIds.includes(i.id));
  const removing = removable.filter((i) => removeIds.includes(i.id)).map((i) => i.id);
  const onlyRemoves = removing.length > 0 && !itemIds.length;
  // Boş fiyat mevcut seçeneği korur. Sıfır ise açık bir fiyat değişikliğidir.
  const delta = !onlyRemoves && price.trim() ? kurusOf(price) : undefined;
  const change = current && delta != null && delta !== current.priceDelta
    ? JSON.stringify([businessId, productId, target?.id, current.id, current.priceDelta, delta]) : null;
  const [approved, setApproved] = useState<string | null>(null);
  useEffect(() => { setApproved(null); }, [change]);
  const needsApproval = !!change && approved !== change;

  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<StockOptionResult>('/pos/option-groups/from-stock', body), POS_LINKS_INVALIDATE);

  const reset = () => {
    setProductId('');
    setUnitId('');
    setQty('');
    setOptionName('');
    setPrice('');
    setItemIds([]);
    setRemoveIds([]);
    setResult(null);
    setProblem(null);
    save.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // Yalnız kaldırmada miktar kullanılmaz; sunucu alanı yine de ister.
    const quantity = onlyRemoves && !qty.trim() ? 1 : stockQuantityOf(qty);
    if (needsApproval || save.isPending) return;
    const p = !card
      ? translate('Bir stok kartı seçin.')
      : quantity === null
        ? translate('Seçenek başına düşecek miktarı yazın (ör. 30 ya da 0,5).')
        : !units.some((u) => u.id === unitId)
          ? translate('Birimi seçin.')
          : delta === null
            ? translate('Ek fiyatı TL olarak yazın (eksi olamaz).')
            : groupMode === 'existing' && !groupId
              ? translate('Var olan bir grup seçin.')
              : groupMode === 'new' && !groupName.trim()
                ? translate('Grubun adını yazın.')
                : !itemIds.length && !removing.length
                  ? translate('En az bir ürün seçin.')
                  : null;
    setProblem(p);
    if (p || !card || quantity === null || delta === null) return;
    const name = optionName.trim();
    const body: Record<string, unknown> = {
      businessId,
      stockProductId: card.id,
      quantity,
      unitId,
      ...(name ? { optionName: name } : {}),
      ...(delta !== undefined ? { priceDelta: delta } : {}),
      ...(groupMode === 'existing' ? { groupId } : { groupName: groupName.trim() }),
      itemIds,
      ...(removing.length ? { removeItemIds: removing } : {}),
    };
    save.mutate(body, { onSuccess: (r) => setResult(stockOptionResultText(name || card.name, r)) });
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={narrow} aria-labelledby="pos-stock-option-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-stock-option-title">{translate('Stok kartından seçenek ekle')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            {translate('Ekstra peynir gibi stoktan düşmesi gereken bir seçeneği tek seferde birçok ürüne ekleyin. Seçenek seçilince her ürünün reçetesinden bu miktar stoktan düşer; grup listesinde maliyeti görünür.')}
          </DialogContentText>
          {result ? (
            <Alert severity="success" role="status">
              {result}
            </Alert>
          ) : lookup.isPending ? (
            <Loading rows={3} />
          ) : lookup.isError ? (
            <ErrorAlert error={lookup.error} onRetry={() => void lookup.refetch()} />
          ) : products.length === 0 ? (
            <Alert severity="info">
              {richText(translate('Henüz stok kartı yok. Önce {sayfa} sayfasından malzemeyi (ör. Cheddar) ekleyin.', { sayfa: mark('sayfa') }), {
                sayfa: (
                  <Link component={RouterLink} to={STOCK_PATHS.products}>
                    {translate('Stok kartları')}
                  </Link>
                ),
              })}
            </Alert>
          ) : (
            <Stack spacing={2}>
              <ProductPicker
                products={products}
                value={productId}
                disabled={save.isPending}
                onChange={(p) => {
                  if (productId && p?.id !== productId) reset();
                  setProductId(p?.id ?? '');
                  setUnitId(p ? (p.displayUnitId ?? p.unitId) : '');
                }}
                label={translate('Stok kartı')}
                required
                autoFocus
                fullWidth
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label={translate('Miktar')}
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  required={!onlyRemoves}
                  helperText={translate('Bir seçimde düşecek miktar')}
                  slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12 } }}
                  fullWidth
                />
                <TextField select label={translate('Birim')} value={units.some((u) => u.id === unitId) ? unitId : ''} onChange={(e) => setUnitId(e.target.value)} disabled={!card} required fullWidth>
                  {units.map((u) => (
                    <MenuItem key={u.id} value={u.id}>
                      {u.name} ({u.abbreviation})
                    </MenuItem>
                  ))}
                </TextField>
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label={translate('Seçenek adı')}
                  value={optionName}
                  onChange={(e) => setOptionName(e.target.value)}
                  placeholder={card?.name ?? translate('Örn. Ekstra cheddar')}
                  helperText={translate('Boş: stok kartının adı. Grupta aynı adla varsa güncellenir.')}
                  slotProps={{ htmlInput: { maxLength: 80 } }}
                  fullWidth
                />
                <TextField
                  label={translate('Ek fiyat')}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  disabled={onlyRemoves}
                  placeholder={current ? undefined : '0'}
                  helperText={current
                    ? translate('Mevcut ek fiyat {fiyat}. Boş bırakırsanız korunur.', { fiyat: fmtMoney(current.priceDelta) })
                    : translate('KDV dahil; boş: ücretsiz')}
                  slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">{translate('TL')}</InputAdornment> } }}
                  fullWidth
                />
              </Stack>
              <Box>
                <Typography id="pos-stock-option-group" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary' }}>
                  {translate('Grup')}
                </Typography>
                <RadioGroup row aria-labelledby="pos-stock-option-group" value={groupMode} onChange={(e) => setGroupMode(e.target.value as 'new' | 'existing')}>
                  <FormControlLabel value="new" control={<Radio />} label={translate('Grup adıyla')} />
                  <FormControlLabel value="existing" control={<Radio />} label={translate('Var olan grup')} disabled={!optionGroups.length} />
                </RadioGroup>
                {groupMode === 'new' ? (
                  <TextField
                    label={translate('Grup adı')}
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    helperText={translate('Bu adla bir seçenek grubu varsa ona eklenir; yoksa isteğe bağlı, çoklu bir grup açılır.')}
                    slotProps={{ htmlInput: { maxLength: 60 } }}
                    fullWidth
                  />
                ) : (
                  <TextField select label={translate('Seçim grubu')} value={groupId} onChange={(e) => setGroupId(e.target.value)} helperText={translate('Porsiyon (boy) grupları listelenmez.')} fullWidth>
                    {optionGroups.map((g) => (
                      <MenuItem key={g.id} value={g.id}>
                        {g.name}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              </Box>
              <Autocomplete
                multiple
                options={items}
                value={items.filter((i) => itemIds.includes(i.id))}
                onChange={(_, v) => setItemIds(v.map((i) => i.id))}
                getOptionLabel={(i) => i.name}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                groupBy={(i) => categoryOf(i.menuCategoryId)}
                filterSelectedOptions
                disableCloseOnSelect
                noOptionsText={translate('Eklenecek ürün yok')}
                renderInput={(params) => (
                  <TextField {...params} label={translate('Ürünler')} required={!onlyRemoves} helperText={translate('Seçenek bu ürünlere eklenir. Menü ürünleri listelenmez; seçenekleri bileşen ürünlere ekleyin.')} />
                )}
              />
              {removable.length > 0 && (
                <Autocomplete
                  multiple
                  options={removable}
                  value={removable.filter((i) => removing.includes(i.id))}
                  onChange={(_, v) => setRemoveIds(v.map((i) => i.id))}
                  getOptionLabel={(i) => i.name}
                  getOptionKey={(i) => i.id}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  groupBy={(i) => categoryOf(i.menuCategoryId)}
                  filterSelectedOptions
                  disableCloseOnSelect
                  noOptionsText={translate('Kaldırılacak ürün yok')}
                  renderInput={(params) => <TextField {...params} label={translate('Kaldırılacak ürünler')} helperText={translate('Seçenek bu ürünlerde sorulmaz ve stoktan düşmez. Diğer ürünler etkilenmez.')} />}
                />
              )}
              {change && current && delta != null && (
                <Alert severity="warning">
                  <FormControlLabel
                    control={<Checkbox checked={approved === change} disabled={save.isPending}
                      onChange={(_, checked) => setApproved(checked ? change : null)} />}
                    label={translate('{ad} için ek fiyat değişikliğini onaylıyorum. {eski} → {yeni}', {
                      ad: current.name, eski: fmtMoney(current.priceDelta), yeni: fmtMoney(delta),
                    })}
                  />
                </Alert>
              )}
              {problem && (
                <Alert severity="error" role="alert">
                  {problem}
                </Alert>
              )}
              <ErrorAlert error={save.error} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {result ? (
            <>
              <Button onClick={reset}>{translate('Bir tane daha ekle')}</Button>
              <Button variant="contained" onClick={onClose} disabled={save.isPending}>
                {translate('Kapat')}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
              <Button type="submit" variant="contained" disabled={needsApproval || save.isPending || lookup.isPending || !products.length}>
                {removing.length ? translate('Uygula') : translate('Ekle')}
              </Button>
            </>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}
