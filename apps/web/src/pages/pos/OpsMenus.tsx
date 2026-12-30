import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { fillLink, linkAllowed, type TillLink } from '../../lib/tillLinks';
import { canBulk } from './BulkLinesDialog';
import LoyaltyIcon from '@mui/icons-material/Loyalty';
/**
 * POS-4 işlem menüleri: seçili kalemin işlemleri (ikram, iptal, zayi,
 * indirim, fiyat, taşıma) ve adisyonun işlemleri (adisyon indirimi, servis
 * ücreti, masa taşıma, birleştirme, ürün taşıma, kişi sayısı, garson, adisyon
 * iptali, geri al). Yetki yoksa ilgili kural açıkken onay istenebilir.
 */
import { DrawerShortcut } from './kds/TerminalKitchen';
import BadgeOutlinedIcon from '@mui/icons-material/BadgeOutlined';
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import CancelOutlinedIcon from '@mui/icons-material/CancelOutlined';
import CardGiftcardOutlinedIcon from '@mui/icons-material/CardGiftcardOutlined';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import LocalOfferOutlinedIcon from '@mui/icons-material/LocalOfferOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import MergeTypeOutlinedIcon from '@mui/icons-material/MergeTypeOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import PriceChangeOutlinedIcon from '@mui/icons-material/PriceChangeOutlined';
import RoomServiceOutlinedIcon from '@mui/icons-material/RoomServiceOutlined';
import SellOutlinedIcon from '@mui/icons-material/SellOutlined';
import TableRestaurantOutlinedIcon from '@mui/icons-material/TableRestaurantOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import { Alert, Box, Button, ButtonBase, Dialog, DialogContent, DialogTitle, Typography } from '@mui/material';
import { type ReactNode, useId } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { useItemCurrency } from './itemCurrency';
import type { Ticket } from '../../lib/pos';
import { type ApprovalAction, discountLabel, type OpsCan, percentText, type TerminalOps } from '../../lib/posTicketOps';
import { qtyText, shownTotal, type ViewLine } from './ticketModel';
import { useLanguage } from './terminalLanguage';
import { Kbd, useFocusRing } from './ui';

export type LineAction = 'TREAT' | 'UNTREAT' | 'VOID' | 'WASTE' | 'REMOVE' | 'DISCOUNT' | 'REMOVE_DISCOUNT' | 'PRICE' | 'MOVE';
export type TicketAction = 'BULK' | 'ADD_DISCOUNT' | `REMOVE_ONE:${string}` | 'LOYALTY' | 'NOTE' | 'DISCOUNT' | 'REMOVE_DISCOUNT' | 'SERVICE_APPLY' | 'SERVICE_REMOVE' | 'MOVE_TABLE' | 'MERGE' | 'MOVE_LINES' | 'GUESTS' | 'WAITER' | 'CANCEL' | 'UNDO' | 'PROMO' | 'PRICE_MULTI' | 'MOBILE_GIFT';

type Say = ReturnType<typeof useLanguage>['t'];

export interface MenuItem<A> {
  action: A;
  label: string;
  hint?: string;
  icon: ReactNode;
  /** Yetki yok: kilit + "onay gerekir". */
  needsApproval?: boolean;
  /** Kapalı: metin gerekçedir; `true` genel engel (pencerenin başında yazılı). */
  disabled?: string | true | null;
  danger?: boolean;
}

export function ActionGrid<A extends string>({ items, onPick, label }: { items: MenuItem<A>[]; onPick(a: A): void; label: string }) {
  const { t } = useLanguage();
  const ds = useDs();
  const ring = useFocusRing();
  const firstEnabled = items.findIndex((i) => !i.disabled);
  return (
    <Box role="menu" aria-label={label} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }}>
      {items.map((it, i) => {
        const tone = it.danger ? ds.crit : ds.ink;
        const desc = typeof it.disabled === 'string' ? it.disabled : it.disabled ? null : it.needsApproval ? t('Onay iste', 'Request approval') : it.hint;
        return (
          <ButtonBase
            key={it.action}
            role="menuitem"
            autoFocus={i === firstEnabled}
            disabled={!!it.disabled}
            onClick={() => onPick(it.action)}
            aria-label={`${it.label}${it.needsApproval ? ` (${t('yönetici onayı gerekir', 'manager approval required')})` : ''}${typeof it.disabled === 'string' ? ` (${it.disabled})` : ''}`}
            sx={{
              display: 'grid',
              gridTemplateColumns: 'auto 1fr auto',
              alignItems: 'center',
              columnGap: 1.25,
              textAlign: 'left',
              minHeight: 60,
              px: 1.5,
              py: 1,
              borderRadius: '12px',
              border: `1px solid ${ds.line2}`,
              bgcolor: ds.surface,
              color: tone,
              opacity: it.disabled ? 0.5 : 1,
              '&:hover': { bgcolor: ds.surface2 },
              ...ring,
            }}
          >
            <Box sx={{ display: 'grid', placeItems: 'center', color: it.danger ? ds.crit : ds.accent }} aria-hidden>
              {it.icon}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography fontWeight={700} sx={{ lineHeight: 1.2 }}>
                {it.label}
              </Typography>
              {desc && (
                <Typography variant="caption" sx={{ color: it.disabled ? ds.ink3 : it.needsApproval ? ds.warn : ds.ink3, display: 'block', lineHeight: 1.3 }}>
                  {desc}
                </Typography>
              )}
            </Box>
            {it.needsApproval && !it.disabled ? <LockOutlinedIcon sx={{ fontSize: 18, color: ds.warn }} aria-hidden /> : <span />}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

const lacks = (ops: TerminalOps | null, key: keyof OpsCan) => !!ops && !ops.can[key];

/** Kesintide açık işlemin durumu: yönetici onayı bağlantı ister. */
const offlineOpState = (t: Say, open: boolean, off: true | null, ops: TerminalOps | null, key: keyof OpsCan) =>
  !open || !off ? off : lacks(ops, key) ? t('Yönetici onayı için bağlantı gerekli', 'A connection is required for manager approval') : null;

// Taşıma ve birleştirme yalnız yetkiyle değerlendirilir, ayarlanabilir kuralları yoktur.
const menuRules: Partial<Record<LineAction | TicketAction, ApprovalAction>> = {
  TREAT: 'TREAT', UNTREAT: 'TREAT', VOID: 'LINE_VOID', WASTE: 'WASTE', CANCEL: 'TICKET_CANCEL',
  ADD_DISCOUNT: 'DISCOUNT', DISCOUNT: 'DISCOUNT', REMOVE_DISCOUNT: 'DISCOUNT', SERVICE_REMOVE: 'DISCOUNT',
  PRICE: 'PRICE_DROP', PRICE_MULTI: 'PRICE_DROP',
};

function visibleItems<A extends LineAction | TicketAction>(items: MenuItem<A>[], ops: TerminalOps | null) {
  return items.filter(({ action, needsApproval }) => {
    const rule = action.startsWith('REMOVE_ONE:') ? 'DISCOUNT' : menuRules[action];
    return !needsApproval || !rule || ops?.rules.some((r) => r.action === rule);
  });
}

/** Seçili kalemin işlemleri. */
export function LineActionsDialog({
  line,
  ops,
  draft,
  offlineMoney,
  allowRemoveOffline,
  labelPrint,
  canMove,
  blocked,
  onPick,
  onClose,
}: {
  line: ViewLine;
  ops: TerminalOps | null;
  /** Gönderilmemiş (taslak) kalem: iptal sebepsiz "çıkar"dır. */
  draft: boolean;
  /** Kesintide indirim, ikram, iptal ve zayi kuyruğa yazılabilir. */
  offlineMoney?: boolean;
  allowRemoveOffline?: boolean;
  labelPrint?: ReactNode;
  /** Masalı satış açık: ürün başka masaya taşınabilir. */
  canMove: boolean;
  /** İşlem yapılamıyorsa sebebi (bağlantı yok, salt okunur). */
  blocked?: string | null;
  onPick(a: LineAction): void;
  onClose(): void;
}) {
  const { t } = useLanguage();
  const currency = useItemCurrency();
  const titleId = useId();
  const items: MenuItem<LineAction>[] = [];
  const off: true | null = blocked ? true : null;
  const paid = line.paidQuantity ?? 0;
  const unpaidOnly = paid >= line.quantity ? t('Kalemin tamamı ödenmiş', 'The item is fully paid') : off;
  const money = (key: 'treat' | 'void' | 'waste' | 'discount') => offlineOpState(t, !!offlineMoney, off, ops, key);
  const wholeLine = paid > 0 ? t('Ödenmiş adedi olan kalem değiştirilemez', 'An item with a paid quantity cannot be changed') : off;
  if (line.treat) items.push({ action: 'UNTREAT', label: t('İkramı kaldır', 'Remove complimentary'), hint: line.treat.reason ? t('İkram sebebi: {reason}', 'Complimentary reason: {reason}', { reason: line.treat.reason }) : undefined, icon: <CardGiftcardOutlinedIcon />, needsApproval: lacks(ops, 'treat'), disabled: wholeLine ?? null });
  else items.push({ action: 'TREAT', label: t('İkram', 'Complimentary'), hint: t('Kalem ücretsiz olur; liste değeri raporda kalır', 'The item becomes free; its list value stays in reports'), icon: <CardGiftcardOutlinedIcon />, needsApproval: lacks(ops, 'treat'), disabled: paid > 0 ? unpaidOnly : money('treat') });
  if (draft) items.push({ action: 'REMOVE', label: t('Çıkar', 'Remove'), hint: t('Henüz gönderilmedi; sebep gerekmez', 'Not sent yet; no reason needed'), icon: <CancelOutlinedIcon />, danger: true, disabled: paid > 0 ? wholeLine : allowRemoveOffline ? null : off });
  else items.push({ action: 'VOID', label: t('İptal', 'Void item'), hint: t('Hazırlanmadı; stok geri döner', 'Not prepared; stock is returned'), icon: <CancelOutlinedIcon />, danger: true, needsApproval: lacks(ops, 'void'), disabled: paid > 0 ? unpaidOnly : money('void') });
  items.push({ action: 'WASTE', label: t('Zayi', 'Waste'), hint: t('Hazırlandı ama satılmadı (döküldü, bozuk)', 'Prepared but not sold (spilled, spoiled)'), icon: <DeleteSweepOutlinedIcon />, danger: true, needsApproval: lacks(ops, 'waste'), disabled: paid > 0 ? unpaidOnly : money('waste') });
  const noDiscount = line.treat ? t('İkram kaleme indirim yapılmaz', 'A complimentary item cannot be discounted') : null;
  if (line.discount) {
    items.push({ action: 'DISCOUNT', label: t('İndirimi değiştir', 'Change discount'), hint: t('Şimdiki: {value}', 'Current: {value}', { value: discountLabel(line.discount, currency) }), icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: wholeLine });
    items.push({ action: 'REMOVE_DISCOUNT', label: t('İndirimi kaldır', 'Remove discount'), hint: `${discountLabel(line.discount, currency)} · ${fmtMoney(line.discount.amount, currency)}`, icon: <BlockOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: wholeLine });
  } else items.push({ action: 'DISCOUNT', label: t('İndirim', 'Discount'), hint: t('Yüzde, tutar ya da tanımlı indirim', 'Percentage, amount or defined discount'), icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: paid > 0 ? wholeLine : noDiscount ?? money('discount') });
  items.push({ action: 'PRICE', label: t('Fiyat değiştir', 'Change price'), hint: line.listUnitPrice && line.listUnitPrice !== line.unitPrice ? t('Liste fiyatı {amount}', 'List price {amount}', { amount: fmtMoney(line.listUnitPrice, currency) }) : t('Birim fiyat {amount}', 'Unit price {amount}', { amount: fmtMoney(line.unitPrice, currency) }), icon: <PriceChangeOutlinedIcon />, needsApproval: lacks(ops, 'priceOverride') && !ops?.can.priceIncrease, disabled: wholeLine ?? (line.kind === 'SET' ? t('Menü ürününün fiyatı değişmez', 'The price of a set menu cannot be changed') : null) });
  if (canMove) items.push({ action: 'MOVE', label: t('Ürünü taşı', 'Move item'), hint: t('Başka masaya ya da adisyona', 'To another table or ticket'), icon: <DriveFileMoveOutlinedIcon />, needsApproval: lacks(ops, 'moveLines'), disabled: unpaidOnly });
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0 }}>
        {line.name}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontVariantNumeric: 'tabular-nums' }}>
          {t('{n} adet', '{n} pcs', { n: qtyText(line.quantity) })} · {fmtMoney(shownTotal(line), currency)}
          {line.sent ? ` · ${t('kayda geçti', 'saved')}` : draft && line.sent === false ? ` · ${t('gönderilmedi', 'not sent')}` : ''}
        </Typography>
        {blocked && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {offlineMoney ? t('İkram, iptal, zayi ve indirim kullanılabilir. Diğer işlemler için bağlantı gerekli.', 'Complimentary, void, waste and discount are available. Other actions require a connection.') : blocked}
          </Alert>
        )}
        <ActionGrid label={t('{name} işlemleri', '{name} actions', { name: line.name })} items={visibleItems(items, ops)} onPick={onPick} />
        {labelPrint}
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
          <Button onClick={onClose} sx={{ minHeight: 48 }} aria-keyshortcuts="Escape">
            {t('Kapat', 'Close')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

/** Adisyonun işlemleri. */
export function TicketMenuDialog({
  offlineMove,
  offlineWaiter,
  offlineMoney,
  ticket,
  ops,
  tableSales,
  canAssignWaiter,
  canUseLoyalty,
  undo,
  blocked,
  links,
  onPick,
  onClose,
}: {
  ticket: Ticket;
  ops: TerminalOps | null;
  tableSales: boolean;
  canAssignWaiter: boolean;
  canUseLoyalty: boolean;
  offlineMove?: boolean;
  offlineWaiter?: boolean;
  offlineMoney?: boolean;
  /** Geri alınabilecek son işlem ("Birleştirmeyi geri al (#4)", ipucu "24 dk içinde"). */
  undo?: { label: string; hint?: string } | null;
  blocked?: string | null;
  /** İşletmenin dış uygulama ya da site düğmeleri. */
  links?: TillLink[];
  onPick(a: TicketAction): void;
  onClose(): void;
}) {
  const { t } = useLanguage();
  const currency = useItemCurrency();
  const service = (s: { type: string; value: number }) => s.type === 'PER_GUEST' ? t('Kişi başı {amount}', '{amount} per guest', { amount: fmtMoney(s.value, currency) })
    : s.type === 'FIXED' ? t('{amount} sabit', '{amount} fixed', { amount: fmtMoney(s.value, currency) }) : percentText(s.value);
  const open = (links ?? []).filter((x) => linkAllowed(x.url));
  const titleId = useId();
  const off: true | null = blocked ? true : null;
  const hasLines = ticket.lines.length > 0;
  const paid = ticket.payments.length > 0 || ticket.paidTotal > 0;
  const usable = [offlineMove && t('Masa taşıma', 'Moving tables'), offlineWaiter && ticket.tableId && t('Garson değiştirme', 'Changing the waiter'), offlineMoney && t('Adisyon indirimi', 'Ticket discount')].filter(Boolean);
  const items: MenuItem<TicketAction>[] = [];
  if (canUseLoyalty) items.push({ action: 'LOYALTY', label: t('Sadakat kullan', 'Use loyalty'), hint: ticket.customerLabel ?? t('Kart barkodunu okutun', 'Scan the card barcode'), icon: <LoyaltyIcon />, disabled: off });
  // k-mobil: müşteri uygulamasındaki hediyenin teslim kodu; ürün ikram olarak eklenir.
  if (canUseLoyalty) items.push({ action: 'MOBILE_GIFT', label: t('Uygulama hediyesi', 'App reward'), hint: t('6 haneli teslim kodu', '6-digit pickup code'), icon: <CardGiftcardOutlinedIcon />, disabled: off });
  if (undo) items.push({ action: 'UNDO', label: undo.label, hint: undo.hint, icon: <UndoOutlinedIcon />, disabled: off });
  const applied = ticket.discounts ?? [];
  if (ticket.discount && applied.length && applied.length < 5) {
    items.push({ action: 'ADD_DISCOUNT', label: t('Ek indirim', 'Additional discount'), hint: t('Kalan tutara uygula', 'Apply to the remaining amount'), icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
  }
  if (ticket.discount && applied.length > 1) {
    applied.forEach((d, i) => {
      if (d.id) items.push({ action: `REMOVE_ONE:${d.id}`, label: t('{n}. indirimi kaldır', 'Remove discount {n}', { n: i + 1 }), hint: `${d.name || discountLabel(d, currency)} · ${fmtMoney(d.amount, currency)}`, icon: <BlockOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
    });
  } else if (ticket.discount) {
    items.push({ action: 'DISCOUNT', label: t('Adisyon indirimini değiştir', 'Change ticket discount'), hint: t('Şimdiki: {value}', 'Current: {value}', { value: discountLabel(ticket.discount, currency) }), icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
    items.push({ action: 'REMOVE_DISCOUNT', label: t('Adisyon indirimini kaldır', 'Remove ticket discount'), hint: `${discountLabel(ticket.discount, currency)} · ${fmtMoney(ticket.discount.amount, currency)}`, icon: <BlockOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
  } else items.push({ action: 'DISCOUNT', label: t('Adisyon indirimi', 'Ticket discount'), hint: t('Bütün adisyona yüzde ya da tutar', 'Percentage or amount on the whole ticket'), icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: offlineOpState(t, !!offlineMoney, off, ops, 'discount') ?? (hasLines ? null : t('Adisyon boş', 'The ticket is empty')) });
  const policy = ops?.policy;
  if (policy && policy.serviceChargeType !== 'NONE') {
    if (ticket.serviceCharge) items.push({ action: 'SERVICE_REMOVE', label: t('Servis ücretini kaldır', 'Remove service charge'), hint: `${service(ticket.serviceCharge)} · ${fmtMoney(ticket.serviceCharge.amount, currency)}`, icon: <RoomServiceOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
    else items.push({ action: 'SERVICE_APPLY', label: t('Servis ücreti uygula', 'Apply service charge'), hint: service({ type: policy.serviceChargeType, value: policy.serviceChargeValue }), icon: <RoomServiceOutlinedIcon />, disabled: off ?? (hasLines ? null : t('Adisyon boş', 'The ticket is empty')) });
  }
  // POS-4b: birden çok kaleme tek fiyat (düşürme ve artırma ayrı yetki).
  if (ticket.lines.length > 1 && canBulk(ops)) items.push({ action: 'BULK', label: t('Toplu işlem', 'Bulk action'), hint: t('İkram, indirim, iptal veya zayi', 'Complimentary, discount, void or waste'), icon: <PriceChangeOutlinedIcon />, disabled: off ?? (ticket.lines.filter(l => !l.paidAmount && !l.paidQuantity).length < 2 ? t('En az iki ödenmemiş kalem gerekir', 'At least two unpaid items are required') : null) });
  const priceable = ticket.lines.filter((l) => l.kind !== 'SET' && !l.treat).length;
  items.push({ action: 'PRICE_MULTI', label: t('Fiyat değiştir (çoklu)', 'Change price (multiple)'), hint: t('Seçilen kalemlere tek fiyat', 'One price for the selected items'), icon: <PriceChangeOutlinedIcon />, needsApproval: lacks(ops, 'priceOverride') && !ops?.can.priceIncrease, disabled: off ?? (priceable > 1 ? null : t('En az iki kalem gerekir', 'At least two items are required')) });
  // POS-4b: elle kampanya ve kupon.
  const picked = (ticket.promotions ?? []).filter((n) => n.selected);
  items.push({ action: 'PROMO', label: t('Kampanya / kupon', 'Promotion / coupon'), hint: picked.length ? t('Seçili: {names}', 'Selected: {names}', { names: picked.map((n) => n.name).join(', ').slice(0, 60) }) : t('Elle kampanya seç ya da kupon kodu gir', 'Select a promotion or enter a coupon code'), icon: <SellOutlinedIcon />, disabled: off ?? (hasLines ? null : t('Adisyon boş', 'The ticket is empty')) });
  if (tableSales) {
    items.push({ action: 'MOVE_TABLE', label: ticket.tableId ? t('Masa taşı', 'Move table') : t('Masaya aktar', 'Transfer to table'), hint: ticket.tableId ? t('Adisyonu başka masaya', 'Move the ticket to another table') : t('Hızlı satışı bir masaya', 'Move the quick sale to a table'), icon: <TableRestaurantOutlinedIcon />, needsApproval: lacks(ops, 'moveTable'), disabled: offlineMove ? null : off });
    items.push({ action: 'MERGE', label: t('Masa birleştir', 'Merge tables'), hint: t('Bu adisyonu başka bir adisyona kat', 'Merge this ticket into another ticket'), icon: <MergeTypeOutlinedIcon />, needsApproval: lacks(ops, 'mergeTable'), disabled: off ?? (paid ? t('Ödemesi alınmış adisyon birleştirilemez', 'A ticket with a payment cannot be merged') : hasLines ? null : t('Adisyon boş', 'The ticket is empty')) });
    items.push({ action: 'MOVE_LINES', label: t('Ürünleri taşı', 'Move items'), hint: t('Seçilen ürünleri başka masaya', 'Move the selected items to another table'), icon: <DriveFileMoveOutlinedIcon />, needsApproval: lacks(ops, 'moveLines'), disabled: off ?? (hasLines ? null : t('Adisyon boş', 'The ticket is empty')) });
  }
  // d1c: adisyon notu hızlı satışta da (Kardo'da hızlı satış adisyonunda da var, K pos/12:25).
  items.push({ action: 'NOTE', label: t('Adisyon notu', 'Ticket note'), hint: ticket.ticketNote ? ticket.ticketNote.slice(0, 60) : t('Yok', 'None'), icon: <StickyNote2OutlinedIcon />, disabled: off });
  if (ticket.tableId) {
    items.push({ action: 'GUESTS', label: t('Kişi sayısı', 'Guest count'), hint: ticket.guestCount ? t('{n} kişi', '{n} guests', { n: ticket.guestCount }) : t('Girilmedi', 'Not entered'), icon: <PeopleOutlineIcon />, disabled: off });
    items.push({ action: 'WAITER', label: canAssignWaiter ? t('Başka personele ata', 'Assign to another staff member') : t('Garson', 'Waiter'), hint: ticket.waiterName ? (canAssignWaiter ? t('Garson: {name}', 'Waiter: {name}', { name: ticket.waiterName }) : ticket.waiterName) : undefined, icon: <BadgeOutlinedIcon />, disabled: offlineWaiter ? null : off });
  }
  // Adisyon iptali yetkisi (POS_TICKET_CANCEL) olmayana düğme hiç gösterilmez; sunucu da yetkiyi ayrıca denetler.
  const cancelKnown = ops?.can.cancelTicket !== undefined;
  if (!cancelKnown || ops?.can.cancelTicket)
    items.push({ action: 'CANCEL', label: t('Adisyonu iptal et', 'Cancel ticket'), hint: t('Sebep ile; satış kaydında iptal görünür', 'With a reason; the sales record shows it as cancelled'), icon: <CancelOutlinedIcon />, danger: true, needsApproval: !cancelKnown && lacks(ops, 'void'), disabled: off ?? (paid ? t('Ödemesi alınmış adisyon iptal edilemez; iade ile geri alınır', 'A ticket with a payment cannot be cancelled; refund it instead') : null) });
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0 }}>
        {t('Adisyon işlemleri', 'Ticket actions')}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontVariantNumeric: 'tabular-nums' }}>
          {ticket.tableName ? `${ticket.tableName} · ` : ''}#{ticket.number} · {fmtMoney(ticket.total, currency)}
        </Typography>
        {blocked && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {usable.length ? t('{actions} kullanılabilir. Diğer işlemler için bağlantı gerekli.', 'Available: {actions}. Other actions require a connection.', { actions: usable.join(', ') }) : blocked}
          </Alert>
        )}
        <ActionGrid label={t('Adisyon işlemleri', 'Ticket actions')} items={visibleItems(items, ops)} onPick={onPick} />
        {open.length > 0 && (
          <Box role="group" aria-label={t('Bağlantılar', 'Links')} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1.5 }}>
            {open.map((x) => (
              <Button key={x.name} component="a" variant="outlined" startIcon={<OpenInNewIcon />} href={fillLink(x.url, ticket)} {...(/^https?:/i.test(x.url) && { target: '_blank' })} rel="noopener noreferrer" onClick={onClose} sx={{ minHeight: 48 }}>
                {x.name}
              </Button>
            ))}
          </Box>
        )}
        <DrawerShortcut />
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
          <Button onClick={onClose} sx={{ minHeight: 48 }} aria-keyshortcuts="Escape">
            {t('Kapat', 'Close')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  );
}
