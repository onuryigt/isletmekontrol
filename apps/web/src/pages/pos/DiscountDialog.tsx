/**
 * POS-4: indirim penceresi (kalem ya da adisyon) ve fiyat girişi (fiyat
 * değiştirme, açık fiyatlı ürün). İndirim: Yüzde / Tutar / Tanımlı sekmeleri,
 * dokunmatik tuş takımı, canlı önizleme (indirim tutarı, yeni tutar), sebep.
 * İşletme "yalnız tanımlı indirim" dediyse elle sekmeler gizlenir; izinli
 * oranlar tanımlıysa yüzde yalnız o oranlardan seçilir.
 */
import { touchKeyboardDevice } from './keyboardPolicy';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { useDiscountDetails, type LoadDiscountStaff } from './DiscountDetails';
import { NoteKeyboard } from './NoteKeyboard';
import { Alert, Box, Button, ButtonBase, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';

import { categoryIndex, categoryPreview, type DiscountMenu } from './categoryDiscount';
import { reasonLabel } from './reasonLabel';
import { localize, useLanguage } from './terminalLanguage';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { dropRepeat } from '../../lib/doubleTap';
import { fmtMoney } from '../../lib/format';
import { useItemCurrency } from './itemCurrency';
import { type DiscountType, type LineDiscount, lineTotal } from '../../lib/pos';
import type { PosSettingsValues } from '../../lib/posFloor';
import {
  approvalHint,
  definedDiscountsFor,
  discountLabel,
  discountPreview,
  errorCode,
  noteRequired,
  opsErrorText,
  type OpsDiscount,
  type OpsReason,
  parsePercentInput,
  percentText,
  reasonError,
  type TerminalOps,
} from '../../lib/posTicketOps';
import { applyKey, Numpad } from './QuantityDialogs';
import { parseMoneyInput, qtyText } from './ticketModel';
import { displayNumberSx, Kbd, useFocusRing } from './ui';

type DiscountTab = 'PERCENT' | 'AMOUNT' | 'DEFINED';
const QUICK_PERCENTS = [5, 10, 15, 20, 25, 50];

/** Kısa ekran (tablet yatay): giriş + tuş takımı solda, önizleme + sebep sağda; eylemler hep görünür. */
export const SHORT = '@media (min-width: 700px) and (max-height: 820px)';
const twoCol = { display: 'grid', gap: 2, [SHORT]: { gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', alignItems: 'start', columnGap: 3 } } as const;
const widePaper = { sx: { [SHORT]: { maxWidth: 860 } } } as const;


export type DiscountChoice = { discountId: string; discountStaffId?: string; discountReference?: string } | { discountType: DiscountType; discountValue: number };

/** Sekmeler: yalnız tanımlı indirimde tek sekme; tanımlı indirim yoksa o sekme yok. */
/** POS-4b: pencerede görünen tanımlı türler: pasif ve arşivli türler görünmez. */
export const shownDiscounts = (ops: Pick<TerminalOps, 'discounts'>, scope: 'LINE' | 'TICKET') => definedDiscountsFor(ops, scope).filter((d) => d.active !== false && !d.archived);

/** POS-4b: türün üst sınırıyla indirim tutarı (yüzde türünde `maxAmount`). */
export function cappedPreview(base: number, d: { type: DiscountType; value: number; maxAmount?: number | null }) {
  const p = discountPreview(base, d.type, d.value);
  if (d.type !== 'PERCENT' || d.maxAmount == null || p.amount <= d.maxAmount) return { ...p, capped: false };
  const amount = Math.min(base, d.maxAmount);
  return { amount, after: base - amount, percent: base > 0 ? (amount * 100) / base : 0, capped: true };
}

export function selectionPreview(bases: number[], discount: Parameters<typeof cappedPreview>[1]) {
  const rows = bases.map(base => cappedPreview(base, discount));
  return {
    amount: rows.reduce((n, row) => n + row.amount, 0),
    after: rows.reduce((n, row) => n + row.after, 0),
    percent: Math.max(0, ...rows.map(row => row.percent)),
    capped: rows.some(row => row.capped),
    empty: rows.some(row => row.amount <= 0),
  };
}

export function discountTabs(ops: Pick<TerminalOps, 'policy' | 'discounts'>, scope: 'LINE' | 'TICKET'): DiscountTab[] {
  const defined = shownDiscounts(ops, scope).length > 0;
  if (ops.policy.onlyDefinedDiscounts) return ['DEFINED'];
  return defined ? ['PERCENT', 'AMOUNT', 'DEFINED'] : ['PERCENT', 'AMOUNT'];
}

/** Ortak: sebep çipleri. */
function ReasonChips({ id, label, options, value, onChange, optional }: { id: string; label: string; options: OpsReason[]; value: string | null; onChange(v: string | null): void; optional?: boolean }) {
  const { t } = useLanguage();
  const ds = useDs();
  const ring = useFocusRing();
  return (
    <Box>
      <Typography fontWeight={600} id={id} sx={{ mb: 1 }}>
        {label}
        {optional ? ` (${t('isteğe bağlı', 'optional')})` : ''}
      </Typography>
      <Box role="radiogroup" aria-labelledby={id} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {options.map((o) => {
          const on = value === o.name;
          return (
            <ButtonBase
              key={o.name}
              role="radio"
              aria-checked={on}
              onClick={() => onChange(on ? null : o.name)}
              sx={{ minHeight: 44, px: 2, borderRadius: '22px', fontWeight: 600, fontSize: 15, border: `2px solid ${on ? ds.accent : ds.line2}`, bgcolor: on ? ds.accentSoft : ds.surface, color: on ? ds.accent : ds.ink, ...ring }}
            >
              {reasonLabel(o.name, t)}
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}

export function DiscountDialog({
  title,
  lines = [], otherLines, menu, additional, ticketPromo, loadStaff,
  scope,
  bases,
  base,
  previous = 0,
  ops,
  settings,
  current,
  promo,
  blocked,
  waitReason,
  extra,
  onSubmit,
  onClose,
}: {
  title: string;
  loadStaff?: LoadDiscountStaff;
  lines?: import('../../lib/pos').TicketLine[];
  otherLines?: import('../../lib/pos').TicketLine[];
  menu?: DiscountMenu | null;
  additional?: boolean;
  ticketPromo?: boolean;
  scope: 'LINE' | 'TICKET';
  /** İndirimin tabanı (kuruş): kalemde brüt tutar, adisyonda kalem indirimleri ve ikram sonrası. */
  base: number;
  previous?: number;
  bases?: number[];
  ops: TerminalOps;
  settings?: Partial<PosSettingsValues>;
  /** Var olan indirim (yenisi onun yerine geçer). */
  current?: LineDiscount | null;
  /** Kalemdeki otomatik promosyon (elle indirim onun yerine geçer). */
  promo?: { name: string; amount: number } | null;
  blocked?: string | null;
  /** Kayıt sürerken alanlar korunur, güncel tutar doğrulanmadan gönderilmez. */
  waitReason?: string | null;
  /** Alanların altında, ör. işletmenin bağlantı düğmeleri. */
  extra?: ReactNode;
  onSubmit(choice: DiscountChoice, reason: string | null, note: string | null): Promise<void>;
  onClose(): void;
}) {
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const titleId = useId();
  const noteRef = useRef<HTMLInputElement>(null);
  const { language, t } = useLanguage();
  const available = { ...ops, discounts: ops.discounts.filter(d =>
    !d.categoryRates?.length || (!additional && (d.maxAmount == null || ops.discountRateCap === true))) };
  const tabs = discountTabs(available, scope);
  const defined = localize(shownDiscounts(available, scope), language);
  const index = useMemo(() => categoryIndex(menu), [menu]);
  const byCategory = (d: OpsDiscount) => {
    // Kayıtlı indirim adı ekran dilinden bağımsızdır.
    const definition = ops.discounts.find(item => item.id === d.id) ?? d;
    return categoryPreview(index, lines, scope === 'TICKET', base, definition, otherLines);
  };
  const rates = ops.policy.allowedDiscountRates ?? [];
  const [tab, setTab] = useState<DiscountTab>(tabs[0]);
  const [pctText, setPercentText] = useState('');
  const [amountText, setAmountText] = useState('');
  const [definedId, setDefinedId] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [options, setOptions] = useState<OpsReason[]>(ops.reasons.DISCOUNT ?? []);
  const [forceNote, setForceNote] = useState(false);

  const picked: { type: DiscountType; value: number; def?: OpsDiscount } | null = useMemo(() => {
    if (tab === 'PERCENT') {
      const bp = parsePercentInput(pctText);
      return bp ? { type: 'PERCENT', value: bp } : null;
    }
    if (tab === 'AMOUNT') {
      const k = parseMoneyInput(amountText);
      return k && k > 0 ? { type: 'AMOUNT', value: k } : null;
    }
    const d = defined.find((x) => x.id === definedId);
    return d ? { type: d.type, value: d.value, def: d } : null;
  }, [tab, pctText, amountText, definedId, defined]);

  const category = picked?.def?.categoryRates?.length ? byCategory(picked.def) : null;
  const spread = !!category && scope === 'TICKET';
  // Menüden kaldırılan kalemin kategorisini sunucu hâlâ biliyor.
  // Yalnız adisyonun tamamında, tutarı tahmin etmeden tanım kimliğini gönder.
  const serverOnly = category?.serverOnly;
  const preview = serverOnly ? null : category ?? (picked ? selectionPreview(bases ?? [base], picked.def ?? picked) : null);
  const smallest = bases ? Math.min(...bases) : base;
  const tooBig = !!picked && picked.type === 'AMOUNT' && picked.value > smallest;
  const percentNotAllowed = tab === 'PERCENT' && !!picked && rates.length > 0 && (picked.value % 100 !== 0 || !rates.includes(picked.value / 100));
  // Tanımlı indirim kendi sebebidir; elle indirimde sebep zorunlu.
  const reasonOptional = tab === 'DEFINED';
  // POS-4b: tür "açıklama zorunlu" ise.
  const needsNote = forceNote || !!picked?.def?.noteRequired || noteRequired('DISCOUNT', reason, options, settings);
  const missingReason = !reasonOptional && !reason;
  const missingNote = needsNote && !note.trim();
  const { fields, details, missing } = useDiscountDetails(picked?.def, loadStaff, blocked, busy, tried);
  const combined = previous + (preview?.amount ?? 0);
  // Toplu işlemde küçük kalemin indirim oranı ortalamada kaybolmasın.
  const percentWhole = (bases || category) && preview ? Math.ceil(preview.percent - 1e-9)
    : preview && base + previous > 0 ? Math.ceil((combined * 100) / (base + previous) - 1e-9) : 0;
  const hint = picked?.def?.restricted ? t('Bu indirim türü rolünüze kapalı: yönetici onayı gerekir.', 'This discount type is not available to your role: manager approval is required.') : preview ? approvalHint(ops, 'DISCOUNT', combined, percentWhole, currency, t) : null;
  const invalid = !picked || (!serverOnly && (!preview || preview.empty)) || tooBig || percentNotAllowed;

  const submit = async () => {
    setTried(true);
    if (busy || !!waitReason || blocked || invalid || missingReason || missingNote || missing) {
      if (!invalid && !missingReason && missingNote && !touchKeyboardDevice()) noteRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const choice: DiscountChoice = picked!.def ? {
        discountId: picked!.def.id,
        ...details,
      } : { discountType: picked!.type, discountValue: picked!.value };
      await onSubmit(choice, reason, note.trim() || null);
    } catch (err) {
      const re = reasonError(err);
      if (re?.options.length) setOptions(re.options);
      if (re) setReason(null);
      if (errorCode(err) === 'NOTE_REQUIRED') {
        setForceNote(true);
        if (!touchKeyboardDevice()) setTimeout(() => noteRef.current?.focus(), 0);
      }
      setError(opsErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const onKey = (k: string) => {
    if (tab === 'PERCENT') setPercentText((v) => applyKey(v, k, 5));
    else if (tab === 'AMOUNT') setAmountText((v) => applyKey(v, k, 9));
  };

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="sm"
      PaperProps={widePaper}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement) && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLAnchorElement)) {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
        {title}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {bases ? t('Seçilen kalemlerin brüt tutarı', 'Gross amount of the selected items') : scope === 'LINE' ? t('Kalem tutarı', 'Item amount') : t('İndirim öncesi tutar', 'Amount before discount')} {fmtMoney(base, currency)}
          {current && !spread ? ` · ${t('mevcut indirim {label} ({amount}) yerine geçer', 'replaces the current discount {label} ({amount})', { label: discountLabel(current, currency), amount: fmtMoney(current.amount, currency) })}` : ''}
        </Typography>

        {serverOnly ? <Alert severity="info">{t('Menüde olmayan ürün var. İndirim tutarını sunucu hesaplayacak.', 'An item is no longer on the menu. The server will calculate the discount.')}</Alert>
          : category?.empty ? <Alert severity="warning">{category.capped
          ? t('Bu adisyonda indirim üst sınırı doldu.', 'The discount limit for this ticket has been reached.')
          : category.unknown
          ? t('Ürün bilgisi eksik. Menüyü yenileyin.', 'Missing product information. Refresh the menu.')
          : t('Bu indirim seçilen ürünlere uygulanamıyor.', 'This discount cannot be applied to the selected items.')}</Alert>
          : spread && category && <Alert severity="info">{t('Uygun kalemler', 'Eligible items')} · {category.count}. {t('Sonradan eklenen ürünleri kapsamaz.', 'Items added later are excluded.')}</Alert>}
        {bases && <Alert severity="info">{category && picked?.def?.maxAmount != null ? t('Üst sınır adisyonun tamamı için geçerlidir.', 'The limit applies to the entire ticket.') : picked?.type === 'AMOUNT' ? t('Her kalemden {amount} · {n} kalem', '{amount} off each item · {n} items', { amount: fmtMoney(picked.value, currency), n: bases.length }) : t('İndirim her kaleme ayrı uygulanır.', 'The discount is applied to each item separately.')} {t('Önceki kalem indirimlerinin ve promosyonlarının yerine geçer.', 'It replaces earlier item discounts and promotions.')}</Alert>}
        {promo && promo.amount > 0 && (
          <Alert severity="info" sx={{ mb: 1.5, py: 0 }}>
            {t('Bu kalemde otomatik promosyon var ({name}, −{amount}). Elle indirim promosyonun yerine geçer; ikisi birlikte uygulanmaz.', 'This item has an automatic promotion ({name}, −{amount}). A manual discount replaces the promotion; they are not combined.', { name: promo.name, amount: fmtMoney(promo.amount, currency) })}
          </Alert>
        )}
        {tabs.length > 1 && (
          <Tabs value={tab} onChange={(_, v: DiscountTab) => { setTried(false); setTab(v); }} variant="fullWidth" aria-label={t('İndirim türü', 'Discount type')} sx={{ mb: 2, borderBottom: `1px solid ${ds.line}` }}>
            {tabs.map((k) => (
              <Tab key={k} value={k} label={k === 'PERCENT' ? t('Yüzde', 'Percentage') : k === 'AMOUNT' ? t('Tutar', 'Amount') : t('Tanımlı', 'Defined')} sx={{ minHeight: 48, fontWeight: 700 }} />
            ))}
          </Tabs>
        )}

        <Box sx={twoCol}>
          <Stack spacing={2} sx={{ minWidth: 0 }}>
          {tab === 'PERCENT' &&
            (rates.length ? (
              <Box>
                <Typography fontWeight={600} id={`${titleId}-rates`} sx={{ mb: 1 }}>
                  {t('İzinli oranlar', 'Allowed rates')}
                </Typography>
                <Box role="radiogroup" aria-labelledby={`${titleId}-rates`} sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 1 }}>
                  {rates.map((r) => {
                    const on = parsePercentInput(pctText) === r * 100;
                    return (
                      <ButtonBase
                        key={r}
                        role="radio"
                        aria-checked={on}
                        onClick={() => setPercentText(String(r))}
                        sx={{ minHeight: 56, borderRadius: '10px', fontWeight: 700, fontSize: 18, border: `2px solid ${on ? ds.accent : ds.line2}`, bgcolor: on ? ds.accentSoft : ds.surface, ...ring }}
                      >
                        %{r}
                      </ButtonBase>
                    );
                  })}
                </Box>
              </Box>
            ) : (
              <KeypadEntry
                label={t('Yüzde', 'Percentage')}
                value={pctText}
                onChange={setPercentText}
                onKey={onKey}
                suffix="%"
                error={pctText.trim() !== '' && parsePercentInput(pctText) === null ? t('0 ile 100 arasında bir yüzde yazın.', 'Enter a percentage between 0 and 100.') : null}
                quick={
                  <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                    {QUICK_PERCENTS.map((p) => (
                      <Button key={p} variant={parsePercentInput(pctText) === p * 100 ? 'contained' : 'outlined'} color="inherit" onClick={() => setPercentText(String(p))} sx={{ minHeight: 44, minWidth: 64, borderColor: ds.line2, fontWeight: 700 }}>
                        %{p}
                      </Button>
                    ))}
                  </Stack>
                }
              />
            ))}

          {tab === 'AMOUNT' && (
            <KeypadEntry
              label={t('Tutar', 'Amount')}
              value={amountText}
              onChange={setAmountText}
              onKey={onKey}
              suffix={currency && currency !== 'TRY' ? currency : '₺'}
              error={amountText.trim() !== '' && parseMoneyInput(amountText) === null ? t('Tutarı yazın (ör. 25 ya da 12,50).', 'Enter the amount (e.g. 25 or 12.50).') : tooBig ? t('İndirim en çok {amount} olabilir.', 'The discount can be at most {amount}.', { amount: fmtMoney(smallest, currency) }) : null}
            />
          )}

          {tab === 'DEFINED' &&
            (defined.length ? (
              <Box role="radiogroup" aria-label={t('Tanımlı indirimler', 'Defined discounts')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 1 }}>
                {defined.map((d) => {
                  const on = d.id === definedId;
                  const detail = d.categoryRates?.length ? byCategory(d) : null;
                  const amt = detail?.unknown ? null : detail?.amount ?? selectionPreview(bases ?? [base], d).amount;
                  const label = d.categoryRates?.length ? t('Kategoriye göre', 'By category') : d.type === 'PERCENT' ? percentText(d.value) : fmtMoney(d.value, currency);
                  // Rolüne kapalı tür seçilebilir; uygulanınca yönetici onayı istenir.
                  const locked = !!d.restricted;
                  const limits = [d.type === 'PERCENT' && d.maxAmount != null ? t('en çok {amount}', 'up to {amount}', { amount: fmtMoney(d.maxAmount, currency) }) : null, d.noteRequired ? t('açıklama zorunlu', 'note required') : null].filter(Boolean).join(' · ');
                  const who = locked ? t('Rol kısıtı: yönetici onayı gerekir', 'Role restriction: manager approval required') : null;
                  return (
                    <ButtonBase
                      key={d.id}
                      role="radio"
                      aria-checked={on}
                      aria-label={`${d.name}, ${label}${amt == null ? '' : `, ${t('indirim {amount}', 'discount {amount}', { amount: fmtMoney(amt, currency) })}`}${limits ? `, ${limits}` : ''}${who ? `, ${who}` : ''}`}
                      onClick={() => { if (!on) { setTried(false); setDefinedId(d.id); } }}
                      sx={{ display: 'block', textAlign: 'left', p: 1.25, minHeight: 64, borderRadius: '10px', border: `2px solid ${on ? ds.accent : ds.line2}`, bgcolor: on ? ds.accentSoft : ds.surface, ...ring }}
                    >
                      <Typography fontWeight={700}>
                        {d.name}
                        {locked && <LockOutlinedIcon sx={{ fontSize: 15, ml: 0.5, verticalAlign: '-2px', color: ds.warn }} aria-hidden />}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {label}{amt != null && ` · −${fmtMoney(amt, currency)}`}
                      </Typography>
                      {limits && (
                        <Typography variant="caption" sx={{ display: 'block', color: ds.ink3, lineHeight: 1.3 }}>
                          {limits}
                        </Typography>
                      )}
                      {who && (
                        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', mt: 0.5, px: 0.75, height: 22, borderRadius: '6px', fontSize: 12, fontWeight: 700, bgcolor: ds.warnSoft, color: ds.warn }}>
                          {t('Rol kısıtı · onay', 'Role restriction · approval')}
                        </Box>
                      )}
                    </ButtonBase>
                  );
                })}
              </Box>
            ) : (
              <Alert severity="info">{t('Tanımlı indirim yok. Panel › Satış ekranı › İşlemler bölümünden tanımlanır.', 'No defined discounts. Add them in Panel › Point of sale › Operations.')}</Alert>
            ))}

          </Stack>
          <Stack spacing={2} sx={{ minWidth: 0 }}>
          {fields}
          {percentNotAllowed && (
            <Typography role="alert" variant="body2" sx={{ color: ds.crit }}>
              {t('İzinli oranlar: {rates}.', 'Allowed rates: {rates}.', { rates: rates.map((r) => `%${r}`).join(', ') })}
            </Typography>
          )}

          <Box aria-live="polite" sx={{ display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'baseline', columnGap: 2, rowGap: 0.25, px: 1.5, py: 1, borderRadius: '10px', bgcolor: ds.surface2 }}>
            <Typography color="text.secondary">{t('İndirim', 'Discount')}</Typography>
            <Typography aria-label={t('İndirim tutarı', 'Discount amount')} sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', textAlign: 'right', color: preview?.amount ? ds.good : ds.ink3 }}>
              {preview?.amount ? `−${fmtMoney(preview.amount, currency)}` : '—'}
              {!bases && preview?.amount && picked?.type === 'AMOUNT' && base > 0 ? ` (%${(preview.percent).toLocaleString('tr-TR', { maximumFractionDigits: 1 })})` : ''}
            </Typography>
            {preview?.capped && !preview.empty && picked?.def?.maxAmount != null && (
              <Typography variant="caption" sx={{ gridColumn: '1 / -1', color: ds.warn }} role="note">
                {t('Üst sınır uygulandı: {name} en çok {amount}.', 'Limit applied: {name}, up to {amount}.', { name: picked.def.name, amount: fmtMoney(picked.def.maxAmount, currency) })}
              </Typography>
            )}
            {previous > 0 && <>
              <Typography color="text.secondary">{t('Toplam indirim', 'Total discount')}</Typography>
              <Typography aria-label={t('Toplam adisyon indirimi', 'Total ticket discount')} align="right">−{fmtMoney(combined, currency)}</Typography>
            </>}
            {!category?.empty && !(spread && (current || ticketPromo || lines.some(l => l.promo))) && <>
            <Typography color="text.secondary">{t('Yeni tutar', 'New amount')}</Typography>
            <Typography aria-label={t('Yeni tutar', 'New amount')} sx={{ ...displayNumberSx, fontSize: 24, textAlign: 'right' }}>
              {fmtMoney(preview ? preview.after : base, currency)}
            </Typography></>}
          </Box>

          {options.length > 0 && <ReasonChips id={`${titleId}-reason`} label={t('Sebep', 'Reason')} options={options} value={reason} onChange={setReason} optional={reasonOptional} />}
          {tried && missingReason && (
            <Typography role="alert" variant="body2" sx={{ color: ds.crit, mt: -1 }}>
              {t('Bir sebep seçin.', 'Select a reason.')}
            </Typography>
          )}
          <NoteKeyboard value={note} onChange={setNote} label={t('Açıklama', 'Note')} maxLength={200}>
            <TextField
              inputRef={noteRef}
              label={needsNote ? t('Açıklama (zorunlu)', 'Note (required)') : t('Açıklama (isteğe bağlı)', 'Note (optional)')}
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 200))}
              fullWidth
              required={needsNote}
              error={tried && missingNote}
              helperText={tried && missingNote ? t('Bu işlemde açıklama zorunlu.', 'A note is required for this action.') : ' '}
            />
          </NoteKeyboard>

          {bases && tooBig && <Alert severity="warning">{t('Her kalemden en çok {amount} düşebilirsiniz.', 'You can take at most {amount} off each item.', { amount: fmtMoney(smallest, currency) })}</Alert>}
          {bases && !category && preview?.empty && <Alert severity="warning">{t('En az bir kalemde indirim sıfır oluyor.', 'The discount is zero on at least one item.')}</Alert>}
          {hint && (
            <Alert severity="info" icon={<LockOutlinedIcon fontSize="small" />} sx={{ py: 0 }}>
              {hint}
            </Alert>
          )}
          {waitReason && !blocked && <Alert severity="info" role="status">{waitReason}</Alert>}
          {blocked && <Alert severity="warning">{blocked}</Alert>}
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
          </Stack>
        </Box>
        {extra}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, gap: 1, borderTop: `1px solid ${ds.line}` }}>
        <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
          {t('Vazgeç', 'Cancel')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
        </Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !!waitReason || !!blocked || invalid} aria-keyshortcuts="Enter" sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700, ml: '0 !important' }}>
          {preview?.amount && !invalid ? `${t('İndirim uygula', 'Apply discount')} · −${fmtMoney(preview.amount, currency)}` : t('İndirim uygula', 'Apply discount')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Metin alanı + dokunmatik tuş takımı. */
function KeypadEntry({ label, value, onChange, onKey, suffix, error, quick }: { label: string; value: string; onChange(v: string): void; onKey(k: string): void; suffix: string; error: string | null; quick?: ReactNode }) {
  const { t } = useLanguage();
  const ds = useDs();
  return (
    <Box>
      <TextField data-pos-decimal=""
        label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={!touchKeyboardDevice()}
        fullWidth
        autoComplete="off"
        error={!!error}
        helperText={error ?? ' '}
        slotProps={{ htmlInput: { inputMode: touchKeyboardDevice() ? 'none' : 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } }, input: { endAdornment: <Box sx={{ ml: 1, color: ds.ink3, fontSize: 20 }}>{suffix}</Box> } }}
      />
      {quick && <Box sx={{ mb: 1.5 }}>{quick}</Box>}
      <Numpad label={t('{name} tuş takımı', '{name} keypad', { name: label })} onKey={onKey} compact={SHORT} />
    </Box>
  );
}

/** Fiyat değiştirme sebepleri: "Açık fiyatlı ürün" (sistem sebebi) elle değişimde gösterilmez. */
export const priceReasons = (list: OpsReason[]) => list.filter((r) => !/^açık fiyat/i.test(r.name.toLocaleLowerCase('tr-TR')));

/**
 * Fiyat penceresi: kalemin fiyatını değiştirme (sebep ister; düşüş onay
 * kuralına tabi) ya da açık fiyatlı ürünü eklerken fiyat girişi.
 */
/** POS-4b: çoklu fiyat değişikliğinde seçilebilecek kalem. */
export interface PriceLine {
  id: string;
  name: string;
  unitPrice: number;
  quantity: number;
  kind?: string;
  treat?: boolean;
}

/** Kalem neden atlanır (sunucudaki planla aynı: menü ürünü, ikram). */
export const priceSkip = (l: PriceLine): string | null => (l.kind === 'SET' ? 'Menü ürünü' : l.treat ? 'İkram' : null);

/** Fiyat artırma yetkisi (eski sunucuda bayrak yok: fiyat değiştirme yetkisi geçer). */
export const canIncrease = (ops: Pick<TerminalOps, 'can'>) => ops.can.priceIncrease ?? ops.can.priceOverride;

export function PriceDialog({
  mode,
  name,
  current,
  frequent = [],
  listPrice,
  quantity = 1,
  ops,
  settings,
  blocked,
  lines,
  initialIds,
  onSubmit,
  onClose,
}: {
  mode: 'override' | 'add';
  name: string;
  /** Şimdiki birim fiyat (eklemede önerilen fiyat). */
  current: number;
  /** Eklemede sık yazılan fiyatlar: dokununca ürün o fiyatla eklenir. */
  frequent?: number[];
  /** Liste (katalog) fiyatı; değiştirilmişse gösterilir. */
  listPrice?: number | null;
  quantity?: number;
  ops?: TerminalOps | null;
  settings?: Partial<PosSettingsValues>;
  blocked?: string | null;
  /** POS-4b: verilirse çoklu kalem kipi (seçilen kalemlere tek fiyat). */
  lines?: PriceLine[];
  initialIds?: string[];
  onSubmit(unitPrice: number, reason: string | null, note: string | null, lineIds?: string[]): Promise<void>;
  onClose(): void;
}) {
  const { t } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const titleId = useId();
  const noteRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(mode === 'add' && current > 0 ? (current / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\./g, '') : '');
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  // "Açık fiyatlı ürün" sebebi yalnız açık fiyatlı ürünün fiyatı içindir; elle fiyat değişiminde anlamsız.
  const [options, setOptions] = useState<OpsReason[]>(() => priceReasons(ops?.reasons.PRICE ?? []));
  const [forceNote, setForceNote] = useState(false);
  const multi = mode === 'override' && !!lines;
  const [ids, setIds] = useState<string[]>(() => (lines ?? []).filter((l) => !priceSkip(l) && (!initialIds || initialIds.includes(l.id))).map((l) => l.id));
  const price = parseMoneyInput(text);
  const override = mode === 'override';
  // Hedef kalemler: tek kalemde kendisi; çoklu kipte seçilenler.
  const targets: PriceLine[] = multi ? (lines ?? []).filter((l) => ids.includes(l.id)) : [{ id: '', name, unitPrice: current, quantity }];
  const changing = price === null ? [] : targets.filter((l) => l.unitPrice !== price);
  const same = override && price !== null && !changing.length;
  const drops = price === null ? [] : changing.filter((l) => price < l.unitPrice);
  const increase = override && price !== null && changing.some((l) => price > l.unitPrice);
  const dropAmount = drops.reduce((a, l) => a + lineTotal(l.unitPrice, l.quantity) - lineTotal(price!, l.quantity), 0);
  const dropPercent = drops.reduce((m, l) => Math.max(m, l.unitPrice > 0 ? Math.ceil(((l.unitPrice - price!) * 100) / l.unitPrice - 1e-9) : 0), 0);
  const drop = !multi && price !== null && price < current ? current - price : 0;
  const needsNote = override && (forceNote || noteRequired('PRICE', reason, options, settings));
  const missingReason = override && !reason;
  const missingNote = needsNote && !note.trim();
  const invalid = price === null || (mode === 'add' && price <= 0) || same || (multi && !ids.length);
  // POS-4b: düşürme (POS_PRICE_OVERRIDE) ve artırma (POS_PRICE_INCREASE) ayrı yetki; yetkisizse "Onay iste".
  const dropHint = override && ops && drops.length ? approvalHint(ops, 'PRICE_DROP', dropAmount, dropPercent, currency, t) : null;
  const upHint = override && ops && increase && !canIncrease(ops) ? t('Fiyat artırma yetkiniz yok: yönetici onayı gerekir.', 'You are not allowed to raise prices: manager approval is required.') : null;
  const hint = dropHint ?? upHint;
  const askApproval = !!hint;

  const openedAt = useRef(Date.now());
  /** `ready`: hazır fiyat düğmesi; yazı alanına bakılmaz. Ürüne çift dokunuşun ikincisi yeni açılan pencereye düşer, sayılmaz. */
  const submit = async (ready?: number) => {
    if (ready !== undefined && Date.now() - openedAt.current < 400) return;
    if (ready === undefined) setTried(true);
    if (busy || blocked || (ready === undefined && (invalid || missingReason || missingNote))) {
      if (!invalid && !missingReason && missingNote && !touchKeyboardDevice()) noteRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(ready ?? price!, reason, note.trim() || null, multi ? ids : undefined);
    } catch (err) {
      const re = reasonError(err);
      if (re?.options.length) setOptions(priceReasons(re.options));
      if (re) setReason(null);
      if (errorCode(err) === 'NOTE_REQUIRED') {
        setForceNote(true);
        if (!touchKeyboardDevice()) setTimeout(() => noteRef.current?.focus(), 0);
      }
      setError(opsErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="xs"
      PaperProps={{ sx: { [SHORT]: { maxWidth: override ? 760 : 444 } } }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLAnchorElement)) {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
        {multi ? t('Fiyat değiştir (çoklu)', 'Change price (multiple)') : override ? t('{name}: fiyat değiştir', '{name}: change price', { name }) : t('{name}: fiyat', '{name}: price', { name })}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {multi ? (
            t('Seçtiğiniz kalemlerin birim fiyatı tek fiyata değişir. Menü ürünü ve ikram kalemler atlanır.', 'The selected items get one unit price. Set menus and complimentary items are skipped.')
          ) : override ? (
            <>
              {t('Şimdiki birim fiyat {amount}', 'Current unit price {amount}', { amount: fmtMoney(current, currency) })}
              {listPrice && listPrice !== current ? ` · ${t('liste fiyatı {amount}', 'list price {amount}', { amount: fmtMoney(listPrice, currency) })}` : ''}
              {quantity !== 1 ? ` · ${t('{n} adet', '{n} pcs', { n: quantity.toLocaleString('tr-TR') })}` : ''}
            </>
          ) : (
            current > 0 ? t('Açık fiyatlı ürün: satış fiyatını girin (önerilen {amount}).', 'Open price item: enter the sale price (suggested {amount}).', { amount: fmtMoney(current, currency) }) : t('Açık fiyatlı ürün: satış fiyatını girin.', 'Open price item: enter the sale price.')
          )}
        </Typography>
        {multi && (
          <Box component="ul" aria-label={t('Fiyatı değişecek kalemler', 'Items whose price will change')} sx={{ listStyle: 'none', m: 0, p: 0, mb: 2, maxHeight: '26dvh', overflow: 'auto', border: `1px solid ${ds.line}`, borderRadius: '10px' }}>
            {(lines ?? []).map((l) => {
              const why = priceSkip(l);
              const skip = why && t(why, why === 'İkram' ? 'Complimentary' : 'Set menu');
              const on = ids.includes(l.id);
              return (
                <Box component="li" key={l.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.25, borderBottom: `1px solid ${ds.line}`, '&:last-child': { borderBottom: 0 }, opacity: skip ? 0.55 : 1 }}>
                  <Checkbox
                    checked={on}
                    disabled={!!skip}
                    onChange={(e) => setIds((cur) => (e.target.checked ? [...cur, l.id] : cur.filter((x) => x !== l.id)))}
                    slotProps={{ input: { 'aria-label': `${l.name}${skip ? ` (${t('{why}: atlanır', '{why}: skipped', { why: skip })})` : ''}` } }}
                    sx={{ width: 44, height: 44 }}
                  />
                  <Typography fontWeight={600} noWrap sx={{ flex: 1, minWidth: 0 }}>
                    {l.name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {skip ?? `${qtyText(l.quantity)} × ${fmtMoney(l.unitPrice, currency)}`}
                  </Typography>
                </Box>
              );
            })}
          </Box>
        )}
        <Box sx={override ? twoCol : { display: 'grid', gap: 2 }}>
          <Box sx={{ minWidth: 0 }}>
            {!override && frequent.length > 0 && (
              <Box role="group" aria-label={t('Sık yazılan fiyatlar', 'Frequent prices')} sx={{ display: 'grid', gridTemplateColumns: `repeat(${frequent.length === 4 ? 2 : frequent.length}, minmax(0, 1fr))`, gap: 1, mb: 2 }}>
                {frequent.map((p) => <Button key={p} variant="outlined" disabled={busy || !!blocked} onClick={(e) => { dropRepeat(e); void submit(p); }} sx={{ minHeight: 52, fontSize: 17, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(p, currency)}</Button>)}
              </Box>
            )}
            <TextField data-pos-decimal=""
              label={override ? t('Yeni birim fiyat', 'New unit price') : t('Birim fiyat', 'Unit price')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus={!touchKeyboardDevice()}
              fullWidth
              autoComplete="off"
              error={(text.trim() !== '' && price === null) || (tried && invalid)}
              helperText={text.trim() !== '' && price === null ? t('Fiyatı yazın (ör. 45 ya da 42,50).', 'Enter the price (e.g. 45 or 42.50).') : same ? t('Fiyat aynı.', 'The price is the same.') : drop ? t('−{amount} (%{n}) düşüş', '−{amount} ({n}%) lower', { amount: fmtMoney(drop, currency), n: dropPercent }) : multi && changing.length ? `${t('{n} kalem değişecek', '{n} items will change', { n: changing.length })}${drops.length ? ` · ${t('toplam {amount}', 'total {amount}', { amount: `−${fmtMoney(dropAmount, currency)}` })}` : ''}` : ' '}
              onFocus={(e) => e.target.select()}
              slotProps={{ htmlInput: { inputMode: touchKeyboardDevice() ? 'none' : 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } }, input: { endAdornment: <Box sx={{ ml: 1, color: ds.ink3, fontSize: 20 }}>{currency && currency !== 'TRY' ? currency : '₺'}</Box> } }}
            />
            <Numpad label={t('Fiyat tuş takımı', 'Price keypad')} onKey={(k) => setText((v) => applyKey(v, k, 9))} compact={SHORT} />
          </Box>
          <Stack spacing={2} sx={{ minWidth: 0 }}>
          {override && options.length > 0 && <ReasonChips id={`${titleId}-reason`} label={t('Sebep', 'Reason')} options={options} value={reason} onChange={setReason} />}
          {tried && missingReason && (
            <Typography role="alert" variant="body2" sx={{ color: ds.crit, mt: -1 }}>
              {t('Bir sebep seçin.', 'Select a reason.')}
            </Typography>
          )}
          {override && (
            <NoteKeyboard value={note} onChange={setNote} label={t('Açıklama', 'Note')} maxLength={200}>
              <TextField
                inputRef={noteRef}
                label={needsNote ? t('Açıklama (zorunlu)', 'Note (required)') : t('Açıklama (isteğe bağlı)', 'Note (optional)')}
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 200))}
                fullWidth
                required={needsNote}
                error={tried && missingNote}
                helperText={tried && missingNote ? t('Bu işlemde açıklama zorunlu.', 'A note is required for this action.') : ' '}
              />
            </NoteKeyboard>
          )}
          {override && !multi && price !== null && !same && (
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ px: 1.5, py: 1, borderRadius: '10px', bgcolor: ds.surface2 }}>
              <Typography color="text.secondary">{t('Yeni kalem tutarı', 'New item amount')}</Typography>
              <Typography aria-label={t('Yeni kalem tutarı', 'New item amount')} sx={{ fontWeight: 700, fontSize: 20, fontVariantNumeric: 'tabular-nums' }}>
                {fmtMoney(lineTotal(price, quantity), currency)}
              </Typography>
            </Stack>
          )}
          {hint && (
            <Alert severity="info" icon={<LockOutlinedIcon fontSize="small" />} sx={{ py: 0 }}>
              {hint}
            </Alert>
          )}
          {blocked && <Alert severity="warning">{blocked}</Alert>}
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
          </Stack>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, gap: 1, borderTop: `1px solid ${ds.line}` }}>
        <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
          {t('Vazgeç', 'Cancel')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
        </Button>
        <Button variant="contained" onClick={(e) => { dropRepeat(e); void submit(); }} disabled={busy || !!blocked || invalid} aria-keyshortcuts="Enter" sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700, ml: '0 !important' }}>
          {override ? (askApproval ? t('Onay iste · Fiyatı değiştir', 'Request approval · Change price') : multi && ids.length ? t('Fiyatı değiştir ({n} kalem)', 'Change price ({n} items)', { n: ids.length }) : t('Fiyatı değiştir', 'Change price')) : t('Adisyona ekle', 'Add to ticket')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
