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
import BoltIcon from '@mui/icons-material/Bolt';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Box, Button, ButtonBase, IconButton, Stack, type SxProps, type Theme, Typography } from '@mui/material';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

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

/** Kısa ekran (tablet yatay, 768 px): döküm katlanır, seçili olmayan kalemin düğmeleri gizlenir. */
export const SHORT_SCREEN = '@media (min-width: 900px) and (max-height: 820px)';

type Method = SalePackage['paymentMethods'][number];

/** F8 nakit, F9 kart: paketteki ilk CASH / CARD. */
export function shortcutMethods(methods: Method[]): { cash?: Method; card?: Method } {
  return { cash: methods.find((m) => m.kind === 'CASH'), card: methods.find((m) => m.kind === 'CARD') };
}


export function TicketPanel({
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
  footer,
  title,
  onLineActions,
  isDraft,
  headerAction,
  offlineHint,
  offlineOk,
  confirmPayment,
  fKeys,
  onPayScreen,
  payBlocked,
  onCloseTicket,
  timeZone,
  onPromotions,
  pendingLines,
}: {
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
  /** Alt düğmeler (verilmezse Beklet / Temizle). */
  footer?: ReactNode;
  /** Başlık ("Masa 3 · #12"); verilmezse adisyon no. */
  title?: string;
  // ---- POS-4 ----
  /** Kalemin işlemleri (ikram, iptal, zayi, indirim, fiyat, taşıma). */
  onLineActions?(line: ViewLine): void;
  /** Gönderilmemiş (taslak) kalem mi; kayda geçmiş kalemi silmek iptal/zayi ister. */
  isDraft?(line: ViewLine): boolean;
  /** Başlıktaki ek düğme (adisyon işlemleri). */
  headerAction?: ReactNode;
  // ---- POS-10a ----
  /** Ödeme şu an alınamaz (internet yok / kuyruk gönderiliyor): düğmeler kapalı, neden yazılı. */
  offlineHint?: string | null;
  /** POS-10b: kesikken bu yöntemle ödeme kuyruğa yazılabilir (nakit; ayarla kart "sonra eşle"): düğmesi `offlineHint`e rağmen açık. */
  offlineOk?(m: Method | null): boolean;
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
  // ---- POS-4b ----
  /** Seçili kampanya rozetine dokununca (Kampanya / kupon penceresi). */
  onPromotions?(): void;
  pendingLines?: string[];
}) {
  const { t } = useLanguage();
  const locked = readOnly;
  const ds = useDs();
  const ring = useFocusRing();
  const lines = ticket?.lines ?? [];
  const [tab, setTab] = useState<'basket' | 'history' | 'all'>();
  const [units, setUnits] = useState<string>();
  const draft = (l: ViewLine) => !l.sent;
  const basket = lines.filter(draft);
  const history = lines.length - basket.length;
  const selectedTab = tab ?? (basket.length && history ? 'all' : basket.length ? 'basket' : 'history');
  const separate = lines.some(l => l.sent !== undefined || l.queued);
  const shown = separate && selectedTab !== 'all' ? lines.filter(l => !!draft(l) === (selectedTab === 'basket')) : lines;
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
  const total = ticket?.total ?? 0;
  const tax = ticket?.taxTotal ?? 0;
  // D1-4: yöntemler paketteki (panelde sıralanan) sırayla; D1-10: kısayol tuşları yönteme göre.
  const keys = fKeys ? new Map([...fKeys].map(([k, m]) => [m.id, k])) : methodKeys(methods);
  const sorted = methods;
  // POS-5: kısmi ödeme sonrası ödenen ve kalan.
  const paid = ticket?.paidTotal ?? 0;
  const pending = ticket?.pendingTotal ?? 0;
  const remaining = ticket ? (typeof ticket.remaining === 'number' ? Math.max(0, ticket.remaining) : Math.max(0, total - paid - pending)) : 0;
  const partlyPaid = paid > 0 || pending > 0;
  // Kalan 0: ödeme alınmış ya da tamamı ikram/indirimli (0 ₺ ile kapanır; yalnız POS-5 sunucusunda).
  const settled = !!ticket && ticket.status === 'OPEN' && hasLines && remaining === 0 && (partlyPaid || (total === 0 && typeof ticket.remaining === 'number'));
  const listRef = useRef<HTMLUListElement>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const breakdownId = useId();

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
      sx={{
        minHeight: 0,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: ds.surface,
        borderLeft: { md: `1px solid ${ds.line}` },
        borderTop: { xs: `1px solid ${ds.line}`, md: 0 },
      }}
    >
      {/* Adisyon uzadığında ödeme bölümü masaüstünde görünür kalsın. */}
      <Box sx={{ display: { xs: 'contents', md: 'flex' }, flexDirection: 'column', minHeight: 0, flex: 1, overflowY: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pt: 1.5, pb: 1, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 104 }}>
          <Typography component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 18 }} noWrap>
          {title ?? (ticket?.number ? `${t('Adisyon', 'Ticket')} #${ticket.number}` : t('Yeni satış', 'New sale'))}
          </Typography>
          {/* D1-8 (A·S-07): açılış saati ve ürün adedi */}
          {ticket?.number ? (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.3 }}>
              {t('Açılış', 'Opened')} {branchTime(ticket.openedAt, timeZone)} · {qtyText(ticket.itemCount)} {t('ürün', 'items')}
              {ticket.lastOrderAt ? ` · son sipariş ${sinceText(minutesSince(ticket.lastOrderAt, Date.now()))}` : ''}
            </Typography>
          ) : hasLines ? (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.3 }}>
              {qtyText(ticket?.itemCount ?? 0)} {t('ürün', 'items')}
            </Typography>
          ) : null}
        </Box>
        <Button
          size="small"
          onClick={onCustomer}
          disabled={locked}
          startIcon={ticket?.customerLabel ? <PersonOutlineIcon /> : <PersonAddAlt1OutlinedIcon />}
          aria-label={ticket?.customerLabel ? `Müşteri: ${ticket.customerLabel}` : 'Müşteri ekle'}
          sx={{ color: ticket?.customerLabel ? ds.accent : ds.ink2, maxWidth: 220, minHeight: 44 }}
        >
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {ticket?.customerLabel ?? t('Müşteri ekle', 'Add customer')}
          </Box>
        </Button>
        {onLoyalty && <IconButton aria-label={t('Sadakat kullan', 'Use loyalty')} aria-haspopup="dialog" disabled={locked || busy || !!offlineHint} onClick={onLoyalty} sx={{ minHeight: 44, minWidth: 44 }}>
          <LoyaltyIcon />
        </IconButton>}
        {headerAction}
      </Stack>
      {context}
      {separate && <Box role="tablist" aria-label={t('Adisyon', 'Ticket')} sx={{ display: 'flex', px: 1, gap: 1 }}>
        {!!basket.length && !!history && <Button role="tab" aria-selected={selectedTab === 'all'} onClick={() => { setTab('all'); onSelectLine(null); }}>{t('Tümü', 'All')}</Button>}
        {(['basket', 'history'] as const).map(key => <Button key={key} role="tab" aria-selected={selectedTab === key}
          color={key === 'basket' ? 'warning' : 'inherit'} variant={selectedTab === key ? 'outlined' : 'text'}
          sx={{ flex: 1, minHeight: 48, bgcolor: key === 'basket' && basket.length ? ds.warnSoft : undefined }}
          onClick={() => { setTab(key); onSelectLine(null); }}>
          {key === 'basket' ? t('Sepet', 'Basket') + ' · ' + basket.length : t('Geçmiş', 'History') + ' · ' + history}
        </Button>)}
      </Box>}
      {!!ticket?.promotions?.some((n) => n.selected) && <SelectedPromotions notes={ticket.promotions} onOpen={locked ? undefined : onPromotions} />}

      <Box sx={{ flex: 1, minHeight: { xs: 120, md: 128 }, maxHeight: { xs: '34dvh', md: 'none' }, overflow: 'auto', borderTop: `1px solid ${ds.line}` }}>
        {shown.length ? (
          <Box component="ul" ref={listRef} aria-label="Kalemler" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {shown.map((l) => {
              const selected = l.id === selectedLineId;
              const editable = !!onEdit && !!isEditable?.(l) && !l.pending && !locked;
              const rows = childRows(l.children ?? []);
              const summary = rows.map((r) => r.text).join(', ');
              const unit = unitOf?.(l) ?? 'PIECE';
              const isKg = unit === 'KG';
              const qtyLabel = isKg ? quantityText(l.quantity, 'KG') : `${qtyText(l.quantity)} adet`;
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
                    gridTemplateColumns: 'minmax(0, 1fr) auto',
                    alignItems: 'center',
                    gap: 0.5,
                    px: 1.5,
                    py: 1,
                    borderBottom: `1px solid ${ds.line}`,
                    bgcolor: selected ? ds.accentSoft : separate && draft(l) ? ds.warnSoft : 'transparent',
                    boxShadow: selected ? `inset 3px 0 0 ${ds.accent}` : 'none',
                    opacity: l.pending ? 0.6 : 1,
                    // Kısa ekranda seçili olmayan kalemin düğme satırı gizlenir (dokununca seçilir; uzun basış menüyü açar).
                    ...(selected ? {} : { [SHORT_SCREEN]: { '& [data-line-controls]': { display: 'none' } } }),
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
                      if (editable) {
                        onSelectLine(l.id);
                        // İkinci dokunuşta düzenleme penceresi iptal kararının önüne geçmesin.
                        if (onVoid) editTimer.current = setTimeout(() => onEdit!(l), 350);
                        else onEdit!(l);
                      } else onSelectLine(selected ? null : l.id);
                    }}
                    disabled={l.pending || locked}
                    aria-label={`${l.name}, ${qtyLabel}, ${fmtMoney(shownTotal(l))}${l.queued ? ', kuyrukta' : ''}${opsText ? `, ${opsText}` : ''}${summary ? `, ${summary}` : ''}${l.note ? `, not: ${l.note}` : ''}${selected ? ' (seçili)' : ''}${editable ? ', düzenlemek için dokunun' : ''}`}
                    sx={{ justifyContent: 'flex-start', textAlign: 'left', minHeight: 44, borderRadius: '8px', px: 0.5, display: 'block', ...ring }}
                  >
                    <Typography fontWeight={600} sx={{ lineHeight: 1.25 }}>
                      {l.name}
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
                      <Box component="span" sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5, mt: 0.25, pl: 1, fontSize: 13, fontStyle: 'italic', color: ds.ink2 }}>
                        <StickyNote2OutlinedIcon sx={{ fontSize: 15, mt: '2px' }} aria-hidden />
                        <span>{l.note}</span>
                      </Box>
                    )}
                    <Typography variant="body2" sx={{ color: ds.ink3, fontVariantNumeric: 'tabular-nums' }}>
                      {isKg ? quantityText(l.quantity, 'KG') : qtyText(l.quantity)} × {fmtMoney(shownUnitPrice(l))}
                      {l.pending ? ' · gönderiliyor' : ''}
                    </Typography>
                  </ButtonBase>
                  <Typography component="div" sx={{ ...displayNumberSx, fontSize: 16, fontWeight: 600, textAlign: 'right', alignSelf: 'start', pt: 0.75 }}>
                    <LineAmount line={l} />
                  </Typography>
                  <Stack data-line-controls direction="row" alignItems="center" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ gridColumn: '1 / -1', minWidth: 0, '& button': { minHeight: 44, flexShrink: 0 } }}>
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
                        <IconButton aria-label={`${l.name} adedini azalt`} disabled={l.pending || locked} onClick={() => onQuantity(l, -1)} sx={qtyBtn(ds.line2)}>
                          <RemoveIcon fontSize="small" />
                        </IconButton>
                        <Typography aria-hidden sx={{ minWidth: 36, textAlign: 'center', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {qtyText(l.quantity)}
                        </Typography>
                        <IconButton aria-label={`${l.name} adedini artır`} disabled={l.pending || locked} onClick={() => onQuantity(l, 1)} sx={qtyBtn(ds.line2)}>
                          <AddIcon fontSize="small" />
                        </IconButton>
                      </>
                    )}
                    {onVoid && !isKg && Number.isInteger(l.quantity) && l.quantity > 1 &&
                      <Button size="small" aria-expanded={units === l.id} onClick={() => setUnits(units === l.id ? undefined : l.id)}>{t('Tek tek', 'Units')}</Button>}
                    <Box sx={{ flex: 1 }} />
                    {selected && (
                      // Dokunulabilir görünmesin diye düz yazı (kısayollar düğmelerde aria-keyshortcuts ile).
                      <Typography aria-hidden variant="caption" sx={{ color: ds.ink3, display: { xs: 'none', lg: 'block' }, mr: 0.5, whiteSpace: 'nowrap', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' }}>
                        + − Del{onLineActions ? ' F4' : ''}
                      </Typography>
                    )}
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
                  </Stack>
                  {units === l.id && onVoid && <UnitList line={l} disabled={busy || locked || !!l.pending} onVoid={() => onVoid(l, 1)} />}
                </LineItem>
              );
            })}
          </Box>
        ) : (
          <Box sx={{ height: ticket?.removed?.length ? 'auto' : '100%', minHeight: 120, display: 'grid', placeItems: 'center', textAlign: 'center', px: 3, color: ds.ink3 }}>
            <Box>
              <Typography fontWeight={600} sx={{ color: ds.ink2 }}>
                {hasLines ? (selectedTab === 'basket' ? t('Sepet boş', 'Empty basket') : t('Gönderilmiş ürün yok', 'No sent items')) : t('Adisyon boş', 'Empty ticket')}
              </Typography>
              <Typography variant="body2">{t('Ürüne dokunun ya da barkod okutun.', 'Tap a product or scan a barcode.')}</Typography>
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
      <Box sx={{ flexShrink: 0, maxHeight: { md: '54%' }, overflowY: 'auto', borderTop: `1px solid ${ds.line2}`, px: 2, pt: 1.5, bgcolor: ds.surface2, pb: { xs: 'max(16px, env(safe-area-inset-bottom))', md: 2 } }}>
        {/* Kısa ekranda döküm katlanır: "Döküm ▾" ile açılır. */}
        <ButtonBase
          onClick={() => setBreakdownOpen((o) => !o)}
          aria-expanded={breakdownOpen}
          aria-controls={breakdownId}
          sx={{ display: 'none', [SHORT_SCREEN]: { display: 'inline-flex' }, minHeight: 44, gap: 0.5, px: 0.5, ml: -0.5, borderRadius: '8px', color: ds.ink2, fontSize: 14, fontWeight: 600, ...ring }}
        >
          {t('Döküm', 'Breakdown')}{ticket && hasAdjustments(ticket) ? ' (indirim, servis)' : ''}
          {breakdownOpen ? <ExpandLessIcon fontSize="small" aria-hidden /> : <ExpandMoreIcon fontSize="small" aria-hidden />}
        </ButtonBase>
        <Box id={breakdownId} sx={breakdownOpen ? undefined : ({ [SHORT_SCREEN]: { display: 'none' } } as SxProps<Theme>)}>
          {ticket && hasAdjustments(ticket) ? (
            <TotalsBreakdown ticket={ticket} />
          ) : (
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, '& dt': { color: ds.ink2 }, '& dd': { m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }}>
              <Typography component="dt" variant="body2">
                {t('Ara toplam (KDV hariç)', 'Subtotal before VAT')}
              </Typography>
              <Typography component="dd" variant="body2">
                {fmtMoney(total - tax)}
              </Typography>
              <Typography component="dt" variant="body2">
                {t('KDV (dahil)', 'VAT')}
              </Typography>
              <Typography component="dd" variant="body2" aria-label="KDV">
                {fmtMoney(tax)}
              </Typography>
            </Box>
          )}
        </Box>
        <Stack direction="row" alignItems="baseline" justifyContent="space-between" sx={{ mt: 1, mb: 1.5, [SHORT_SCREEN]: { mt: 0, mb: 1 } }}>
          <Typography sx={{ fontWeight: 700, letterSpacing: '0.06em', fontSize: 13, color: ds.ink2 }}>{t('TOPLAM', 'TOTAL')}</Typography>
          <Typography aria-label="Toplam" aria-live="polite" sx={{ ...displayNumberSx, fontSize: { xs: 32, md: 38 }, lineHeight: 1.1, [SHORT_SCREEN]: { fontSize: 30 } }}>
            {fmtMoney(total)}
          </Typography>
        </Stack>

        {partlyPaid && canPay && (
          <Box role="status" aria-live="polite" sx={{ display: 'flex', justifyContent: 'space-between', mb: 1, px: 1, py: 0.75, borderRadius: '8px', bgcolor: ds.surface, border: `1px solid ${ds.line}`, fontVariantNumeric: 'tabular-nums' }}>
            <Typography variant="body2" aria-label="Ödenen">
              Ödenen <b>{fmtMoney(paid)}</b>
              {pending ? ` · bekleyen ${fmtMoney(pending)}` : ''}
            </Typography>
            <Typography variant="body2" aria-label="Kalan" sx={{ color: remaining ? ds.crit : ds.good, fontWeight: 700 }}>
              Kalan {fmtMoney(remaining)}
            </Typography>
          </Box>
        )}
        {settled && pending === 0 && paid > 0 && <PaidOpenWarning />}
        {!canPay ? (
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 0.5 }}>
            {t('Bu terminal ödeme almaz. Hesabı isteyin, ödeme kasada alınır.', 'Request the bill here. Take payment at the register.')}
          </Typography>
        ) : settled && onCloseTicket ? (
          <Button variant="contained" color="success" fullWidth onClick={onCloseTicket} disabled={busy || locked || pending > 0 || !!offlineHint} sx={{ minHeight: 56, fontSize: 16, fontWeight: 700 }}>
            {t('Adisyonu kapat', 'Close ticket')}
          </Button>
        ) : methods.length || onPayScreen ? (
          <>
            {hasLines && payBlocked && (
              <Typography variant="body2" role="note" sx={{ color: ds.warn, mb: 0.75 }}>
                {payBlocked}
              </Typography>
            )}
            <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(Math.max(sorted.length, 1), 3)}, minmax(0, 1fr))`, gap: 1 }}>
              {sorted.map((m, i) => {
                const key = keys.get(m.id);
                const fast = !!m.fastPayment && !confirmPayment && !(m.kind === 'CASH' && m.showChangeCalculator !== false);
                const primary = i === 0;
                return (
                  <Button
                    key={m.id}
                    variant={primary ? 'contained' : 'outlined'}
                    color={primary ? 'primary' : 'inherit'}
                    disabled={!hasLines || busy || locked || !!payBlocked || (!!offlineHint && !offlineOk?.(m)) || (partlyPaid && remaining === 0)}
                    onClick={() => onPay(m)}
                    aria-label={`${m.name} ile öde${fast ? ' (tek dokunuşla tam tutar)' : ''}`}
                    startIcon={fast ? <BoltIcon aria-hidden /> : undefined}
                    title={fast ? 'Hızlı ödeme: tutarın tamamı tek dokunuşla alınır' : undefined}
                    aria-keyshortcuts={key}
                    sx={{
                      minHeight: 56,
                      fontSize: 16,
                      fontWeight: 700,
                      justifyContent: 'space-between',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                      px: 1.5,
                      borderColor: primary ? undefined : ds.line2,
                      ...ring,
                    }}
                    endIcon={key ? <Kbd sx={{ ...(primary ? { bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 } : {}), ...(fast ? { display: { xs: 'none', lg: 'inline-flex' } } : {}) }}>{key}</Kbd> : undefined}
                  >
                    <Box component="span" sx={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {m.name}
                    </Box>
                  </Button>
                );
              })}
              {onPayScreen && (
                <Button
                  variant={sorted.length ? 'outlined' : 'contained'}
                  color={sorted.length ? 'inherit' : 'primary'}
                  disabled={!ticket?.id || !hasLines || busy || !!offlineHint}
                  onClick={onPayScreen}
                  aria-label="Ödeme ekranı"
                  aria-keyshortcuts="F7"
                  sx={{ minHeight: 56, fontSize: 16, fontWeight: 700, justifyContent: 'space-between', gridColumn: '1 / -1', borderColor: ds.line2, ...ring }}
                  endIcon={<Kbd>F7</Kbd>}
                >
                  {sorted.length ? t('Böl / diğer', 'Split / other') : t('Ödeme al', 'Take payment')}
                </Button>
              )}
            </Box>
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            Ödeme yöntemi tanımlı değil. Panel › Satış ekranı › Ödeme yöntemleri'nden ekleyin.
          </Typography>
        )}

        {canPay && offlineHint && hasLines && (
          <Typography variant="body2" role="note" sx={{ mt: 1, color: ds.warn, fontWeight: 600, textAlign: 'center' }}>
            {offlineHint}
          </Typography>
        )}
        {footer ?? (
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mt: 1 }}>
            {onSend && <Button sx={{ gridColumn: '1 / -1', minHeight: 48 }} variant="contained" onClick={onSend} disabled={busy || locked}>
              {t('Adisyona ekle', 'Add to ticket')}
            </Button>}
            <Button variant="outlined" color="inherit" onClick={onHold} disabled={!hasLines || busy} sx={{ borderColor: ds.line2, minHeight: 44 }}>
              {t('Beklet', 'Hold')}
            </Button>
            <Button variant="outlined" color="error" onClick={onClear} disabled={!ticket || busy || locked} sx={{ borderColor: ds.line2, minHeight: 44 }}>
              {t('Temizle', 'Clear')}
            </Button>
          </Box>
        )}
      </Box>
    </Box>
  );
}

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

const qtyBtn = (border: string) => ({ border: `1px solid ${border}`, borderRadius: '10px', width: 44, height: 44 });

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
