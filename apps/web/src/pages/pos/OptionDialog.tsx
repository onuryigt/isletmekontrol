/**
 * Seçenek penceresi: seçim grubu olan ürüne dokununca açılır.
 *
 * Gruplar sırasıyla (porsiyon önce); varsayılanlar seçili gelir. Zorunlu
 * gruplar tamamlanmadan "Ekle" kapalıdır ve ilk eksik grup yazılır.
 * Klavye: 1–9 etkin gruptan seçer, Enter ekler, Esc kapatır. Zorunlu tek
 * seçimli grup seçilince odak sıradaki eksik gruba (yoksa Ekle'ye) geçer:
 * varsayılanlarla tamam olan ürün iki dokunuşta eklenir (ürün → Ekle).
 */
import CloseIcon from '@mui/icons-material/Close';
import HistoryIcon from '@mui/icons-material/History';
import { Alert, Box, Button, CircularProgress, Dialog, DialogContent, IconButton, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { lineTotal, type OptionPick, type SaleItem } from '../../lib/pos';
import {
  defaultOptionSelection,
  type GroupMap,
  groupMin,
  isSingle,
  itemDisplayName,
  itemUnitPrice,
  type OptionSelection,
  optionPicks,
  optionSelectionFromPicks,
  resolveGroups,
  type SelectionPayload,
  selectionKey,
  stepOption,
  toggleOption,
  validateOptions,
} from '../../lib/posOptions';
import { NoteField } from './NoteEditor';
import { OptionGroupSection } from './OptionGroupSection';
import { isEditableTarget } from './useBarcode';
import { Kbd, QtyStepper, useFocusRing } from './ui';

export interface OptionDialogResult {
  options: OptionPick[];
  note: string | null;
  quantity: number;
}

export interface OptionDialogProps {
  item: SaleItem;
  groups: GroupMap;
  notePresets: { id: string; text: string }[];
  /** add: yeni kalem; edit: adisyondaki kalemin seçimi (adet korunur). */
  mode: 'add' | 'edit';
  initial?: { selection?: OptionSelection; note?: string | null; quantity?: number };
  /** Bu terminalde ürün için son kullanılan seçim. */
  lastChoice?: SelectionPayload | null;
  busy?: boolean;
  error?: string | null;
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
  if ((t.tagName === 'BUTTON' || t.getAttribute('role') === 'button' || t.tagName === 'A') && !t.hasAttribute('data-option')) return false;
  return true;
}

/** Dijit kısayolu (1–9) → sıra; metin kutusundaysa yok. */
export function digitOf(e: KeyboardEvent): number | null {
  if (e.altKey || e.ctrlKey || e.metaKey || isEditableTarget(e.target)) return null;
  return /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : null;
}

export function OptionDialog({ item, groups, notePresets, mode, initial, lastChoice, busy, error, onClose, onSubmit }: OptionDialogProps) {
  const ds = useDs();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const titleId = useId();
  const gs = useMemo(() => resolveGroups(item.groupIds, groups), [item.groupIds, groups]);
  const [sel, setSel] = useState<OptionSelection>(() => initial?.selection ?? defaultOptionSelection(gs));
  const [note, setNote] = useState(initial?.note ?? '');
  const [qty, setQty] = useState(initial?.quantity ?? 1);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const sections = useRef(new Map<string, HTMLElement>());
  const addRef = useRef<HTMLButtonElement>(null);

  const v = useMemo(() => validateOptions(gs, sel), [gs, sel]);
  const unit = itemUnitPrice(item, gs, sel);
  const total = lineTotal(unit, qty);
  const name = itemDisplayName(item.name, gs, sel);
  const picks = useMemo(() => optionPicks(gs, sel), [gs, sel]);
  const lastUsable = lastChoice?.options ? lastChoice : null;
  const lastSame = !!lastUsable && selectionKey(lastUsable) === selectionKey({ options: picks });

  // Açılış: eksik grup varsa ona, yoksa Ekle'ye odak (Enter hemen ekler).
  useEffect(() => {
    const t = setTimeout(() => {
      const first = v.firstMissing?.groupId;
      if (first) focusFirstOption(sections.current.get(first));
      else addRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
    // Yalnız açılışta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const moveOn = useCallback(
    (next: OptionSelection, fromGroup: string) => {
      const after = validateOptions(gs, next);
      const idx = gs.findIndex((g) => g.id === fromGroup);
      const target = gs.slice(idx + 1).find((g) => !after.states[g.id].satisfied) ?? gs.find((g) => !after.states[g.id].satisfied);
      setTimeout(() => {
        if (target) {
          setActiveGroup(target.id);
          focusFirstOption(sections.current.get(target.id));
        } else addRef.current?.focus();
      }, 0);
    },
    [gs],
  );

  const toggle = useCallback(
    (groupId: string, optionId: string) => {
      const g = gs.find((x) => x.id === groupId);
      if (!g) return;
      const next = toggleOption(sel, g, optionId);
      setSel(next);
      // Zorunlu tek seçim tamamlandı: sıradaki eksik gruba geç.
      if (next !== sel && isSingle(g) && groupMin(g) > 0) moveOn(next, g.id);
    },
    [gs, sel, moveOn],
  );

  const step = useCallback(
    (groupId: string, optionId: string, delta: number) => {
      const g = gs.find((x) => x.id === groupId);
      if (g) setSel((s) => stepOption(s, g, optionId, delta));
    },
    [gs],
  );

  const submit = () => {
    if (busy) return;
    if (!v.valid) {
      setTried(true);
      if (v.firstMissing) focusFirstOption(sections.current.get(v.firstMissing.groupId));
      return;
    }
    onSubmit({ options: picks, note: note.trim() || null, quantity: qty });
  };

  const activeId = activeGroup ?? v.firstMissing?.groupId ?? gs[0]?.id ?? null;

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

  const primary = `${mode === 'edit' ? 'Kaydet' : 'Ekle'} · ${fmtMoney(total)}`;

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
            Son seçim
          </Button>
        )}
      </DialogHeader>
      <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, p: { xs: 1.5, sm: 2 }, borderColor: ds.line }}>
        {gs.map((g) => (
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
        {!gs.length && <Typography sx={{ color: ds.ink2 }}>Bu ürünün seçimi yok.</Typography>}
        <Box sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5 }}>
          <NoteField value={note} onChange={setNote} presets={notePresets} />
        </Box>
      </DialogContent>
      <SelectionFooter
        error={error}
        helper={!v.valid ? v.firstMissing?.message ?? null : null}
        emphasizeHelper={tried}
        quantity={mode === 'add' ? qty : undefined}
        fixedQuantity={mode === 'edit' ? initial?.quantity : undefined}
        onQuantity={setQty}
        unitPrice={unit}
        primaryLabel={primary}
        primaryRef={addRef}
        canSubmit={v.valid}
        busy={busy}
        onSubmit={submit}
        onCancel={onClose}
      />
    </Dialog>
  );
}

export function DialogHeader({ titleId, title, subtitle, onClose, children }: { titleId: string; title: string; subtitle?: string; onClose(): void; children?: ReactNode }) {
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
      <IconButton aria-label="Kapat" aria-keyshortcuts="Escape" onClick={onClose} sx={{ width: 48, height: 48 }}>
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
  fixedQuantity,
  onQuantity,
  unitPrice,
  primaryLabel,
  primaryRef,
  canSubmit,
  busy,
  onSubmit,
  onCancel,
  extra,
}: {
  error?: string | null;
  helper: string | null;
  emphasizeHelper?: boolean;
  /** Düzenlenebilir adet (ekleme). */
  quantity?: number;
  /** Düzenlemede değişmeyen adet (yalnız bilgi). */
  fixedQuantity?: number;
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
}) {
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
        {quantity !== undefined && <QtyStepper label="Adet" value={quantity} onChange={onQuantity} min={1} max={99} />}
        {fixedQuantity !== undefined && fixedQuantity !== 1 && (
          <Typography variant="body2" sx={{ color: ds.ink2 }}>
            Adet {fixedQuantity} (değişmez)
          </Typography>
        )}
        <Box sx={{ flex: 1, minWidth: 120 }}>
          <Typography variant="caption" sx={{ color: ds.ink3, display: 'block' }}>
            Birim {fmtMoney(unitPrice)}
          </Typography>
          {helper && (
            <Typography id={helperId} variant="body2" role="status" sx={{ color: emphasizeHelper ? ds.crit : ds.warn, fontWeight: 600 }}>
              {helper}
            </Typography>
          )}
        </Box>
        <Button onClick={onCancel} color="inherit" sx={{ minHeight: 52, display: { xs: 'none', sm: 'inline-flex' } }}>
          Vazgeç
        </Button>
        {extra}
        <Button
          ref={primaryRef}
          variant="contained"
          onClick={onSubmit}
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
