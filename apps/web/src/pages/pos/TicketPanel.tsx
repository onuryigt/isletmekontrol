import CallSplitIcon from '@mui/icons-material/CallSplit';
import { imageSrc, demoImagePosition } from './CatalogPane';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import LoyaltyIcon from '@mui/icons-material/Loyalty';
/** Sağdaki adisyon paneli: kalemler, toplamlar, müşteri, ödeme ve adisyon düğmeleri. */
import { PaidOpenWarning } from './PaidOpenWarning';
import { useLanguage } from './terminalLanguage';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import PersonAddAlt1OutlinedIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import RemoveIcon from '@mui/icons-material/Remove';
import ScaleOutlinedIcon from '@mui/icons-material/ScaleOutlined';
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import TuneIcon from '@mui/icons-material/Tune';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import BoltIcon from '@mui/icons-material/Bolt';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Box, Button, ButtonBase, IconButton, Stack, type SxProps, type Theme, Typography } from '@mui/material';
import { type ComponentProps, memo, type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { methodKeys, branchTime } from '../../lib/posD1a';
import { durationText, minutesSince } from '../../lib/posFloor';
import type { SalePackage, SaleUnit, TicketChildLine } from '../../lib/pos';
import { quantityText } from '../../lib/posCatalog';
import { qtyText, shownTotal, shownUnitPrice, type TicketView, type ViewLine } from './ticketModel';
import { LineAmount, LineBadges, lineOpsText, RemovedList, SelectedPromotions, SentMark, TotalsBreakdown } from './TicketOpsView';
import { QueuedBadge } from './QueuedBadge';
import { displayNumberSx, Kbd, useFocusRing } from './ui';
import { useLongPress } from './useLongPress';
import { TableFooter } from './TableContext';

type Method = SalePackage['paymentMethods'][number];

/** F8 nakit, F9 kart: paketteki ilk CASH / CARD. */
export function shortcutMethods(methods: Method[]): { cash?: Method; card?: Method } {
  return { cash: methods.find((m) => m.kind === 'CASH'), card: methods.find((m) => m.kind === 'CARD') };
}


const NO_LINES: ViewLine[] = [];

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
  unitOf,
  onEditQuantity,
  onPay,
  onCustomer,
  onLoyalty,
  onHold,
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
  headerAction, quickActions,
  offlineHint,
  offlineOk,
  offlineSplit,
  confirmPayment,
  fKeys,
  onPayScreen,
  payBlocked,
  onCloseTicket,
  timeZone, orderType, lineImage, showImages, onSplit,
  onPromotions,
  pendingLines,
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
  unitOf?(line: ViewLine): SaleUnit;
  /** Kg kaleminin miktar penceresi. */
  onEditQuantity?(line: ViewLine): void;
  onPay(method: Method): void;
  onCustomer(): void;
  onLoyalty?(): void;
  onHold(): void;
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
  orderType?: string;
  lineImage?(id: string): string | null | undefined;
  showImages?: boolean;
  onSplit?(): void;
  // ---- POS-4b ----
  /** Seçili kampanya rozetine dokununca (Kampanya / kupon penceresi). */
  onPromotions?(): void;
  pendingLines?: string[];
}) {
  const { t } = useLanguage();
  const locked = readOnly;
  const ds = useDs();
  const ring = useFocusRing();
  const lines = ticket?.lines ?? NO_LINES;
  const [tab, setTab] = useState<'basket' | 'history' | 'all'>();
  const [units, setUnits] = useState<string>();
  const [lineTools, setLineTools] = useState<string>();
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsId = useId();
  const draft = (l: ViewLine) => !l.sent;
  const basket = lines.filter(draft);
  const history = lines.length - basket.length;
  const selectedTab = tab ?? (basket.length && history ? 'all' : basket.length ? 'basket' : 'history');
  const separate = lines.some(l => l.sent !== undefined || l.queued);
  const shown = useMemo(() => (separate && selectedTab !== 'all' ? lines.filter(l => !l.sent === (selectedTab === 'basket')) : lines), [lines, separate, selectedTab]);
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
    setLineTools(undefined);
    setBreakdownOpen(false);
  }, [ticket?.id]);
  // POS-5: kısmi ödeme sonrası ödenen ve kalan.
  const paid = ticket?.paidTotal ?? 0;
  const pending = ticket?.pendingTotal ?? 0;
  const remaining = ticket ? (typeof ticket.remaining === 'number' ? Math.max(0, ticket.remaining) : Math.max(0, total - paid - pending)) : 0;
  const partlyPaid = paid > 0 || pending > 0;
  // Kalan 0: ödeme alınmış ya da tamamı ikram/indirimli (0 ₺ ile kapanır; yalnız POS-5 sunucusunda).
  const settled = !unverified && !!ticket && ticket.status === 'OPEN' && hasLines && remaining === 0 && (partlyPaid || (total === 0 && typeof ticket.remaining === 'number'));
  const listRef = useRef<HTMLUListElement>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const breakdownId = useId();
  const sendHintId = useId();

  const payButton = (m: Method) => {
    const key = keys.get(m.id);

    const icon = m.kind === 'CASH' ? <PaymentsOutlinedIcon /> : m.kind === 'CARD' ? <CreditCardOutlinedIcon /> : undefined;
    const fast = !!m.fastPayment && !confirmPayment && !(m.kind === 'CASH' && m.showChangeCalculator !== false);
    // Kesintide kapalı yöntem (kart, yemek kartı, cari…): düğme kapalı, nedeni `offlineHint` ve erişilebilir açıklamada.
    const offlineClosed = !!offlineHint && !offlineOk?.(m);
    return (
      <Button key={m.id} variant="outlined" color="inherit"
        disabled={!hasLines || busy || locked || !!payBlocked || offlineClosed || (partlyPaid && remaining === 0)}
        onClick={() => onPay(m)} aria-label={`${m.name} ile öde${fast ? ' (tek dokunuşla tam tutar)' : ''}`}
        aria-description={offlineClosed ? `${m.name} kesintide kapalı: internet gerekli. Kesintide yalnız nakit alınır.` : undefined}
        startIcon={fast ? <BoltIcon aria-hidden /> : icon} aria-keyshortcuts={key}
        sx={{ minHeight: 48, px: 1, borderColor: ds.line2, borderRadius: '8px', minWidth: 0, flex: 1, fontWeight: 700, fontSize: 15, ...ring,
          '& .MuiButton-startIcon': { ml: 0, mr: 0.75 },
          '& .MuiButton-endIcon': { mr: 0, ml: 0.75 },
          '@container checkout (max-width: 352px)': { '& .MuiButton-endIcon': { display: 'none' } },
          bgcolor: ds.surface, '&:hover': { bgcolor: ds.surface2 } }}
        endIcon={key ? <Kbd>{key}</Kbd> : undefined}>
        <Box component="span" sx={{ lineHeight: 1.18, overflowWrap: 'anywhere' }}>{m.name}</Box>
      </Button>
    );
  };
  const primary = { minHeight: 56, borderRadius: '12px', fontSize: 17, px: 1, fontWeight: 700, bgcolor: ds.button, color: ds.buttonText, '&:hover': { bgcolor: ds.button, filter: 'brightness(0.94)' }, ...ring } as const;
  const secondary = { minHeight: 56, borderColor: ds.line2, borderRadius: '12px', fontSize: 16, px: 1, fontWeight: 700, ...ring } as const;
  const sendFirst = !!payBlocked && (!!tableFooter?.basket || !!onSend);

  // Yeni eklenen kalem görünür kalsın.
  useEffect(() => {
    const el = listRef.current;
    if (!el || !selectedLineId) return;
    const row = [...el.querySelectorAll<HTMLElement>('[data-line]')].find((n) => n.dataset.line === selectedLineId);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedLineId, lines.length]);

  return (
    <Box
      component="aside"
      aria-label="Adisyon"
      data-ticket-tools-open={toolsOpen}
      sx={{
        '&[data-ticket-tools-open="false"] [data-ticket-secondary]': { display: 'none' },
        minHeight: 0,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: ds.surface, color: ds.ink,
        borderLeft: { md: '1px solid '+ds.line },
        px: { xs: 1.5, lg: 2, xl: 3 },
        containerType: 'inline-size', containerName: 'receipt',
      }}
    >
      {/* Adisyon uzadığında ödeme bölümü masaüstünde görünür kalsın. */}
      <Box sx={{ display: { xs: 'contents', md: 'flex' }, flexDirection: 'column', minHeight: 0, flex: 1, overflowY: 'auto' }}>
      <Stack direction="row" alignItems="center" gap={0.5} sx={{ pt: { xs: 1.5, lg: 2.5 }, pb: 0.5, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 104 }}>
          <Typography component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 'clamp(21px, 7.4cqw, 29px)', letterSpacing: '-.04em', lineHeight: 1.2, overflowWrap: 'anywhere' }}>
            {showTableName && tableName && title ? <>
              {tableName}<Box component="span" sx={{ color: ds.ink2, fontSize: '0.62em', fontWeight: 500, letterSpacing: 0 }}>{title.slice(tableName.length)}</Box>
            </> : title ?? (ticket?.number ? `${t('Adisyon', 'Ticket')} #${ticket.number}` : t('Yeni satış', 'New sale'))}
          </Typography>
          {orderType && <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" sx={{ color: ds.ink2, fontSize: 13, mt: 0.25 }}>
            <span>{t('Adisyon', 'Ticket')} · {qtyText(ticket?.itemCount ?? 0)} {t('ürün', 'items')}</span>
            {ticket?.status === 'OPEN' && <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5,
              '&::before': { content: '""', width: 7, height: 7, borderRadius: '50%', bgcolor: ds.good } }}>
              {t('Açık', 'Open')}
            </Box>}
          </Stack>}
          {!orderType && (ticket?.number ? (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.3 }}>
              {t('Açılış', 'Opened')} {branchTime(ticket.openedAt, timeZone)} · {qtyText(ticket.itemCount)} {t('ürün', 'items')}
              {ticket.lastOrderAt ? ` · son sipariş ${sinceText(minutesSince(ticket.lastOrderAt, Date.now()))}` : ''}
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
      {orderType && <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap"
        sx={{ pb: 0.75, fontSize: 12, color: ds.ink2, lineHeight: 1.3 }}>
        <Button onClick={onCustomer} disabled={locked} aria-label={ticket?.customerLabel ? `Müşteri: ${ticket.customerLabel}` : t('Müşteri ekle', 'Add customer')} startIcon={<PersonAddAlt1OutlinedIcon />}
          sx={{ minHeight: 44, px: 1, bgcolor: ds.surface2, color: ds.ink, borderRadius: '10px', fontSize: 13, textAlign: 'left', overflowWrap: 'anywhere',
            '& .MuiButton-startIcon': { mx: 0, mr: 0.75 } }}>
          {ticket?.customerLabel || t('Müşteri ekle', 'Add customer')}
        </Button>
        <span title={t('Sipariş tipi', 'Order type')}>{orderType}</span>
        {ticket?.openedAt && <span><span>{t('Açılış saati', 'Opened')}</span> {branchTime(ticket.openedAt, timeZone)}</span>}
        {ticket?.lastOrderAt && <span>{t('Son sipariş', 'Last order')} · {sinceText(minutesSince(ticket.lastOrderAt, Date.now()))}</span>}
      </Stack>}
      <Box id={toolsId} hidden={!toolsOpen} sx={{ bgcolor: ds.surface2, px: 1.5, pb: 1, borderBottom: `1px solid ${ds.line}` }}>
        <Stack direction="row" alignItems="center" gap={0.5} flexWrap="wrap">
          {!orderType && (<Button size="small" onClick={onCustomer} disabled={locked} sx={{ minHeight: 44 }}
            startIcon={ticket?.customerLabel ? <PersonOutlineIcon /> : <PersonAddAlt1OutlinedIcon />}
            aria-label={ticket?.customerLabel ? `Müşteri: ${ticket.customerLabel}` : 'Müşteri ekle'}>
            {ticket?.customerLabel ?? t('Müşteri ekle', 'Add customer')}
          </Button>)}
          {onLoyalty && <IconButton aria-label={t('Sadakat kullan', 'Use loyalty')} aria-haspopup="dialog"
            disabled={locked || busy || !!offlineHint} onClick={onLoyalty} sx={{ minHeight: 44, minWidth: 44 }}>
            <LoyaltyIcon />
          </IconButton>}
          {headerAction}
          {!tableFooter && <>
            <Button onClick={onHold} disabled={!hasLines || busy} sx={{ minHeight: 44 }}>{t('Beklet', 'Hold')}</Button>
            <Button color="error" onClick={onClear} disabled={!ticket || busy || locked} sx={{ minHeight: 44 }}>{t('Temizle', 'Clear')}</Button>
          </>}
        </Stack>
        {tools}
        {tableFooter && <TableFooter {...tableFooter} layout="tools" />}
        {!!ticket?.promotions?.some(n => n.selected) && <SelectedPromotions notes={ticket.promotions} onOpen={locked ? undefined : onPromotions} />}
        {canPay && !settled && !!otherMethods.length && (
          <Stack direction="row" flexWrap="wrap" gap={0.5} sx={{ mt: 0.5 }}>{otherMethods.map(payButton)}</Stack>
        )}
      </Box>
      {context}
      {separate && hasLines && <Box role="tablist" aria-label={t('Adisyon', 'Ticket')} sx={{
        display: 'flex', gap: 1,
        '& > button': { flex: 1, minHeight: 44, fontSize: 13, color: ds.ink2, borderRadius: 0, borderBottom: '2px solid transparent' },
        '& > button[aria-selected="true"]': { color: ds.ink, borderBottomColor: ds.button },
      }}>
        {!!basket.length && !!history && <Button role="tab" color="inherit" aria-selected={selectedTab === 'all'} onClick={() => { setTab('all'); onSelectLine(null); }}>{t('Tümü', 'All')}</Button>}
        {(['basket', 'history'] as const).map(key => <Button key={key} role="tab" aria-selected={selectedTab === key}
          color="inherit"
          onClick={() => { setTab(key); onSelectLine(null); }}>
          {key === 'basket' ? t('Sepet', 'Basket') + ' · ' + basket.length : t('Geçmiş', 'History') + ' · ' + history}
        </Button>)}
      </Box>}

      <Box sx={{ flex: 1, minHeight: { xs: 120, md: 128 }, maxHeight: { xs: '34dvh', md: 'none' }, overflow: 'auto', borderTop: `1px solid ${ds.line}` }}>
        {shown.length ? (
          <TicketLines
            shown={shown} selectedLineId={selectedLineId} showImages={showImages} lineImage={lineImage} onEdit={onEdit} isEditable={isEditable}
            locked={locked} unitOf={unitOf} isDraft={isDraft} onLineActions={onLineActions} busy={busy} onVoid={onVoid} onSelectLine={onSelectLine}
            pendingLines={pendingLines} onEditQuantity={onEditQuantity} onQuantity={onQuantity} onNote={onNote} onRemove={onRemove}
            lineTools={lineTools} setLineTools={setLineTools} units={units} setUnits={setUnits} listRef={listRef} lastTap={lastTap} editTimer={editTimer}
          />
        ) : (
          <Box sx={{ height: ticket?.removed?.length ? 'auto' : '100%', minHeight: 120, display: 'grid', placeItems: 'center', textAlign: 'center', px: 3, color: ds.ink3 }}>
            <Box>
              <ReceiptLongOutlinedIcon sx={{ fontSize: 36, color: ds.ink3, mb: 0.5 }} />
              <Typography fontWeight={600} sx={{ color: ds.ink2 }}>
                {awaitingPrices ? t('Bekleyen ürünler fiyat onayından sonra görünür.', 'Pending items will appear after price confirmation.') : hasLines ? (selectedTab === 'basket' ? t('Sepet boş', 'Empty basket') : t('Gönderilmiş ürün yok', 'No sent items')) : t('Adisyon boş', 'Empty ticket')}
              </Typography>
              {!hasLines && !awaitingPrices && <Typography variant="body2">{t('Ürün ekleyin veya barkod okutun.', 'Add an item or scan a barcode.')}</Typography>}
            </Box>
          </Box>
        )}
        {!!ticket?.removed?.length && <RemovedList removed={ticket.removed} />}
        {ticket?.ticketNote && (
          <Box role="note" aria-label="Adisyon notu" sx={{ mx: 1, mt: 1, px: 1.5, py: 1, borderRadius: '8px', bgcolor: ds.surface2, color: ds.ink2, fontSize: 14, whiteSpace: 'pre-wrap' }}>
            <Box component="span" sx={{ fontWeight: 700, mr: 0.75 }}>
              Not:
            </Box>
            {ticket.ticketNote}
          </Box>
        )}
      </Box>

      </Box>
      <Box sx={{ flexShrink: 0, containerName: 'checkout', containerType: 'inline-size',
        '& .MuiButton-root': { borderRadius: '12px', lineHeight: 1.2 },
        '@container checkout (max-width: 352px)': { '& .MuiButton-endIcon': { display: 'none' } },
        maxHeight: { md: '54%' }, overflowY: 'auto', pt: 1.5, borderTop: '1px dashed '+ds.line2, pb: { xs: 'max(16px, env(safe-area-inset-bottom))', lg: 2.5 } }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ gap: 1, mb: 1.25 }}>
          <ButtonBase onClick={() => setBreakdownOpen(o => !o)} aria-label={t('Toplam dökümü', 'Total breakdown')}
            disabled={unverified} aria-expanded={!unverified && breakdownOpen} aria-controls={breakdownId}
            sx={{ color: ds.ink, minHeight: 44, gap: 0.5, borderRadius: 1, fontSize: 18, fontWeight: 700, ...ring }}>
            {estimate ? t('Tahmini toplam', 'Estimated total') : t('Toplam', 'Total')}
            {unverified ? null : breakdownOpen ? <ExpandLessIcon fontSize="small" aria-hidden /> : <ExpandMoreIcon fontSize="small" aria-hidden />}
          </ButtonBase>
          <Typography aria-label="Toplam" aria-live="polite" sx={{ ...displayNumberSx, color: ds.ink, fontWeight: 800, letterSpacing: '-.045em', fontSize: { xs: 25, md: 29 }, lineHeight: 1.1,
            textAlign: 'right', overflowWrap: 'anywhere', minWidth: 0,
            ...(fmtMoney(total).length > 10 && { fontSize: 'clamp(19px, 7.5cqw, 28px)' }) }}>
            {unverified && !estimate ? '—' : fmtMoney(total)}
          </Typography>
        </Stack>
        {!!cut?.length && (
          <Typography role="status" sx={{ fontSize: 13, fontWeight: 600, color: ds.warn, mt: -0.75, mb: 1 }}>
            {cut.map((n) => n.name).join(', ')}: {t('bağlantı yokken uygulanmaz', 'not applied while offline')}
          </Typography>
        )}
        <Box id={breakdownId} hidden={unverified || !breakdownOpen} sx={{ mb: 1 }}>
          {ticket && hasAdjustments(ticket) ? <TotalsBreakdown ticket={ticket} /> : (
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, '& dt': { color: ds.ink2 }, '& dd': { m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }}>
              <Typography component="dt" variant="body2">{t('Ara toplam (KDV hariç)', 'Subtotal before VAT')}</Typography>
              <Typography component="dd" variant="body2">{fmtMoney(total - tax)}</Typography>
              <Typography component="dt" variant="body2">{t('KDV (dahil)', 'VAT')}</Typography>
              <Typography component="dd" variant="body2" aria-label="KDV">{fmtMoney(tax)}</Typography>
            </Box>
          )}
        </Box>
        {partlyPaid && canPay && (
          <Box role="status" aria-live="polite" sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1, py: 0.75, borderTop: `1px solid ${ds.line}`, fontVariantNumeric: 'tabular-nums' }}>
            <Typography variant="body2" aria-label="Ödenen">
              Ödenen <b>{fmtMoney(paid)}</b>
              {pending ? ` · bekleyen ${fmtMoney(pending)}` : ''}
            </Typography>
            <Typography variant="body2" aria-label="Kalan" sx={{ color: remaining ? ds.ink : ds.good, fontWeight: 700 }}>
              Kalan {ticket?.localPriceIssue ? '—' : fmtMoney(remaining)}
            </Typography>
          </Box>
        )}
        {settled && pending === 0 && paid > 0 && <PaidOpenWarning onPayments={canPay ? onPayScreen : undefined} disabled={busy || locked || !!offlineHint} />}
        {hasLines && payBlocked && <Typography variant="body2" role="note" sx={{ color: ds.warn, mb: 1 }}>{payBlocked}</Typography>}
        {canPay && !settled && (!!fastMethods.length || onSplit) && <Stack direction="row" gap={0.75} sx={{ mb: 1, '& .MuiButton-endIcon': { display: 'none' } }}>
          {fastMethods.map(payButton)}
          {onSplit && <Button variant="outlined" color="inherit" startIcon={<CallSplitIcon />} onClick={onSplit}
            disabled={!ticket?.id || !hasLines || busy || locked || (!!offlineHint && !offlineSplit) || !!payBlocked}
            aria-description={offlineSplit ? t('Kalanı eşit böl ve nakit al', 'Split the balance into equal cash payments') : undefined}
            sx={{ bgcolor: ds.surface, minHeight: 48, px: 0.5, minWidth: 0, flex: 1, borderColor: ds.line2 }}>{t('Böl', 'Split')}</Button>}
        </Stack>}
        {tableFooter && sendHint && <Typography id={sendHintId} variant="body2" sx={{ color: ds.warn, mb: 1 }}>{sendHint}</Typography>}
        <Stack direction="row" gap={0.75} sx={{ '& > *':  { flex: 1, minWidth: 0 } }}>
          {tableFooter ? <TableFooter {...tableFooter} hintId={sendHint ? sendHintId : undefined} layout="primary" emphasize={!canPay || sendFirst} /> : (
            onSend && <Button variant={!canPay || sendFirst ? 'contained' : 'outlined'} color="inherit" onClick={onSend} startIcon={<SendOutlinedIcon />}
              disabled={busy || locked} aria-label={t('Adisyona ekle', 'Add to ticket')}
              sx={!canPay || sendFirst ? primary : secondary}>
              {t('Siparişi gönder', 'Send order')}
            </Button>
          )}
          {canPay && (settled && onCloseTicket ? (
            <Button variant="contained" onClick={onCloseTicket} disabled={busy || locked || pending > 0 || !!offlineHint || ticket?.canClose === false} sx={primary}>
              {t('Adisyonu kapat', 'Close ticket')}
            </Button>
          ) : onPayScreen ? (
            <Button variant={sendFirst ? 'outlined' : 'contained'} color={sendFirst ? 'inherit' : 'primary'}
              disabled={!ticket?.id || !hasLines || busy || locked || !!offlineHint} onClick={onPayScreen}
              aria-label={t('Ödeme ekranı', 'Payment screen')} aria-keyshortcuts="F7" sx={sendFirst ? secondary : primary} endIcon={<Kbd>F7</Kbd>}>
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
  shown, selectedLineId, showImages, lineImage, onEdit, isEditable, locked, unitOf, isDraft, onLineActions, busy, onVoid,
  onSelectLine, pendingLines, onEditQuantity, onQuantity, onNote, onRemove, lineTools, setLineTools, units, setUnits,
  listRef, lastTap, editTimer,
}: {
  shown: ViewLine[];
  selectedLineId: string | null;
  showImages?: boolean;
  lineImage?(id: string): string | null | undefined;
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
  lineTools: string | undefined;
  setLineTools(id: string | undefined): void;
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

    <Box component="ul" ref={listRef} aria-label="Kalemler" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {shown.map((l) => {
        const photo = showImages && l.menuItemId ? lineImage?.(l.menuItemId) : undefined;
        const demo = showImages && !photo ? demoImagePosition(l.name) : undefined;
        const selected = l.id === selectedLineId;
        const editable = !!onEdit && !!isEditable?.(l) && !l.pending && !locked;
        const rows = childRows(l.children ?? []);
        const summary = rows.map((r) => r.text).join(', ');
        const unit = unitOf?.(l) ?? 'PIECE';
        const isKg = unit === 'KG';
        // M26: konaklama kalemi gece birimiyle (miktar tam sayı).
        const nights = unit === 'LODGING';
        const qtyLabel = isKg ? quantityText(l.quantity, 'KG') : `${qtyText(l.quantity)} ${nights ? 'gece' : 'adet'}`;
        const opsText = lineOpsText(l);
        const sentLine = !!isDraft && !l.pending && !isDraft(l);
        return (
          <LineItem
            key={l.id}
            id={l.id}
            selected={selected}
            pending={!!l.pending}
            onLongPress={onLineActions && !l.pending && !locked ? () => onLineActions(l) : undefined}
            sx={{
              display: 'grid',
              gridTemplateColumns: photo || demo ? 'auto minmax(0, 1fr) fit-content(38%)' : 'minmax(0, 1fr) fit-content(38%)',
              alignItems: 'center', columnGap: 1.25, rowGap: 0.5,
              py: { xs: 1, lg: 1.5 },
              borderBottom: '1px solid '+ds.line,
              minWidth: 0, overflowWrap: 'anywhere',
              ...(selected && { boxShadow: `inset 3px 0 0 ${ds.button}`, pl: 1, bgcolor: ds.accentSoft }),
              opacity: l.pending ? 0.6 : 1,
            }}
          >
            {(photo || demo) && <Box aria-hidden sx={{
              gridRow: '1 / 3', width: 'clamp(40px, 15cqw, 54px)', aspectRatio: '1',
              borderRadius: '9px', overflow: 'hidden', bgcolor: ds.surface2,
              display: 'grid', placeItems: 'center', color: ds.ink2,
              ...(demo && { backgroundImage: 'url(/demo-menu.webp)', backgroundSize: '400% 200%', backgroundPosition: demo }),
            }}>
              {photo && <>
                <Box component="img" alt="" src={imageSrc(photo)} key={photo}
                  onError={event => { event.currentTarget.hidden = true; }}
                  sx={{ width: '100%', height: '100%', objectFit: 'cover', gridArea: '1/1', '&:not([hidden]) + svg': { display: 'none' } }} />
                <ReceiptLongOutlinedIcon fontSize="small" />
              </>}
            </Box>}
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
                if (editable) {
                  onSelectLine(l.id);
                  // İkinci dokunuşta düzenleme penceresi iptal kararının önüne geçmesin.
                  if (onVoid) editTimer.current = setTimeout(() => onEdit!(l), 350);
                  else onEdit!(l);
                } else onSelectLine(selected ? null : l.id);
              }}
              disabled={l.pending || locked}
              aria-label={`${l.name}, ${qtyLabel}, ${fmtMoney(shownTotal(l))}${l.queued ? ', kuyrukta' : ''}${opsText ? `, ${opsText}` : ''}${summary ? `, ${summary}` : ''}${l.note ? `, not: ${l.note}` : ''}${selected ? ' (seçili)' : ''}${editable ? ', düzenlemek için dokunun' : ''}`}
              sx={{ justifyContent: 'flex-start', textAlign: 'left', minHeight: 44, borderRadius: '8px', display: 'block', ...ring }}
            >
              <Typography fontWeight={600} sx={{ fontSize: 16, lineHeight: 1.25, letterSpacing: '-.02em', overflowWrap: 'anywhere' }}>
                {l.name}
                {editable && <EditOutlinedIcon aria-hidden sx={{ ml: 0.5, fontSize: 15, color: ds.ink2, verticalAlign: '-2px' }} />}
                {l.sent && <SentMark />}
                {l.queued && <QueuedBadge />}
              </Typography>
              {pendingLines?.includes(l.id) && <Typography component="span" color="warning.main" fontWeight={700}>{t('Onay bekliyor', 'Pending approval')}</Typography>}
              <LineBadges line={l} />
              {rows.length > 0 && (
                <Box component="span" sx={{ display: 'block', mt: 0.25 }}>
                  {rows.map((r, i) => (
                    <Box
                      component="span"
                      key={i}
                      sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, pl: 1 + r.depth * 1.5, fontSize: 13, lineHeight: 1.45, color: r.depth ? ds.ink3 : ds.ink2 }}
                    >
                      <span>{r.text}</span>
                      {r.amount > 0 && <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', flex: 'none' }}>{fmtMoney(r.amount)}</Box>}
                    </Box>
                  ))}
                </Box>
              )}
              {l.note && (
                <Box component="span" sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5, mt: 0.25, pl: 1, fontSize: 13, color: ds.ink2 }}>
                  <StickyNote2OutlinedIcon sx={{ fontSize: 15, mt: '2px' }} aria-hidden />
                  <span>{l.note}</span>
                </Box>
              )}
              <Typography variant="body2" sx={{ mt: 0.25, color: ds.ink2, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                {isKg ? quantityText(l.quantity, 'KG') : nights ? qtyLabel : qtyText(l.quantity)} × {fmtMoney(shownUnitPrice(l))}
                {l.pending ? ' · gönderiliyor' : ''}
              </Typography>
            </ButtonBase>
            <Typography component="div" sx={{ ...displayNumberSx, fontSize: 16, fontWeight: 600, textAlign: 'right', alignSelf: 'start', pt: 0.75 }}>
              <LineAmount line={l} />
            </Typography>
            <Stack direction="row" alignItems="center" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ gridColumn: '-3 / -1', minWidth: 0,
              '& > button:not(:disabled)': { color: ds.ink }, '& button': { minHeight: 44, flexShrink: 0 } }}>
              {isKg ? (
                <Button
                  variant="outlined"
                  color="inherit"
                  startIcon={<ScaleOutlinedIcon />}
                  disabled={l.pending || locked || !onEditQuantity}
                  onClick={() => onEditQuantity?.(l)}
                  aria-label={`${l.name} miktarını düzenle (${qtyLabel})`}
                  sx={{ minHeight: 44, borderColor: ds.line2, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                >
                  {qtyLabel}
                </Button>
              ) : (
                <>
                  <IconButton aria-label={`${l.name} ${nights ? 'gece sayısını' : 'adedini'} azalt`} disabled={l.pending || locked} onClick={() => onQuantity(l, -1)} sx={qtyBtn(ds.line2)}>
                    <RemoveIcon fontSize="small" />
                  </IconButton>
                  <Typography aria-hidden sx={{ minWidth: 26, textAlign: 'center', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {nights ? qtyLabel : qtyText(l.quantity)}
                  </Typography>
                  <IconButton aria-label={`${l.name} ${nights ? 'gece sayısını' : 'adedini'} artır`} disabled={l.pending || locked} onClick={() => onQuantity(l, 1)} sx={qtyBtn(ds.line2)}>
                    <AddIcon fontSize="small" />
                  </IconButton>
                </>
              )}
              <Box sx={{ flex: 1 }} />
              <IconButton aria-label={`${l.name} araçları`} aria-expanded={lineTools === l.id} disabled={l.pending || locked}
                onClick={() => setLineTools(lineTools === l.id ? undefined : l.id)} sx={{ width: 44, height: 44, color: ds.ink2 }}>
                <MoreHorizIcon />
              </IconButton>
            </Stack>
            {lineTools === l.id && <Stack direction="row" gap={0.5} flexWrap="wrap" sx={{ gridColumn: '1 / -1' }}>
              {onVoid && !isKg && Number.isInteger(l.quantity) && l.quantity > 1 &&
                <Button size="small" aria-expanded={units === l.id} onClick={() => setUnits(units === l.id ? undefined : l.id)}>{t('Tek tek', 'Units')}</Button>}
              {onNote && (
                <IconButton aria-label={`${l.name} notu`} disabled={l.pending || locked} onClick={() => onNote(l)} sx={{ width: 44, height: 44, color: l.note ? ds.accent : ds.ink2 }}>
                  <StickyNote2OutlinedIcon />
                </IconButton>
              )}
              {editable && (
                <IconButton aria-label={`${l.name} seçimlerini düzenle`} onClick={() => onEdit!(l)} sx={{ width: 44, height: 44, color: ds.ink2 }}>
                  <TuneIcon />
                </IconButton>
              )}
              {onLineActions && (
                <IconButton aria-label={`${l.name} işlemleri`} aria-haspopup="dialog" aria-keyshortcuts={selected ? 'F4' : undefined} disabled={l.pending || locked} onClick={() => onLineActions(l)} sx={{ width: 44, height: 44, color: ds.ink2 }}>
                  <MoreHorizIcon />
                </IconButton>
              )}
              <IconButton aria-label={sentLine ? `${l.name} kalemini iptal et` : `${l.name} kalemini sil`} disabled={l.pending || locked} onClick={() => onRemove(l)} sx={{ width: 44, height: 44, color: ds.crit }}>
                <DeleteOutlineIcon />
              </IconButton>
            </Stack>}
            {lineTools === l.id && units === l.id && onVoid && <UnitList line={l} disabled={busy || locked || !!l.pending} onVoid={() => onVoid(l, 1)} />}
          </LineItem>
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
const sinceText = (min: number | null) => (min === null ? '' : min < 1 ? 'az önce' : `${durationText(min)} önce`);

/** POS-4: ikram, indirim ya da servis ücreti var (toplam dökümü gösterilir). */
const hasAdjustments = (t: TicketView) => t.subtotal !== undefined && !!((t.treatTotal ?? 0) || (t.discountTotal ?? 0) || (t.serviceChargeTotal ?? 0) || (t.promoTotal ?? 0) || t.promotions?.length);

const qtyBtn = (border: string) => ({ border: `1px solid ${border}`, borderRadius: '50%', width: 44, height: 44 });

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
