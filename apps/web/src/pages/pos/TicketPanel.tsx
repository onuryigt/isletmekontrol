import LoyaltyIcon from '@mui/icons-material/Loyalty';
/** Sağdaki adisyon paneli: kalemler, toplamlar, müşteri, ödeme ve adisyon düğmeleri. */
import { PaidOpenWarning } from './PaidOpenWarning';
import type { NextReward, Reward } from './rewardHint';
import { terminalDuration, useLanguage } from './terminalLanguage';
import ReplayIcon from '@mui/icons-material/Replay';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Box, Button, ButtonBase, IconButton, Stack, type SxProps, type Theme, Typography } from '@mui/material';
import { Fragment, type ComponentProps, memo, type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';

import { ticketRows, type TicketGrouping } from './ticketGroups';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { methodKeys, branchTime } from '../../lib/posD1a';
import { minutesSince, type PayButton } from '../../lib/posFloor';
import { payButtonSx } from '../../lib/payButtonLook';
import { repeatedPayment } from './payment/paymentModel';
import type { SaleItem, SalePackage, SaleUnit, TicketChildLine } from '../../lib/pos';
import { quantityText } from '../../lib/posCatalog';
import { qtyText, shownTotal, shownUnitPrice, type TicketView, type ViewLine } from './ticketModel';
import { LineAmount, LineBadges, lineOpsText, RemovedList, SelectedPromotions, SentMark, TotalsBreakdown } from './TicketOpsView';
import { QueuedBadge } from './QueuedBadge';
import { displayNumberSx, Kbd, useFocusRing } from './ui';
import { useLongPress } from './useLongPress';
import { footerButtonSx, TableFooter } from './TableContext';

type Method = SalePackage['paymentMethods'][number];

/** F8 nakit, F9 kart: paketteki ilk CASH / CARD. */
export function shortcutMethods(methods: Method[]): { cash?: Method; card?: Method } {
  return { cash: methods.find((m) => m.kind === 'CASH'), card: methods.find((m) => m.kind === 'CARD') };
}


const NO_LINES: ViewLine[] = [];

/** Son gönderilen siparişi tek dokunuşla yeniden sepete koyar; göndermek ayrı adımdır. */
export function RepeatRound({ text, disabled, onRepeat }: { text: string; disabled?: boolean; onRepeat(): void }) {
  const { t } = useLanguage();
  const ds = useDs();
  const ring = useFocusRing();
  return (
    <Box sx={{ px: 'var(--pad)', py: 1 }}>
      <Button fullWidth variant="outlined" color="inherit" startIcon={<ReplayIcon />} disabled={disabled} onClick={onRepeat}
        aria-label={t('Bir tur daha: {items}', 'Same again: {items}', { items: text })}
        sx={{ minHeight: 48, justifyContent: 'flex-start', borderColor: ds.line2, textAlign: 'start', ...ring }}>
        <Box component="span" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{t('Bir tur daha', 'Same again')}</Box>
        <Box component="span" sx={{ ml: 1, color: ds.ink2, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</Box>
      </Button>
    </Box>
  );
}

/** Adisyona bağlanan müşterinin hep aldığı ürünler: dokununca aynı seçimlerle bugünkü fiyattan eklenir. */
export function UsualItems({ items, disabled, onPick }: { items: readonly string[]; disabled?: boolean; onPick(index: number): void }) {
  const { t } = useLanguage();
  const ds = useDs();
  const ring = useFocusRing();
  return (
    <Box role="group" aria-label={t('Her zamanki', 'The usual')} sx={{ px: 'var(--pad)', py: 1 }}>
      <Typography variant="body2" sx={{ color: ds.ink2, fontWeight: 600, mb: 0.75 }}>{t('Her zamanki', 'The usual')}</Typography>
      {/* Tek satır: sepet aşağı itilmez, sığmayan yana kayar. */}
      <Stack direction="row" gap={0.75} sx={{ overflowX: 'auto', py: 0.25 }}>
        {items.map((text, i) => <Button key={text} variant="outlined" color="inherit" disabled={disabled} onClick={() => onPick(i)}
          aria-label={t('Her zamanki: {items}', 'The usual: {items}', { items: text })}
          sx={{ minHeight: 48, maxWidth: '85%', flexShrink: 0, borderColor: ds.line2, lineHeight: 1.2, ...ring }}>
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</Box>
        </Button>)}
      </Stack>
    </Box>
  );
}

export function TicketPanel({
  awaitingPrices,
  ticket,
  methods,
  selectedLineId,
  onSelectLine,
  onQuantity,
  onRemove,
  onVoid,
  onEdit,
  onNote,
  isEditable,
  unitOf, localCategory,
  onEditQuantity,
  onPay,
  onCustomer,
  onLoyalty,
  onHold,
  canHoldEmpty,
  onSend,
  onClear,
  busy,
  readOnly = false,
  canPay = true,
  context,
  tableFooter,
  sendHint,
  tools,
  title,
  onLineActions,
  isDraft,
  headerAction, quickActions, guestAction, packageAction,
  offlineHint,
  offlineOk,
  offlineSplit,
  confirmPayment,
  fKeys,
  onPayScreen,
  payBlocked,
  onCloseTicket,
  timeZone, currency, orderType, onSplit,
  onPromotions,
  pendingLines, payButtons, onPayButton, suggestions, onSuggest, birthday, reward, nextReward, onReward, round, onRepeatRound, usual, onUsual,
}: {
  awaitingPrices?: boolean;
  ticket: TicketView | null;
  methods: Method[];
  selectedLineId: string | null;
  onSelectLine(id: string | null): void;
  onQuantity(line: ViewLine, delta: number): void;
  onRemove(line: ViewLine): void;
  onVoid?(line: ViewLine, quantity?: number): void;
  /** Seçimli kalemin seçimini düzenle (UPDATE_LINE). */
  onEdit?(line: ViewLine): void;
  /** Kalem notu (SET_NOTE). */
  onNote?(line: ViewLine): void;
  /** Kalemin seçim penceresi var mı (ürün seçimli ya da menü). */
  isEditable?(line: ViewLine): boolean;
  /** Kalemin satış birimi (kg kaleminde +/− yerine miktar düzenlenir). */
  localCategory?(id: string): string | undefined;
  unitOf?(line: ViewLine): SaleUnit;
  /** Kg kaleminin miktar penceresi. */
  onEditQuantity?(line: ViewLine): void;
  onPay(method: Method): void;
  /** Seçili kalemin yanında önerilen ürünler. */
  suggestions?: SaleItem[];
  /** Müşterinin bu adisyonda kullanabileceği sadakat hakkı; dokununca sadakat penceresi açılır. */
  /** Adisyondaki üyenin doğum günü bugün. */
  birthday?: boolean;
  reward?: Reward | null;
  /** Bu alışverişin kazandıracağı ya da eksik kalan tutar. */
  nextReward?: NextReward | null;
  onReward?(): void;
  /** Son gönderilen siparişin özeti; doluysa "Bir tur daha" çıkar. */
  round?: string | null;
  onRepeatRound?(): void;
  /** Müşterinin her zamankileri; dokununca `onUsual` aynı sıradakini ekler. */
  usual?: readonly string[];
  onUsual?(index: number): void;
  onSuggest?(item: SaleItem): void;
  /** Satış ekranında da gösterilen özel ödeme düğmeleri; `disabled` kapalıysa nedeni. */
  payButtons?: { button: PayButton; disabled: string | null }[];
  onPayButton?(button: PayButton): void;
  onCustomer(): void;
  onLoyalty?(): void;
  onHold(): void;
  canHoldEmpty?: boolean;
  onSend?(): void;
  onClear(): void;
  busy: boolean;
  // ---- POS-3 ----
  /** Başka personel düzenliyor: her şey kapalı. */
  readOnly?: boolean;
  /** Terminal ödeme alabilir mi (sipariş terminali alamaz). */
  canPay?: boolean;
  /** Başlığın altındaki masa bilgisi (masa, kişi, garson, durum). */
  context?: ReactNode;
  tableFooter?: ComponentProps<typeof TableFooter>;
  /** Masa siparişi gönderilemiyorsa nedeni; düğmelerin üstünde yazar. */
  sendHint?: string | null;
  /** Adisyona bağlı ikincil kontroller. */
  tools?: ReactNode;
  /** Başlık ("Masa 3 · #12"); verilmezse adisyon no. */
  title?: string;
  // ---- POS-4 ----
  /** Kalemin işlemleri (ikram, iptal, zayi, indirim, fiyat, taşıma). */
  onLineActions?(line: ViewLine): void;
  /** Gönderilmemiş (taslak) kalem mi; kayda geçmiş kalemi silmek iptal/zayi ister. */
  isDraft?(line: ViewLine): boolean;
  /** Başlıktaki ek düğme (adisyon işlemleri). */
  headerAction?: ReactNode;
  quickActions?: ReactNode;
  /** Başlığın altındaki kişi sayısı düğmesi. */
  guestAction?: ReactNode;
  packageAction?: ReactNode;
  // ---- POS-10a ----
  /** Ödeme şu an alınamaz (internet yok / kuyruk gönderiliyor): düğmeler kapalı, neden yazılı. */
  offlineHint?: string | null;
  /** POS-10b: kesikken bu yöntemle ödeme kuyruğa yazılabilir (nakit; ayarla kart "sonra eşle"): düğmesi `offlineHint`e rağmen açık. */
  offlineOk?(m: Method | null): boolean;
  offlineSplit?: boolean;
  // ---- POS-5 ----
  /** Yöntem → kısayol (F1–F12); verilmezse F8 nakit / F9 kart. */
  confirmPayment?: boolean;
  fKeys?: ReadonlyMap<string, Method>;
  /** Ödeme ekranı (bölme, kalem, diğer yöntemler). */
  onPayScreen?(): void;
  /** Ödemeye geçilemiyorsa nedeni (ör. kaydedilmemiş kalem). */
  payBlocked?: string | null;
  /** Kalan 0 ve otomatik kapanış kapalı: "Adisyonu kapat". */
  onCloseTicket?(): void;
  timeZone?: string;
  currency?: string;
  orderType?: string;
  onSplit?(): void;
  // ---- POS-4b ----
  /** Seçili kampanya rozetine dokununca (Kampanya / kupon penceresi). */
  onPromotions?(): void;
  pendingLines?: string[];
}) {
  const { t, language } = useLanguage();
  const locked = readOnly;
  const ds = useDs();
  const ring = useFocusRing();
  const historyConflict = repeatedPayment(ticket);
  const lines = ticket?.lines ?? NO_LINES;
  const [tab, setTab] = useState<'basket' | 'history' | 'all'>();
  const [units, setUnits] = useState<string>();
  const [grouping, setGrouping] = useState<TicketGrouping>('list');
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsId = useId();
  const draft = (l: ViewLine) => !l.sent;
  const basket = lines.filter(draft);
  const history = lines.length - basket.length;
  const selectedTab = tab ?? (basket.length && history ? 'all' : basket.length ? 'basket' : 'history');
  const separate = lines.some(l => l.sent !== undefined || l.queued);
  const shown = useMemo(() => (separate && selectedTab !== 'all' ? lines.filter(l => !l.sent === (selectedTab === 'basket')) : lines), [lines, separate, selectedTab]);
  const unknown = grouping === 'time' ? t('Saat bilinmiyor', 'Time unknown') : t('Kategorisiz', 'Uncategorized');
  const rows = useMemo(() => ticketRows(shown, grouping, timeZone, unknown, language, localCategory), [shown, grouping, timeZone, unknown, language, localCategory]);
  const lastTap = useRef({ id: '', at: 0 });
  const editTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(editTimer.current), [ticket?.id, locked, busy]);
  const previous = useRef({ id: ticket?.id, count: basket.length });
  useEffect(() => {
    const last = previous.current;
    setTab(ticket?.id === last.id && basket.length > last.count ? 'basket' : undefined);
    setUnits(undefined);
    previous.current = { id: ticket?.id, count: basket.length };
  }, [ticket?.id, basket.length]);
  const hasLines = lines.length > 0;
  const tableName = tableFooter && ticket?.tableName;
  const showTableName = tableName && title?.startsWith(tableName + ' · ');
  const total = ticket?.total ?? 0;
  const unverified = awaitingPrices || !!ticket?.localPriceIssue;
  const estimate = !awaitingPrices && unverified && total > 0 && !ticket?.hubUnpricedLines?.length;
  /** Yalnız kesinti yüzünden uygulanmayan kampanyalar. */
  const cut = ticket?.promotions?.filter((n) => n.offline);
  const tax = ticket?.taxTotal ?? 0;
  // D1-4: yöntemler paketteki (panelde sıralanan) sırayla; D1-10: kısayol tuşları yönteme göre.
  const keys = fKeys ? new Map([...fKeys].map(([k, m]) => [m.id, k])) : methodKeys(methods);
  const { cash, card } = shortcutMethods(methods);
  const fastMethods = methods.filter(m => m.id === cash?.id || m.id === card?.id);
  const otherMethods = methods.filter(m => !fastMethods.includes(m));
  useEffect(() => {
    setToolsOpen(false);
    setBreakdownOpen(false);
  }, [ticket?.id]);
  // POS-5: kısmi ödeme sonrası ödenen ve kalan.
  const paid = ticket?.paidTotal ?? 0;
  const pending = ticket?.pendingTotal ?? 0;
  const remaining = ticket ? (typeof ticket.remaining === 'number' ? Math.max(0, ticket.remaining) : Math.max(0, total - paid - pending)) : 0;
  const partlyPaid = paid > 0 || pending > 0;
  // Kalan 0: ödeme alınmış ya da tamamı ikram/indirimli (0 ₺ ile kapanır; yalnız POS-5 sunucusunda).
  const settled = !unverified && !!ticket && ticket.status === 'OPEN' && hasLines && remaining === 0 && (partlyPaid || (total === 0 && typeof ticket.remaining === 'number'));
  const offer = reward && onReward ? reward.name ? t('Sadakat: {item} hediye', 'Loyalty: {item} free', { item: reward.name })
    : t('Sadakat: {amount} kullanabilir', 'Loyalty: {amount} available', { amount: fmtMoney(reward.amount, currency) }) : null;
  const next = !nextReward ? null
    : nextReward.kind === 'MISSING' ? nextReward.type === 'STAMP' ? t('Damga için {amount} eksik', '{amount} more for a stamp', { amount: fmtMoney(nextReward.amount, currency) })
      : t('Puan için {amount} eksik', '{amount} more to earn points', { amount: fmtMoney(nextReward.amount, currency) })
    : nextReward.stamps ? t('Hediyeye {n} damga kalacak', 'After this sale, {n} more to the gift', { n: nextReward.stamps })
    : t('Bu alışverişle hediye kazanıyor', 'Earns a gift with this sale');
  const suggest = suggestions?.length ? onSuggest : undefined;
  const listRef = useRef<HTMLUListElement>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const breakdownId = useId();
  const sendHintId = useId();

  const payButton = (m: Method) => {
    const key = keys.get(m.id);
    const fast = !!m.fastPayment && !confirmPayment && !(m.kind === 'CASH' && m.showChangeCalculator !== false);
    // Kesintide kapalı yöntem (kart, yemek kartı, cari…): düğme kapalı, nedeni `offlineHint` ve erişilebilir açıklamada.
    const offlineClosed = !!offlineHint && !offlineOk?.(m);
    return (
      <Button key={m.id} variant="outlined" color="inherit"
        disabled={!hasLines || historyConflict || busy || locked || !!payBlocked || offlineClosed || (partlyPaid && remaining === 0)}
        onClick={() => onPay(m)} aria-label={t('{method} ile öde', 'Pay with {method}', { method: m.name }) + (fast ? ` (${t('tek dokunuşla tam tutar', 'full amount in one tap')})` : '')}
        aria-description={offlineClosed ? t('{method} kesintide kapalı: internet gerekli. Kesintide yalnız nakit alınır.', '{method} is unavailable offline. Only cash is accepted while offline.', { method: m.name }) : undefined}
        aria-keyshortcuts={key}
        sx={{ minHeight: 48, px: 1, borderColor: ds.line2, borderRadius: '8px', minWidth: 0, flex: 1, fontWeight: 700, fontSize: 15, ...ring,
          '& .MuiButton-endIcon': { mr: 0, ml: 0.75 },
          '@container checkout (max-width: 352px)': { '& .MuiButton-endIcon': { display: 'none' } },
          bgcolor: ds.surface, '&:hover': { bgcolor: ds.surface2 } }}
        endIcon={key ? <Kbd>{key}</Kbd> : undefined}>
        <Box component="span" sx={{ lineHeight: 1.18, overflowWrap: 'anywhere' }}>{m.name}</Box>
      </Button>
    );
  };
  const primary = { ...footerButtonSx(ds), bgcolor: ds.button, color: ds.buttonText, '&:hover': { bgcolor: ds.button, filter: 'brightness(0.94)' }, ...ring } as const;
  const sendFirst = !!payBlocked && (!!tableFooter?.basket || !!onSend);

  // Yeni eklenen kalem görünür kalsın.
  useEffect(() => {
    const el = listRef.current;
    if (!el || !selectedLineId) return;
    const row = [...el.querySelectorAll<HTMLElement>('[data-line]')].find((n) => n.dataset.line === selectedLineId);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedLineId, lines.length, grouping]);

  return (
    <Box
      component="aside"
      aria-label={t('Adisyon', 'Ticket')}
      data-ticket-tools-open={toolsOpen}
      sx={{
        '&[data-ticket-tools-open="false"] [data-ticket-secondary]': { display: 'none' },
        minHeight: 0,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: ds.surface, color: ds.ink,
        borderInlineStart: { md: '1px solid '+ds.line },
        '--pad': { xs: '14px', lg: '20px' }, px: 'var(--pad)',
        containerType: 'inline-size', containerName: 'receipt',
      }}
    >
      {/* Adisyon uzadığında ödeme bölümü masaüstünde görünür kalsın. */}
      <Box sx={{ display: { xs: 'contents', md: 'flex' }, flexDirection: 'column', minHeight: 0, flex: 1, overflowY: 'auto', mx: 'calc(-1 * var(--pad))', px: 'var(--pad)' }}>
      <Stack direction="row" alignItems="center" gap={0.5} sx={{ pt: { xs: 1.5, lg: 2.5 }, pb: 0.5, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 104 }}>
          <Typography component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 24, letterSpacing: '-.01em', lineHeight: 1.2, overflowWrap: 'anywhere' }}>
            {showTableName && tableName && title ? <>
              {tableName}<Box component="span" sx={{ color: ds.ink2, fontSize: 15, fontWeight: 500, letterSpacing: 0 }}>{title.slice(tableName.length)}</Box>
            </> : title ?? (ticket?.number ? `${t('Adisyon', 'Ticket')} #${ticket.number}` : t('Yeni satış', 'New sale'))}
          </Typography>
          {!orderType && (ticket?.number ? (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.3 }}>
              {t('Açılış', 'Opened')} {branchTime(ticket.openedAt, timeZone)} · {qtyText(ticket.itemCount)} {t('ürün', 'items')}
              {ticket.lastOrderAt ? ` · ${sinceText(t, minutesSince(ticket.lastOrderAt, Date.now()))}` : ''}
              {ticket.customerLabel ? ` · ${ticket.customerLabel}` : ''}
            </Typography>
          ) : hasLines ? (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.3 }}>
              {qtyText(ticket?.itemCount ?? 0)} {t('ürün', 'items')}
            </Typography>
          ) : null)}
        </Box>
        {quickActions}
        <IconButton aria-label={t('Sepet araçları', 'Basket tools')} aria-expanded={toolsOpen} aria-controls={toolsId}
          onClick={() => setToolsOpen(open => !open)} sx={{ bgcolor: toolsOpen ? ds.accentSoft : ds.surface2, borderRadius: '50%', width: 44, height: 44, color: ds.ink2 }}>
          <MoreHorizIcon />
        </IconButton>
      </Stack>
      {orderType && <Stack direction="row" useFlexGap alignItems="baseline" flexWrap="wrap" sx={{ columnGap: 1.5, pb: 0.75, '& > button': { justifyContent: 'flex-start', minWidth: 0 }, fontSize: 16, color: ds.ink2, lineHeight: 1.3 }}>
        {guestAction}
        {tableFooter && ticket?.waiterName && <span>{ticket.waiterName}</span>}
        {tableFooter && ticket?.openedAt && <span>{terminalDuration(t, minutesSince(ticket.openedAt, Date.now()))}</span>}
        {tableFooter?.billRequested && <Box component="span" sx={{ color: ds.ink, fontWeight: 700 }}>{t('Hesap istedi', 'Bill requested')}</Box>}
        <Button color="inherit" onClick={onCustomer} disabled={locked} aria-label={ticket?.customerLabel ? `${t('Müşteri', 'Customer')}: ${ticket.customerLabel}` : t('Müşteri ekle', 'Add customer')}
          sx={{ minHeight: 44, px: 0, color: ds.ink, fontSize: 'inherit', fontWeight: 600, textAlign: 'start', overflowWrap: 'anywhere' }}>
          {ticket?.customerLabel || t('Müşteri ekle', 'Add customer')}
        </Button>
        {packageAction}
      </Stack>}
      <Box id={toolsId} hidden={!toolsOpen} sx={{ bgcolor: ds.surface2, mx: 'calc(-1 * var(--pad))', px: 'var(--pad)', py: 1, borderTop: `1px solid ${ds.line}` }}>
        {(lines.length > 1 || grouping !== 'list') && (
          <Stack direction="row" role="group" aria-label={t('Kalem görünümü', 'Item view')} useFlexGap flexWrap="wrap" gap={0.5}>
            {(['list', 'time', 'category'] as const).map(mode => (
              <Button key={mode} aria-pressed={grouping === mode} color="inherit" onClick={() => setGrouping(mode)}
                sx={{ minHeight: 44, px: 1, flex: '1 0 auto', bgcolor: grouping === mode ? ds.accentSoft : undefined, ...ring }}>
                {mode === 'list' ? t('Tek liste', 'List') : mode === 'time' ? t('Sipariş saati', 'Order time') : t('Kategori', 'By category')}
              </Button>
            ))}
          </Stack>
        )}
        {orderType && <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ columnGap: 1.5, rowGap: 0.25, py: 0.5, fontSize: 14, color: ds.ink2 }}>
          <span title={t('Sipariş tipi', 'Order type')}>{orderType}</span>
          <span>{qtyText(ticket?.itemCount ?? 0)} {t('ürün', 'items')}</span>
          {ticket?.openedAt && <span><span>{t('Açılış saati', 'Opened')}</span> {branchTime(ticket.openedAt, timeZone)}</span>}
          {ticket?.lastOrderAt && <span>{t('Son sipariş', 'Last order')} · {agoText(t, minutesSince(ticket.lastOrderAt, Date.now()))}</span>}
        </Stack>}
        <Stack direction="row" alignItems="center" gap={0.5} flexWrap="wrap">
          {!orderType && packageAction}
          {!orderType && (<Button size="small" onClick={onCustomer} disabled={locked} sx={{ minHeight: 44 }}
            aria-label={ticket?.customerLabel ? `${t('Müşteri', 'Customer')}: ${ticket.customerLabel}` : t('Müşteri ekle', 'Add customer')}>
            {ticket?.customerLabel ?? t('Müşteri ekle', 'Add customer')}
          </Button>)}
          {onLoyalty && <IconButton aria-label={t('Sadakat kullan', 'Use loyalty')} aria-haspopup="dialog"
            disabled={locked || busy || !!offlineHint} onClick={onLoyalty} sx={{ minHeight: 44, minWidth: 44 }}>
            <LoyaltyIcon />
          </IconButton>}
          {headerAction}
          {!tableFooter && <>
            <Button onClick={onHold} disabled={(!hasLines && !canHoldEmpty) || busy} sx={{ minHeight: 44 }}>{t('Beklet', 'Hold')}</Button>
            <Button color="error" onClick={onClear} disabled={!ticket || busy || locked} sx={{ minHeight: 44 }}>{t('Temizle', 'Clear')}</Button>
          </>}
        </Stack>
        {tools}
        {tableFooter && <TableFooter {...tableFooter} layout="tools" />}
        {!!ticket?.promotions?.some(n => n.selected) && <SelectedPromotions currency={currency} notes={ticket.promotions} onOpen={locked ? undefined : onPromotions} />}
        {canPay && !settled && !!otherMethods.length && (
          <Stack direction="row" flexWrap="wrap" gap={0.5} sx={{ mt: 0.5 }}>{otherMethods.map(payButton)}</Stack>
        )}
      </Box>
      {context}
      {separate && hasLines && <Box role="tablist" aria-label={t('Adisyon', 'Ticket')} sx={{
        display: 'flex', flexWrap: 'wrap', columnGap: 2.5,
        '& > button': { minHeight: 48, minWidth: 0, px: 0, fontSize: 16, fontWeight: 500, color: ds.ink2 },
        '& > button[aria-selected="true"]': { color: ds.ink, fontWeight: 700 },
      }}>
        {!!basket.length && !!history && <Button role="tab" color="inherit" aria-selected={selectedTab === 'all'} onClick={() => { setTab('all'); onSelectLine(null); }}>{t('Tümü', 'All')}</Button>}
        {(['basket', 'history'] as const).map(key => <Button key={key} role="tab" aria-selected={selectedTab === key}
          color="inherit"
          onClick={() => { setTab(key); onSelectLine(null); }}>
          {key === 'basket' ? t('Sepet', 'Basket') + ' · ' + basket.length : t('Geçmiş', 'History') + ' · ' + history}
        </Button>)}
      </Box>}

      <Box sx={{ flex: 1, minHeight: { xs: 120, md: 128 }, maxHeight: { xs: '34dvh', md: 'none' }, overflow: 'auto', mx: 'calc(-1 * var(--pad))' }}>
        {/* Listenin başında: kısa ekranda da kaydırmadan görünür. */}
        {!!round && onRepeatRound && !locked && !settled && selectedTab !== 'basket' && <RepeatRound text={round} disabled={busy} onRepeat={onRepeatRound} />}
        {!!usual?.length && onUsual && !locked && !settled && <UsualItems items={usual} disabled={busy} onPick={onUsual} />}
        {shown.length ? (
          <TicketLines
            currency={currency}
            rows={rows} mixed={selectedTab === 'all' && !!basket.length && !!history} selectedLineId={selectedLineId} onEdit={onEdit} isEditable={isEditable}
            locked={locked} unitOf={unitOf} isDraft={isDraft} onLineActions={onLineActions} busy={busy} onVoid={onVoid} onSelectLine={onSelectLine}
            pendingLines={pendingLines} onEditQuantity={onEditQuantity} onQuantity={onQuantity} onNote={onNote} onRemove={onRemove}
            units={units} setUnits={setUnits} listRef={listRef} lastTap={lastTap} editTimer={editTimer}
          />
        ) : (
          <Box sx={{ height: ticket?.removed?.length ? 'auto' : '100%', minHeight: 120, display: 'grid', placeItems: 'center', textAlign: 'center', px: 3, color: ds.ink3 }}>
            <Box>
              <Typography fontWeight={600} sx={{ color: ds.ink2 }}>
                {awaitingPrices ? t('Bekleyen ürünler fiyat onayından sonra görünür.', 'Pending items will appear after price confirmation.') : hasLines ? (selectedTab === 'basket' ? t('Sepet boş', 'Empty basket') : t('Gönderilmiş ürün yok', 'No sent items')) : t('Adisyon boş', 'Empty ticket')}
              </Typography>
              {!hasLines && !awaitingPrices && <Typography variant="body2">{t('Ürün ekleyin veya barkod okutun.', 'Add an item or scan a barcode.')}</Typography>}
            </Box>
          </Box>
        )}
        {!!ticket?.removed?.length && <RemovedList currency={currency} removed={ticket.removed} />}
        {ticket?.ticketNote && (
          <Box role="note" aria-label={t('Adisyon notu', 'Ticket note')} sx={{ px: 'var(--pad)', py: 1.5, borderTop: `1px solid ${ds.line}`, color: ds.ink2, fontSize: 15, whiteSpace: 'pre-wrap' }}>
            <Box component="span" sx={{ fontWeight: 700, mr: 0.75 }}>
              {t('Not', 'Note')}:
            </Box>
            {ticket.ticketNote}
          </Box>
        )}
      </Box>

      </Box>
      {/* Adisyonla ödeme arasında durur: ürün ızgarası da ödeme düğmeleri de yerinden oynamaz. */}
      {(birthday || offer || next || !!suggest) && !locked && !settled && <Stack direction="row" alignItems="center" gap={0.75}
        sx={{ flexShrink: 0, minHeight: 57, mx: 'calc(-1 * var(--pad))', px: 'var(--pad)', py: 0.75, borderTop: `1px solid ${ds.line}`, overflowX: 'auto' }}>
        {birthday && <Box component="span" sx={{ flex: '0 1 auto', minWidth: 112, fontSize: 14, fontWeight: 600, lineHeight: 1.2 }}>{t('Müşterinin doğum günü bugün', 'Customer’s birthday is today')}</Box>}
        {offer && <Button variant="outlined" color="inherit" disabled={busy} onClick={onReward}
          sx={{ minHeight: 44, px: 1.5, flexShrink: 0, maxWidth: '85%', borderColor: ds.line2, fontWeight: 600, fontSize: 14, lineHeight: 1.2, ...ring }}>
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{offer}</Box>
        </Button>}
        {next && <Box component="span" sx={{ flex: '0 1 auto', minWidth: 112, fontSize: 14, fontWeight: 600, lineHeight: 1.2 }}>{next}</Box>}
        {suggest && <Box role="group" aria-label={t('Yanında önerilenler', 'Goes well with')} sx={{ display: 'contents' }}>
          {suggestions!.map(item => <Button key={item.id} color="inherit" disabled={busy} onClick={() => suggest(item)}
            aria-label={t('{item} ekle, {price}', 'Add {item}, {price}', { item: item.name, price: fmtMoney(item.price, currency) })}
            sx={{ minHeight: 44, px: 1.5, flexShrink: 0, maxWidth: '70%', borderRadius: '9999px', bgcolor: ds.surface2, fontWeight: 600, fontSize: 14, lineHeight: 1.2, ...ring }}>
            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>+ {item.name}</Box>
            <Box component="span" sx={{ ml: 0.75, color: ds.ink2, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(item.price, currency)}</Box>
          </Button>)}
        </Box>}
      </Stack>}
      <Box sx={{ flexShrink: 0, containerName: 'checkout', containerType: 'inline-size',
        '& .MuiButton-root': { borderRadius: '9999px', lineHeight: 1.2 },
        mx: 'calc(-1 * var(--pad))', px: 'var(--pad)',
        '@container checkout (max-width: 352px)': { '& .MuiButton-endIcon': { display: 'none' } },
        maxHeight: { md: '54%' }, overflowY: 'auto', pt: 1.5, borderTop: '1px solid '+ds.line, pb: { xs: 'max(16px, env(safe-area-inset-bottom))', lg: 2.5 } }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ gap: 1, mb: 1.25 }}>
          <ButtonBase onClick={() => setBreakdownOpen(o => !o)} aria-label={t('Toplam dökümü', 'Total breakdown')}
            disabled={unverified} aria-expanded={!unverified && breakdownOpen} aria-controls={breakdownId}
            sx={{ color: ds.ink, minHeight: 48, gap: 0.5, borderRadius: 1, fontSize: { xs: 22, md: 26 }, fontWeight: 700, ...ring }}>
            {estimate ? t('Tahmini toplam', 'Estimated total') : t('Toplam', 'Total')}
            {unverified ? null : breakdownOpen ? <ExpandLessIcon fontSize="small" aria-hidden /> : <ExpandMoreIcon fontSize="small" aria-hidden />}
          </ButtonBase>
          <Typography aria-label={t('Toplam', 'Total')} aria-live="polite" sx={{ ...displayNumberSx, color: ds.ink, fontWeight: 700, fontSize: { xs: 24, md: 26 }, lineHeight: 1.1,
            textAlign: 'end', overflowWrap: 'anywhere', minWidth: 0,
            ...(fmtMoney(total, currency).length > 10 && { fontSize: 'clamp(19px, 7cqw, 26px)' }) }}>
            {unverified && !estimate ? '—' : fmtMoney(total, currency)}
          </Typography>
        </Stack>
        {!!cut?.length && (
          <Typography role="status" sx={{ fontSize: 13, fontWeight: 600, color: ds.warn, mt: -0.75, mb: 1 }}>
            {[...new Set(cut.map((n) => n.name || t('İndirim', 'Discount')))].join(', ')}: {t('bağlantı yokken uygulanmaz', 'not applied while offline')}
          </Typography>
        )}
        <Box id={breakdownId} hidden={unverified || !breakdownOpen} sx={{ mb: 1 }}>
          {ticket && hasAdjustments(ticket) ? <TotalsBreakdown currency={currency} ticket={ticket} /> : (
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, '& dt': { color: ds.ink2 }, '& dd': { m: 0, textAlign: 'end', fontVariantNumeric: 'tabular-nums' } }}>
              <Typography component="dt" variant="body2">{t('Ara toplam (KDV hariç)', 'Subtotal before VAT')}</Typography>
              <Typography component="dd" variant="body2">{fmtMoney(total - tax, currency)}</Typography>
              <Typography component="dt" variant="body2">{t('KDV (dahil)', 'VAT')}</Typography>
              <Typography component="dd" variant="body2" aria-label={t('KDV', 'VAT')}>{fmtMoney(tax, currency)}</Typography>
            </Box>
          )}
        </Box>
        {partlyPaid && canPay && (
          <Box role="status" aria-live="polite" sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1, py: 0.75, borderTop: `1px solid ${ds.line}`, fontVariantNumeric: 'tabular-nums' }}>
            <Typography variant="body2" aria-label={t('Ödenen', 'Paid')}>
              {t('Ödenen', 'Paid')} <b>{fmtMoney(paid, currency)}</b>
              {pending ? ` · bekleyen ${fmtMoney(pending, currency)}` : ''}
            </Typography>
            <Typography variant="body2" aria-label={t('Kalan', 'Remaining')} sx={{ color: remaining ? ds.ink : ds.good, fontWeight: 700 }}>
              {t('Kalan', 'Remaining')} {ticket?.localPriceIssue ? '—' : fmtMoney(remaining, currency)}
            </Typography>
          </Box>
        )}
        {settled && pending === 0 && paid > 0 && <PaidOpenWarning onPayments={canPay ? onPayScreen : undefined} disabled={historyConflict || busy || locked || !!offlineHint} />}
        {hasLines && payBlocked && <Typography variant="body2" role="note" sx={{ color: ds.warn, mb: 1 }}>{payBlocked}</Typography>}
        {canPay && !settled && (!!fastMethods.length || onSplit) && <Stack direction="row" gap={0.75} sx={{ mb: 1, '& .MuiButton-endIcon': { display: 'none' } }}>
          {fastMethods.map(payButton)}
          {onSplit && <Button variant="outlined" color="inherit" onClick={onSplit}
            disabled={!ticket?.id || !hasLines || historyConflict || busy || locked || (!!offlineHint && !offlineSplit) || !!payBlocked}
            aria-description={offlineSplit ? t('Kalanı eşit böl ve nakit al', 'Split the balance into equal cash payments') : undefined}
            sx={{ bgcolor: ds.surface, minHeight: 48, px: 0.5, minWidth: 0, flex: 1, borderColor: ds.line2, fontWeight: 700, fontSize: 15 }}>{t('Böl', 'Split')}</Button>}
        </Stack>}
        {canPay && !settled && !!payButtons?.length && onPayButton && <Stack direction="row" gap={0.75}
          /* Çok düğme sepeti örtmesin: iki sıradan fazlası kendi içinde, kısa ekranda tek sıra yana kayar. */
          sx={{ mb: 1, flexWrap: 'wrap', maxHeight: { md: 132 }, overflowY: { md: 'auto' },
            '@media (max-height: 700px)': { flexWrap: 'nowrap', overflowX: 'auto', '&& > button': { flex: '0 0 auto', minWidth: 96, minHeight: 48, maxWidth: '70%', fontSize: 15 } } }}>
          {payButtons.map(({ button, disabled }) => <Button key={button.name} variant="outlined" color="inherit" onClick={() => onPayButton(button)}
            disabled={!ticket?.id || !hasLines || historyConflict || busy || locked || !!payBlocked || !!offlineHint || !!disabled || pending > 0 || remaining === 0}
            aria-description={disabled ?? undefined}
            sx={{ borderColor: ds.line2, borderRadius: '8px', fontWeight: 700, fontSize: 15, ...payButtonSx(button), ...ring, px: 1, minWidth: 96, flex: button.wide ? '1 0 100%' : '1 1 0', maxWidth: '100%', overflowWrap: 'anywhere' }}>
            {button.name}
          </Button>)}
        </Stack>}
        {sendHint && <Typography id={sendHintId} variant="body2" sx={{ color: ds.warn, mb: 1 }}>{sendHint}</Typography>}
        <Stack direction="row" gap={1.25} sx={{ '& > *': { flex: 1, minWidth: 0 }, '& > :last-child:not(:first-of-type)': { flex: 1.5 } }}>
          {tableFooter ? <TableFooter {...tableFooter} hintId={sendHint ? sendHintId : undefined} layout="primary" emphasize={!canPay || sendFirst} /> : (
            onSend && <Button color="inherit" onClick={onSend}
              disabled={busy || locked} aria-label={t('Adisyona ekle', 'Add to ticket')}
              sx={{ ...footerButtonSx(ds, !canPay || sendFirst), ...ring }}>
              {t('Gönder', 'Send')}
            </Button>
          )}
          {canPay && (settled && onCloseTicket ? (
            <Button variant="contained" onClick={onCloseTicket} disabled={historyConflict || busy || locked || pending > 0 || !!offlineHint || ticket?.canClose === false} sx={primary}>
              {t('Adisyonu kapat', 'Close ticket')}
            </Button>
          ) : onPayScreen ? (
            <Button variant={sendFirst ? 'text' : 'contained'} color={sendFirst ? 'inherit' : 'primary'}
              disabled={!ticket?.id || !hasLines || historyConflict || busy || locked || !!offlineHint} onClick={onPayScreen}
              aria-label={t('Ödeme ekranı', 'Payment screen')} aria-keyshortcuts="F7" title="F7" sx={sendFirst ? { ...footerButtonSx(ds), ...ring } : primary}>
              {t('Ödeme al', 'Take payment')}
            </Button>
          ) : null)}
        </Stack>
        {!canPay && (!hasLines || !payBlocked) && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('Bu terminal ödeme almaz.', 'Take payment at the register.')}
        </Typography>}
        {canPay && !onPayScreen && !methods.length && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('Ödeme yöntemi tanımlı değil.', 'No payment method configured.')}
        </Typography>}

        {canPay && offlineHint && hasLines && (
          <Typography variant="body2" role="note" sx={{ mt: 1, color: ds.warn, fontWeight: 600, textAlign: 'center' }}>
            {offlineHint}
          </Typography>
        )}

      </Box>
    </Box>
  );
}


/**
 * Kalem listesi. Ayrı ve `memo`lu: satış ekranında aramaya yazılırken ya da
 * ilgisiz durumlar değişirken kalem satırları yeniden çizilmez.
 */
const TicketLines = memo(function TicketLines({
  rows, mixed, selectedLineId, onEdit, isEditable, locked, unitOf, isDraft, onLineActions, busy, onVoid, currency,
  onSelectLine, pendingLines, onEditQuantity, onQuantity, onNote, onRemove, units, setUnits,
  listRef, lastTap, editTimer,
}: {
  rows: ReturnType<typeof ticketRows>;
  currency?: string;
  /** Gönderilmiş ve gönderilmemiş kalemler bir arada: gönderilmemişi yazıyla ayır. */
  mixed: boolean;
  selectedLineId: string | null;
  onEdit?(line: ViewLine): void;
  isEditable?(line: ViewLine): boolean;
  locked: boolean;
  unitOf?(line: ViewLine): SaleUnit;
  isDraft?(line: ViewLine): boolean;
  onLineActions?(line: ViewLine): void;
  busy: boolean;
  onVoid?(line: ViewLine, quantity?: number): void;
  onSelectLine(id: string | null): void;
  pendingLines?: string[];
  onEditQuantity?(line: ViewLine): void;
  onQuantity(line: ViewLine, delta: number): void;
  onNote?(line: ViewLine): void;
  onRemove(line: ViewLine): void;
  units: string | undefined;
  setUnits(id: string | undefined): void;
  listRef: RefObject<HTMLUListElement | null>;
  lastTap: RefObject<{ id: string; at: number }>;
  editTimer: RefObject<ReturnType<typeof setTimeout> | undefined>;
}) {
  const { t } = useLanguage();
  const ds = useDs();
  const ring = useFocusRing();
  return (

    <Box component="ul" ref={listRef} aria-label={t('Kalemler', 'Items')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {rows.map(({ line: l, heading }) => {
        const selected = l.id === selectedLineId;
        const editable = !!onEdit && !!isEditable?.(l) && !l.pending && !locked;
        const rows = childRows(l.children ?? []);
        const summary = rows.map((r) => r.text).join(', ');
        const unit = unitOf?.(l) ?? 'PIECE';
        const isKg = unit === 'KG';
        // M26: konaklama kalemi gece birimiyle (miktar tam sayı).
        const nights = unit === 'LODGING';
        const qtyLabel = isKg ? quantityText(l.quantity, 'KG') : `${qtyText(l.quantity)} ${nights ? t('gece', 'nights') : t('adet', 'pcs')}`;
        const opsText = lineOpsText(t, l, currency);
        const listed = rows.some(r => r.depth > 0) || (l.children ?? []).some(c => c.kind === 'COMPONENT');
        const small = { display: 'block', fontSize: 15, color: ds.ink2 } as const;
        const off = !!l.pending || locked;
        const sentLine = !!isDraft && !l.pending && !isDraft(l);
        return (
          <Fragment key={l.id}>
          {heading && <Box component="li" role="presentation" sx={{ px: 'var(--pad)', py: 1, bgcolor: ds.surface2 }}>
            <Typography component="h3" sx={{ fontSize: 15, fontWeight: 700, overflowWrap: 'anywhere' }}>{heading}</Typography>
          </Box>}
          <LineItem
            id={l.id}
            selected={selected}
            pending={!!l.pending}
            onLongPress={onLineActions && !l.pending && !locked ? () => onLineActions(l) : undefined}
            sx={{
              borderTop: '1px solid ' + ds.line, minWidth: 0, overflowWrap: 'anywhere',
              ...(selected && { bgcolor: ds.surface2 }),
              opacity: l.pending ? 0.6 : 1,
            }}
          >
            <ButtonBase
              onClick={() => {
                clearTimeout(editTimer.current);
                const at = Date.now();
                if (onVoid && !busy && lastTap.current.id === l.id && at - lastTap.current.at < 350) {
                  lastTap.current.id = '';
                  onVoid(l);
                  return;
                }
                lastTap.current = { id: l.id, at };
                if (!selected) onSelectLine(l.id);
                else if (!editable) onSelectLine(null);
                // Açık satıra yeniden dokunmak seçimi düzenler; pencere çift dokunuşla iptalin önüne geçmesin.
                else if (onVoid) editTimer.current = setTimeout(() => onEdit!(l), 350);
                else onEdit!(l);
              }}
              disabled={off}
              aria-expanded={selected}
              aria-label={`${l.name}, ${qtyLabel}, ${fmtMoney(shownTotal(l), currency)}${l.queued ? `, ${t('kuyrukta', 'queued')}` : ''}${opsText ? `, ${opsText}` : ''}${summary ? `, ${summary}` : ''}${l.note ? `, ${t('not', 'note')}: ${l.note}` : ''}${selected ? ` (${t('seçili', 'selected')})` : ''}${editable && selected ? `, ${t('düzenlemek için dokunun', 'tap to edit')}` : ''}`}
              sx={{ width: '100%', minHeight: 48, px: 'var(--pad)', py: 1.5, display: 'grid', gridTemplateColumns: 'minmax(26px, auto) minmax(0, 1fr) fit-content(42%)', columnGap: 1, alignItems: 'start',
                fontSize: 18, lineHeight: 1.35, textAlign: 'start', fontVariantNumeric: 'tabular-nums', ...ring }}
            >
              <Box component="span" aria-hidden sx={{ fontWeight: 700 }}>{isKg ? qtyLabel : qtyText(l.quantity)}</Box>
              <Box component="span" sx={{ minWidth: 0 }}>
                <span>{l.name}</span>
                {rows.length > 0 && (
                  <Box component="span" sx={small}>
                    {rows.map((r, i) => (
                      <Box component="span" key={i} sx={listed ? { display: 'block', paddingInlineStart: r.depth * 1.5 } : undefined}>
                        <span>{r.text.replace(/^\+ /, '')}</span>
                        {r.amount > 0 && <> <span>{fmtMoney(r.amount, currency)}</span></>}
                        {!listed && i < rows.length - 1 && ', '}
                      </Box>
                    ))}
                  </Box>
                )}
                {l.note && <Box component="span" sx={small}>{t('Not', 'Note')}: <span>{l.note}</span></Box>}
                {(isKg || nights || (selected && l.quantity !== 1)) && (
                  <Box component="span" sx={small}>{isKg ? quantityText(l.quantity, 'KG') : nights ? qtyLabel : qtyText(l.quantity)} × {fmtMoney(shownUnitPrice(l), currency)}</Box>
                )}
                <LineBadges currency={currency} line={l} />
                {l.pending && <Box component="span" sx={small}>{t('Gönderiliyor', 'Sending')}</Box>}
                {pendingLines?.includes(l.id) && <Box component="span" sx={{ ...small, color: ds.ink, fontWeight: 700 }}>{t('Onay bekliyor', 'Pending approval')}</Box>}
                {l.sent && <SentMark />}
                {l.queued ? <QueuedBadge /> : mixed && !l.sent && !l.pending && <Box component="span" sx={{ ...small, color: ds.ink, fontWeight: 600 }}>{t('Gönderilmedi', 'Not sent')}</Box>}
              </Box>
              <Box component="span" sx={{ fontWeight: 600, textAlign: 'end' }}><LineAmount currency={currency} line={l} /></Box>
            </ButtonBase>
            {selected && !off && <Stack data-line-controls direction="row" useFlexGap sx={{ px: 'var(--pad)', pb: 1.5, gap: 1, flexWrap: 'wrap', alignItems: 'center',
              '& > button': { minHeight: 52, minWidth: 48, flex: '1 0 auto', px: 1.25, borderRadius: '8px', bgcolor: ds.surface, color: ds.ink, fontSize: 17, fontWeight: 600, '&:hover': { bgcolor: ds.accentSoft } },
              '& > button[data-step]': { flex: '0 0 52px', px: 0, fontSize: 24 },
              // Dar adisyonda adet, not ve çıkar tek sırada kalsın.
              '@container receipt (max-width: 330px)': { columnGap: 0.75, '& > button': { px: 0.5, fontSize: 16 }, '& > button[data-step]': { flexBasis: 48 }, '& > span': { minWidth: 20 } } }}>
              {isKg ? (
                <Button color="inherit" disabled={!onEditQuantity} onClick={() => onEditQuantity?.(l)} aria-label={t('{name} miktarını düzenle ({qty})', 'Edit quantity of {name} ({qty})', { name: l.name, qty: qtyLabel })}>
                  {qtyLabel}
                </Button>
              ) : (
                <>
                  <Button color="inherit" data-step aria-label={nights ? t('{name} gece sayısını azalt', 'Decrease nights: {name}', { name: l.name }) : t('{name} adedini azalt', 'Decrease quantity: {name}', { name: l.name })} onClick={() => onQuantity(l, -1)}>−</Button>
                  <Box component="span" aria-hidden sx={{ minWidth: 28, textAlign: 'center', fontSize: 20, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {nights ? qtyLabel : qtyText(l.quantity)}
                  </Box>
                  <Button color="inherit" data-step aria-label={nights ? t('{name} gece sayısını artır', 'Increase nights: {name}', { name: l.name }) : t('{name} adedini artır', 'Increase quantity: {name}', { name: l.name })} onClick={() => onQuantity(l, 1)}>+</Button>
                </>
              )}
              {onNote && <Button color="inherit" aria-label={t('{name} notu', 'Note: {name}', { name: l.name })} onClick={() => onNote(l)}>{t('Not', 'Note')}</Button>}
              <Button color="inherit" aria-label={sentLine ? t('{name} kalemini iptal et', 'Void item: {name}', { name: l.name }) : t('{name} kalemini sil', 'Remove item: {name}', { name: l.name })} onClick={() => onRemove(l)}>{t('Çıkar', 'Remove')}</Button>
              {onLineActions && (
                <Button color="inherit" aria-label={t('{name} işlemleri', 'Item actions: {name}', { name: l.name })} aria-haspopup="dialog" aria-keyshortcuts="F4" title="F4" onClick={() => onLineActions(l)}>{t('İşlemler', 'Actions')}</Button>
              )}
              {editable && <Button color="inherit" aria-label={t('{name} seçimlerini düzenle', 'Edit options: {name}', { name: l.name })} onClick={() => onEdit!(l)}>{t('Seçenekler', 'Options')}</Button>}
              {onVoid && !isKg && Number.isInteger(l.quantity) && l.quantity > 1 &&
                <Button color="inherit" aria-expanded={units === l.id} onClick={() => setUnits(units === l.id ? undefined : l.id)}>{t('Tek tek', 'Units')}</Button>}
            </Stack>}
            {selected && units === l.id && onVoid && <Box sx={{ px: 'var(--pad)', pb: 1.5 }}><UnitList line={l} disabled={busy || off} onVoid={() => onVoid(l, 1)} /></Box>}
          </LineItem>
          </Fragment>
        );
      })}
    </Box>
  );
});

/** Kalem satırı: uzun basış (dokunmatik), sağ tık ve menü tuşu kalem işlemlerini açar. */
function LineItem({ id, selected, pending, onLongPress, sx, children }: { id: string; selected: boolean; pending: boolean; onLongPress?(): void; sx: SxProps<Theme>; children: ReactNode }) {
  const press = useLongPress(() => (onLongPress ? onLongPress() : false), { disabled: !onLongPress });
  return (
    <Box component="li" data-line={id} aria-current={selected ? 'true' : undefined} aria-busy={pending || undefined} {...press} sx={{ ...(sx as object), WebkitTouchCallout: 'none' }}>
      {children}
    </Box>
  );
}

interface ChildRow {
  text: string;
  amount: number;
  depth: number;
}

/**
 * Alt satırların ekran metni. Porsiyon adı kalem adında olduğundan yazılmaz;
 * seçenek "+ Yulaf sütü", tekrarlı "+ 2× Ekstra shot"; menü bileşeni
 * "Ana yemek: Burger" ve altında kendi seçenekleri. Aynı bileşenin tekrarları birleşir.
 */
export function childRows(children: readonly TicketChildLine[], depth = 0): ChildRow[] {
  const out: ChildRow[] = [];
  const merged: { c: TicketChildLine; n: number; total: number; key: string }[] = [];
  for (const c of children) {
    if (c.kind === 'PORTION') continue;
    const key = c.kind === 'COMPONENT' ? `${c.slotName}|${c.menuItemId}|${c.name}|${c.children.map((x) => `${x.optionId}*${x.unitQuantity}`).join(',')}` : `o|${c.id}`;
    const hit = merged.find((m) => m.key === key);
    if (hit) {
      hit.n += c.unitQuantity || 1;
      hit.total += c.total;
    } else merged.push({ c, n: c.unitQuantity || 1, total: c.total, key });
  }
  for (const { c, n, total } of merged) {
    const times = n > 1 ? `${qtyText(n)}× ` : '';
    if (c.kind === 'COMPONENT') {
      out.push({ text: `${c.slotName ? `${c.slotName}: ` : ''}${times}${c.name}`, amount: 0, depth });
      out.push(...childRows(c.children, depth + 1));
    } else out.push({ text: `+ ${times}${c.name}`, amount: total, depth });
  }
  return out;
}

/** "az önce" ya da "12 dk önce". */
const agoText = (t: ReturnType<typeof useLanguage>['t'], min: number | null) => (min === null ? '' : min < 1
  ? t('az önce', 'just now')
  : t('{time} önce', '{time} ago', { time: terminalDuration(t, min) }));
const sinceText = (t: ReturnType<typeof useLanguage>['t'], min: number | null) => (min === null ? '' : min < 1
  ? t('son sipariş az önce', 'last order just now')
  : t('son sipariş {time} önce', 'last order {time} ago', { time: terminalDuration(t, min) }));

/** POS-4: ikram, indirim ya da servis ücreti var (toplam dökümü gösterilir). */
const hasAdjustments = (t: TicketView) => t.subtotal !== undefined && !!((t.treatTotal ?? 0) || (t.discountTotal ?? 0) || (t.serviceChargeTotal ?? 0) || (t.promoTotal ?? 0) || t.promotions?.length);

/** Büyük toplu girişte binlerce düğme oluşturma. Her seçim aynı kalemin tek adetlik iptal akışını açar. */
function UnitList({ line, disabled, onVoid }: { line: ViewLine; disabled: boolean; onVoid(): void }) {
  const [count, setCount] = useState(10);
  const { t } = useLanguage();
  return <Box sx={{ gridColumn: '1 / -1' }}>
    {Array.from({ length: Math.min(count, line.quantity) }, (_, i) =>
      <Button key={i} disabled={disabled} sx={{ minHeight: 48 }} onClick={onVoid}>
        {i + 1} · {line.name} · {t('Kalemi iptal et', 'Void item')}
      </Button>)}
    {count < line.quantity && <Button onClick={() => setCount(n => n + 10)}>+10</Button>}
  </Box>;
}
