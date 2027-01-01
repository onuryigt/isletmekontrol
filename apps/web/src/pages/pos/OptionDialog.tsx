import { useItemCurrency } from './itemCurrency';
/**
 * Seçenek penceresi: seçim grubu olan ürüne dokununca açılır.
 *
 * Gruplar sırasıyla (porsiyon önce); varsayılanlar seçili gelir. Zorunlu
 * gruplar tamamlanmadan "Ekle" kapalıdır ve ilk eksik grup yazılır.
 * Klavye: 1–9 etkin gruptan seçer, Enter ekler, Esc kapatır. Zorunlu tek
 * seçimli grup seçilince odak sıradaki eksik gruba (yoksa Ekle'ye) geçer:
 * varsayılanlarla tamam olan ürün iki dokunuşta eklenir (ürün → Ekle).
 *
 * POS-2b: koşullu grup yalnız koşulu sağlanınca görünür (belirince ekran
 * okuyucuya söylenir). "Seçenekleri adet boyunca dağıt" ürününde adet 1'den
 * büyükse her adet ayrı sekmede seçilir; Ekle tek komutla (`units`) gönderir.
 * Düzenlemede adet de değişir.
 */
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import HistoryIcon from '@mui/icons-material/History';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import { Alert, Box, Button, ButtonBase, CircularProgress, Dialog, DialogContent, FormControlLabel, IconButton, Stack, Switch, Typography, useMediaQuery, useTheme } from '@mui/material';
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { dropRepeat } from '../../lib/doubleTap';
import { fmtMoney } from '../../lib/format';
import { lineTotal, type OptionPick, type SaleItem, type SaleOptionGroup, type UnitSelection } from '../../lib/pos';
import {
  activeGroupIds,
  defaultOptionSelection,
  type GroupMap,
  groupMin,
  isSingle,
  itemDisplayName,
  itemGroups,
  itemUnitPrice,
  type OptionSelection,
  optionPicks,
  optionSelectionFromPicks,
  resizeUnits,
  type SelectionPayload,
  selectionKey,
  stepOption,
  toggleOption,
  validateOptions,
} from '../../lib/posOptions';
import { RegisterTextField } from './RegisterTextField';
import { parseKg, weightChoices } from '../../lib/posCatalog';
import { weighedTotal } from '../../lib/posOptions';
import { NoteField } from './NoteEditor';
import { OptionGroupSection } from './OptionGroupSection';
import { isEditableTarget } from './useBarcode';
import { useLanguage } from './terminalLanguage';
import { Kbd, QtyStepper, srOnly, useFocusRing } from './ui';

export interface OptionDialogResult {
  options: OptionPick[];
  note: string | null;
  quantity: number;
  /** POS-2b: adet boyunca dağıtılmış seçim (adet > 1 ve ürün bayrağı açıkken; `options` ilk adedinki). */
  units?: UnitSelection[];
}

export interface OptionDialogProps {
  deliveryWeight?: boolean;
  item: SaleItem;
  groups: GroupMap;
  notePresets: { id: string; text: string }[];
  notePlaceholder?: string;
  /** add: yeni kalem; edit: adisyondaki kalemin seçimi ve adedi. */
  mode: 'add' | 'edit';
  initial?: { selection?: OptionSelection; note?: string | null; quantity?: number };
  /** Bu terminalde ürün için son kullanılan seçim. */
  lastChoice?: SelectionPayload | null;
  busy?: boolean;
  stale?: boolean;
  error?: string | null;
  /** POS-2b: "Eklemeden sonra açık kalsın" (yalnız eklemede). */
  keepOpen?: boolean;
  onKeepOpen?(on: boolean): void;
  /** Açık kalan pencerede bir önceki eklemenin bildirimi ("Latte eklendi."). */
  flash?: string | null;
  onClose(): void;
  onSubmit(r: OptionDialogResult): void;
}

const focusFirstOption = (el: HTMLElement | null | undefined) => {
  const target = el?.querySelector<HTMLElement>('[data-option][aria-checked="true"]') ?? el?.querySelector<HTMLElement>('[data-option]');
  target?.focus();
  el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
};

/** Enter: metin kutusu ya da seçim dışı düğmede değilse pencerenin ana işi. */
export function isSubmitEnter(e: KeyboardEvent): boolean {
  if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
  const t = e.target as HTMLElement;
  if (t.tagName === 'TEXTAREA') return false;
  if (t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'checkbox') return false;
  if ((t.tagName === 'BUTTON' || t.getAttribute('role') === 'button' || t.getAttribute('role') === 'tab' || t.tagName === 'A') && !t.hasAttribute('data-option')) return false;
  return true;
}

/** Dijit kısayolu (1–9) → sıra; metin kutusundaysa yok. */
export function digitOf(e: KeyboardEvent): number | null {
  if (e.altKey || e.ctrlKey || e.metaKey || isEditableTarget(e.target)) return null;
  return /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : null;
}

/**
 * Koşullu grubun belirdiğini/gizlendiğini ekran okuyucuya söyler. `groups`
 * ve `active` değişince önceki görünür kümeyle karşılaştırır.
 */
export function useConditionAnnouncer(groups: readonly SaleOptionGroup[], active: ReadonlySet<string>, prefix = ''): string {
  const { t: tr } = useLanguage();
  const prev = useRef<ReadonlySet<string> | null>(null);
  const [text, setText] = useState('');
  const key = groups.filter((g) => active.has(g.id)).map((g) => g.id).join(',');
  useEffect(() => {
    const before = prev.current;
    prev.current = active;
    if (!before) return;
    const shown = groups.filter((g) => active.has(g.id) && !before.has(g.id)).map((g) => g.name);
    const hidden = groups.filter((g) => !active.has(g.id) && before.has(g.id)).map((g) => g.name);
    if (!shown.length && !hidden.length) return;
    setText(
      [shown.length ? `${prefix}${tr('{names} soruluyor.', 'Now asking: {names}.', { names: shown.join(', ') })}` : '', hidden.length ? `${prefix}${tr('{names} artık sorulmuyor.', 'No longer asking: {names}.', { names: hidden.join(', ') })}` : ''].filter(Boolean).join(' '),
    );
    // Yalnız görünür küme değişince.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return text;
}

/** Görünmeyen canlı bölge (aria-live). */
export function LiveText({ text }: { text: string }) {
  return (
    <Box role="status" aria-live="polite" sx={srOnly}>
      {text}
    </Box>
  );
}

interface UnitDraft {
  sel: OptionSelection;
  note: string;
}

export function OptionDialog({ deliveryWeight, item, groups, notePresets, notePlaceholder, mode, initial, lastChoice, busy, stale, error, keepOpen, onKeepOpen, flash, onClose, onSubmit }: OptionDialogProps) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const titleId = useId();
  const tabsId = useId();
  const gs = useMemo(() => itemGroups(item, groups), [item, groups]);
  const fresh = useCallback((): UnitDraft => ({ sel: defaultOptionSelection(gs), note: '' }), [gs]);
  const canSplit = mode === 'add' && item.saleUnit !== 'KG' && !!item.splitOptionsPerUnit;
  const [units, setUnits] = useState<UnitDraft[]>(() => {
    const first = { sel: initial?.selection ?? defaultOptionSelection(gs), note: initial?.note ?? '' };
    // Çarpanla açılışta da her adet için bir seçim gerekir. Sunucu tek komutta 50 adet alır.
    return canSplit ? resizeUnits([first], Math.min(initial?.quantity ?? 1, 50), () => ({ ...first })) : [first];
  });
  const [cur, setCur] = useState(0);
  const [count, setQty] = useState(initial?.quantity ?? 1);
  const [weight, setWeight] = useState(() => String(initial?.quantity ?? '').replace('.', ','));
  const qty = deliveryWeight ? parseKg(weight) ?? 0 : count;
  const weightInvalid = deliveryWeight && (!qty || qty > 100);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const sections = useRef(new Map<string, HTMLElement>());
  const addRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Adet boyunca dağıt: yalnız eklemede ve adet > 1 iken.
  const overLimit = canSplit && qty > 50;
  const split = canSplit && qty > 1 && Number.isInteger(qty);
  const shown = split ? units.slice(0, qty) : units.slice(0, 1);
  const idx = split ? Math.min(cur, shown.length - 1) : 0;
  const sel = shown[idx].sel;
  const note = shown[idx].note;
  const setSel = useCallback((fn: OptionSelection | ((s: OptionSelection) => OptionSelection)) => setUnits((u) => u.map((x, i) => (i === idx ? { ...x, sel: typeof fn === 'function' ? fn(x.sel) : fn } : x))), [idx]);
  const setNote = (n: string) => setUnits((u) => u.map((x, i) => (i === idx ? { ...x, note: n } : x)));

  const vs = useMemo(() => shown.map((u) => validateOptions(gs, u.sel, tr)), [gs, shown, tr]);
  const v = vs[idx];
  const badUnit = vs.findIndex((x) => !x.valid);
  const valid = !weightInvalid && !overLimit && badUnit < 0;
  const active = useMemo(() => activeGroupIds(gs, sel), [gs, sel]);
  const visibleGroups = gs.filter((g) => active.has(g.id));
  const announce = useConditionAnnouncer(gs, active);
  const unit = itemUnitPrice(item, gs, sel);
  const total = deliveryWeight ? weighedTotal(item, gs, sel, qty) : split ? shown.reduce((a, u) => a + itemUnitPrice(item, gs, u.sel), 0) : lineTotal(unit, qty);
  const name = itemDisplayName(item.name, gs, sel);
  const picks = useMemo(() => optionPicks(gs, sel), [gs, sel]);
  const lastUsable = lastChoice?.options ? lastChoice : null;
  const lastSame = !!lastUsable && selectionKey(lastUsable) === selectionKey({ options: picks });
  const unitLabel = (k: number) => tr('{n}. adet', 'Unit {n}', { n: k + 1 });
  const missingText = weightInvalid ? tr('0,001 ile 100 kg arasında bir miktar girin.', 'Enter a quantity between 0.001 and 100 kg.') : overLimit ? tr('Adetlere dağıtırken tek seferde en çok 50 adet ekleyebilirsiniz.', 'When choosing per unit, you can add at most 50 at a time.') : !valid ? `${split ? `${unitLabel(badUnit)}: ` : ''}${vs[badUnit].firstMissing?.message ?? ''}` : null;

  // Açılış: eksik grup varsa ona, yoksa Ekle'ye odak (Enter hemen ekler).
  useEffect(() => {
    const t = setTimeout(() => {
      const first = v.firstMissing?.groupId;
      if (first) focusFirstOption(sections.current.get(first));
      else if (!deliveryWeight) addRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
    // Yalnız açılışta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const moveOn = useCallback(
    (next: OptionSelection, fromGroup: string) => {
      const after = validateOptions(gs, next);
      const i = gs.findIndex((g) => g.id === fromGroup);
      const target = gs.slice(i + 1).find((g) => !after.states[g.id].satisfied) ?? gs.find((g) => !after.states[g.id].satisfied);
      // Adet boyunca dağıtırken bu adet tamamsa sıradaki eksik adede geçilir.
      const otherUnit = !target && split ? [...vs.keys()].find((k) => k > idx && !vs[k].valid) ?? [...vs.keys()].find((k) => k !== idx && !vs[k].valid) : undefined;
      if (otherUnit !== undefined) setCur(otherUnit);
      setTimeout(() => {
        if (target) {
          setActiveGroup(target.id);
          focusFirstOption(sections.current.get(target.id));
        } else if (otherUnit !== undefined) {
          const g = vs[otherUnit].firstMissing?.groupId;
          if (g) focusFirstOption(sections.current.get(g));
        } else addRef.current?.focus();
      }, 0);
    },
    [gs, split, vs, idx],
  );

  const toggle = useCallback(
    (groupId: string, optionId: string) => {
      const g = gs.find((x) => x.id === groupId);
      if (!g) return;
      const next = toggleOption(sel, g, optionId, gs);
      setSel(next);
      // Zorunlu tek seçim tamamlandı: sıradaki eksik gruba geç.
      if (next !== sel && isSingle(g) && groupMin(g) > 0) moveOn(next, g.id);
    },
    [gs, sel, setSel, moveOn],
  );

  const step = useCallback(
    (groupId: string, optionId: string, delta: number) => {
      const g = gs.find((x) => x.id === groupId);
      if (g) setSel((s) => stepOption(s, g, optionId, delta, gs));
    },
    [gs, setSel],
  );

  const changeQty = (q: number) => {
    setQty(q);
    if (canSplit && q <= 50) setUnits((u) => resizeUnits(u, Math.max(u.length, q), fresh));
  };

  const applyToAll = () => {
    const src = shown[idx];
    setUnits((u) => u.map(() => ({ sel: src.sel, note: src.note })));
  };

  // En çok seçilen hâller: eksiği olan, seçeneği kalkan ya da tükenen gösterilmez.
  const often = useMemo(() => (mode !== 'add' || deliveryWeight ? [] : item.frequentChoices ?? []).flatMap((options) => {
    const s = optionSelectionFromPicks(gs, options), all = gs.flatMap((g) => g.options);
    const names = options.map((p) => { const o = all.find((x) => x.id === p.optionId); return o && !o.soldOut ? `${(p.quantity ?? 1) > 1 ? `${p.quantity}× ` : ''}${o.name}` : null; });
    return names.includes(null) || !validateOptions(gs, s).valid || selectionKey({ options: optionPicks(gs, s) }) !== selectionKey({ options }) ? [] : [{ options: optionPicks(gs, s), text: names.join(', '), price: itemUnitPrice(item, gs, s) }];
  }), [mode, deliveryWeight, item, gs]);
  const openedAt = useRef(Date.now());
  const addOften = (options: OptionPick[]) => {
    // Ürüne çift dokunuşun ikincisi yeni açılan pencereye düşer.
    if (stale || busy || Date.now() - openedAt.current < 400) return;
    onSubmit({ options, note: note.trim() || null, quantity: qty });
  };

  const submit = () => {
    if (stale || busy || overLimit || weightInvalid) return;
    if (!valid) {
      setTried(true);
      if (split && badUnit !== idx) setCur(badUnit);
      const g = vs[badUnit].firstMissing?.groupId;
      setTimeout(() => g && focusFirstOption(sections.current.get(g)), 0);
      return;
    }
    if (split) {
      const list: UnitSelection[] = shown.map((u) => ({ options: optionPicks(gs, u.sel), ...(u.note.trim() ? { note: u.note.trim() } : {}) }));
      onSubmit({ options: list[0].options ?? [], note: list[0].note ?? null, quantity: list.length, units: list });
      return;
    }
    onSubmit({ options: picks, note: note.trim() || null, quantity: qty });
  };

  const activeId = (activeGroup && active.has(activeGroup) ? activeGroup : null) ?? v.firstMissing?.groupId ?? visibleGroups[0]?.id ?? null;

  const onKeyDown = (e: KeyboardEvent) => {
    const d = digitOf(e);
    if (d !== null && activeId) {
      const g = gs.find((x) => x.id === activeId);
      const o = g?.options[d];
      if (g && o) {
        e.preventDefault();
        if (g.allowRepeat && !isSingle(g) && (sel[g.id]?.[o.id] ?? 0) > 0) step(g.id, o.id, 1);
        else toggle(g.id, o.id);
      }
      return;
    }
    if (isSubmitEnter(e)) {
      e.preventDefault();
      submit();
    }
  };

  const onTabKey = (e: KeyboardEvent) => {
    const n = shown.length;
    const go = e.key === 'ArrowRight' ? idx + 1 : e.key === 'ArrowLeft' ? idx - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (go === null) return;
    e.preventDefault();
    const k = (go + n) % n;
    setCur(k);
    setTimeout(() => tabRefs.current[k]?.focus(), 0);
  };

  const primary = `${mode === 'edit' ? tr('Kaydet', 'Save') : tr('Ekle', 'Add')} · ${fmtMoney(total, currency)}`;

  return (
    <Dialog
      open
      onClose={onClose}
      fullScreen={fullScreen}
      fullWidth
      maxWidth="md"
      aria-labelledby={titleId}
      disableAutoFocus
      onKeyDown={onKeyDown}
      slotProps={{ paper: { sx: { height: fullScreen ? '100%' : 'min(880px, calc(100% - 64px))', bgcolor: ds.bg } } }}
    >
      <DialogHeader titleId={titleId} title={item.name} subtitle={name !== item.name ? name : undefined} onClose={onClose}>
        {lastUsable && mode === 'add' && (
          <Button
            startIcon={<HistoryIcon />}
            onClick={() => {
              const next = optionSelectionFromPicks(gs, lastUsable.options);
              setSel(next);
              // Düğme kapanınca odak düşmesin: Ekle'ye (eksik varsa eksik gruba).
              const miss = validateOptions(gs, next).firstMissing;
              setTimeout(() => (miss ? focusFirstOption(sections.current.get(miss.groupId)) : addRef.current?.focus()), 0);
            }}
            disabled={lastSame}
            sx={{ minHeight: 44, whiteSpace: 'nowrap' }}
          >
            {tr('Son seçim', 'Last choice')}
          </Button>
        )}
      </DialogHeader>
      {split && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ px: { xs: 1.5, sm: 2.5 }, py: 1, bgcolor: ds.surface, borderTop: `1px solid ${ds.line}`, borderBottom: `1px solid ${ds.line}` }}>
          <Box role="tablist" aria-label={tr('Adetler', 'Units')} id={tabsId} onKeyDown={onTabKey} sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', flex: 1, minWidth: 0 }}>
            {shown.map((_, k) => {
              const on = k === idx;
              const ok = vs[k].valid;
              return (
                <ButtonBase
                  key={k}
                  ref={(el: HTMLButtonElement | null) => {
                    tabRefs.current[k] = el;
                  }}
                  role="tab"
                  id={`${tabsId}-t${k}`}
                  aria-selected={on}
                  aria-controls={`${tabsId}-p`}
                  aria-label={`${unitLabel(k)}${ok ? `, ${tr('tamam', 'complete')}` : `, ${tr('eksik', 'incomplete')}`}`}
                  tabIndex={on ? 0 : -1}
                  onClick={() => setCur(k)}
                  sx={{
                    flex: 'none',
                    minHeight: 48,
                    px: 1.5,
                    gap: 0.75,
                    borderRadius: '10px',
                    fontWeight: on ? 700 : 500,
                    fontSize: 14.5,
                    whiteSpace: 'nowrap',
                    border: `1px solid ${on ? ds.accent : ds.line2}`,
                    bgcolor: on ? ds.accentSoft : 'transparent',
                    color: ds.ink,
                    ...ring,
                  }}
                >
                  {ok ? <CheckCircleIcon sx={{ fontSize: 18, color: ds.good }} aria-hidden /> : <RadioButtonUncheckedIcon sx={{ fontSize: 18, color: tried ? ds.crit : ds.ink3 }} aria-hidden />}
                  {unitLabel(k)}
                </ButtonBase>
              );
            })}
          </Box>
          <Button startIcon={<ContentCopyIcon />} onClick={applyToAll} sx={{ minHeight: 48, whiteSpace: 'nowrap', flex: 'none' }}>
            {tr('Hepsine aynısını uygula', 'Apply the same to all')}
          </Button>
        </Stack>
      )}
      <DialogContent
        dividers
        {...(split ? { role: 'tabpanel', id: `${tabsId}-p`, 'aria-labelledby': `${tabsId}-t${idx}` } : {})}
        sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, p: { xs: 1.5, sm: 2 }, borderColor: ds.line }}
      >
        {flash && (
          <Alert severity="success" role="status" sx={{ py: 0 }}>
            {flash}
          </Alert>
        )}
        {split && (
          <Typography variant="body2" sx={{ color: ds.ink2 }}>
            {tr('{unit} için seçin. Her adet ayrı seçilir; aynı seçimli adetler adisyonda tek kalem olur.', 'Choose for {unit}. Each unit is chosen separately; units with the same choices become one item on the ticket.', { unit: unitLabel(idx) })}
          </Typography>
        )}
        {!split && often.length > 0 && (
          <Box role="group" aria-label={tr('En çok seçilenler', 'Most chosen')}>
            <Typography variant="body2" sx={{ color: ds.ink2, fontWeight: 600, mb: 0.75 }}>{tr('En çok seçilenler', 'Most chosen')}</Typography>
            <Stack direction="row" flexWrap="wrap" gap={1}>
              {often.map((c) => (
                <Button key={c.text} variant="outlined" color="inherit" disabled={busy || stale} onClick={(e) => { if (!keepOpen) dropRepeat(e); addOften(c.options); }}
                  sx={{ minHeight: 48, maxWidth: '100%', gap: 1.5, textAlign: 'left', lineHeight: 1.2, borderColor: ds.line2, bgcolor: ds.surface, ...ring }}>
                  <span>{c.text}</span><Box component="span" sx={{ color: ds.ink2, whiteSpace: 'nowrap' }}>{fmtMoney(c.price, currency)}</Box>
                </Button>
              ))}
            </Stack>
          </Box>
        )}
        {visibleGroups.map((g) => (
          <OptionGroupSection
            key={g.id}
            ref={(el: HTMLElement | null) => {
              if (el) sections.current.set(g.id, el);
              else sections.current.delete(g.id);
            }}
            group={g}
            picks={sel[g.id]}
            state={v.states[g.id]}
            active={g.id === activeId}
            onFocusGroup={setActiveGroup}
            onToggle={(o) => toggle(g.id, o)}
            onStep={(o, d) => step(g.id, o, d)}
          />
        ))}
        <LiveText text={announce} />
        {!gs.length && <Typography sx={{ color: ds.ink2 }}>{tr('Bu ürünün seçimi yok.', 'This item has no options.')}</Typography>}
        <Box sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5 }}>
          <NoteField placeholder={notePlaceholder} value={note} onChange={setNote} presets={notePresets} />
        </Box>
      </DialogContent>
      <SelectionFooter
        error={error}
        helper={missingText}
        emphasizeHelper={tried}
        quantity={deliveryWeight ? undefined : qty}
        extra={deliveryWeight && <Stack spacing={1}>
          <RegisterTextField label={tr('Miktar (kg)', 'Quantity (kg)')} mode="decimal" autoFocus
            value={weight} onValue={setWeight} placeholder="0,500" error={!!weight && weightInvalid}
            sx={{ width: 156 }} />
          {weightChoices(weight, 100).map(value => <Button type="button" key={value} variant="outlined" disabled={busy}
            sx={{ minHeight: 48 }} onClick={() => setWeight(value)}>{value} kg</Button>)}
        </Stack>}
        onQuantity={changeQty}
        unitPrice={unit}
        primaryLabel={primary}
        primaryRef={addRef}
        canSubmit={!stale && valid}
        busy={busy}
        onSubmit={submit}
        onCancel={onClose}
        keepOpen={mode === 'add' && onKeepOpen ? { checked: !!keepOpen, onChange: onKeepOpen } : undefined}
      />
    </Dialog>
  );
}

export function DialogHeader({ titleId, title, subtitle, onClose, children }: { titleId: string; title: string; subtitle?: string; onClose(): void; children?: ReactNode }) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ px: { xs: 1.5, sm: 2.5 }, py: 1.25, bgcolor: ds.surface }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography id={titleId} component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, lineHeight: 1.2 }} noWrap>
          {title}
        </Typography>
        {subtitle && (
          <Typography variant="body2" sx={{ color: ds.ink2 }} noWrap>
            {subtitle}
          </Typography>
        )}
      </Box>
      {children}
      <IconButton aria-label={tr('Kapat', 'Close')} aria-keyshortcuts="Escape" onClick={onClose} sx={{ width: 48, height: 48 }}>
        <CloseIcon />
      </IconButton>
    </Stack>
  );
}

/** Pencere altı: hata, eksik seçim, adet, birim fiyat ve ana düğme. */
export function SelectionFooter({
  error,
  helper,
  emphasizeHelper,
  quantity,
  onQuantity,
  unitPrice,
  primaryLabel,
  primaryRef,
  canSubmit,
  busy,
  onSubmit,
  onCancel,
  extra,
  keepOpen,
}: {
  error?: string | null;
  helper: string | null;
  emphasizeHelper?: boolean;
  /** Düzenlenebilir adet (ekleme ve düzenleme). */
  quantity?: number;
  onQuantity(q: number): void;
  unitPrice: number;
  primaryLabel: string;
  primaryRef?: RefObject<HTMLButtonElement | null>;
  canSubmit: boolean;
  busy?: boolean;
  onSubmit(): void;
  onCancel(): void;
  /** Ana düğmenin solunda ek düğmeler (Geri/İleri). */
  extra?: ReactNode;
  /** POS-2b: "Eklemeden sonra açık kalsın" anahtarı (terminalde hatırlanır). */
  keepOpen?: { checked: boolean; onChange(on: boolean): void };
}) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const helperId = useId();
  return (
    <Box sx={{ px: { xs: 1.5, sm: 2.5 }, pt: 1.25, pb: 'calc(12px + env(safe-area-inset-bottom))', bgcolor: ds.surface, borderTop: `1px solid ${ds.line2}` }}>
      {error && (
        <Alert severity="error" role="alert" sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}
      <Stack direction="row" alignItems="center" flexWrap="wrap" sx={{ gap: 1.5 }}>
        {quantity !== undefined && <QtyStepper label={tr('Adet', 'Quantity')} value={quantity} onChange={onQuantity} min={1} max={99} />}
        <Box sx={{ flex: 1, minWidth: 120 }}>
          <Typography variant="caption" sx={{ color: ds.ink3, display: 'block' }}>
            {tr('Birim', 'Unit')} {fmtMoney(unitPrice, currency)}
          </Typography>
          {helper && (
            <Typography id={helperId} variant="body2" role="status" sx={{ color: emphasizeHelper ? ds.crit : ds.warn, fontWeight: 600 }}>
              {helper}
            </Typography>
          )}
        </Box>
        {keepOpen && (
          <FormControlLabel
            control={<Switch checked={keepOpen.checked} onChange={(e) => keepOpen.onChange(e.target.checked)} />}
            label={tr('Eklemeden sonra açık kalsın', 'Keep open after adding')}
            sx={{ m: 0, minHeight: 44, '& .MuiFormControlLabel-label': { fontSize: 14 } }}
          />
        )}
        <Button onClick={onCancel} color="inherit" sx={{ minHeight: 52, display: { xs: 'none', sm: 'inline-flex' } }}>
          {tr('Vazgeç', 'Cancel')}
        </Button>
        {extra}
        <Button
          ref={primaryRef}
          variant="contained"
          onClick={(e) => { if (!keepOpen?.checked) dropRepeat(e); onSubmit(); }}
          aria-disabled={!canSubmit || busy || undefined}
          aria-describedby={helper ? helperId : undefined}
          aria-keyshortcuts="Enter"
          disabled={!canSubmit || busy}
          sx={{ minHeight: 52, px: 2.5, fontSize: 16, fontWeight: 700, flex: { xs: '1 1 100%', sm: '0 0 auto' }, ...ring }}
          endIcon={busy ? <CircularProgress size={18} color="inherit" /> : <Kbd sx={{ bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 }}>Enter</Kbd>}
        >
          {primaryLabel}
        </Button>
      </Stack>
    </Box>
  );
}
