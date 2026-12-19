/**
 * POS-5 ödeme ekranı (tam ekran). Solda kalemler (kalem bazlı seçim, kişiye
 * göre bölme) ve ödeme geçmişi; sağda Seçilen / Ödenen / Kalan / Toplam,
 * tutar, tuş takımı (0–9, 00, virgül, sil, temizle, 1/2 1/3 1/4 1/n),
 * bahşiş ve yöntemler (≤ 4 doğrudan, fazlası "Diğer ödemeler").
 *
 * Dokunuş ölçütleri: 1/2 bölme = Ödeme al → 1/2 → Nakit → Enter (4);
 * kalem bazlı = Ödeme al → kalem → yöntem (+ Enter nakitte).
 * Süren bölmede kasiyer başka tutar yazarsa ya da kalem seçerse bölme biter
 * ve bu görünür biçimde söylenir (Kardo sessizce bitirir).
 */
import { RegisterTextField } from '../RegisterTextField';
import { PaidOpenWarning } from '../PaidOpenWarning';
import CloseIcon from '@mui/icons-material/Close';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogContent, DialogTitle, Menu, MenuItem, Stack, Typography, useMediaQuery } from '@mui/material';
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY, registerActions } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import type { Ticket, TicketLine, TicketPayment } from '../../../lib/pos';
import { isEditableTarget } from '../useBarcode';
import { displayNumberSx, Kbd } from '../ui';
import { qtyText } from '../ticketModel';
import { Keypad } from './Keypad';
import { PaymentHistory } from './PaymentHistory';
import {
  amountsOf,
  amountText,
  equalSplitOf,
  exceedsRemaining,
  keyFromEvent,
  type KeypadKey,
  keyOf,
  keypadInput,
  type Method,
  type MethodState,
  parseAmount,
  parseSplitCount,
  type PayIntent,
  payIntent,
  type PaySettings,
  selectAllUnpaid,
  selectionTotal,
  setLineQty,
  SPECIAL_KINDS,
  splitDirect,
  tipAllowed,
  tipFromPercent,
  toggleLine,
} from './paymentModel';
import { SplitPanel } from './SplitPanel';

export interface PaymentScreenProps {
  open: boolean;
  startSplit?: boolean;
  ticket: Ticket | null;
  methods: MethodState[];
  settings: PaySettings;
  fKeys: ReadonlyMap<string, Method>;
  /** Komut gönderiliyor: düğmeler kilitli. */
  busy: boolean;
  online: boolean;
  /** Alt pencere açık (nakit adımı, onay…): ekran klavyeyi dinlemez. */
  suspended: boolean;
  /** Ödeme alınamıyorsa nedeni (taslak kalem, salt okunur…). */
  blocked: string | null;
  onChoose(m: Method, intent: PayIntent, tip: number): void;
  onSplit(parts: number | null): Promise<void>;
  onSplitGroups(groups: { label: string; lines: { lineId: string; quantity: number }[] }[] | null): Promise<void>;
  onCloseTicket(): Promise<void>;
  onVoid(p: TicketPayment): void;
  onEdit(p: TicketPayment): void;
  onWait(p: TicketPayment): void;
  onPending?(): void;
  onClose(): void;
}

// Özel ödeme pencerelerinde bahşiş alanı yoktur, yöntem ayarı tek başına yeterli olmaz.
const acceptsTip = (method: Method, settings: PaySettings) =>
  !SPECIAL_KINDS.has(method.kind) && tipAllowed(method, settings);

export function PaymentScreen(p: PaymentScreenProps) {
  const ds = useDs();
  const titleId = useId();
  const t = p.ticket;
  const a = amountsOf(t);
  const lines = useMemo(() => t?.lines ?? [], [t]);
  const split = equalSplitOf(t, a.remaining);

  const [text, setText] = useState('');
  const [fresh, setFresh] = useState(false);
  const [selection, updateSelection] = useState<Map<string, number>>(() => new Map());
  const [selectedPerson, setSelectedPerson] = useState<string>();
  function setSelection(next: Parameters<typeof updateSelection>[0], label?: string) {
    setSelectedPerson(label);
    updateSelection(next);
  }
  const [tipPct, setTipPct] = useState<number | null>(null);
  const [tipText, setTipText] = useState('');
  const tipTitleId = useId();
  const [tipCheck, setTipCheck] = useState<{
    method: Method; ticketId: string; version: number; amount: number; tip: number;
  } | null>(null);
  const tipConfirmed = useRef(false);
  const [nOpen, setNOpen] = useState(false);
  useEffect(() => { setNOpen(p.open && !!p.startSplit); }, [p.open, p.startSplit]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const narrow = useMediaQuery('(max-width:719px)');
  const [details, setDetails] = useState(false);
  const showDetails = narrow && details;
  useEffect(() => { setDetails(false); }, [p.open, narrow, t?.id]);
  const [moreEl, setMoreEl] = useState<HTMLElement | null>(null);
  const [splitBusy, setSplitBusy] = useState(false);

  // Kalan ya da bölme payı değişince alan yeniden dolar (ayar: kalan ya da boş).
  const shareKey = `${t?.id}|${a.remaining}|${split?.share ?? ''}|${split?.parts ?? ''}`;
  // Bahşiş yalnız o tahsilata aittir, bir sonraki kişiye devretme.
  useEffect(() => {
    setTipPct(null);
    setTipText('');
  }, [t?.id, a.paid, a.pending]);
  const lastKey = useRef('');
  // Bölme elle tutarla bitince alan kasiyerin yazdığında kalır.
  const keepText = useRef(false);
  useEffect(() => {
    if (!p.open || lastKey.current === shareKey) return;
    lastKey.current = shareKey;
    if (keepText.current) {
      keepText.current = false;
      return;
    }
    const v = split ? split.share : p.settings.defaultPaymentAmount === 'REMAINING' ? a.remaining : null;
    setText(v ? amountText(v) : '');
    setFresh(!!v);
    // Ödeme alınınca (kalan değişti) seçim sıfırlanır.
    setSelection((s) => (s.size ? new Map() : s));
    setError(null);
  }, [p.open, shareKey, split, p.settings.defaultPaymentAmount, a.remaining]);
  useEffect(() => {
    if (!p.open) {
      lastKey.current = '';
      keepText.current = false;
      setSelection(new Map());
      setNotice(null);
      setMoreEl(null);
      setTipPct(null);
      setTipText('');
    }
  }, [p.open]);

  const typed = text.trim() ? parseAmount(text) : null;
  const invalid = !selection.size && text.trim() !== '' && typed === null;
  const base = payIntent({ remaining: a.remaining, amount: typed, selection, lines, splitShare: split && !selection.size ? split.share : null });
  // Kişiye göre bölmede seçim bir kişinin kalemleriyse o kişinin payı (SPLIT + kalemler) olarak gider.
  const group = t?.split?.mode === 'ITEMS' && selection.size ? t.split.groups.find((g) => !g.paid && (!selectedPerson || selectedPerson === g.label) && g.lines.length === selection.size && g.lines.every((l) => selection.get(l.lineId) === l.quantity)) : undefined;
  const intent: PayIntent = group ? { ...base, mode: 'SPLIT', splitLabel: group.label } : base;
  const over = exceedsRemaining(intent.amount, a.remaining);
  const tipBase = intent.amount;
  const customTip = tipText.trim() ? parseAmount(tipText) : null;
  const tip = tipPct !== null ? tipFromPercent(tipBase, tipPct) : (customTip ?? 0);
  const anyTip = p.settings.tipsEnabled && p.methods.some((s) => acceptsTip(s.method, p.settings));
  const payable = (!selectedPerson || !!group) && !!t && t.status === 'OPEN' && !p.blocked && !invalid && !over && intent.amount > 0 && !p.busy && !splitBusy && !(anyTip && tipText.trim() && customTip === null);
  const closable = !!t && t.status === 'OPEN' && a.remaining === 0 && a.pending === 0 && (t.canClose ?? true);

  const endSplit = useCallback(
    (why: string) => {
      if (!split) return;
      setNotice(`Bölme bitti: ${why}.`);
      keepText.current = true;
      setSplitBusy(true);
      void p.onSplit(null).catch(err => {
        keepText.current = false;
        setText(amountText(split.share));
        setFresh(true);
        setSelection(new Map());
        setNotice(null);
        setError(err instanceof Error ? err.message : 'Bölme sonlandırılamadı.');
      }).finally(() => setSplitBusy(false));
    },
    [split, p],
  );

  const press = useCallback(
    (k: KeypadKey) => {
      if (selection.size || p.busy) return;
      const next = keypadInput(text, k, fresh);
      setText(next);
      setFresh(false);
      setError(null);
      if (split) {
        const v = next.trim() ? parseAmount(next) : null;
        if (!splitBusy && v !== split.share) endSplit('elle tutar girildi');
      }
    },
    [selection.size, text, fresh, split, endSplit, p.busy, splitBusy],
  );

  const doSplit = useCallback(
    async (parts: number | null) => {
      setSplitBusy(true);
      setError(null);
      setNotice(null);
      setSelection(new Map());
      try {
        await p.onSplit(parts);
        lastKey.current = '';
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Bölme yapılamadı.');
      } finally {
        setSplitBusy(false);
      }
    },
    [p],
  );

  const checkedMethod = tipCheck && p.methods.find(s => s.method.id === tipCheck.method.id);
  const validCheck = tipCheck && p.open && payable && !p.suspended && t?.id === tipCheck.ticketId
    && t.version === tipCheck.version && intent.amount === tipCheck.amount && tip === tipCheck.tip
    && checkedMethod && !checkedMethod.disabled && checkedMethod.method.kind === tipCheck.method.kind
    && checkedMethod.method.name === tipCheck.method.name && !acceptsTip(checkedMethod.method, p.settings);
  useEffect(() => {
    if (tipCheck && !validCheck) setTipCheck(null);
  }, [tipCheck, validCheck]);

  const choose = useCallback(
    (s: MethodState) => {
      if (!payable || s.disabled || !t || tipCheck || p.suspended) return;
      if (tip > 0 && !acceptsTip(s.method, p.settings)) {
        tipConfirmed.current = false;
        setTipCheck({ method: s.method, ticketId: t.id, version: t.version, amount: intent.amount, tip });
        return;
      }
      p.onChoose(s.method, intent, tip);
    },
    [payable, p, intent, tip, tipCheck, t],
  );

  const primaryMethod = p.methods[0];
  const { direct, more } = splitDirect(p.methods);

  // Klavye: rakamlar, Backspace, Delete, Enter (ilk yöntem), Esc, F-kısayolları.
  const keyRef = useRef({ press, choose, primaryMethod, fKeys: p.fKeys, methods: p.methods, onClose: p.onClose, suspended: p.suspended || showDetails || !!moreEl || !!tipCheck, nOpen });
  keyRef.current = { press, choose, primaryMethod, fKeys: p.fKeys, methods: p.methods, onClose: p.onClose, suspended: p.suspended || showDetails || !!moreEl || !!tipCheck, nOpen };
  useEffect(() => {
    if (!p.open) return;
    const onKey = (e: KeyboardEvent) => {
      const s = keyRef.current;
      if (e.defaultPrevented || s.suspended || s.nOpen || e.ctrlKey || e.metaKey || e.altKey) return;
      // Menü seçimi aynı tuş olayında menüyü kapatabilir.
      if (e.target instanceof Element && e.target.closest('[role="menu"]')) return;
      if (/^F([1-9]|1[0-2])$/.test(e.key)) {
        const m = s.fKeys.get(e.key);
        const st = m && s.methods.find((x) => x.method.id === m.id);
        if (st) {
          e.preventDefault();
          s.choose(st);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        s.onClose();
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (e.key === 'Enter') {
        if (e.target instanceof Element && e.target.closest('button, [role="button"]')) return;
        e.preventDefault();
        if (s.primaryMethod && !s.primaryMethod.disabled) s.choose(s.primaryMethod);
        return;
      }
      const k = keyFromEvent(e.key);
      if (k) {
        e.preventDefault();
        s.press(k);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.open]);

  const clearSelection = () => {
    setSelection(new Map());
    setTipText('');
    setTipPct(null);
  };

  const toggle = (l: TicketLine) => {
    if (split) {
      setText('');
      setFresh(false);
      endSplit('kalem seçildi');
    }
    setSelection((s) => toggleLine(s, l));
  };

  const methodButton = (s: MethodState, i: number) => {
    const key = keyOf(p.fKeys, s.method);
    const primary = i === 0;
    const tint = s.method.kind === 'CASH' ? registerActions.cash : s.method.kind === 'CARD' ? registerActions.card : undefined;
    const fill = tint ?? (primary ? ds.button : undefined);
    return (
      <Button
        key={s.method.id}
        variant={primary ? 'contained' : 'outlined'}
        color={primary ? 'primary' : 'inherit'}
        disabled={!payable || !!s.disabled}
        onClick={() => choose(s)}
        aria-label={`${s.method.name} ile öde`}
        aria-keyshortcuts={[primary ? 'Enter' : null, key].filter(Boolean).join(' ') || undefined}
        title={s.disabled ?? undefined}
        sx={{
          minHeight: 52, px: 1, overflowWrap: 'anywhere', borderRadius: '4px', fontSize: 15, fontWeight: 700, justifyContent: 'space-between', borderColor: ds.line2,
          ...(fill && { '&:enabled': { bgcolor: fill, color: tint ? registerActions.ink : ds.buttonText, borderColor: fill, '&:hover': { filter: 'brightness(0.94)' } } }),
        }}
        endIcon={key || primary ? <Kbd sx={fill ? { bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 } : undefined}>{key ?? 'Enter'}</Kbd> : undefined}
      >
        {s.method.name}
      </Button>
    );
  };

  const sel = selection.size ? selectionTotal(lines, selection) : 0;
  const shown = selection.size ? sel : typed ?? (split ? split.share : null);
  return (
    <Dialog open={p.open} fullScreen onClose={p.onClose} aria-labelledby={titleId} slotProps={{ paper: { sx: { bgcolor: ds.bg } } }}>
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" spacing={0.75} sx={{ px: 2, minHeight: 60, '@media (max-height: 480px)': { minHeight: 46 }, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id={titleId} component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: { xs: 16, sm: 20 }, flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          Ödeme{t ? ` · ${t.tableName ? `${t.tableName} · ` : ''}#${t.number}` : ''}
        </Typography>
        {a.pending > 0 && p.onPending && (
          <Chip color="warning" variant="outlined" label={`Bekleyen ${fmtMoney(a.pending)}`} onClick={p.onPending} sx={{ minHeight: 44, borderRadius: '4px', fontWeight: 700 }} />
        )}
        {!p.online && <Typography role="status" variant="body2" sx={{ color: ds.warn, flexBasis: { xs: '100%', sm: 'auto' }, order: { xs: 1, sm: 0 } }}>Bağlantı yok: işlem yeniden denenecek</Typography>}
        <Button onClick={p.onClose} startIcon={<CloseIcon />} aria-keyshortcuts="Escape" sx={{ minHeight: 44 }}>
          Kapat <Kbd sx={{ ml: 1 }}>Esc</Kbd>
        </Button>
      </Stack>

      {selectedPerson && !group && <Alert severity="warning" onClose={() => setSelection(new Map())}>Pay değişti. Kişiyi yeniden seçin.</Alert>}
      {t && error && <Alert severity="error" onClose={() => setError(null)} sx={{ flexShrink: 0 }}>{error}</Alert>}
      {narrow && t && (
        <Button variant="outlined" aria-label={showDetails ? 'Ödemeye dön' : 'Adisyon ayrıntıları'}
          onClick={() => setDetails(!showDetails)} sx={{ minHeight: 44, flexShrink: 0 }}>
          {showDetails ? 'Ödemeye dön' : 'Adisyon ayrıntıları'} · {selection.size ? fmtMoney(sel) : fmtMoney(a.remaining)}
        </Button>
      )}
      {!t ? (
        <Box sx={{ flex: 1, display: 'grid', placeItems: 'center' }}>
          <Stack alignItems="center" spacing={1}>
            <CircularProgress aria-label="Adisyon yükleniyor" />
            <Typography color="text.secondary">Adisyon yükleniyor…</Typography>
          </Stack>
        </Box>
      ) : (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: narrow ? 'minmax(0,1fr)' : { xs: 'minmax(0,1fr) minmax(0,1fr)', lg: 'minmax(0,1.1fr) minmax(0,1fr)' },
            gridTemplateRows: 'minmax(0,1fr)',
            overflow: 'hidden',
          }}
        >
          {/* Sol: kalemler ve geçmiş */}
          <Box sx={{ minHeight: 0, display: narrow && !showDetails ? 'none' : 'grid', gridTemplateRows: 'minmax(142px,3fr) minmax(76px,2fr)', overflow: 'auto', borderRight: `1px solid ${ds.line}` }}>
            <Box component="section" aria-label="Kalemler" sx={{ minHeight: 0, display: 'flex', flexDirection: 'column', bgcolor: ds.surface }}>
              <SplitPanel
                lines={lines}
                selection={selection}
                onToggle={toggle}
                onQty={(l, q) => setSelection((s) => setLineQty(s, l, q))}
                onSelectAll={() => {
                  if (split) {
                    setText('');
                    setFresh(false);
                    endSplit('kalem seçildi');
                  }
                  setSelection(selectAllUnpaid(lines));
                }}
                onClear={clearSelection}
                split={t.split}
                onSaveGroups={(g) => {
                  setSelection(new Map());
                  setError(null);
                  setSplitBusy(true);
                  void p.onSplitGroups(g).catch((err) => setError(err instanceof Error ? err.message : 'Bölme kaydedilemedi.')).finally(() => setSplitBusy(false));
                }}
                onPayGroup={(ls, label) => { setSelection(new Map(ls.map((x) => [x.lineId, x.quantity])), label); setDetails(false); }}
                disabled={t.status !== 'OPEN' || p.busy || splitBusy}
              />
              <TicketAdjustments t={t} />
            </Box>
            <Box component="section" aria-labelledby={`${titleId}-h`} sx={{ minHeight: 0, overflow: 'auto', borderTop: `1px solid ${ds.line2}` }}>
              <Typography id={`${titleId}-h`} component="h2" sx={{ px: 1.5, pt: 1, fontWeight: 700 }}>
                Ödeme geçmişi
              </Typography>
              <PaymentHistory payments={t.payments} editable={t.status === 'OPEN'} onVoid={p.onVoid} onEdit={p.onEdit} onWait={p.onWait} />
            </Box>
          </Box>

          {/* Sağ: özet, tutar, tuş takımı, yöntemler */}
          <Box sx={{ display: showDetails ? 'none' : 'block', minHeight: 0, overflow: 'auto', px: { xs: 1, md: 2 }, scrollPaddingBlock: '116px 140px' }}>
            <Stack spacing={1.5} sx={{ maxWidth: 560, mx: 'auto', '@media (max-height: 480px)': { '& > :not(style) ~ :not(style)': { mt: 0.5 } } }}>
              {t.status === 'OPEN' && a.paid > 0 && a.pending === 0 && a.remaining === 0 && <PaidOpenWarning />}
              <Box component="dl" aria-label="Ödeme özeti" sx={{
                m: 0, position: 'sticky', top: 0, zIndex: 2, bgcolor: ds.surface, display: 'grid',
                gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(4, minmax(0,1fr))' },
                borderBlock: `1px solid ${ds.line}`,
                '& > div': { py: 0.75, px: 1, minWidth: 0 },
                '& > div + div': { borderInlineStart: `1px solid ${ds.line}` },
                '& > div:nth-of-type(3)': { borderInlineStartWidth: { xs: 0, sm: 1 } },
                '& > div:nth-of-type(n+3)': { borderTop: { xs: `1px solid ${ds.line}`, sm: 0 } },
                '& dt': { fontSize: 12, color: ds.ink2 },
                '& dd': { m: 0, fontWeight: 700, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' },
              }}>
                <div>
                  <dt>Seçilen</dt>
                  <dd aria-label="Seçilen">{fmtMoney(sel)}</dd>
                </div>
                <div>
                  <dt>Ödenen</dt>
                  <dd aria-label="Ödenen">{fmtMoney(a.paid)}</dd>
                </div>
                <div>
                  <dt>Kalan</dt>
                  <dd aria-label="Kalan" aria-live="polite" style={{ color: a.remaining ? ds.ink : ds.good }}>
                    {fmtMoney(a.remaining)}
                  </dd>
                </div>
                <div>
                  <dt>Toplam</dt>
                  <dd aria-label="Toplam tutar">{fmtMoney(a.total)}</dd>
                </div>
              </Box>
              {((a.pending > 0 && !p.onPending) || a.tip > 0) && (
                <Typography variant="body2" color="text.secondary">
                  {a.pending > 0 && !p.onPending ? `Terminalde bekleyen ${fmtMoney(a.pending)}` : ''}
                  {a.pending > 0 && !p.onPending && a.tip > 0 ? ' · ' : ''}
                  {a.tip > 0 ? `Bahşiş ${fmtMoney(a.tip)}` : ''}
                </Typography>
              )}

              {split && !selection.size && (
                <Alert severity="info" icon={false} role="status" sx={{ fontWeight: 600, fontSize: 16 }}>
                  Kişi {split.person}/{split.parts} · pay {fmtMoney(split.share)}
                  <Button size="small" onClick={() => void doSplit(null)} sx={{ ml: 1 }} disabled={splitBusy}>
                    Bölmeyi bitir
                  </Button>
                </Alert>
              )}
              {notice && (
                <Alert severity="warning" role="status" onClose={() => setNotice(null)}>
                  {notice}
                </Alert>
              )}
              {p.blocked && <Alert severity="warning">{p.blocked}</Alert>}

              {a.remaining === 0 ? (
                <Box sx={{ p: 2, textAlign: 'center', bgcolor: a.pending ? ds.warnSoft : ds.goodSoft, borderInlineStart: `3px solid ${a.pending ? ds.warn : ds.good}` }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 18 }}>{a.pending > 0 ? 'Terminalde bekleyen ödeme var.' : 'Ödenecek tutar kalmadı.'}</Typography>
                  {closable && (
                    <Button variant="contained" size="large" onClick={() => void p.onCloseTicket().catch((err) => setError(err instanceof Error ? err.message : 'Kapatılamadı.'))} disabled={p.busy} sx={{ mt: 1.5, minHeight: 56, minWidth: 240, fontWeight: 700 }}>
                      Adisyonu kapat
                    </Button>
                  )}
                </Box>
              ) : (
                <>
                  <Box sx={{ p: 1.5, '@media (max-height: 480px)': { py: 0.5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }, bgcolor: ds.surface, borderBottom: `2px solid ${over || invalid ? ds.crit : ds.accent}` }}>
                    <Typography variant="body2" sx={{ color: ds.ink2, fontWeight: 600 }}>
                      {group ? group.label : selection.size ? 'Seçilen kalemler' : split ? `Kişi ${split.person} payı` : 'Ödenecek tutar'}
                    </Typography>
                    <Typography
                      aria-label="Ödenecek tutar"
                      aria-live="polite"
                      sx={{ ...displayNumberSx, fontSize: { xs: 36, md: 44 }, '@media (max-height: 820px)': { fontSize: 36 }, '@media (max-height: 480px)': { fontSize: 29 }, overflowWrap: 'anywhere', lineHeight: 1.1, color: ds.ink, bgcolor: fresh ? ds.accentSoft : 'transparent', display: 'inline-block', px: 0.5 }}
                    >
                      {shown === null ? (text.trim() ? `₺${text}` : fmtMoney(a.remaining)) : selection.size ? fmtMoney(shown) : text.trim() ? `₺${text}` : fmtMoney(shown)}
                    </Typography>
                    {!over && !invalid && intent.amount > 0 && intent.amount < a.remaining && (
                      <Typography variant="body2" sx={{ color: ds.ink2, mt: 0.5 }} aria-live="polite">
                        Bu ödemeden sonra kalan {fmtMoney(a.remaining - intent.amount)}
                      </Typography>
                    )}
                    {(over || invalid) && (
                      <Typography role="alert" sx={{ color: ds.crit, fontWeight: 600 }}>
                        {invalid ? 'Tutar geçersiz.' : `Tutar kalandan fazla olamaz (kalan ${fmtMoney(a.remaining)}).`}
                      </Typography>
                    )}
                  </Box>
                  {selection.size ? (
                    <Stack spacing={1} sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ overflowWrap: 'anywhere', color: ds.ink2, maxHeight: 100, overflowY: 'auto' }}>
                        {lines.filter(l => selection.has(l.id)).map(l => `${qtyText(selection.get(l.id)!)} × ${l.name}`).join(' · ')}
                      </Typography>
                      <Button variant="outlined" disabled={p.busy || splitBusy || t.status !== 'OPEN'} sx={{ minHeight: 48 }}
                        onClick={clearSelection}>
                        Kalem seçimini kaldır
                      </Button>
                    </Stack>
                  ) : (
                    <Keypad onKey={press} onSplit={(n) => (n === 'n' ? setNOpen(true) : void doSplit(n))} disabled={p.busy || t.status !== 'OPEN'} splitDisabled={splitBusy ? 'Bölünüyor…' : null} />
                  )}

                  {anyTip && (
                    <Box role="group" aria-label="Bahşiş">
                      <Typography variant="body2" sx={{ fontWeight: 600, color: ds.ink2, mb: 0.5 }}>
                        Bahşiş {tip > 0 ? `· ${fmtMoney(tip)}` : ''}
                      </Typography>
                      <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
                        <Chip label="Yok" onClick={() => { setTipPct(null); setTipText(''); }} color={tip === 0 ? 'primary' : 'default'} variant={tip === 0 ? 'filled' : 'outlined'} sx={{ minHeight: 44, minWidth: 64, borderRadius: '4px' }} />
                        {p.settings.tipPresets.map((pct) => (
                          <Chip
                            key={pct}
                            label={`%${pct} · ${fmtMoney(tipFromPercent(tipBase, pct))}`}
                            onClick={() => { setTipPct(pct); setTipText(''); }}
                            color={tipPct === pct ? 'primary' : 'default'}
                            variant={tipPct === pct ? 'filled' : 'outlined'}
                            sx={{ minHeight: 44, borderRadius: '4px' }}
                            aria-label={`Yüzde ${pct} bahşiş`}
                          />
                        ))}
                        <RegisterTextField
                          size="small"
                          label="Serbest bahşiş"
                          value={tipText}
                          onValue={v => { setTipText(v); setTipPct(null); }}
                          sx={{ width: 150 }}
                          mode="decimal"
                          error={!!tipText.trim() && customTip === null}
                        />
                      </Stack>
                      {tip > 0 && (
                        <Typography variant="body2" sx={{ color: ds.ink2, mt: 0.5 }}>
                          Kartta çekilecek: {fmtMoney(intent.amount + tip)} ({fmtMoney(intent.amount)} + bahşiş {fmtMoney(tip)})
                        </Typography>
                      )}
                    </Box>
                  )}


                  {p.methods.length ? (
                    <Box role="group" aria-label="Ödeme yöntemleri" sx={{ position: 'sticky', bottom: 0, bgcolor: ds.bg, zIndex: 1, py: 1, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 1 }}>
                      {direct.map((s, i) => methodButton(s, i))}
                      {more.length > 0 && (
                        <>
                          <Button variant="outlined" color="inherit" startIcon={<MoreHorizIcon />} onClick={(e) => setMoreEl(e.currentTarget)} aria-haspopup="menu" disabled={!payable} sx={{ minHeight: 52, px: 1, borderRadius: '4px', fontWeight: 700, borderColor: ds.line2 }}>
                            Diğer ödemeler
                          </Button>
                          <Menu anchorEl={moreEl} open={!!moreEl} onClose={() => setMoreEl(null)}>
                            {more.map((s) => (
                              <MenuItem
                                key={s.method.id}
                                disabled={!!s.disabled}
                                onClick={() => {
                                  setMoreEl(null);
                                  choose(s);
                                }}
                                sx={{ minHeight: 48, minWidth: 220 }}
                              >
                                <Box sx={{ flex: 1 }}>
                                  {s.method.name}
                                  {s.disabled && (
                                    <Typography variant="caption" component="div" color="text.secondary">
                                      {s.disabled}
                                    </Typography>
                                  )}
                                </Box>
                                {keyOf(p.fKeys, s.method) && <Kbd sx={{ ml: 1 }}>{keyOf(p.fKeys, s.method)}</Kbd>}
                              </MenuItem>
                            ))}
                          </Menu>
                        </>
                      )}
                    </Box>
                  ) : (
                    <Alert severity="warning">Ödeme yöntemi tanımlı değil. Panel › Satış ekranı › Ödeme yöntemleri'nden ekleyin.</Alert>
                  )}
                  {direct.some((s) => s.disabled) && (
                    <Typography variant="body2" color="text.secondary">
                      {direct.find((s) => s.disabled)?.disabled}
                    </Typography>
                  )}
                </>
              )}
            </Stack>
          </Box>
        </Box>
      )}
      {validCheck && checkedMethod && tipCheck && (
        <Dialog open maxWidth="xs" fullWidth aria-labelledby={tipTitleId} aria-describedby={tipTitleId + '-body'}
          onClose={() => setTipCheck(null)}>
          <DialogTitle id={tipTitleId}>Bahşiş olmadan devam edilsin mi?</DialogTitle>
          <DialogContent>
            <Typography id={tipTitleId + '-body'} sx={{ overflowWrap: 'anywhere' }}>
              {checkedMethod.method.name} ile bahşiş alınamıyor. Seçtiğiniz {fmtMoney(tipCheck.tip)} bahşiş bu ödemeye eklenmeyecek.
            </Typography>
            <Stack spacing={1} sx={{ mt: 2 }}>
              <Button variant="contained" sx={{ minHeight: 52 }} onClick={() => setTipCheck(null)}>
                Başka yöntem seç
              </Button>
              <Button variant="outlined" sx={{ minHeight: 52 }} onClick={() => {
                if (tipConfirmed.current) return;
                tipConfirmed.current = true;
                setTipCheck(null);
                p.onChoose(checkedMethod.method, intent, 0);
              }}>
                Bahşişsiz devam et · {fmtMoney(tipCheck.amount)}
              </Button>
            </Stack>
          </DialogContent>
        </Dialog>
      )}
      {p.open && nOpen && t?.status === 'OPEN' && (
        <SplitCountDialog
          onClose={() => setNOpen(false)}
          onSubmit={(n) => {
            setNOpen(false);
            void doSplit(n);
          }}
        />
      )}
    </Dialog>
  );
}

/** 1/n: kişi sayısı (2–999); geçersizde satır içi hata. */
export function SplitCountDialog({ onClose, onSubmit }: { onClose(): void; onSubmit(n: number): void }) {
  const titleId = useId();
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const submit = () => {
    const r = parseSplitCount(text);
    if ('error' in r) return setErr(r.error);
    onSubmit(r.parts);
  };
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} maxWidth="xs" fullWidth>
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        Kaç kişiye bölünsün?
      </DialogTitle>
      <DialogContent>
        <Box component="form" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
          <RegisterTextField
            label="Kişi sayısı"
            value={text}
            onValue={v => {
              setText(v.replace(/\D/g, '').slice(0, 4));
              setErr(null);
            }}
            autoFocus
            fullWidth
            error={!!err}
            helperText={err ?? '2 ile 999 arası.'}
            mode="numeric"
            sx={{ mt: 1 }}
          />
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button onClick={onClose} sx={{ flex: 1, minHeight: 52 }}>
              Vazgeç
            </Button>
            <Button type="submit" variant="contained" sx={{ flex: 2, minHeight: 52, fontWeight: 700 }}>
              Böl
            </Button>
          </Stack>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

/** Kalemlerin altında toplamı değiştirenler (indirim, promosyon, ikram, servis ücreti): toplam kalemlerle neden tutmuyor görünsün. */
function TicketAdjustments({ t }: { t: Ticket }) {
  const ds = useDs();
  const rows = [
    { label: 'İndirim', amount: -(t.discountTotal ?? 0) },
    { label: 'Promosyon', amount: -(t.promoTotal ?? 0) },
    { label: 'İkram', amount: -(t.treatTotal ?? 0) },
    { label: 'Servis ücreti', amount: t.serviceChargeTotal ?? 0 },
  ].filter((r) => r.amount !== 0);
  if (!rows.length) return null;
  return (
    <Box component="dl" aria-label="Toplamı değiştirenler" sx={{ m: 0, px: 1.5, py: 1, borderTop: `1px dashed ${ds.line2}`, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.5 }}>
      {rows.map((r) => (
        <Fragment key={r.label}>
          <Typography component="dt" variant="body2" color="text.secondary">
            {r.label}
          </Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
            {r.amount < 0 ? '−' : '+'}
            {fmtMoney(Math.abs(r.amount))}
          </Typography>
        </Fragment>
      ))}
    </Box>
  );
}
