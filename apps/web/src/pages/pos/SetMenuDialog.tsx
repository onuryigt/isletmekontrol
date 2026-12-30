import { useItemCurrency } from './itemCurrency';
import { useLanguage } from './terminalLanguage';
/**
 * Set menü penceresi: bölümler adım adım, en sonda özet.
 *
 * - Aynı alternatif grubu paylaşan bölümler tek adımdır ("İçecek ya da
 *   Tatlı"); üstteki bölmeli seçimle bölüm değişir.
 * - Varsayılan bileşenler seçili gelir; tek seçimli bölüm dolunca sıradaki
 *   eksik adıma (yoksa özete) geçilir. Seçilen bileşenin kendi seçim grubu
 *   varsa seçenekleri aynı adımda gösterilir, kendiliğinden geçilmez.
 * - "Ekle" her adımda görünür; tüm bölümler geçerli olunca açılır.
 * Klavye: 1–9 adımdaki bileşeni seçer, Enter geçerliyse ekler (değilse
 * sıradaki adıma geçer), Esc kapatır.
 * POS-2b: bileşenin koşullu seçim grubu koşulu sağlanınca görünür (ekran
 * okuyucuya söylenir); düzenlemede adet değişir; "açık kalsın" anahtarı.
 */
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import HistoryIcon from '@mui/icons-material/History';
import { Alert, Box, Button, ButtonBase, Dialog, DialogContent, Typography, useMediaQuery, useTheme } from '@mui/material';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { fmtMoney } from '../../lib/format';
import { type ComponentPick, lineTotal, type SaleItem, type SaleSlot } from '../../lib/pos';
import {
  activeGroupIds,
  activeSlot,
  chooseAlternative,
  componentGroupsOf,
  componentPicks,
  defaultSetSelection,
  type GroupMap,
  type SelectionPayload,
  selectionKey,
  setComponentOptions,
  setComponentQty,
  type SetSelection,
  setSelectionFromPicks,
  type SetStep,
  setSteps,
  setUnitPrice,
  stepOption,
  toggleComponent,
  toggleOption,
  validateOptions,
  validateSet,
} from '../../lib/posOptions';
import { NoteField } from './NoteEditor';
import { DialogHeader, digitOf, isSubmitEnter, LiveText, SelectionFooter, useConditionAnnouncer } from './OptionDialog';
import { OptionGroupSection } from './OptionGroupSection';
import { deltaText, Kbd, QtyStepper, useFocusRing } from './ui';

export interface SetMenuDialogResult {
  components: ComponentPick[];
  note: string | null;
  quantity: number;
}

export interface SetMenuDialogProps {
  item: SaleItem;
  groups: GroupMap;
  notePresets: { id: string; text: string }[];
  notePlaceholder?: string;
  mode: 'add' | 'edit';
  initial?: { selection?: SetSelection; note?: string | null; quantity?: number };
  lastChoice?: SelectionPayload | null;
  busy?: boolean;
  stale?: boolean;
  error?: string | null;
  /** POS-2b: "Eklemeden sonra açık kalsın" (yalnız eklemede). */
  keepOpen?: boolean;
  onKeepOpen?(on: boolean): void;
  flash?: string | null;
  onClose(): void;
  onSubmit(r: SetMenuDialogResult): void;
}

export function SetMenuDialog({ item, groups, notePresets, notePlaceholder, mode, initial, lastChoice, busy, stale, error, keepOpen, onKeepOpen, flash, onClose, onSubmit }: SetMenuDialogProps) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const titleId = useId();
  const steps = useMemo(() => setSteps(item.slots), [item.slots]);
  const summaryIdx = steps.length;
  const [sel, setSel] = useState<SetSelection>(() => initial?.selection ?? defaultSetSelection(item, groups));
  const [note, setNote] = useState(initial?.note ?? '');
  const [qty, setQty] = useState(initial?.quantity ?? 1);
  const v = useMemo(() => validateSet(item, sel, groups, tr), [item, sel, groups, tr]);
  const [stepIdx, setStepIdx] = useState(() => {
    if (mode === 'edit') return summaryIdx;
    const first = steps.findIndex((s) => !v.states[s.key]?.satisfied);
    return first >= 0 ? first : summaryIdx;
  });
  const [tried, setTried] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  const unit = setUnitPrice(item, sel, groups);
  const picks = useMemo(() => componentPicks(item, sel, groups), [item, sel, groups]);
  const lastUsable = lastChoice?.components ? lastChoice : null;
  const lastSame = !!lastUsable && selectionKey(lastUsable) === selectionKey({ components: picks });
  const step: SetStep | undefined = steps[stepIdx];

  // Adım değişince ilk seçime (özette Ekle'ye) odak.
  useEffect(() => {
    const t = setTimeout(() => {
      if (stepIdx >= summaryIdx) {
        if (v.valid) addRef.current?.focus();
        else bodyRef.current?.querySelector<HTMLElement>('button')?.focus();
        return;
      }
      const el = bodyRef.current;
      (el?.querySelector<HTMLElement>('[data-option][aria-checked="true"]') ?? el?.querySelector<HTMLElement>('[data-option]'))?.focus();
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepIdx]);

  const nextMissing = (s: SetSelection, from: number) => {
    const val = validateSet(item, s, groups);
    const idx = steps.findIndex((st, i) => i > from && !val.states[st.key].satisfied);
    if (idx >= 0) return idx;
    const any = steps.findIndex((st) => !val.states[st.key].satisfied);
    return any >= 0 && any !== from ? any : summaryIdx;
  };

  const pickComponent = (st: SetStep, menuItemId: string) => {
    const slot = activeSlot(st, sel);
    const next = toggleComponent(sel, slot, menuItemId, groups);
    setSel(next);
    const comp = slot.components.find((c) => c.menuItemId === menuItemId);
    const chosen = (next.slots[slot.id] ?? []).some((c) => c.menuItemId === menuItemId);
    // Tek seçimli bölüm doldu ve bileşenin ayrıca seçimi yok: sıradaki adıma.
    if (slot.maxSelect === 1 && chosen && next !== sel && !componentGroupsOf(comp, groups).length) {
      const val = validateSet(item, next, groups);
      if (val.states[st.key].satisfied) setStepIdx(nextMissing(next, stepIdx));
    }
  };

  const submit = () => {
    if (stale || busy) return;
    if (!v.valid) {
      setTried(true);
      const idx = steps.findIndex((s) => s.key === v.firstMissing?.stepKey);
      if (idx >= 0) setStepIdx(idx);
      return;
    }
    onSubmit({ components: picks, note: note.trim() || null, quantity: qty });
  };

  const goNext = () => setStepIdx((i) => Math.min(summaryIdx, i + 1));
  const goBack = () => setStepIdx((i) => Math.max(0, i - 1));

  const onKeyDown = (e: KeyboardEvent) => {
    const d = digitOf(e);
    if (d !== null && step) {
      const slot = activeSlot(step, sel);
      const comp = slot.components[d];
      if (comp) {
        e.preventDefault();
        pickComponent(step, comp.menuItemId);
      }
      return;
    }
    if (isSubmitEnter(e)) {
      e.preventDefault();
      if (v.valid) submit();
      else if (step && v.states[step.key].satisfied) goNext();
      else submit();
    }
  };

  const stepState = step ? v.states[step.key] : null;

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
      <DialogHeader titleId={titleId} title={item.name} subtitle={`${tr('Menü', 'Set menu')} · ${fmtMoney(item.price, currency)}`} onClose={onClose}>
        {lastUsable && mode === 'add' && (
          <Button startIcon={<HistoryIcon />} onClick={() => {
              const next = setSelectionFromPicks(item, lastUsable.components, groups);
              setSel(next);
              if (validateSet(item, next, groups).valid) {
                setStepIdx(summaryIdx);
                setTimeout(() => addRef.current?.focus(), 0);
              }
            }} disabled={lastSame} sx={{ minHeight: 44, whiteSpace: 'nowrap' }}>
            {tr('Son seçim', 'Last choice')}
          </Button>
        )}
      </DialogHeader>

      {/* Adımlar */}
      <Box component="nav" aria-label={tr('Menü adımları', 'Set menu steps')} sx={{ bgcolor: ds.surface, borderTop: `1px solid ${ds.line}`, borderBottom: `1px solid ${ds.line}`, overflowX: 'auto' }}>
        <Box component="ol" sx={{ display: 'flex', gap: 0.75, listStyle: 'none', m: 0, px: { xs: 1.5, sm: 2.5 }, py: 1 }}>
          {[...steps.map((s) => ({ key: s.key, title: s.title, ok: v.states[s.key]?.satisfied })), { key: 'summary', title: tr('Özet', 'Summary'), ok: v.valid }].map((s, i) => {
            const current = i === stepIdx;
            return (
              <li key={s.key} style={{ flex: 'none' }}>
                <ButtonBase
                  onClick={() => setStepIdx(i)}
                  aria-current={current ? 'step' : undefined}
                  aria-label={`${i + 1}. ${s.title}${s.ok ? `, ${tr('tamam', 'complete')}` : `, ${tr('eksik', 'incomplete')}`}`}
                  sx={{
                    minHeight: 48,
                    px: 1.5,
                    gap: 0.75,
                    borderRadius: '10px',
                    fontWeight: current ? 700 : 500,
                    fontSize: 14.5,
                    whiteSpace: 'nowrap',
                    border: `1px solid ${current ? ds.accent : ds.line2}`,
                    bgcolor: current ? ds.accentSoft : 'transparent',
                    color: ds.ink,
                    ...ring,
                  }}
                >
                  {s.ok ? <CheckCircleIcon sx={{ fontSize: 18, color: ds.good }} aria-hidden /> : <RadioButtonUncheckedIcon sx={{ fontSize: 18, color: tried ? ds.crit : ds.ink3 }} aria-hidden />}
                  {s.title}
                </ButtonBase>
              </li>
            );
          })}
        </Box>
      </Box>

      <DialogContent ref={bodyRef} sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, p: { xs: 1.5, sm: 2.5 } }}>
        {flash && (
          <Alert severity="success" role="status" sx={{ py: 0 }}>
            {flash}
          </Alert>
        )}
        {step && stepState ? (
          <SlotStep
            key={step.key}
            step={step}
            sel={sel}
            setSel={setSel}
            groups={groups}
            state={stepState}
            onPick={(id) => pickComponent(step, id)}
          />
        ) : (
          <Summary item={item} steps={steps} sel={sel} groups={groups} states={v.states} onEdit={setStepIdx}>
            <Box sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5 }}>
              <NoteField placeholder={notePlaceholder} value={note} onChange={setNote} presets={notePresets} />
            </Box>
          </Summary>
        )}
      </DialogContent>

      <SelectionFooter
        error={error}
        helper={!v.valid ? v.firstMissing?.message ?? null : null}
        emphasizeHelper={tried}
        quantity={qty}
        onQuantity={setQty}
        unitPrice={unit}
        primaryLabel={`${mode === 'edit' ? tr('Kaydet', 'Save') : tr('Ekle', 'Add')} · ${fmtMoney(lineTotal(unit, qty), currency)}`}
        primaryRef={addRef}
        canSubmit={!stale && v.valid}
        busy={busy}
        onSubmit={submit}
        onCancel={onClose}
        keepOpen={mode === 'add' && onKeepOpen ? { checked: !!keepOpen, onChange: onKeepOpen } : undefined}
        extra={
          <>
            <Button onClick={goBack} disabled={stepIdx === 0} startIcon={<ChevronLeftIcon />} variant="outlined" color="inherit" sx={{ minHeight: 52, borderColor: ds.line2 }}>
              {tr('Geri', 'Back')}
            </Button>
            {stepIdx < summaryIdx && (
              <Button onClick={goNext} endIcon={<ChevronRightIcon />} variant="outlined" color="inherit" sx={{ minHeight: 52, borderColor: ds.line2 }}>
                {stepIdx === summaryIdx - 1 ? tr('Özet', 'Summary') : tr('İleri', 'Next')}
              </Button>
            )}
          </>
        }
      />
    </Dialog>
  );
}

function SlotStep({
  step,
  sel,
  setSel,
  groups,
  state,
  onPick,
}: {
  step: SetStep;
  sel: SetSelection;
  setSel(s: SetSelection | ((prev: SetSelection) => SetSelection)): void;
  groups: GroupMap;
  state: ReturnType<typeof validateSet>['states'][string];
  onPick(menuItemId: string): void;
}) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const headingId = useId();
  const slot = activeSlot(step, sel);
  const choices = sel.slots[slot.id] ?? [];
  const single = slot.maxSelect === 1;
  const missing = !state.satisfied && !state.optionsMissing;

  return (
    <>
      <Box component="section" aria-labelledby={headingId} sx={{ borderRadius: '12px', border: `1px solid ${missing ? ds.warn : ds.line}`, bgcolor: missing ? ds.warnSoft : ds.surface, p: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1, mb: 1 }}>
          <Typography id={headingId} component="h3" sx={{ fontWeight: 700, fontSize: 18, m: 0 }}>
            {step.title}
          </Typography>
          <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600, px: 1, py: 0.25, borderRadius: '6px', bgcolor: ds.surface2, color: ds.ink2 }}>
            {state.badge}
          </Typography>
        </Box>
        {(step.prompt || slot.prompt) && (
          <Typography variant="body2" sx={{ color: ds.ink2, mt: -0.5, mb: 1 }}>
            {slot.prompt ?? step.prompt}
          </Typography>
        )}

        {step.alternativeGroup && (
          <Box role="radiogroup" aria-label={tr('{name}: bölüm seçin', '{name}: choose a section', { name: step.title })} sx={{ display: 'grid', gridTemplateColumns: `repeat(${step.slots.length}, minmax(0,1fr))`, gap: 0.5, p: 0.5, mb: 1.25, borderRadius: '12px', bgcolor: ds.surface2 }}>
            {step.slots.map((s) => {
              const on = s.id === slot.id;
              return (
                <ButtonBase
                  key={s.id}
                  role="radio"
                  aria-checked={on}
                  onClick={() => setSel((prev) => chooseAlternative(prev, step, s.id))}
                  sx={{ minHeight: 48, borderRadius: '10px', fontWeight: on ? 700 : 500, fontSize: 15, bgcolor: on ? ds.surface : 'transparent', boxShadow: on ? `0 0 0 2px ${ds.accent}` : 'none', ...ring }}
                >
                  {s.name}
                </ButtonBase>
              );
            })}
          </Box>
        )}

        <Box
          role={single ? 'radiogroup' : 'group'}
          aria-label={slot.name}
          sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}
        >
          {slot.components.map((c, i) => {
            const choice = choices.find((x) => x.menuItemId === c.menuItemId);
            const q = choice?.quantity ?? 0;
            const on = q > 0;
            const blocked = !on && !single && state.full;
            const delta = deltaText(c.priceDelta, currency);
            const repeat = slot.allowRepeat && !single;
            return (
              <Box key={c.menuItemId} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                <ButtonBase
                  role={single ? 'radio' : 'checkbox'}
                  aria-checked={on}
                  aria-disabled={blocked || undefined}
                  aria-label={`${c.name}${delta ? `, ${delta}` : ''}`}
                  aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                  data-option={c.menuItemId}
                  onClick={() => (blocked ? undefined : onPick(c.menuItemId))}
                  sx={{
                    position: 'relative',
                    minHeight: 76,
                    p: 1.5,
                    borderRadius: '12px',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    textAlign: 'left',
                    border: `2px solid ${on ? ds.accent : ds.line2}`,
                    bgcolor: on ? ds.accentSoft : ds.surface,
                    opacity: blocked ? 0.45 : 1,
                    ...ring,
                  }}
                >
                  <Box component="span" sx={{ fontWeight: on ? 700 : 600, fontSize: 15.5, lineHeight: 1.25, pr: 3 }}>
                    {repeat && q > 1 ? `${q}× ` : ''}
                    {c.name}
                  </Box>
                  <Box component="span" sx={{ fontSize: 13, color: ds.ink2, fontVariantNumeric: 'tabular-nums' }}>
                    {delta || tr('Menüye dahil', 'Included in the menu')}
                    {componentGroupsOf(c, groups).length > 0 ? ` · ${tr('seçenekli', 'has options')}` : ''}
                  </Box>
                  {i < 9 && <Kbd sx={{ position: 'absolute', top: 8, right: 8 }}>{i + 1}</Kbd>}
                </ButtonBase>
                {repeat && on && (
                  <QtyStepper label={c.name} value={q} min={0} max={state.full ? q : 20} size={44} onChange={(n) => setSel((prev) => setComponentQty(prev, slot, c.menuItemId, n, groups))} />
                )}
              </Box>
            );
          })}
        </Box>
        {missing && state.message && (
          <Typography variant="body2" sx={{ fontWeight: 600, mt: 1 }}>
            {state.message}
          </Typography>
        )}
      </Box>

      {/* Seçilen bileşenin kendi seçimleri (ör. burger pişme) */}
      {choices.map((choice) => {
        const comp = slot.components.find((x) => x.menuItemId === choice.menuItemId);
        if (!comp) return null;
        return <ComponentOptions key={choice.menuItemId} comp={comp} slotId={slot.id} options={choice.options} groups={groups} setSel={setSel} />;
      })}
    </>
  );
}

/** Seçilen bileşenin kendi seçimleri (ör. burger pişme); koşullu grup koşulu sağlanınca görünür. */
function ComponentOptions({
  comp,
  slotId,
  options,
  groups,
  setSel,
}: {
  comp: SaleSlot['components'][number];
  slotId: string;
  options: SetSelection['slots'][string][number]['options'];
  groups: GroupMap;
  setSel(fn: (prev: SetSelection) => SetSelection): void;
}) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  const gs = useMemo(() => componentGroupsOf(comp, groups), [comp, groups]);
  const active = useMemo(() => activeGroupIds(gs, options), [gs, options]);
  const announce = useConditionAnnouncer(gs, active, `${comp.name}: `);
  if (!gs.length) return null;
  const cv = validateOptions(gs, options, tr);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, pl: { xs: 0, sm: 2 }, borderLeft: { sm: `1px solid ${ds.line}` } }}>
      <Typography component="h3" sx={{ fontWeight: 700, fontSize: 15, color: ds.ink2 }}>
        {tr('{name} seçenekleri', '{name} options', { name: comp.name })}
      </Typography>
      {gs
        .filter((g) => active.has(g.id))
        .map((g) => (
          <OptionGroupSection
            key={g.id}
            group={g}
            headingLevel="h4"
            titlePrefix={`${comp.name} · `}
            picks={options[g.id]}
            state={cv.states[g.id]}
            onToggle={(o) => setSel((prev) => setComponentOptions(prev, slotId, comp.menuItemId, toggleOption(currentOptions(prev, slotId, comp.menuItemId), g, o, gs)))}
            onStep={(o, d) => setSel((prev) => setComponentOptions(prev, slotId, comp.menuItemId, stepOption(currentOptions(prev, slotId, comp.menuItemId), g, o, d, gs)))}
          />
        ))}
      <LiveText text={announce} />
    </Box>
  );
}

const currentOptions = (sel: SetSelection, slotId: string, menuItemId: string) => (sel.slots[slotId] ?? []).find((c) => c.menuItemId === menuItemId)?.options ?? {};

function Summary({
  item,
  steps,
  sel,
  groups,
  states,
  onEdit,
  children,
}: {
  item: SaleItem;
  steps: SetStep[];
  sel: SetSelection;
  groups: GroupMap;
  states: ReturnType<typeof validateSet>['states'];
  onEdit(i: number): void;
  children: ReactNode;
}) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  return (
    <>
      <Box component="section" aria-label={tr('Menü özeti', 'Set menu summary')} sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5 }}>
        <Typography component="h3" sx={{ fontWeight: 700, fontSize: 17, mb: 1 }}>
          {tr('Özet', 'Summary')}
        </Typography>
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'minmax(96px, auto) 1fr auto', columnGap: 1.5, rowGap: 1, alignItems: 'start' }}>
          <Typography component="dt" sx={{ color: ds.ink2 }}>
            {tr('Menü', 'Set menu')}
          </Typography>
          <Typography component="dd" sx={{ m: 0 }}>
            {item.name}
          </Typography>
          <Typography component="dd" sx={{ m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
            {fmtMoney(item.price, currency)}
          </Typography>
          {steps.map((st, i) => {
            const slot = activeSlot(st, sel);
            const choices = sel.slots[slot.id] ?? [];
            const ok = states[st.key]?.satisfied;
            return (
              <Box key={st.key} sx={{ display: 'contents' }}>
                <Typography component="dt" sx={{ color: ds.ink2 }}>
                  {st.alternativeGroup ? slot.name : st.title}
                </Typography>
                <Box component="dd" sx={{ m: 0 }}>
                  {choices.length ? (
                    choices.map((c) => {
                      const comp = slot.components.find((x) => x.menuItemId === c.menuItemId);
                      const gs = componentGroupsOf(comp, groups);
                      const opts = gs.flatMap((g) => g.options.filter((o) => (c.options[g.id]?.[o.id] ?? 0) > 0).map((o) => `${(c.options[g.id]?.[o.id] ?? 0) > 1 ? `${c.options[g.id][o.id]}× ` : ''}${o.name}`));
                      const extra = (comp?.priceDelta ?? 0) + gs.reduce((a, g) => (g.kind === 'PORTION' ? a : a + g.options.reduce((b, o) => b + o.priceDelta * (c.options[g.id]?.[o.id] ?? 0), 0)), 0);
                      return (
                        <Box key={c.menuItemId}>
                          <Typography component="span" fontWeight={600}>
                            {c.quantity > 1 ? `${c.quantity}× ` : ''}
                            {comp?.name}
                          </Typography>
                          {extra > 0 && (
                            <Typography component="span" variant="body2" sx={{ color: ds.ink2, ml: 1, fontVariantNumeric: 'tabular-nums' }}>
                              {deltaText(extra * c.quantity, currency)}
                            </Typography>
                          )}
                          {opts.length > 0 && (
                            <Typography variant="body2" sx={{ color: ds.ink2 }}>
                              {opts.join(', ')}
                            </Typography>
                          )}
                        </Box>
                      );
                    })
                  ) : (
                    <Typography sx={{ color: ok ? ds.ink3 : ds.crit, fontWeight: ok ? 400 : 600 }}>{ok ? tr('Seçilmedi', 'Not chosen') : states[st.key]?.message}</Typography>
                  )}
                </Box>
                <Button size="small" onClick={() => onEdit(i)} aria-label={tr('{name} değiştir', 'Change {name}', { name: st.title })} sx={{ minHeight: 44 }}>
                  {tr('Değiştir', 'Change choice')}
                </Button>
              </Box>
            );
          })}
        </Box>
      </Box>
      {children}
    </>
  );
}
