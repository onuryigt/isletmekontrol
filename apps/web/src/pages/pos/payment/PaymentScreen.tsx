/**
 * POS-5 ödeme ekranı (tam ekran). Solda kalemler (kalem bazlı seçim, kişiye
 * göre bölme), ödeme geçmişi ve adisyon özeti. Sağda tutar, tuş takımı (0–9, 00, virgül, sil, temizle, 1/2 1/3 1/4 1/n),
 * bahşiş ve yöntemler (≤ 4 doğrudan, fazlası "Diğer ödemeler").
 *
 * Dokunuş ölçütleri: 1/2 bölme = Ödeme al → 1/2 → Nakit → Enter (4);
 * kalem bazlı = Ödeme al → kalem → yöntem (+ Enter nakitte).
 * Süren bölmede kasiyer başka tutar yazarsa ya da kalem seçerse bölme biter
 * ve bu görünür biçimde söylenir (Kardo sessizce bitirir).
 */
import { payButtonSx } from '../../../lib/payButtonLook';
import { personLabel, useLanguage } from '../terminalLanguage';
import { RegisterTextField } from '../RegisterTextField';
import { useOskOpen } from '../OnScreenKeyboard';
import { PaidOpenWarning } from '../PaidOpenWarning';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import CloseIcon from '@mui/icons-material/Close';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogContent, DialogTitle, Menu, MenuItem, Stack, Typography, useMediaQuery } from '@mui/material';
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY, registerActions, registerTokens } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import type { Ticket, TicketLine, TicketPayment } from '../../../lib/pos';
import { posPhrase } from '../../../lib/posPhrases';
import { isEditableTarget } from '../useBarcode';
import { displayNumberSx, Kbd } from '../ui';
import { qtyText } from '../ticketModel';
import type { CashRoom } from './cashRoom';
import { Keypad } from './Keypad';
import { PaymentHistory } from './PaymentHistory';
import {
  amountsOf,
  repeatedPayment,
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
  splitPlan,
  type PaySettings,
  selectAllUnpaid,
  selectionTotal,
  setLineQty,
  SPECIAL_KINDS,
  buttonMethod,
  splitDirect,
  exceededTipLimit,
  tipAllowed,
  tipFromPercent,
  toggleLine,
} from './paymentModel';
import { SplitPanel } from './SplitPanel';
import { TillLinkRow } from '../TillLinkRow';

const displayColors = registerTokens('dark');

export interface PaymentScreenProps {
  currency?: string;
  buttons?: import('../../../lib/posFloor').PayButton[];
  onButton?(button: import('../../../lib/posFloor').PayButton, method: Method): void;
  lineImage?(id: string): string | null | undefined;
  open: boolean;
  startSplit?: boolean;
  confirmedItem?: { ticketId: string; version: number; paymentId: string; remaining: number };
  ticket: Ticket | null;
  cashRoom?: CashRoom;
  methods: MethodState[];
  methodNotice?: string;
  settings: PaySettings;
  fKeys: ReadonlyMap<string, Method>;
  /** Komut gönderiliyor: düğmeler kilitli. */
  busy: boolean;
  online: boolean;
  queued?: boolean;
  /** Alt pencere açık (nakit adımı, onay…): ekran klavyeyi dinlemez. */
  suspended: boolean;
  /** Ödeme alınamıyorsa nedeni (taslak kalem, salt okunur…). */
  blocked: string | null;
  onChoose(m: Method, intent: PayIntent, tip: number): void;
  onSplit(parts: number | null): Promise<void>;
  onSplitGroups(groups: { label: string; lines: { lineId: string; quantity: number }[] }[] | null): Promise<void>;
  onCloseTicket(): Promise<void>;
  restore?(payment: TicketPayment): (() => void) | undefined;
  onVoid(p: TicketPayment): void;
  onReturn?(p: TicketPayment): void;
  onEdit(p: TicketPayment): void;
  onWait(p: TicketPayment): void;
  onPending?(): void;
  onClose(): void;
}

// Özel ödeme pencerelerinde bahşiş alanı yoktur, yöntem ayarı tek başına yeterli olmaz.
const acceptsTip = (method: Method, settings: PaySettings) =>
  !SPECIAL_KINDS.has(method.kind) && tipAllowed(method, settings);

export function PaymentScreen(p: PaymentScreenProps) {
  const localMoney = (value: number) => fmtMoney(value, p.currency);
  const prefix = p.currency && p.currency !== 'TRY' ? p.currency + ' ' : '₺';
  const ds = useDs();
  const titleId = useId();
  const t = p.ticket;
  const a = amountsOf(t);
  const historyConflict = repeatedPayment(t);
  const lines = useMemo(() => t?.lines ?? [], [t]);
  const split = equalSplitOf(t, a.remaining);

  const [text, setText] = useState('');
  const [fresh, setFresh] = useState(false);
  const [selection, updateSelection] = useState<Map<string, number>>(() => new Map());
  const [selectedPerson, setSelectedPerson] = useState<string>();
  const [personExpired, setPersonExpired] = useState(false);
  function setSelection(next: Parameters<typeof updateSelection>[0], label?: string) {
    setPersonExpired(false);
    setSelectedPerson(label);
    updateSelection(next);
  }
  const [tipPct, setTipPct] = useState<number | null>(null);
  // Boş metin bahşişsiz ödemedir. Reddedilen yapıştırma (null) açık bir seçim gerektirir.
  const [tipText, setTipText] = useState<string | null>('');
  const tipTitleId = useId();
  const [tipCheck, setTipCheck] = useState<{
    method: Method; ticketId: string; version: number; amount: number; tip: number;
  } | null>(null);
  const tipConfirmed = useRef(false);
  const { t: tr } = useLanguage();
  // Çevrimiçi bölme seçimi kilit veya bağlantı geri geldiğinde yeniden açılmamalı.
  const splitBlock = p.blocked || (!p.online || p.queued ? tr('İnternet gerekli', 'Internet required') : null);
  const splitAccess = p.online && !p.blocked && !historyConflict && t?.status === 'OPEN';
  const canSplit = splitAccess && !p.queued;
  // Adisyondan Böl açılırken PAYING bildirimi kısa süre sırada kalır.
  // Pencereyi koru, kuyruk değişiminde eski seçimi ve onayı sıfırla.
  const showCount = canSplit || (splitAccess && !!p.startSplit);
  const [nOpen, setNOpen] = useState(false);
  useEffect(() => { setNOpen(p.open && !!p.startSplit); }, [p.open, p.startSplit]);
  useEffect(() => { if (!showCount) setNOpen(false); }, [showCount, p.open, p.startSplit]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keyboardOpen = useOskOpen();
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

  // Yarım paydan tam ürüne geçerken eski bahşiş yeni tutara taşınmasın.
  const tipSelection = JSON.stringify([...selection]);
  const typed = text.trim() ? parseAmount(text) : null;
  const invalid = !selection.size && text.trim() !== '' && typed === null;
  const base = payIntent({ remaining: a.remaining, amount: typed, selection, lines, splitShare: split && !selection.size ? split.share : null });
  // Kişiye göre bölmede seçim bir kişinin kalemleriyse o kişinin payı (SPLIT + kalemler) olarak gider.
  // Yetki veya bağlantı dönse de eski kişiyi kendiliğinden tahsilata açma.
  // Seçimi silmek tüm bakiyeyi ödenebilir hale getirirdi.
  const group = (!selectedPerson || (canSplit && !personExpired)) && t?.split?.mode === 'ITEMS' && selection.size ? t.split.groups.find((g) => !g.paid && (!selectedPerson || selectedPerson === g.label) && g.lines.length === selection.size && g.lines.every((l) => selection.get(l.lineId) === l.quantity)) : undefined;
  useEffect(() => {
    if (selectedPerson && !group) setPersonExpired(true);
  }, [selectedPerson, group]);
  // Aynı kalemin eşit paylarında tutar ve adisyon sürümü değişmeyebilir.
  // Reddedilen bir giriş, kişi değiştirerek onaylanamaz.
  useEffect(() => {
    setTipText(previous => previous === null ? null : '');
    setTipPct(null);
    setTipCheck(null);
  }, [group?.label, tipSelection]);
  const intent: PayIntent = group ? { ...base, mode: 'SPLIT', splitLabel: group.label } : base;
  const over = exceedsRemaining(intent.amount, a.remaining);
  const tipBase = intent.amount;
  const customTip = tipText?.trim() ? parseAmount(tipText) : null;
  const invalidTip = tipText === null || (!!tipText.trim() && customTip === null);
  const tip = tipPct !== null ? tipFromPercent(tipBase, tipPct) : (customTip ?? 0);
  const anyTip = p.settings.tipsEnabled && p.methods.some((s) => acceptsTip(s.method, p.settings));
  useEffect(() => {
    if (!p.settings.tipsEnabled) {
      setTipPct(null);
      setTipText('');
      setTipCheck(null);
    }
  }, [p.settings.tipsEnabled]);
  // Kesintiden dönerken sunucunun yeni bakiyesi seçimi sıfırlayabilir.
  // Kalem veya kişi payının yerine bütün hesabı ödeme kısayollarına göndermeyin.
  const [lostShare, setLostShare] = useState<string>();
  const currentShare = JSON.stringify([shareKey, t?.version, p.currency]);
  const previousShare = useRef(currentShare);
  // Sunucu yanıtı adisyonun güncellenmesinden önce veya sonra gelebilir.
  // Yalnız aynı sürümdeki doğrulanmış yerel tahsilat eski seçim uyarısını kaldırır.
  const confirmation = p.confirmedItem;
  const consumed = useRef<string | undefined>(undefined);
  const ownItem = confirmation && consumed.current !== confirmation.paymentId && p.open && p.online && !p.blocked &&
    t?.id === confirmation.ticketId && t.version === confirmation.version && a.remaining === confirmation.remaining &&
    t.payments.some(row => row.id === confirmation.paymentId && row.status === 'SUCCESS');
  const selectionBlocked = !ownItem && selection.size > 0 && (!p.online || !!p.blocked || previousShare.current !== currentShare);
  useEffect(() => { previousShare.current = currentShare; }, [currentShare]);
  useEffect(() => {
    if (confirmation && (ownItem || !p.open || !p.online || p.blocked || t?.id !== confirmation.ticketId ||
        t.version >= confirmation.version)) consumed.current = confirmation.paymentId;
    if (!p.open || ownItem) setLostShare(undefined);
    else if (selectionBlocked) {
      setLostShare(t?.id);
      setTipPct(null);
      setTipText('');
      setTipCheck(null);
    }
  }, [p.open, selectionBlocked, t?.id, t?.version, ownItem, confirmation, p.online, p.blocked]);
  const reviewShare = selectionBlocked || (!!lostShare && lostShare === t?.id);
  const payable = !reviewShare && (!selectedPerson || !!group) && !!t && t.status === 'OPEN' && !p.blocked && !invalid && !over && intent.amount > 0 && !p.busy && !splitBusy && !(anyTip && invalidTip);
  const closable = !!t && t.status === 'OPEN' && a.remaining === 0 && a.pending === 0 && (t.canClose ?? true);

  const endSplit = useCallback(
    (why: string) => {
      if (!split || !canSplit) return;
      setNotice(why);
      keepText.current = true;
      setSplitBusy(true);
      void p.onSplit(null).catch(err => {
        keepText.current = false;
        setText(amountText(split.share));
        setFresh(true);
        setSelection(new Map());
        setNotice(null);
        setError(err instanceof Error ? posPhrase(err.message, tr) : tr('Bölme sonlandırılamadı.', 'The split could not be ended.'));
      }).finally(() => setSplitBusy(false));
    },
    [split, p, canSplit, tr],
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
        if (!splitBusy && v !== split.share) endSplit(tr('Bölme bitti: elle tutar girildi.', 'Split ended: an amount was typed.'));
      }
    },
    [selection.size, text, fresh, split, endSplit, p.busy, splitBusy, tr],
  );

  const doSplit = useCallback(
    async (parts: number | null) => {
      if (!canSplit || p.busy || splitBusy) return;
      setSplitBusy(true);
      setError(null);
      setNotice(null);
      setSelection(new Map());
      try {
        await p.onSplit(parts);
        lastKey.current = '';
      } catch (err) {
        setError(err instanceof Error ? posPhrase(err.message, tr) : tr('Bölme yapılamadı.', 'Could not split the payment.'));
      } finally {
        setSplitBusy(false);
      }
    },
    [p, canSplit, splitBusy],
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

  const cashPreset = p.cashRoom?.mode === 'BLOCK' && payable && !p.suspended && !t?.split && !selection.size &&
    !selectedPerson && !tip && tipPct === null && !tipText && !tipCheck &&
    p.cashRoom.remaining > 0 && intent.amount > p.cashRoom.remaining &&
    p.methods.some(s => !s.disabled && s.method.kind === 'CASH') ? p.cashRoom.remaining : null;
  const methods = p.methods.map(s => {
    if (!s.disabled && s.method.kind === 'CASH' && p.cashRoom?.mode === 'BLOCK' && intent.amount > p.cashRoom.remaining) {
      return { ...s, disabled: tr('Kalan nakit sınırı', 'Remaining cash limit') + ' · ' + localMoney(p.cashRoom.remaining) };
    }
    if (s.disabled || !acceptsTip(s.method, p.settings)) return s;
    const limit = exceededTipLimit(s.method, intent.amount, tip);
    if (limit === null) return s;
    return { ...s, disabled: `${s.method.name} · ${tr('En fazla bahşiş', 'Maximum tip')} ${localMoney(limit)}` };
  });
  const amountPanel = useRef<HTMLDivElement>(null);
  const tipGroup = useRef<HTMLDivElement>(null);
  const paymentButtons = useRef<HTMLDivElement>(null);
  // Sabit ödeme alanı uyarıyla büyüyebilir. Yalnız bahşiş seçildiğinde
  // örtülen kısmı kaydır, tutar tuşlarına dönen kasiyerin yerini değiştirme.
  useLayoutEffect(() => {
    if (keyboardOpen || (tipPct === null && !tipText)) return;
    const panel = amountPanel.current;
    const group = tipGroup.current;
    const buttons = paymentButtons.current;
    if (!panel || !group || !buttons) return;
    const reveal = () => {
      const bottom = group.getBoundingClientRect().bottom;
      const edge = Math.min(buttons.getBoundingClientRect().top, panel.getBoundingClientRect().bottom);
      if (bottom > edge) panel.scrollTop += Math.ceil(bottom - edge);
    };
    reveal();
    // Ekran döndüğünde yöntemler ve bahşiş seçenekleri farklı satırlara geçebilir.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(panel);
    observer.observe(group);
    observer.observe(buttons);
    return () => observer.disconnect();
  }, [tipPct, tipText, keyboardOpen, showDetails, p.open]);

  const primaryMethod = methods[0];
  const { direct, more } = splitDirect(methods);

  // Klavye: rakamlar, Backspace, Delete, Enter (ilk yöntem), Esc, F-kısayolları.
  const keyRef = useRef({ press, choose, primaryMethod, fKeys: p.fKeys, methods, onClose: p.onClose, suspended: p.suspended || showDetails || !!moreEl || !!tipCheck, nOpen });
  keyRef.current = { press, choose, primaryMethod, fKeys: p.fKeys, methods, onClose: p.onClose, suspended: p.suspended || showDetails || !!moreEl || !!tipCheck, nOpen };
  useEffect(() => {
    if (!p.open || historyConflict) return;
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
        if (e.target instanceof Element && e.target.closest('button, a[href], [role="button"]')) return;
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
  }, [p.open, historyConflict]);

  const clearSelection = () => {
    setLostShare(undefined);
    setSelection(new Map());
    setTipText(previous => previous === null ? null : '');
    setTipPct(null);
  };

  const acceptNewSelection = () => {
    if (p.online && !p.blocked) setLostShare(undefined);
  };

  const toggle = (l: TicketLine) => {
    if (!selection.size) acceptNewSelection();
    if (split) {
      setText('');
      setFresh(false);
      endSplit(tr('Bölme bitti: kalem seçildi.', 'Split ended: an item was selected.'));
    }
    setSelection((s) => toggleLine(s, l));
  };

  const methodButton = (s: MethodState, i: number) => {
    const key = keyOf(p.fKeys, s.method);
    const primary = i === 0;
    const icon = s.method.kind === 'CASH' ? <PaymentsOutlinedIcon /> : s.method.kind === 'CARD' ? <CreditCardOutlinedIcon /> : undefined;
    return (
      <Button
        key={s.method.id}
        variant={primary ? 'contained' : 'outlined'}
        color={primary ? 'primary' : 'inherit'}
        disabled={!payable || !!s.disabled}
        onClick={() => choose(s)}
        aria-label={tr('{method} ile öde', 'Pay with {method}', { method: s.method.name })}
        aria-keyshortcuts={[primary ? 'Enter' : null, key].filter(Boolean).join(' ') || undefined}
        title={s.disabled ?? undefined}
        startIcon={icon}
        sx={{
          minHeight: 'clamp(52px, 7vh, 68px)', px: 1, overflowWrap: 'anywhere', borderRadius: '11px',
          fontSize: { xs: 15, lg: 18 }, fontWeight: 700, borderColor: ds.line2, lineHeight: 1.2,
          '& .MuiButton-endIcon': { display: { xs: 'none', lg: 'flex' } },
          '& .MuiButton-startIcon > svg': { fontSize: 24 },
        }}
        endIcon={key || primary ? <Kbd sx={{ bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 }}>{key ?? 'Enter'}</Kbd> : undefined}
      >
        {s.method.name}
      </Button>
    );
  };

  const sel = selection.size ? selectionTotal(lines, selection) : 0;
  const shown = selection.size ? sel : typed ?? (split ? split.share : null);
  const panel = {
    minWidth: 0, minHeight: 0, overflow: 'auto', bgcolor: ds.surface,
    border: `1px solid ${ds.line}`, borderRadius: { xs: '16px', lg: '20px' },
    p: { xs: 1.5, md: 2.25, lg: 'clamp(18px, 2vw, 32px)' },
    '@media (max-height: 820px)': { p: 1.5 },
  };
  const heading = { fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: { xs: 22, lg: 28 }, letterSpacing: '-0.03em', lineHeight: 1.2 };
  const shortScreen = useMediaQuery('(max-height:540px)');
  const shortcuts = p.methods.length && p.buttons?.length && p.onButton ? (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ gridColumn: '1 / -1', minWidth: 0, overflowX: 'auto', py: 0.5, flexShrink: 0 }}>
      {p.buttons.map(button => {
        const pay = button.steps.find(s => s.type === 'PAY');
        const state = methods.find(s => s.method.id === pay?.paymentMethodId);
        if (!state || !buttonMethod(state.method, button.steps.some(s => s.type === 'DRAWER'))) return null;
        return <Button key={button.name} variant="outlined"
          disabled={!p.online || !payable || !!state.disabled || p.suspended || !!tipCheck ||
            !!tip || !!a.pending || !!t?.split || intent.mode !== 'FULL' || intent.amount !== a.remaining}
          onClick={() => p.onButton?.(button, state.method)}
          sx={{ ...payButtonSx(button), borderRadius: '11px', flexShrink: 0, maxWidth: '90%', overflowWrap: 'anywhere' }}>
          {button.name}
        </Button>;
      })}
    </Stack>
  ) : null;

  const summary = (
    <Box component="dl" aria-label={tr('Ödeme özeti', 'Payment summary')} sx={{
      m: 0, pt: 1, display: 'grid', gap: 0.75,
      gridTemplateColumns: narrow && !showDetails ? 'repeat(2,minmax(0,1fr))' : 'minmax(0,1fr)',
      '& > div': { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 0.5, minWidth: 0, color: ds.ink2, fontSize: narrow ? 13 : 15 },
      '& dd': { m: 0, fontWeight: 650, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' },
      '& > div:last-child': narrow && !showDetails ? { color: ds.ink, fontWeight: 700 } : {
        pt: 1, mt: 0.5, borderTop: `1px dashed ${ds.line2}`, color: ds.ink, fontSize: 19, fontWeight: 700,
        '& dd': { ...displayNumberSx, fontSize: { xs: 25, lg: 34 } },
      },
    }}>
      <div><dt>{narrow ? tr('Toplam', 'Total') : tr('Adisyon toplamı', 'Ticket total')}</dt><dd aria-label={tr('Toplam tutar', 'Total amount')}>{localMoney(a.total)}</dd></div>
      <div><dt>{tr('Ödenen', 'Paid')}</dt><dd aria-label={tr('Ödenen', 'Paid')}>{localMoney(a.paid)}</dd></div>
      <div><dt>{tr('Seçilen', 'Selected')}</dt><dd aria-label={tr('Seçilen', 'Selected')}>{localMoney(sel)}</dd></div>
      <div><dt>{tr('Kalan', 'Remaining')}</dt><dd aria-label={tr('Kalan', 'Remaining')} aria-live="polite" style={{ color: a.remaining ? ds.ink : ds.good }}>{localMoney(a.remaining)}</dd></div>
    </Box>
  );
  return (
    <Dialog open={p.open} fullScreen onClose={p.onClose} aria-labelledby={titleId} slotProps={{ paper: { sx: { bgcolor: ds.bg } } }}>
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" spacing={0.75} sx={{ px: { xs: 1.5, md: '3vw' }, flexShrink: 0, minHeight: 'clamp(56px, 8vh, 72px)', '@media (max-height: 480px)': { minHeight: 46 }, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id={titleId} component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: { xs: 16, sm: 20 }, flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {tr('Ödeme', 'Payment')}{t ? ` · ${t.tableName ? `${t.tableName} · ` : ''}#${t.number}` : ''}
        </Typography>
        {a.pending > 0 && p.onPending && (
          <Chip color="warning" variant="outlined" label={tr('Bekleyen {amount}', 'Pending {amount}', { amount: localMoney(a.pending) })} onClick={p.onPending} sx={{ minHeight: 44, borderRadius: '11px', fontWeight: 700 }} />
        )}
        {!p.online && <Typography role="status" variant="body2" sx={{ color: ds.warn, flexBasis: { xs: '100%', sm: 'auto' }, order: { xs: 1, sm: 0 } }}>{tr('Bağlantı yok: işlem yeniden denenecek', 'No connection: the operation will be retried')}</Typography>}
        <Button onClick={p.onClose} startIcon={<CloseIcon />} aria-keyshortcuts="Escape" sx={{ minHeight: 44 }}>
          {tr('Kapat', 'Close')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
        </Button>
      </Stack>

      {selectedPerson && !group && <Alert severity="warning">{tr('Pay değişti. Kişiyi yeniden seçin.', 'The share changed. Select the person again.')}</Alert>}
      {t && error && <Alert severity="error" onClose={() => setError(null)} sx={{ flexShrink: 0 }}>{error}</Alert>}
      {narrow && t && !historyConflict && (
        <Button variant="outlined" aria-label={showDetails ? tr('Ödemeye dön', 'Back to payment') : tr('Adisyon ayrıntıları', 'Ticket details')}
          onClick={() => setDetails(!showDetails)} sx={{ minHeight: 44, flexShrink: 0,
            '@media (max-height: 540px)': { display: keyboardOpen ? 'none' : 'inline-flex' } }}>
          {showDetails ? tr('Ödemeye dön', 'Back to payment') : tr('Adisyon ayrıntıları', 'Ticket details')} · {selection.size ? localMoney(sel) : localMoney(a.remaining)}
        </Button>
      )}
      {reviewShare && <Alert severity="warning" sx={{ flexShrink: 0 }}
        action={!selection.size && <Button disabled={p.busy} onClick={clearSelection} sx={{ minHeight: 44 }}>{tr('Kalem seçimini kaldır', 'Clear item selection')}</Button>}>
        {tr('Bağlantı veya adisyon değişti. Ödeme için kalemleri yeniden seçin.', 'Connection or ticket changed. Reselect the items before paying.')}
      </Alert>}
      {historyConflict ? (
        <Alert severity="error" sx={{ m: 2 }}>{p.blocked ?? tr('Ödeme değişti. Ödeme geçmişini yeniden kontrol edin.', 'The payment changed. Check the payment history again.')}</Alert>
      ) : !t ? (
        <Box sx={{ flex: 1, display: 'grid', placeItems: 'center' }}>
          <Stack alignItems="center" spacing={1}>
            <CircularProgress aria-label={tr('Adisyon yükleniyor', 'Loading ticket')} />
            <Typography color="text.secondary">{tr('Adisyon yükleniyor…', 'Loading ticket…')}</Typography>
          </Stack>
        </Box>
      ) : (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            width: { xs: '96%', lg: '94%' }, maxWidth: 1200, mx: 'auto',
            my: { xs: 1, md: 'clamp(14px, 2.5vh, 30px)' }, gap: { xs: 1, md: 2, lg: '22px' },
            gridTemplateColumns: narrow ? 'minmax(0,1fr)' : 'minmax(0,43fr) minmax(0,57fr)',
            gridTemplateRows: 'minmax(0,1fr)',
            overflow: 'hidden',
          }}
        >
          {/* Sol: kalemler ve geçmiş */}
          <Box sx={{
            ...panel, display: narrow && !showDetails ? 'none' : 'grid',
            gridTemplateRows: t.payments.length ? 'auto minmax(220px,3fr) minmax(126px,2fr) auto' : 'auto minmax(220px,1fr) auto',
          }}>
            <Box>
              <Stack direction="row" alignItems="center" spacing={1}>
                <Typography component="h2" sx={{ ...heading, flex: 1, overflowWrap: 'anywhere' }}>
                  {t.tableName || tr('Adisyon #{n}', 'Ticket #{n}', { n: t.number ?? '' })}
                </Typography>
                {t.status === 'OPEN' && <Chip label={tr('Açık', 'Open')} sx={{ bgcolor: ds.goodSoft, color: ds.good, fontWeight: 700 }} />}
              </Stack>
              <Typography variant="body2" sx={{ color: ds.ink2, mt: 0.75, overflowWrap: 'anywhere' }}>
                {[t.tableName && tr('Adisyon #{n}', 'Ticket #{n}', { n: t.number ?? '' }), tr('{n} kalem', 'Items: {n}', { n: lines.length }), t.guestCount && `${t.guestCount} ${tr('kişi', 'guests')}`, t.waiterName || t.openedByName].filter(Boolean).join(' · ')}
              </Typography>
            </Box>
            <Box component="section" aria-label={tr('Kalemler', 'Items')} sx={{ minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
              <SplitPanel
                key={JSON.stringify([t.id, p.currency])}
                currency={p.currency}
                lineImage={p.lineImage}
                lines={lines}
                selection={selection}
                onToggle={toggle}
                onQty={(l, q) => setSelection((s) => setLineQty(s, l, q))}
                onSelectAll={() => {
                  acceptNewSelection();
                  if (split) {
                    setText('');
                    setFresh(false);
                    endSplit(tr('Bölme bitti: kalem seçildi.', 'Split ended: an item was selected.'));
                  }
                  setSelection(selectAllUnpaid(lines));
                }}
                onClear={clearSelection}
                split={t.split}
                splitDisabled={!canSplit}
                onSaveGroups={(g) => {
                  if (!canSplit) return;
                  setSelection(new Map());
                  setError(null);
                  setSplitBusy(true);
                  void p.onSplitGroups(g).catch((err) => setError(err instanceof Error ? posPhrase(err.message, tr) : tr('Bölme kaydedilemedi.', 'Could not save the split.'))).finally(() => setSplitBusy(false));
                }}
                onPayGroup={(ls, label) => {
                  acceptNewSelection();
                  setSelection(new Map(ls.map((x) => [x.lineId, x.quantity])), label);
                  setDetails(false);
                }}
                disabled={t.status !== 'OPEN' || p.busy || splitBusy}
              />
              <TicketAdjustments currency={p.currency} t={t} />
              <TillLinkRow screen="PAYMENT" ticket={t} />
            </Box>
            {t.payments.length > 0 && (
              <Box component="section" aria-labelledby={`${titleId}-h`} sx={{ minHeight: 0, overflow: 'auto', borderTop: `1px solid ${ds.line2}` }}>
                <Typography id={`${titleId}-h`} component="h2" sx={{ px: 1.5, pt: 1, fontWeight: 700 }}>
                  {tr('Ödeme geçmişi', 'Payment history')}
                </Typography>
                <PaymentHistory currency={p.currency} payments={t.payments} editable={t.status === 'OPEN'} restore={p.restore} onVoid={p.onVoid} onReturn={p.onReturn} onEdit={p.onEdit} onWait={p.onWait} />
              </Box>
            )}
            {(!narrow || showDetails) && summary}
          </Box>

          {/* Ödeme yöntemleri doğrudan tahsilat başlatabilir. Tutar girişinden sonra göster. */}
          <Box ref={amountPanel} sx={{ ...panel, display: showDetails ? 'none' : 'block', scrollPaddingBlock: '155px 150px' }}>
            <Stack useFlexGap sx={{ gap: 'clamp(10px, 1.7vh, 18px)', minHeight: '100%', '@media (max-height: 820px)': { gap: 1 } }}>
              {!narrow && <Typography component="h2" sx={heading}>{tr('Ödeme al', 'Take payment')}</Typography>}
              {t.status === 'OPEN' && a.paid > 0 && a.pending === 0 && a.remaining === 0 && <PaidOpenWarning />}
              {narrow && !showDetails && summary}
              {((a.pending > 0 && !p.onPending) || a.tip > 0) && (
                <Typography variant="body2" color="text.secondary">
                  {a.pending > 0 && !p.onPending ? `Terminalde bekleyen ${localMoney(a.pending)}` : ''}
                  {a.pending > 0 && !p.onPending && a.tip > 0 ? ' · ' : ''}
                  {a.tip > 0 ? `${tr('Bahşiş', 'Tip')} ${localMoney(a.tip)}` : ''}
                </Typography>
              )}

              {split && !selection.size && (
                <Alert severity="info" icon={false} role="status" sx={{ fontWeight: 600, fontSize: 16 }}>
                  {tr('Kişi {n}', 'Person {n}', { n: `${split.person}/${split.parts}` })} · {tr('pay', 'share')} {localMoney(split.share)}
                  <Button size="small" onClick={() => void doSplit(null)} sx={{ ml: 1 }} disabled={!canSplit || p.busy || splitBusy}>
                    {tr('Bölmeyi bitir', 'End split')}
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
                <Box sx={{ p: 2, textAlign: 'center', bgcolor: a.pending ? ds.warnSoft : ds.goodSoft, borderRadius: '12px' }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 18 }}>{a.pending > 0 ? tr('Terminalde bekleyen ödeme var.', 'A payment is waiting on the terminal.') : tr('Ödenecek tutar kalmadı.', 'Nothing left to pay.')}</Typography>
                  {closable && (
                    <Button variant="contained" size="large" onClick={() => void p.onCloseTicket().catch((err) => setError(err instanceof Error ? posPhrase(err.message, tr) : tr('Kapatılamadı.', 'Could not close the ticket.')))} disabled={p.busy} sx={{ mt: 1.5, minHeight: 56, minWidth: 240, fontWeight: 700 }}>
                      {tr('Adisyonu kapat', 'Close ticket')}
                    </Button>
                  )}
                </Box>
              ) : (
                <>
                  {shortScreen && shortcuts}
                  <Box sx={{
                    px: { xs: 1.75, md: 2.75 }, py: 'clamp(12px, 2vh, 20px)', borderRadius: '14px',
                    '@media (min-height: 680px)': { position: 'sticky', top: 0, zIndex: 1 },
                    bgcolor: registerActions.panel, border: `1px solid ${over || invalid ? displayColors.crit : displayColors.line}`,
                  }}>
                    <Typography variant="body2" sx={{ color: displayColors.ink2, fontWeight: 550, mb: 0.75 }}>
                      {group ? personLabel(tr, group.label) : selection.size ? tr('Seçilen kalemler', 'Selected items') : split ? tr('Kişi {n} payı', 'Share of person {n}', { n: split.person }) : tr('Ödenecek tutar', 'Amount to pay')}
                    </Typography>
                    <Typography
                      aria-label={tr('Ödenecek tutar', 'Amount to pay')}
                      aria-live="polite"
                      sx={{ ...displayNumberSx, fontSize: { xs: 36, lg: 48 }, '@media (max-height: 820px)': { fontSize: 36 }, '@media (max-height: 480px)': { fontSize: 29 }, overflowWrap: 'anywhere', lineHeight: 1.1, color: fresh || !text ? registerActions.payment : displayColors.ink, display: 'inline-block' }}
                    >
                      {shown === null ? (text.trim() ? `${prefix}${text}` : localMoney(a.remaining)) : selection.size ? localMoney(shown) : text.trim() ? `${prefix}${text}` : localMoney(shown)}
                    </Typography>
                    {cashPreset !== null && (
                      <Button type="button" variant="outlined" color="inherit"
                        sx={{ display: 'flex', minHeight: 48, mt: 1 }}
                        onClick={() => { setText(amountText(cashPreset)); setFresh(true); }}>
                        {tr('Nakit sınırını kullan', 'Use cash limit')} · {localMoney(cashPreset)}
                      </Button>
                    )}
                    {!over && !invalid && intent.amount > 0 && intent.amount < a.remaining && (
                      <Typography variant="body2" sx={{ color: registerActions.payment, mt: 0.5 }} aria-live="polite">
                        {tr('Bu ödemeden sonra kalan', 'Remaining after this payment')} {localMoney(a.remaining - intent.amount)}
                      </Typography>
                    )}
                    {(over || invalid) && (
                      <Typography role="alert" sx={{ color: displayColors.crit, fontWeight: 600 }}>
                        {invalid ? tr('Tutar geçersiz.', 'Invalid amount.') : tr('Tutar kalandan fazla olamaz (kalan {amount}).', 'The amount cannot exceed the remaining {amount}.', { amount: localMoney(a.remaining) })}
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
                        {tr('Kalem seçimini kaldır', 'Clear item selection')}
                      </Button>
                    </Stack>
                  ) : (
                    <Keypad
                      onKey={press}
                      onSplit={(n) => (n === 'n' ? setNOpen(true) : void doSplit(n))}
                      disabled={p.busy || t.status !== 'OPEN'}
                      remaining={a.remaining}
                      minimumShareHint={tr('Her pay en az bir kuruş olmalı.', 'Each share must be at least one cent.')}
                      splitDisabled={splitBusy ? tr('Bölünüyor…', 'Splitting…') : splitBlock}
                    />
                  )}

                  {anyTip && (
                    <Box ref={tipGroup} role="group" aria-label={tr('Bahşiş', 'Tip')}>
                      <Typography variant="body2" sx={{ fontWeight: 600, color: ds.ink2, mb: 0.5 }}>
                        {tr('Bahşiş', 'Tip')} {tip > 0 ? `· ${localMoney(tip)}` : ''}
                      </Typography>
                      <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
                        <Chip label={tr('Yok', 'None')} onClick={() => { setTipPct(null); setTipText(''); }} color={!invalidTip && tip === 0 ? 'primary' : 'default'} variant={!invalidTip && tip === 0 ? 'filled' : 'outlined'} sx={{ minHeight: 44, minWidth: 64, borderRadius: '11px' }} />
                        {p.settings.tipPresets.map((pct) => (
                          <Chip
                            key={pct}
                            label={`%${pct} · ${localMoney(tipFromPercent(tipBase, pct))}`}
                            onClick={() => { setTipPct(pct); setTipText(''); }}
                            color={tipPct === pct ? 'primary' : 'default'}
                            variant={tipPct === pct ? 'filled' : 'outlined'}
                            sx={{ minHeight: 44, borderRadius: '11px' }}
                            aria-label={tr('Yüzde {n} bahşiş', '{n} percent tip', { n: pct })}
                          />
                        ))}
                        <RegisterTextField
                          size="small"
                          label={tr('Serbest bahşiş', 'Custom tip')}
                          value={tipText ?? ''}
                          onPaste={event => {
                            if (event.defaultPrevented) {
                              setTipPct(null);
                              setTipText(null);
                            }
                          }}
                          onValue={v => { setTipText(v); setTipPct(null); }}
                          sx={{ width: 150 }}
                          mode="decimal"
                          error={invalidTip}
                          helperText={tipText === null ? tr('Geçerli bir sayı girin.', 'Enter a valid number.') : undefined}
                        />
                      </Stack>
                      {tip > 0 && (
                        <Typography variant="body2" sx={{ color: ds.ink2, mt: 0.5 }}>
                          {tr('Kartta çekilecek', 'Card charge')}: {localMoney(intent.amount + tip)} ({localMoney(intent.amount)} + {tr('bahşiş', 'tip')} {localMoney(tip)})
                        </Typography>
                      )}
                    </Box>
                  )}


                  {p.methods.length ? (
                    <Box ref={paymentButtons} role="group" aria-label={tr('Ödeme yöntemleri', 'Payment methods')} sx={{
                      position: keyboardOpen ? 'static' : 'sticky', bottom: 0, bgcolor: ds.surface, zIndex: 1, pt: 1, mt: 'auto',
                      display: 'grid', gridTemplateColumns: direct.length === 1 ? '1fr' : 'repeat(2, minmax(0,1fr))', gap: 1,
                      '@media (max-height: 540px)': { position: 'static' },
                    }}>
                      {!shortScreen && shortcuts}
                      {direct.some(s => s.disabled) && (
                        <Typography role="status" variant="body2" color="text.secondary" sx={{ gridColumn: '1 / -1', overflowWrap: 'anywhere' }}>
                          {[...new Set(direct.map(s => s.disabled).filter(Boolean))].join(' · ')}
                        </Typography>
                      )}
                      {direct.map((s, i) => methodButton(s, i))}
                      {more.length > 0 && (
                        <>
                          <Button variant="outlined" color="inherit" startIcon={<MoreHorizIcon />} onClick={(e) => setMoreEl(e.currentTarget)} aria-haspopup="menu" disabled={!payable} sx={{ minHeight: 52, px: 1, borderRadius: '11px', fontWeight: 700, borderColor: ds.line2 }}>
                            {tr('Diğer ödemeler', 'Other payments')}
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
                    <Alert severity="warning">{p.methodNotice ?? tr("Ödeme yöntemi tanımlı değil. Panel › Satış ekranı › Ödeme yöntemleri'nden ekleyin.", 'No payment method is set up. Add one in the back office.')}</Alert>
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
          <DialogTitle id={tipTitleId}>{tr('Bahşiş olmadan devam edilsin mi?', 'Continue without a tip?')}</DialogTitle>
          <DialogContent>
            <Typography id={tipTitleId + '-body'} sx={{ overflowWrap: 'anywhere' }}>
              {tr('{method} ile bahşiş alınamıyor. Seçtiğiniz {amount} bahşiş bu ödemeye eklenmeyecek.', '{method} does not accept tips. The {amount} tip will not be added to this payment.', { method: checkedMethod.method.name, amount: localMoney(tipCheck.tip) })}
            </Typography>
            <Stack spacing={1} sx={{ mt: 2 }}>
              <Button variant="contained" sx={{ minHeight: 52 }} onClick={() => setTipCheck(null)}>
                {tr('Başka yöntem seç', 'Choose another method')}
              </Button>
              <Button variant="outlined" sx={{ minHeight: 52 }} onClick={() => {
                if (tipConfirmed.current) return;
                tipConfirmed.current = true;
                setTipCheck(null);
                p.onChoose(checkedMethod.method, intent, 0);
              }}>
                {tr('Bahşişsiz devam et', 'Continue without tip')} · {localMoney(tipCheck.amount)}
              </Button>
            </Stack>
          </DialogContent>
        </Dialog>
      )}
      {p.open && nOpen && showCount && t && (
        <SplitCountDialog
          key={JSON.stringify([t.id, a.remaining, p.currency, canSplit])}
          remaining={a.remaining}
          busy={p.busy || splitBusy || !canSplit}
          currency={p.currency}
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
export function SplitCountDialog({ remaining, currency, busy, onClose, onSubmit }: {
  remaining: number; currency?: string; busy?: boolean; onClose(): void; onSubmit(n: number): void;
}) {
  const { t: tr } = useLanguage();
  const titleId = useId();
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const r = parseSplitCount(text);
  const shares = new Map<number, number>();
  if ('parts' in r && r.parts <= remaining) {
    for (const amount of splitPlan(remaining, r.parts)) {
      shares.set(amount, (shares.get(amount) ?? 0) + 1);
    }
  }
  const submit = () => {
    if (busy) return;
    if ('error' in r) return setErr(posPhrase(r.error, tr));
    if (r.parts > remaining) return setErr(tr('Her pay en az bir kuruş olmalı.', 'Each share must be at least one cent.'));
    onSubmit(r.parts);
  };
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} maxWidth="xs" fullWidth>
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {tr('Kaç kişiye bölünsün?', 'How many people?')}
      </DialogTitle>
      <DialogContent>
        <Box component="form" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
          <Box>{tr('Kalan', 'Remaining')} · {fmtMoney(remaining, currency)}</Box>
          <Stack direction="row" spacing={1} sx={{ my: 1 }}>
            {[2, 3, 4].map(n => (
              <Button key={n} type="button" aria-pressed={text === String(n)} disabled={remaining < n}
                variant={text === String(n) ? 'contained' : 'outlined'} sx={{ flex: 1, minHeight: 48 }}
                onClick={() => { setText(String(n)); setErr(null); }}>
                {n} {tr('kişi', 'people')}
              </Button>
            ))}
          </Stack>
          <RegisterTextField
            label={tr('Kişi sayısı', 'Number of people')}
            value={text}
            onValue={v => {
              setText(v.replace(/\D/g, '').slice(0, 4));
              setErr(null);
            }}
            autoFocus
            fullWidth
            error={!!err}
            helperText={err ?? tr('2 ile 999 arası.', 'Between 2 and 999.')}
            mode="numeric"
            sx={{ mt: 1 }}
          />
          <Box role="status" sx={{ minHeight: 24, fontWeight: 700 }}>
            {Array.from(shares, ([amount, people]) => `${people} × ${fmtMoney(amount, currency)}`).join(' + ')}
          </Box>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button onClick={onClose} sx={{ flex: 1, minHeight: 52 }}>
              {tr('Vazgeç', 'Cancel')}
            </Button>
            <Button type="submit" disabled={busy} variant="contained" sx={{ flex: 2, minHeight: 52, fontWeight: 700 }}>
              {tr('Böl', 'Split')}
            </Button>
          </Stack>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

/** Kalemlerin altında toplamı değiştirenler (indirim, promosyon, ikram, servis ücreti): toplam kalemlerle neden tutmuyor görünsün. */
function TicketAdjustments({ t, currency }: { t: Ticket; currency?: string }) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  const rows = [
    { label: tr('İndirim', 'Discount'), amount: -(t.discountTotal ?? 0) },
    { label: tr('Promosyon', 'Promotion'), amount: -(t.promoTotal ?? 0) },
    { label: tr('İkram', 'Complimentary'), amount: -(t.treatTotal ?? 0) },
    { label: tr('Servis ücreti', 'Service charge'), amount: t.serviceChargeTotal ?? 0 },
  ].filter((r) => r.amount !== 0);
  if (!rows.length) return null;
  return (
    <Box component="dl" aria-label={tr('Toplamı değiştirenler', 'Total adjustments')} sx={{ m: 0, px: 1.5, py: 1, borderTop: `1px dashed ${ds.line2}`, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.5 }}>
      {rows.map((r) => (
        <Fragment key={r.label}>
          <Typography component="dt" variant="body2" color="text.secondary">
            {r.label}
          </Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
            {r.amount < 0 ? '−' : '+'}
            {fmtMoney(Math.abs(r.amount), currency)}
          </Typography>
        </Fragment>
      ))}
    </Box>
  );
}
