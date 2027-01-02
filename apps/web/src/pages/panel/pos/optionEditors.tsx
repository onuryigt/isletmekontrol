/**
 * Seçim grubu ve menü bölümü düzenleyicileri (POS-2; POS-2b'de diğer
 * dillerdeki adlar: grup, seçenek, bölüm). İstemci kuralları
 * sunucudaki pos/options.service.ts ile aynıdır; sunucunun 400 yanıtı da
 * pencerenin altında gösterilir.
 */
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  InputAdornment,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import type { MenuAdmin, OptionGroupAdmin, OptionGroupKind, SetSlotAdmin, StockOptionChoice } from '../../../lib/pos';
import { groupProblem, marginStatus, netPrice, optionRowProblems, POS_GROUPS_INVALIDATE, POS_SLOTS_INVALIDATE, signedKurusOf, signedTlInput, countryTaxRates, usePosOptionGroups, usePosStockOptions } from '../../../lib/posPanel';
import { i18nPayload, type Lang } from '../../../lib/posCatalog';
import { sourceCategoryChoices, sourceItemsOf } from '../../../lib/posOptionPages';
import { useAccountMutation } from '../../../lib/queries';
import { I18nFields, ItemImageField } from './CatalogExtras';
import { PromptI18nFields } from './optionShared';
import { useNarrow } from './common';
import { draggingSx, useSortable } from './Sortable';
import { t as translate } from '../../../i18n';

let seq = 0;
/** Kaynak seçiminde "elle" değeri (menü bölümü ve seçim grubu). */
const MANUAL = '__manual__';
const newKey = () => `n${++seq}`;

/** Boş grup ekranından "örnekle başla" için hazır grup. */
export interface GroupTemplate {
  kind: OptionGroupKind;
  name: string;
  prompt: string;
  options: { name: string; priceDelta: number; isDefault: boolean }[];
}

interface OptionRow {
  key: string;
  id?: string;
  name: string;
  price: string;
  isDefault: boolean;
  active: boolean;
  stock: StockOptionChoice | null;
  stockChanged: boolean;
  /** Porsiyon barkodu. */
  barcode: string;
  /** Seçeneğin kendi KDV oranı; null ürünün oranı. */
  taxRateBp: number | null;
  /** Hesap ve mutfak fişinde yazılsın mı. */
  printBill: boolean;
  printKitchen: boolean;
  /** Kayıtlı görsel; sunucu göndermiyorsa undefined (alan çıkmaz). */
  imageUrl?: string | null;
  /** Boy çarpanının giriş metni; boş: çarpan yok. */
  multiplier: string;
  /** Merkezden ayrı fiyatı olan şubeler. */
  branchIds: string[];
  /** POS-2b: diğer dillerdeki ad (taslak) ve kayıtlı hali. */
  i18n: Partial<Record<Lang, string>>;
  i18nInitial: Record<string, string>;
  /** menu2: kategoriden gelen seçenek (adı ürünü izler, kaldırılamaz; kapatılabilir). */
  sourced?: boolean;
}

const intOf = (t: string): number | null => (/^\d{1,2}$/.test(t.trim()) ? Number(t.trim()) : null);

/** Seçim türü kartı (radyo). */
function KindCard({ selected, title, text, onSelect, ...rest }: { selected: boolean; title: string; text: string; onSelect(): void; tabIndex: number; onKeyDown(e: KeyboardEvent): void }) {
  const ds = useDs();
  return (
    <Box
      component="button"
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      {...rest}
      sx={{
        flex: 1,
        textAlign: 'left',
        p: 1.5,
        borderRadius: 2,
        cursor: 'pointer',
        bgcolor: selected ? ds.accentSoft : ds.surface,
        color: 'text.primary',
        border: `2px solid ${selected ? ds.accent : ds.line2}`,
        font: 'inherit',
        '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: 2 },
      }}
    >
      <Typography fontWeight={600}>{title}</Typography>
      <Typography variant="body2" color="text.secondary">
        {text}
      </Typography>
    </Box>
  );
}

function KindPicker({ value, onChange }: { value: OptionGroupKind; onChange(k: OptionGroupKind): void }) {
  const kinds: { k: OptionGroupKind; title: string; text: string }[] = [
    { k: 'OPTION', title: translate('Seçenek grubu'), text: translate('Süt, sos, pişme derecesi, ekstralar. Zorunlu ya da isteğe bağlı; ek fiyat eklenebilir.') },
    { k: 'PORTION', title: translate('Porsiyon (boy)'), text: translate('Küçük, orta, büyük. Tam bir boy seçilir; küçük boy için eksi fark girilebilir.') },
  ];
  const keys = (e: KeyboardEvent) => {
    if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const next = value === 'OPTION' ? 'PORTION' : 'OPTION';
      onChange(next);
      (e.currentTarget.parentElement?.querySelector(`[data-kind="${next}"]`) as HTMLElement | null)?.focus();
    }
  };
  return (
    <Box>
      <Typography id="pos-group-kind" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.75 }}>
        {translate('Tür')}
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} role="radiogroup" aria-labelledby="pos-group-kind">
        {kinds.map((x) => (
          <KindCard key={x.k} data-kind={x.k} selected={value === x.k} title={x.title} text={x.text} onSelect={() => onChange(x.k)} tabIndex={value === x.k ? 0 : -1} onKeyDown={keys} />
        ))}
      </Stack>
    </Box>
  );
}

function rowFromOption(o: OptionGroupAdmin['options'][number]): OptionRow {
  return {
    key: o.id,
    id: o.id,
    name: o.name,
    price: signedTlInput(o.priceDelta),
    isDefault: o.isDefault,
    active: o.active,
    stock: o.stock ? { id: o.stock.optionId, label: o.stock.label, cost: o.stock.cost, saleKey: o.saleKey } : null,
    stockChanged: false,
    barcode: o.barcode ?? '',
    taxRateBp: o.taxRateBp ?? null,
    printBill: o.printBill ?? true,
    printKitchen: o.printKitchen ?? true,
    imageUrl: o.imageUrl,
    multiplier: o.multiplier == null ? '' : String(o.multiplier).replace('.', ','),
    branchIds: (o.branchPrices ?? []).map((p) => p.branchId),
    i18n: o.nameI18n ?? {},
    i18nInitial: o.nameI18n ?? {},
    sourced: !!o.sourceItemId,
  };
}

const emptyRow = (): OptionRow => ({ key: newKey(), name: '', price: '', isDefault: false, active: true, stock: null, stockChanged: false, barcode: '', taxRateBp: null, printBill: true, printKitchen: true, multiplier: '', branchIds: [], i18n: {}, i18nInitial: {} });
/** Çarpan metni: boş null, geçersiz NaN. */
function multiplierOf(text: string, max: number): number | null {
  const s = text.trim().replace(',', '.');
  if (!s) return null;
  const v = /^\d{1,2}(\.\d{1,3})?$/.test(s) ? Number(s) : NaN;
  return v > 0 && v <= max ? v : NaN;
}
const BARCODE_RE = /^[0-9A-Za-z\-.]{3,40}$/;

/** En sık KDV oranı (bağlı ürünlerden; yoksa %10): seçeneğin net ek fiyatı için. */
function commonTax(menu: MenuAdmin, itemIds: string[]): number {
  const counts = new Map<number, number>();
  for (const i of menu.items) if (itemIds.includes(i.id)) counts.set(i.taxRateBp, (counts.get(i.taxRateBp) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? menu.defaultTaxBp ?? 1000;
}

function OptionCostHint({ cost, delta, taxBp, multiplied }: { cost: number | null; delta: number | null; taxBp: number; /** Çarpanlı boyda gelir ürünün fiyatından da gelir; marj burada hesaplanmaz. */ multiplied: boolean }) {
  if (cost === null) return <StatusBadge status="locked" label={translate('Stok maliyeti hesaplanmadı')} />;
  const net = delta !== null && delta > 0 ? netPrice(delta, taxBp) : 0;
  const margin = net > 0 ? Math.round(((net - cost) / net) * 10_000) : null;
  return (
    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
      <StatusBadge status="ontrack" label={translate('Maliyet {tutar}', { tutar: fmtMoney(cost) })} />
      {multiplied ? null : margin !== null ? (
        <StatusBadge status={marginStatus(margin)} label={translate('Ek fiyatın marjı %{round}', { round: Math.round(margin / 100) })} />
      ) : cost > 0 ? (
        <StatusBadge status="behind" label={translate('Ücretsiz: maliyet ana ürüne biner')} />
      ) : null}
    </Stack>
  );
}

export function OptionGroupDialog({
  menu,
  group,
  template,
  onClose,
  onSaved,
  title,
}: {
  menu: MenuAdmin;
  group: OptionGroupAdmin | null;
  template?: GroupTemplate;
  onClose(): void;
  /** d1c: kaydedilince grubun kimliği (ürün penceresinden açılınca ürüne bağlamak için). */
  onSaved?(id: string): void;
  /** d1c: başlık (ör. "Bu ürüne özel seçenek"). */
  title?: string;
}) {
  const narrow = useNarrow();
  const businessId = menu.business.id;
  const stockQ = usePosStockOptions(businessId);
  const caps = usePosOptionGroups(businessId).data;
  const multiplierMax = caps?.multiplierMax ?? 0;
  const src = group ?? template;
  const [kind, setKind] = useState<OptionGroupKind>(src?.kind ?? 'OPTION');
  const [name, setName] = useState(src?.name ?? '');
  const [prompt, setPrompt] = useState((group ? group.prompt : template?.prompt) ?? '');
  const [required, setRequired] = useState((group?.minSelect ?? 0) > 0);
  const [multi, setMulti] = useState(!!group && group.maxSelect !== 1);
  const [minText, setMinText] = useState(String(Math.max(1, group?.minSelect ?? 1)));
  const [maxText, setMaxText] = useState(group?.maxSelect && group.maxSelect > 1 ? String(group.maxSelect) : '3');
  const [unlimited, setUnlimited] = useState(!!group && group.maxSelect === null);
  const [allowRepeat, setAllowRepeat] = useState(group?.allowRepeat ?? false);
  const [i18n, setI18n] = useState<Partial<Record<Lang, string>>>(group?.nameI18n ?? {});
  const [promptI18n, setPromptI18n] = useState<Partial<Record<Lang, string>>>(group?.promptI18n ?? {});
  // menu2: seçenek kaynağı (elle ya da bir satış kategorisinin ürünleri).
  const [source, setSource] = useState<string>(group?.sourceCategoryId ?? MANUAL);
  const [rows, setRows] = useState<OptionRow[]>(() =>
    group ? group.options.map(rowFromOption) : template ? template.options.map((o) => ({ ...emptyRow(), name: o.name, price: signedTlInput(o.priceDelta), isDefault: o.isDefault })) : [emptyRow()],
  );
  const initialItems = useMemo(() => group?.items.map((i) => i.id) ?? [], [group]);
  const [itemIds, setItemIds] = useState<string[]>(initialItems);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const nameRefs = useRef(new Map<string, HTMLInputElement>());
  const createdId = useRef<string | null>(null);

  useEffect(() => {
    if (focusKey) {
      nameRefs.current.get(focusKey)?.focus();
      setFocusKey(null);
    }
  }, [focusKey]);

  const portion = kind === 'PORTION';
  const sourced = !portion && source !== MANUAL;
  const sourceChoices = useMemo(() => sourceCategoryChoices(menu.categories, group?.sourceCategoryId), [menu.categories, group?.sourceCategoryId]);
  const sourcePreview = sourced ? sourceItemsOf(menu.items, source) : [];
  // Kaynaklı grupta boş yeni satır yok sayılır (seçenekler kategoriden gelir).
  const ignored = (r: OptionRow) => sourced && !r.id && !r.name.trim();
  const minN = intOf(minText);
  const maxN = intOf(maxText);
  const rules = portion
    ? { minSelect: 1, maxSelect: 1 as number | null, allowRepeat: false }
    : !multi
      ? { minSelect: required ? 1 : 0, maxSelect: 1 as number | null, allowRepeat: false }
      : { minSelect: required ? (minN ?? 1) : 0, maxSelect: unlimited ? null : (maxN ?? 1), allowRepeat };
  const parsed = rows.map((r) => ({ name: r.name, priceDelta: signedKurusOf(r.price), isDefault: r.isDefault, active: r.active }));
  const draft = { kind, name, ...rules, options: parsed };
  const rowProblems = optionRowProblems(draft);
  const countProblem =
    !portion && multi && ((required && (minN === null || minN < 1 || minN > 50)) || (!unlimited && (maxN === null || maxN < 1 || maxN > 50))) ? translate('En az ve en çok seçim 1 ile 50 arasında bir sayı olmalı.') : null;
  const taxBp = commonTax(menu, itemIds);
  const canTax = !portion && !!caps?.optionBranchPrices;
  const canMultiply = portion && multiplierMax > 0;
  const taxChoices = [...new Set([...countryTaxRates(menu), ...(menu.taxGroups ?? []).map((g) => g.rateBp), ...rows.flatMap((r) => (r.taxRateBp === null ? [] : [r.taxRateBp]))])].sort((a, b) => a - b);
  const taxText = (bp: number) => {
    const names = (menu.taxGroups ?? []).filter((g) => g.rateBp === bp).map((g) => g.name);
    return `%${fmtNumber(bp / 100)}${names.length ? ` (${names.join(', ')})` : ''}`;
  };

  const linkable = useMemo(() => menu.items.filter((i) => i.kind !== 'SET' && (!i.archived || itemIds.includes(i.id))), [menu.items, itemIds]);
  const stockChoices = stockQ.data?.options ?? [];

  const save = useAccountMutation(async (api, body: Record<string, unknown>) => {
    let id = group?.id ?? createdId.current;
    if (!id) {
      const res = await api.post<{ id: string }>('/pos/option-groups', { businessId, ...body });
      id = createdId.current = res.id;
      if (itemIds.length) await api.patch(`/pos/option-groups/${id}`, { itemIds });
      return;
    }
    const links = !group || !same(itemIds, initialItems) ? { itemIds } : {};
    await api.patch(`/pos/option-groups/${id}`, { ...body, ...links });
  }, POS_GROUPS_INVALIDATE);

  const setRow = (key: string, patch: Partial<OptionRow>) =>
    setRows((prev) =>
      prev.map((r) => {
        if (r.key === key) return { ...r, ...patch };
        // Tekli seçimde yalnız bir varsayılan olur.
        if (patch.isDefault && (portion || !multi)) return { ...r, isDefault: false };
        return r;
      }),
    );
  const addRow = (after?: string) => {
    const row = emptyRow();
    setRows((prev) => {
      const i = after ? prev.findIndex((r) => r.key === after) : prev.length - 1;
      const out = prev.slice();
      out.splice(i + 1, 0, row);
      return out;
    });
    setFocusKey(row.key);
  };
  const onNameKey = (key: string) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const i = rows.findIndex((r) => r.key === key);
    if (i === rows.length - 1) addRow(key);
    else setFocusKey(rows[i + 1].key);
  };
  const sort = useSortable({ items: rows, getId: (r: OptionRow) => r.key, getLabel: (r: OptionRow) => r.name.trim() || translate('Adsız seçenek'), onReorder: (ids) => setRows((prev) => ids.map((id) => prev.find((r) => r.key === id)!)) });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const badBarcode = portion && rows.some((r) => r.barcode.trim() && !BARCODE_RE.test(r.barcode.trim()));
    const badMultiplier = canMultiply && rows.some((r) => Number.isNaN(multiplierOf(r.multiplier, multiplierMax)));
    // Kaynaklı grupta seçenek sayısı ve zorunluluk, kategorinin ürünleriyle sunucuda denetlenir.
    const whole = sourced ? (name.trim() ? null : translate('Grubun adını yazın.')) : groupProblem(draft);
    const p = countProblem ?? whole ?? (rowProblems.some((x, i) => x && !ignored(rows[i])) ? translate('İşaretli seçenekleri düzeltin.') : null) ?? (badMultiplier ? translate('İşaretli seçenekleri düzeltin.') : null) ?? (badBarcode ? translate('Barkod 3-40 karakter, rakam ve harf olmalı.') : null);
    setProblem(p);
    if (p) return;
    const options = rows.flatMap((r, i) => (ignored(r) ? [] : [[r, i] as const])).map(([r, i]) => {
      const o: Record<string, unknown> = { ...(r.id ? { id: r.id } : {}), name: r.name.trim(), priceDelta: parsed[i].priceDelta, isDefault: r.isDefault, active: r.active };
      if (!r.id && r.stock) o.stockOptionId = r.stock.id;
      if (r.id && r.stockChanged) o.stockOptionId = r.stock?.id ?? null;
      if (portion) o.barcode = r.barcode.trim() || null;
      if (canTax) o.taxRateBp = r.taxRateBp;
      // Fiş tercihi yalnız değiştiyse gider (gönderilmeyen alan sunucuda korunur).
      const saved = group?.options.find((x) => x.id === r.id);
      if (!portion && r.printBill !== (saved?.printBill ?? true)) o.printBill = r.printBill;
      if (!portion && r.printKitchen !== (saved?.printKitchen ?? true)) o.printKitchen = r.printKitchen;
      if (canMultiply) o.multiplier = multiplierOf(r.multiplier, multiplierMax);
      const names = r.sourced ? null : i18nPayload(r.i18n, r.i18nInitial);
      if (names) o.nameI18n = names;
      return o;
    });
    const names = i18nPayload(i18n, group?.nameI18n ?? {});
    const prompts = i18nPayload(promptI18n, group?.promptI18n ?? {});
    save.mutate(
      {
        name: name.trim(),
        prompt: prompt.trim() || null,
        ...(names ? { nameI18n: names } : {}),
        ...(prompts ? { promptI18n: prompts } : {}),
        kind,
        ...rules,
        options,
        ...(sourced ? { sourceCategoryId: source } : group?.sourceCategoryId ? { sourceCategoryId: null } : {}),
      },
      {
        onSuccess: () => {
          const id = group?.id ?? createdId.current;
          if (id) onSaved?.(id);
          onClose();
        },
      },
    );
  };

  const stockOptionsFor = (r: OptionRow) => (r.stock && !stockChoices.some((c) => c.id === r.stock!.id) ? [r.stock, ...stockChoices] : stockChoices);

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="pos-group-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-group-title">{title ?? (group ? translate('Seçim grubunu düzenle') : translate('Seçim grubu ekle'))}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            <KindPicker
              value={kind}
              onChange={(k) => {
                setKind(k);
                if (k === 'PORTION') setAllowRepeat(false);
              }}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label={translate('Ad')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus={!group}
                placeholder={portion ? translate('Örn. Boy') : translate('Örn. Süt seçimi')}
                error={tried && !name.trim()}
                helperText={tried && !name.trim() ? translate('Grubun adını yazın.') : translate('Panelde ve raporlarda görünür.')}
                slotProps={{ htmlInput: { maxLength: 60 } }}
                fullWidth
              />
              <TextField
                label={translate('Soru metni')}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={portion ? translate('Örn. Hangi boy olsun?') : translate('Örn. Hangi süt olsun?')}
                helperText={translate('İsteğe bağlı. Satış ekranında grubun başlığı olur.')}
                slotProps={{ htmlInput: { maxLength: 120 } }}
                fullWidth
              />
            </Stack>
            <I18nFields value={i18n} onChange={setI18n} idPrefix="pos-group" maxLength={60} />
            <PromptI18nFields value={promptI18n} onChange={setPromptI18n} idPrefix="pos-group-prompt" />

            {portion ? (
              <Alert severity="info">{translate('Satışta tam bir boy seçilir (zorunlu, tekli). Varsayılan boy önceden seçili gelir; küçük boy için eksi fark girebilirsiniz.')}</Alert>
            ) : (
              <Card variant="outlined" sx={{ p: 1.5 }}>
                <Stack spacing={1.5}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                    <FormControlLabel control={<Switch checked={required} onChange={(e) => setRequired(e.target.checked)} />} label={translate('Zorunlu')} />
                    <Box>
                      <ToggleButtonGroup exclusive size="small" value={multi ? 'multi' : 'single'} onChange={(_, v: string | null) => v && setMulti(v === 'multi')} aria-label={translate('Seçim sayısı')}>
                        <ToggleButton value="single">{translate('Tekli')}</ToggleButton>
                        <ToggleButton value="multi">{translate('Çoklu')}</ToggleButton>
                      </ToggleButtonGroup>
                    </Box>
                    <Typography variant="body2" color="text.secondary">
                      {required ? translate('Seçim yapılmadan ürün eklenmez.') : translate('Müşteri isterse seçer.')}
                    </Typography>
                  </Stack>
                  {multi && (
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
                      <TextField
                        size="small"
                        label={translate('En az')}
                        value={required ? minText : '0'}
                        onChange={(e) => setMinText(e.target.value)}
                        disabled={!required}
                        helperText={required ? undefined : translate('İsteğe bağlı grupta 0')}
                        slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }}
                        sx={{ width: 120 }}
                      />
                      <TextField
                        size="small"
                        label={translate('En çok')}
                        value={unlimited ? '' : maxText}
                        onChange={(e) => setMaxText(e.target.value)}
                        disabled={unlimited}
                        placeholder={unlimited ? translate('Sınırsız') : undefined}
                        slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }}
                        sx={{ width: 120 }}
                      />
                      <FormControlLabel control={<Checkbox checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} />} label={translate('Sınırsız')} />
                      <FormControlLabel control={<Switch checked={allowRepeat} onChange={(e) => setAllowRepeat(e.target.checked)} />} label={translate('Aynı seçenek birden çok kez seçilebilir')} />
                    </Stack>
                  )}
                  {countProblem && tried && (
                    <Typography variant="body2" color="error" role="alert">
                      {countProblem}
                    </Typography>
                  )}
                </Stack>
              </Card>
            )}

            {!portion && (
              <Box>
                <Typography id="pos-group-source" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>
                  {translate('Seçeneklerin kaynağı')}
                </Typography>
                <RadioGroup
                  row
                  aria-labelledby="pos-group-source"
                  value={sourced ? 'category' : MANUAL}
                  onChange={(e) => setSource(e.target.value === MANUAL ? MANUAL : (group?.sourceCategoryId ?? sourceChoices.find((c) => !c.label.endsWith('(arşivde)'))?.id ?? MANUAL))}
                >
                  <FormControlLabel value={MANUAL} control={<Radio />} label={translate('Elle girilen seçenekler')} />
                  <FormControlLabel value="category" control={<Radio />} label={translate('Seçenekleri bu kategorinin ürünlerinden doldur')} disabled={!sourceChoices.length} />
                </RadioGroup>
                {sourced && (
                  <Stack spacing={1} sx={{ mt: 1 }}>
                    <TextField select label={translate('Kaynak kategori')} value={source} onChange={(e) => setSource(e.target.value)} sx={{ maxWidth: { sm: 420 } }} fullWidth>
                      {sourceChoices.map((c) => (
                        <MenuItem key={c.id} value={c.id} sx={{ pl: 1 + (c.depth - 1) * 2 }}>
                          {c.label}
                        </MenuItem>
                      ))}
                    </TextField>
                    <Alert severity="info">
                      {translate('Yalnız bu kategoride doğrudan duran (alt kategoriler dahil değil), satışta ve arşivde olmayan ürünler seçenek olur ({adet} ürün{liste}). ', { adet: sourcePreview.length, liste: sourcePreview.length ? `: ${sourcePreview.slice(0, 6).map((i) => i.name).join(', ')}${sourcePreview.length > 6 ? '…' : ''}` : '' })}
                      {translate('Seçeneğin adı ürünü izler; ek fiyat ilk eklemede 0\'dır, değiştirdiğiniz fiyat ve varsayılan korunur. Kategoriden çıkan ürünün seçeneği arşivlenir, ürün geri gelince yeniden açılır. Elle eklediğiniz seçenekler olduğu gibi kalır.')}
                    </Alert>
                    {group?.sourceCategoryId && source !== group.sourceCategoryId && <Alert severity="warning">{translate('Kaynak değişince önceki kategorinin ürünlerinden gelen seçenekler arşivlenir.')}</Alert>}
                  </Stack>
                )}
                {!sourced && group?.sourceCategoryId && (
                  <Alert severity="warning" sx={{ mt: 1 }}>
                    {translate('Kaynak kaldırılınca kategoriden gelen seçenekler elle seçeneğe döner; ürüne yeni eklenenler artık kendiliğinden gelmez.')}
                  </Alert>
                )}
              </Box>
            )}

            <Box>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography fontWeight={600} id="pos-group-options">
                  {portion ? translate('Boylar') : translate('Seçenekler')}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {translate('Ad kutusunda Enter: yeni satır')}
                </Typography>
              </Stack>
              {stockQ.isError && (
                <Alert severity="warning" sx={{ mb: 1 }}>
                  {translate('Stok reçetesi opsiyonları yüklenemedi; stok bağı şimdilik değiştirilemez.')}
                </Alert>
              )}
              {sort.live}
              <Stack component="ul" spacing={1} aria-labelledby="pos-group-options" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {sort.ordered.map((r, idx) => {
                  const i = rows.indexOf(r);
                  const rowErr = tried ? rowProblems[i] : null;
                  const priceErr = rowErr && (rowErr.startsWith('Ek fiyat') || rowErr.startsWith('Eksi')) ? rowErr : null;
                  const nameErr = rowErr && !priceErr ? rowErr : null;
                  const label = r.name.trim() || translate('{sira}. seçenek', { sira: idx + 1 });
                  const times = canMultiply ? multiplierOf(r.multiplier, multiplierMax) : null;
                  const timesErr = tried && Number.isNaN(times);
                  const ownBranches = menu.branches.filter((b) => r.branchIds.includes(b.id)).map((b) => b.name);
                  return (
                    <Card key={r.key} component="li" variant="outlined" {...sort.rowProps(r)} aria-label={label} sx={{ p: 1.25, opacity: r.active ? 1 : 0.75, ...draggingSx }}>
                      <Stack direction="row" spacing={1} alignItems="flex-start">
                        <Box sx={{ pt: 0.5 }}>{sort.handle(r)}</Box>
                        <Stack spacing={1.25} sx={{ flex: 1, minWidth: 0 }}>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
                            <TextField
                              size="small"
                              label={translate('Seçenek adı')}
                              value={r.name}
                              disabled={r.sourced}
                              onChange={(e) => setRow(r.key, { name: e.target.value })}
                              onKeyDown={onNameKey(r.key)}
                              inputRef={(el: HTMLInputElement | null) => {
                                if (el) nameRefs.current.set(r.key, el);
                                else nameRefs.current.delete(r.key);
                              }}
                              error={!!nameErr && !ignored(r)}
                              helperText={(ignored(r) ? null : nameErr) ?? (r.sourced ? translate('Kategoriden; adı ürünü izler') : undefined)}
                              slotProps={{ htmlInput: { maxLength: 80 } }}
                              sx={{ flex: 2 }}
                            />
                            <TextField
                              size="small"
                              label={translate('Ek fiyat')}
                              value={r.price}
                              onChange={(e) => setRow(r.key, { price: e.target.value })}
                              placeholder="0"
                              error={!!priceErr}
                              helperText={priceErr ?? (portion ? translate('Eksi olabilir') : undefined)}
                              slotProps={{ htmlInput: { inputMode: portion ? 'text' : 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">{translate('TL')}</InputAdornment> } }}
                              sx={{ flex: 1, minWidth: 130 }}
                            />
                            {canMultiply && (
                              <TextField
                                size="small"
                                label={translate('Çarpan')}
                                value={r.multiplier}
                                onChange={(e) => setRow(r.key, { multiplier: e.target.value })}
                                placeholder={translate('Örn. 1,5')}
                                error={timesErr}
                                helperText={timesErr ? translate('0,001 ile {enCok} arasında, en çok üç ondalık yazın.', { enCok: multiplierMax }) : translate('Boşsa yalnız ek fiyat')}
                                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6, 'aria-label': translate('{etiket}: çarpan', { etiket: label }) } }}
                                sx={{ flex: 1, minWidth: 130 }}
                              />
                            )}
                            {canTax && (
                              <TextField
                                select
                                size="small"
                                label={translate('KDV')}
                                value={r.taxRateBp === null ? '' : String(r.taxRateBp)}
                                onChange={(e) => setRow(r.key, { taxRateBp: e.target.value === '' ? null : Number(e.target.value) })}
                                slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
                                helperText={r.taxRateBp !== null && menu.taxGroups?.length && !menu.taxGroups.some((g) => g.rateBp === r.taxRateBp) ? translate('Bu oranın KDV grubu yok; grup açılmadan yazar kasaya gönderilemez.') : undefined}
                                sx={{ flex: 1, minWidth: 150 }}
                              >
                                <MenuItem value="">{translate('Ürünün oranı')}</MenuItem>
                                {taxChoices.map((bp) => (
                                  <MenuItem key={bp} value={String(bp)}>
                                    {taxText(bp)}
                                  </MenuItem>
                                ))}
                              </TextField>
                            )}
                          </Stack>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }}>
                            <Autocomplete
                              size="small"
                              options={stockOptionsFor(r)}
                              value={r.stock}
                              loading={stockQ.isPending}
                              disabled={stockQ.isError}
                              onChange={(_, v) => setRow(r.key, { stock: v, stockChanged: true })}
                              getOptionLabel={(o) => o.label}
                              isOptionEqualToValue={(a, b) => a.id === b.id}
                              noOptionsText={translate('Menü reçetelerinde opsiyon yok')}
                              loadingText={translate('Yükleniyor')}
                              clearText={translate('Stok bağını kaldır')}
                              openText={translate('Aç')}
                              closeText={translate('Kapat')}
                              renderOption={(props, o) => {
                                const { key, ...rest } = props as typeof props & { key: string };
                                return (
                                  <li key={key} {...rest}>
                                    <Box>
                                      <Typography variant="body2">{o.label}</Typography>
                                      <Typography variant="caption" color="text.secondary">
                                        {o.cost !== null ? translate('Maliyet {tutar}', { tutar: fmtMoney(o.cost) }) : translate('Maliyet hesaplanmadı')}
                                      </Typography>
                                    </Box>
                                  </li>
                                );
                              }}
                              renderInput={(params) => <TextField {...params} label={translate('Stok bağı')} placeholder={translate('Reçete opsiyonu ara')} helperText={r.stock ? undefined : translate('Bağlanınca satışta stoktan düşer, maliyeti görünür.')} />}
                              sx={{ flex: 2, minWidth: 0 }}
                            />
                            {portion && (
                              <TextField
                                label={translate('Barkod')}
                                value={r.barcode}
                                onChange={(e) => setRow(r.key, { barcode: e.target.value })}
                                error={tried && !!r.barcode.trim() && !BARCODE_RE.test(r.barcode.trim())}
                                helperText={translate('Okutulunca ürün bu boyla eklenir')}
                                inputProps={{ inputMode: 'numeric', 'aria-label': translate('{etiket} barkodu', { etiket: label }) }}
                                sx={{ flex: 1, minWidth: 140 }}
                              />
                            )}
                            <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                              <FormControlLabel control={<Checkbox checked={r.isDefault} onChange={(e) => setRow(r.key, { isDefault: e.target.checked })} />} label={translate('Varsayılan')} />
                              <FormControlLabel control={<Switch checked={r.active} onChange={(e) => setRow(r.key, { active: e.target.checked })} />} label={r.active ? translate('Açık|anahtar') : translate('Tükendi')} />
                              <IconButton
                                aria-label={r.sourced ? translate('{etiket} kategoriden geliyor; kaldırılamaz, kapatabilirsiniz', { etiket: label }) : translate('{etiket} seçeneğini kaldır', { etiket: label })}
                                onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                                disabled={rows.length === 1 || r.sourced}
                              >
                                <CloseIcon fontSize="small" />
                              </IconButton>
                            </Stack>
                          </Stack>
                          {!portion && (
                            <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                              <FormControlLabel
                                disabled={!!parsed[i].priceDelta}
                                control={<Checkbox checked={r.printBill || !!parsed[i].priceDelta} onChange={(e) => setRow(r.key, { printBill: e.target.checked })} slotProps={{ input: { 'aria-label': translate('{etiket}: hesap fişinde yaz', { etiket: label }) } }} />}
                                label={translate('Hesap fişinde yaz')}
                              />
                              <FormControlLabel
                                control={<Checkbox checked={r.printKitchen} onChange={(e) => setRow(r.key, { printKitchen: e.target.checked })} slotProps={{ input: { 'aria-label': translate('{etiket}: mutfak fişinde yaz', { etiket: label }) } }} />}
                                label={translate('Mutfak fişinde yaz')}
                              />
                              {!!parsed[i].priceDelta && !r.printBill && <Typography variant="caption" color="text.secondary">{translate('Ücretli seçenek hesapta hep yazılır.')}</Typography>}
                            </Stack>
                          )}
                          {r.id && r.imageUrl !== undefined && (
                            <ItemImageField compact itemId={r.id} imageUrl={r.imageUrl} endpoint={`/pos/options/${r.id}/image`} label={translate('{etiket} görseli', { etiket: label })} noun={translate('Seçenek')} invalidate={POS_GROUPS_INVALIDATE} />
                          )}
                          {r.stock && <OptionCostHint cost={r.stock.cost} delta={parsed[i].priceDelta} taxBp={r.taxRateBp ?? taxBp} multiplied={!!times} />}
                          {!!times && (
                            <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
                              {translate('Fiyat: ürünün fiyatı × {carpan}, üstüne ek fiyat. ', { carpan: fmtNumber(times) })}
                              {r.stock ? translate('Reçete {carpan} ile çarpılır; bağlı stok malzemesi ayrıca bir kez düşer. Stok bağına reçetenin tamamını yazmayın.', { carpan: fmtNumber(times) }) : translate('Reçete de {carpan} ile çarpılır.', { carpan: fmtNumber(times) })}
                            </Typography>
                          )}
                          {ownBranches.length > 0 && (
                            <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
                              {translate('Ayrı fiyatı olan şube: {subeler}', { subeler: ownBranches.join(', ') })}
                            </Typography>
                          )}
                          {!r.sourced && <I18nFields value={r.i18n} onChange={(v) => setRow(r.key, { i18n: v })} idPrefix={`pos-opt-${r.key}`} label={label} maxLength={80} compact />}
                        </Stack>
                      </Stack>
                    </Card>
                  );
                })}
              </Stack>
              {rows.some((r) => !r.id) && (
                <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
                  {translate('Yeni eklenen satıra görsel, grup kaydedildikten sonra yüklenir.')}
                </Typography>
              )}
              <Button startIcon={<AddIcon />} onClick={() => addRow()} sx={{ mt: 1 }}>
                {portion ? translate('Boy ekle') : translate('Seçenek ekle')}
              </Button>
            </Box>

            <Autocomplete
              multiple
              options={linkable}
              value={linkable.filter((i) => itemIds.includes(i.id))}
              onChange={(_, v) => setItemIds(v.map((i) => i.id))}
              getOptionLabel={(i) => i.name + (i.archived ? translate(' (arşivde)') : '')}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              groupBy={(i) => menu.categories.find((c) => c.id === i.menuCategoryId)?.name ?? translate('Kategorisiz')}
              filterSelectedOptions
              noOptionsText={translate('Bağlanacak ürün yok')}
              renderInput={(params) => (
                <TextField {...params} label={translate('Bu grubu kullanan ürünler')} helperText={translate('Seçilen ürünlerde bu grup satış ekranında sorulur. Menü ürünlerine bağlanmaz; grubu menünün bileşen ürünlerine bağlayın.')} />
              )}
            />

            {problem && (
              <Alert severity="error" role="alert">
                {problem}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {group ? translate('Kaydet') : translate('Grubu ekle')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

// ---- Menü bölümü ----

interface SlotRow {
  key: string;
  menuItemId: string;
  name: string;
  listPrice: number;
  archived: boolean;
  price: string;
  isDefault: boolean;
  active: boolean;
}

export function SetSlotDialog({ menu, slot, onClose, onSaved }: { menu: MenuAdmin; slot: SetSlotAdmin | null; onClose(): void; /** d1c: kaydedilince bölümün kimliği. */ onSaved?(id: string): void }) {
  const narrow = useNarrow();
  const businessId = menu.business.id;
  const [name, setName] = useState(slot?.name ?? '');
  const [prompt, setPrompt] = useState(slot?.prompt ?? '');
  const [minText, setMinText] = useState(String(slot?.minSelect ?? 1));
  const [maxText, setMaxText] = useState(String(slot?.maxSelect ?? 1));
  const [allowRepeat, setAllowRepeat] = useState(slot?.allowRepeat ?? false);
  const [i18n, setI18n] = useState<Partial<Record<Lang, string>>>(slot?.nameI18n ?? {});
  const [promptI18n, setPromptI18n] = useState<Partial<Record<Lang, string>>>(slot?.promptI18n ?? {});
  const [source, setSource] = useState(slot?.sourceCategoryId ?? MANUAL);
  const [rows, setRows] = useState<SlotRow[]>(() =>
    (slot?.items ?? []).map((i) => ({ key: i.menuItemId, menuItemId: i.menuItemId, name: i.name, listPrice: i.listPrice, archived: i.archived, price: tlInput(i.priceDelta || null), isDefault: i.isDefault, active: i.active })),
  );
  const [picker, setPicker] = useState(0);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const manual = source === MANUAL;
  const minN = /^\d{1,2}$/.test(minText.trim()) ? Number(minText) : null;
  const maxN = /^\d{1,2}$/.test(maxText.trim()) ? Number(maxText) : null;
  const prices = rows.map((r) => (r.price.trim() ? kurusOf(r.price) : 0));
  const candidates = menu.items.filter((i) => i.kind !== 'SET' && !i.archived && !rows.some((r) => r.menuItemId === i.id));
  const category = menu.categories.find((c) => c.id === source);
  const categoryItems = category ? menu.items.filter((i) => i.menuCategoryId === category.id && i.kind !== 'SET' && !i.archived) : [];

  const save = useAccountMutation((api, body: Record<string, unknown>) => (slot ? api.patch<{ id: string }>(`/pos/set-slots/${slot.id}`, body) : api.post<{ id: string }>('/pos/set-slots', { businessId, ...body })), POS_SLOTS_INVALIDATE);
  const setRow = (key: string, patch: Partial<SlotRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : patch.isDefault && maxN === 1 ? { ...r, isDefault: false } : r)));
  const sort = useSortable({ items: rows, getId: (r: SlotRow) => r.key, getLabel: (r: SlotRow) => r.name, onReorder: (ids) => setRows((prev) => ids.map((id) => prev.find((r) => r.key === id)!)) });

  const check = (): string | null => {
    if (!name.trim()) return translate('Bölümün adını yazın.');
    if (minN === null || minN > 20) return translate('En az seçim 0 ile 20 arasında bir sayı olmalı.');
    if (maxN === null || maxN < 1 || maxN > 20) return translate('En çok seçim 1 ile 20 arasında bir sayı olmalı.');
    if (minN > maxN) return translate('En az seçim en çok seçimden büyük olamaz.');
    if (manual && rows.length === 0) return translate('Bölüme en az bir ürün ekleyin ya da kaynak olarak bir kategori seçin.');
    if (manual && prices.some((p) => p === null)) return translate('Fiyat farkını TL olarak yazın (eksi olamaz).');
    if (manual && rows.filter((r) => r.isDefault && r.active).length > maxN) return translate('Varsayılan ürün sayısı en çok seçimi ({maxN}) aşıyor.', { maxN });
    return null;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const p = check();
    setProblem(p);
    if (p) return;
    const names = i18nPayload(i18n, slot?.nameI18n ?? {});
    const prompts = i18nPayload(promptI18n, slot?.promptI18n ?? {});
    save.mutate(
      {
        name: name.trim(),
        prompt: prompt.trim() || null,
        ...(names ? { nameI18n: names } : {}),
        ...(prompts ? { promptI18n: prompts } : {}),
        minSelect: minN,
        maxSelect: maxN,
        allowRepeat,
        sourceCategoryId: manual ? null : source,
        items: manual ? rows.map((r, i) => ({ menuItemId: r.menuItemId, priceDelta: prices[i], isDefault: r.isDefault, active: r.active })) : [],
      },
      {
        onSuccess: (r) => {
          onSaved?.(slot?.id ?? r.id);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="pos-slot-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-slot-title">{slot ? translate('Menü bölümünü düzenle') : translate('Menü bölümü ekle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus={!slot} placeholder={translate('Örn. Ana yemek, Yan ürün, İçecek')} error={tried && !name.trim()} slotProps={{ htmlInput: { maxLength: 60 } }} fullWidth />
              <TextField label={translate('Soru metni')} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={translate('Örn. İçeceğinizi seçin')} helperText={translate('İsteğe bağlı.')} slotProps={{ htmlInput: { maxLength: 120 } }} fullWidth />
            </Stack>
            <I18nFields value={i18n} onChange={setI18n} idPrefix="pos-slot" maxLength={60} />
            <PromptI18nFields value={promptI18n} onChange={setPromptI18n} idPrefix="pos-slot-prompt" />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
              <TextField size="small" label={translate('En az')} value={minText} onChange={(e) => setMinText(e.target.value)} helperText={translate('0: isteğe bağlı')} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }} sx={{ width: 120 }} />
              <TextField size="small" label={translate('En çok')} value={maxText} onChange={(e) => setMaxText(e.target.value)} helperText=" " slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }} sx={{ width: 120 }} />
              <FormControlLabel control={<Switch checked={allowRepeat} onChange={(e) => setAllowRepeat(e.target.checked)} />} label={translate('Aynı ürün birden çok kez seçilebilir')} />
            </Stack>
            <Box>
              <Typography id="pos-slot-source" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>
                {translate('Bileşenler')}
              </Typography>
              <RadioGroup row aria-labelledby="pos-slot-source" value={manual ? MANUAL : 'category'} onChange={(e) => setSource(e.target.value === MANUAL ? MANUAL : (menu.categories.find((c) => !c.archived)?.id ?? MANUAL))}>
                <FormControlLabel value={MANUAL} control={<Radio />} label={translate('Elle seçilen ürünler')} />
                <FormControlLabel value="category" control={<Radio />} label={translate('Bir satış kategorisinin ürünleri')} disabled={!menu.categories.some((c) => !c.archived)} />
              </RadioGroup>
            </Box>
            {!manual ? (
              <Stack spacing={1}>
                <TextField select label={translate('Kaynak kategori')} value={source} onChange={(e) => setSource(e.target.value)} sx={{ maxWidth: 360 }}>
                  {menu.categories
                    .filter((c) => !c.archived || c.id === source)
                    .map((c) => (
                      <MenuItem key={c.id} value={c.id}>
                        {c.name}
                      </MenuItem>
                    ))}
                </TextField>
                <Alert severity="info">
                  {translate('Kategorinin bütün ürünleri ({adet} ürün{liste}) fiyat farkı olmadan seçilebilir. Kategoriye eklenen ürün bölüme kendiliğinden girer.', { adet: categoryItems.length, liste: categoryItems.length ? `: ${categoryItems.slice(0, 6).map((i) => i.name).join(', ')}${categoryItems.length > 6 ? '…' : ''}` : '' })}
                </Alert>
              </Stack>
            ) : (
              <Box>
                {sort.live}
                {rows.length === 0 ? (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    {translate('Henüz ürün yok. Aşağıdan ekleyin.')}
                  </Typography>
                ) : (
                  <Stack component="ul" spacing={1} aria-label={translate('Bölümün ürünleri')} sx={{ listStyle: 'none', p: 0, m: 0, mb: 1.5 }}>
                    {sort.ordered.map((r) => {
                      const i = rows.indexOf(r);
                      const bad = tried && prices[i] === null;
                      return (
                        <Card key={r.key} component="li" variant="outlined" {...sort.rowProps(r)} aria-label={r.name} sx={{ p: 1, ...draggingSx }}>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                            <Stack direction="row" spacing={1} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
                              {sort.handle(r)}
                              <Box sx={{ minWidth: 0 }}>
                                <Typography variant="body2" fontWeight={600} noWrap>
                                  {r.name}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                  {translate('Liste fiyatı {fiyat}', { fiyat: fmtMoney(r.listPrice) })}
                                  {r.archived ? translate(' · ürün arşivde') : ''}
                                </Typography>
                              </Box>
                            </Stack>
                            <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                              <TextField
                                size="small"
                                label={translate('Fiyat farkı')}
                                value={r.price}
                                onChange={(e) => setRow(r.key, { price: e.target.value })}
                                placeholder="0"
                                error={bad}
                                helperText={bad ? translate('TL olarak yazın') : undefined}
                                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14, 'aria-label': translate('{ad} fiyat farkı', { ad: r.name }) }, input: { endAdornment: <InputAdornment position="end">{translate('TL')}</InputAdornment> } }}
                                sx={{ width: 140 }}
                              />
                              <FormControlLabel control={<Checkbox checked={r.isDefault} onChange={(e) => setRow(r.key, { isDefault: e.target.checked })} />} label={translate('Varsayılan')} />
                              <FormControlLabel control={<Switch checked={r.active} onChange={(e) => setRow(r.key, { active: e.target.checked })} />} label={r.active ? translate('Açık|anahtar') : translate('Kapalı|anahtar')} />
                              <IconButton aria-label={translate('{ad} ürününü bölümden çıkar', { ad: r.name })} onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}>
                                <CloseIcon fontSize="small" />
                              </IconButton>
                            </Stack>
                          </Stack>
                        </Card>
                      );
                    })}
                  </Stack>
                )}
                <Autocomplete
                  key={picker}
                  options={candidates}
                  getOptionLabel={(i) => `${i.name} · ${fmtMoney(i.price)}`}
                  groupBy={(i) => menu.categories.find((c) => c.id === i.menuCategoryId)?.name ?? translate('Kategorisiz')}
                  onChange={(_, v) => {
                    if (!v) return;
                    setRows((prev) => [...prev, { key: v.id, menuItemId: v.id, name: v.name, listPrice: v.price, archived: false, price: '', isDefault: false, active: true }]);
                    setPicker((n) => n + 1);
                  }}
                  noOptionsText={translate('Eklenecek ürün yok (menü ürünleri bileşen olamaz)')}
                  renderInput={(params) => <TextField {...params} label={translate('Ürün ekle')} placeholder={translate('Ürün ara')} helperText={translate('Menü ürünleri (set menüler) bileşen olamaz. Fiyat farkı menü fiyatına eklenir.')} />}
                  sx={{ maxWidth: 480 }}
                />
              </Box>
            )}
            {problem && (
              <Alert severity="error" role="alert">
                {problem}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {slot ? translate('Kaydet') : translate('Bölümü ekle')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
