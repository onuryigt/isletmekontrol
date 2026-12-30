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
import { type ApprovalAction, discountLabel, type OpsCan, serviceChargeText, type TerminalOps } from '../../lib/posTicketOps';
import { qtyText, shownTotal, type ViewLine } from './ticketModel';
import { Kbd, useFocusRing } from './ui';

export type LineAction = 'TREAT' | 'UNTREAT' | 'VOID' | 'WASTE' | 'REMOVE' | 'DISCOUNT' | 'REMOVE_DISCOUNT' | 'PRICE' | 'MOVE';
export type TicketAction = 'BULK' | 'ADD_DISCOUNT' | `REMOVE_ONE:${string}` | 'LOYALTY' | 'NOTE' | 'DISCOUNT' | 'REMOVE_DISCOUNT' | 'SERVICE_APPLY' | 'SERVICE_REMOVE' | 'MOVE_TABLE' | 'MERGE' | 'MOVE_LINES' | 'GUESTS' | 'WAITER' | 'CANCEL' | 'UNDO' | 'PROMO' | 'PRICE_MULTI' | 'MOBILE_GIFT';

/** İpucu cümle başı büyük harf ("kişi başı …" → "Kişi başı …"). */
const cap = (t: string) => (t ? t.charAt(0).toLocaleUpperCase('tr-TR') + t.slice(1) : t);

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
  const ds = useDs();
  const ring = useFocusRing();
  const firstEnabled = items.findIndex((i) => !i.disabled);
  return (
    <Box role="menu" aria-label={label} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }}>
      {items.map((it, i) => {
        const tone = it.danger ? ds.crit : ds.ink;
        const desc = typeof it.disabled === 'string' ? it.disabled : it.disabled ? null : it.needsApproval ? 'Onay iste' : it.hint;
        return (
          <ButtonBase
            key={it.action}
            role="menuitem"
            autoFocus={i === firstEnabled}
            disabled={!!it.disabled}
            onClick={() => onPick(it.action)}
            aria-label={`${it.label}${it.needsApproval ? ' (yönetici onayı gerekir)' : ''}${typeof it.disabled === 'string' ? ` (${it.disabled})` : ''}`}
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
const offlineOpState = (open: boolean, off: true | null, ops: TerminalOps | null, key: keyof OpsCan) =>
  !open || !off ? off : lacks(ops, key) ? 'Yönetici onayı için bağlantı gerekli' : null;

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
  const currency = useItemCurrency();
  const titleId = useId();
  const items: MenuItem<LineAction>[] = [];
  const off: true | null = blocked ? true : null;
  const paid = line.paidQuantity ?? 0;
  const unpaidOnly = paid >= line.quantity ? 'Kalemin tamamı ödenmiş' : off;
  const money = (key: 'treat' | 'void' | 'waste' | 'discount') => offlineOpState(!!offlineMoney, off, ops, key);
  const wholeLine = paid > 0 ? 'Ödenmiş adedi olan kalem değiştirilemez' : off;
  if (line.treat) items.push({ action: 'UNTREAT', label: 'İkramı kaldır', hint: line.treat.reason ? `İkram sebebi: ${line.treat.reason}` : undefined, icon: <CardGiftcardOutlinedIcon />, needsApproval: lacks(ops, 'treat'), disabled: wholeLine ?? null });
  else items.push({ action: 'TREAT', label: 'İkram', hint: 'Kalem ücretsiz olur; liste değeri raporda kalır', icon: <CardGiftcardOutlinedIcon />, needsApproval: lacks(ops, 'treat'), disabled: paid > 0 ? unpaidOnly : money('treat') });
  if (draft) items.push({ action: 'REMOVE', label: 'Çıkar', hint: 'Henüz gönderilmedi; sebep gerekmez', icon: <CancelOutlinedIcon />, danger: true, disabled: paid > 0 ? wholeLine : allowRemoveOffline ? null : off });
  else items.push({ action: 'VOID', label: 'İptal', hint: 'Hazırlanmadı; stok geri döner', icon: <CancelOutlinedIcon />, danger: true, needsApproval: lacks(ops, 'void'), disabled: paid > 0 ? unpaidOnly : money('void') });
  items.push({ action: 'WASTE', label: 'Zayi', hint: 'Hazırlandı ama satılmadı (döküldü, bozuk)', icon: <DeleteSweepOutlinedIcon />, danger: true, needsApproval: lacks(ops, 'waste'), disabled: paid > 0 ? unpaidOnly : money('waste') });
  const noDiscount = line.treat ? 'İkram kaleme indirim yapılmaz' : null;
  if (line.discount) {
    items.push({ action: 'DISCOUNT', label: 'İndirimi değiştir', hint: `Şimdiki: ${discountLabel(line.discount, currency)}`, icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: wholeLine });
    items.push({ action: 'REMOVE_DISCOUNT', label: 'İndirimi kaldır', hint: `${discountLabel(line.discount, currency)} · ${fmtMoney(line.discount.amount, currency)}`, icon: <BlockOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: wholeLine });
  } else items.push({ action: 'DISCOUNT', label: 'İndirim', hint: 'Yüzde, tutar ya da tanımlı indirim', icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: paid > 0 ? wholeLine : noDiscount ?? money('discount') });
  items.push({ action: 'PRICE', label: 'Fiyat değiştir', hint: line.listUnitPrice && line.listUnitPrice !== line.unitPrice ? `Liste fiyatı ${fmtMoney(line.listUnitPrice, currency)}` : `Birim fiyat ${fmtMoney(line.unitPrice, currency)}`, icon: <PriceChangeOutlinedIcon />, needsApproval: lacks(ops, 'priceOverride') && !ops?.can.priceIncrease, disabled: wholeLine ?? (line.kind === 'SET' ? 'Menü ürününün fiyatı değişmez' : null) });
  if (canMove) items.push({ action: 'MOVE', label: 'Ürünü taşı', hint: 'Başka masaya ya da adisyona', icon: <DriveFileMoveOutlinedIcon />, needsApproval: lacks(ops, 'moveLines'), disabled: unpaidOnly });
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0 }}>
        {line.name}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontVariantNumeric: 'tabular-nums' }}>
          {qtyText(line.quantity)} adet · {fmtMoney(shownTotal(line), currency)}
          {line.sent ? ' · kayda geçti' : draft && line.sent === false ? ' · gönderilmedi' : ''}
        </Typography>
        {blocked && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {offlineMoney ? 'İkram, iptal, zayi ve indirim kullanılabilir. Diğer işlemler için bağlantı gerekli.' : blocked}
          </Alert>
        )}
        <ActionGrid label={`${line.name} işlemleri`} items={visibleItems(items, ops)} onPick={onPick} />
        {labelPrint}
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
          <Button onClick={onClose} sx={{ minHeight: 48 }} aria-keyshortcuts="Escape">
            Kapat <Kbd sx={{ ml: 1 }}>Esc</Kbd>
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

/** Adisyonun işlemleri. */
export function TicketMenuDialog({
  offlineMove,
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
  offlineMoney?: boolean;
  /** Geri alınabilecek son işlem ("Birleştirmeyi geri al (#4)", ipucu "24 dk içinde"). */
  undo?: { label: string; hint?: string } | null;
  blocked?: string | null;
  /** İşletmenin dış uygulama ya da site düğmeleri. */
  links?: TillLink[];
  onPick(a: TicketAction): void;
  onClose(): void;
}) {
  const currency = useItemCurrency();
  const open = (links ?? []).filter((x) => linkAllowed(x.url));
  const titleId = useId();
  const off: true | null = blocked ? true : null;
  const hasLines = ticket.lines.length > 0;
  const paid = ticket.payments.length > 0 || ticket.paidTotal > 0;
  const items: MenuItem<TicketAction>[] = [];
  if (canUseLoyalty) items.push({ action: 'LOYALTY', label: 'Sadakat kullan', hint: ticket.customerLabel ?? 'Kart barkodunu okutun', icon: <LoyaltyIcon />, disabled: off });
  // k-mobil: müşteri uygulamasındaki hediyenin teslim kodu; ürün ikram olarak eklenir.
  if (canUseLoyalty) items.push({ action: 'MOBILE_GIFT', label: 'Uygulama hediyesi', hint: '6 haneli teslim kodu', icon: <CardGiftcardOutlinedIcon />, disabled: off });
  if (undo) items.push({ action: 'UNDO', label: undo.label, hint: undo.hint, icon: <UndoOutlinedIcon />, disabled: off });
  const applied = ticket.discounts ?? [];
  if (ticket.discount && applied.length && applied.length < 5) {
    items.push({ action: 'ADD_DISCOUNT', label: 'Ek indirim', hint: 'Kalan tutara uygula', icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
  }
  if (ticket.discount && applied.length > 1) {
    applied.forEach((d, i) => {
      if (d.id) items.push({ action: `REMOVE_ONE:${d.id}`, label: `${i + 1}. indirimi kaldır`, hint: `${d.name || discountLabel(d, currency)} · ${fmtMoney(d.amount, currency)}`, icon: <BlockOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
    });
  } else if (ticket.discount) {
    items.push({ action: 'DISCOUNT', label: 'Adisyon indirimini değiştir', hint: `Şimdiki: ${discountLabel(ticket.discount, currency)}`, icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
    items.push({ action: 'REMOVE_DISCOUNT', label: 'Adisyon indirimini kaldır', hint: `${discountLabel(ticket.discount, currency)} · ${fmtMoney(ticket.discount.amount, currency)}`, icon: <BlockOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
  } else items.push({ action: 'DISCOUNT', label: 'Adisyon indirimi', hint: 'Bütün adisyona yüzde ya da tutar', icon: <LocalOfferOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: offlineOpState(!!offlineMoney, off, ops, 'discount') ?? (hasLines ? null : 'Adisyon boş') });
  const policy = ops?.policy;
  if (policy && policy.serviceChargeType !== 'NONE') {
    if (ticket.serviceCharge) items.push({ action: 'SERVICE_REMOVE', label: 'Servis ücretini kaldır', hint: `${cap(serviceChargeText(ticket.serviceCharge, currency))} · ${fmtMoney(ticket.serviceCharge.amount, currency)}`, icon: <RoomServiceOutlinedIcon />, needsApproval: lacks(ops, 'discount'), disabled: off });
    else items.push({ action: 'SERVICE_APPLY', label: 'Servis ücreti uygula', hint: cap(serviceChargeText(policy, currency)), icon: <RoomServiceOutlinedIcon />, disabled: off ?? (hasLines ? null : 'Adisyon boş') });
  }
  // POS-4b: birden çok kaleme tek fiyat (düşürme ve artırma ayrı yetki).
  if (ticket.lines.length > 1 && canBulk(ops)) items.push({ action: 'BULK', label: 'Toplu işlem', hint: 'İkram, indirim, iptal veya zayi', icon: <PriceChangeOutlinedIcon />, disabled: off ?? (ticket.lines.filter(l => !l.paidAmount && !l.paidQuantity).length < 2 ? 'En az iki ödenmemiş kalem gerekir' : null) });
  const priceable = ticket.lines.filter((l) => l.kind !== 'SET' && !l.treat).length;
  items.push({ action: 'PRICE_MULTI', label: 'Fiyat değiştir (çoklu)', hint: 'Seçilen kalemlere tek fiyat', icon: <PriceChangeOutlinedIcon />, needsApproval: lacks(ops, 'priceOverride') && !ops?.can.priceIncrease, disabled: off ?? (priceable > 1 ? null : 'En az iki kalem gerekir') });
  // POS-4b: elle kampanya ve kupon.
  const picked = (ticket.promotions ?? []).filter((n) => n.selected);
  items.push({ action: 'PROMO', label: 'Kampanya / kupon', hint: picked.length ? `Seçili: ${picked.map((n) => n.name).join(', ').slice(0, 60)}` : 'Elle kampanya seç ya da kupon kodu gir', icon: <SellOutlinedIcon />, disabled: off ?? (hasLines ? null : 'Adisyon boş') });
  if (tableSales) {
    items.push({ action: 'MOVE_TABLE', label: ticket.tableId ? 'Masa taşı' : 'Masaya aktar', hint: ticket.tableId ? 'Adisyonu başka masaya' : 'Hızlı satışı bir masaya', icon: <TableRestaurantOutlinedIcon />, needsApproval: lacks(ops, 'moveTable'), disabled: offlineMove ? null : off });
    items.push({ action: 'MERGE', label: 'Masa birleştir', hint: 'Bu adisyonu başka bir adisyona kat', icon: <MergeTypeOutlinedIcon />, needsApproval: lacks(ops, 'mergeTable'), disabled: off ?? (paid ? 'Ödemesi alınmış adisyon birleştirilemez' : hasLines ? null : 'Adisyon boş') });
    items.push({ action: 'MOVE_LINES', label: 'Ürünleri taşı', hint: 'Seçilen ürünleri başka masaya', icon: <DriveFileMoveOutlinedIcon />, needsApproval: lacks(ops, 'moveLines'), disabled: off ?? (hasLines ? null : 'Adisyon boş') });
  }
  // d1c: adisyon notu hızlı satışta da (Kardo'da hızlı satış adisyonunda da var, K pos/12:25).
  items.push({ action: 'NOTE', label: 'Adisyon notu', hint: ticket.ticketNote ? ticket.ticketNote.slice(0, 60) : 'Yok', icon: <StickyNote2OutlinedIcon />, disabled: off });
  if (ticket.tableId) {
    items.push({ action: 'GUESTS', label: 'Kişi sayısı', hint: ticket.guestCount ? `${ticket.guestCount} kişi` : 'Girilmedi', icon: <PeopleOutlineIcon />, disabled: off });
    items.push({ action: 'WAITER', label: canAssignWaiter ? 'Başka personele ata' : 'Garson', hint: ticket.waiterName ? (canAssignWaiter ? `Garson: ${ticket.waiterName}` : ticket.waiterName) : undefined, icon: <BadgeOutlinedIcon />, disabled: off });
  }
  // Adisyon iptali yetkisi (POS_TICKET_CANCEL) olmayana düğme hiç gösterilmez; sunucu da yetkiyi ayrıca denetler.
  const cancelKnown = ops?.can.cancelTicket !== undefined;
  if (!cancelKnown || ops?.can.cancelTicket)
    items.push({ action: 'CANCEL', label: 'Adisyonu iptal et', hint: 'Sebep ile; satış kaydında iptal görünür', icon: <CancelOutlinedIcon />, danger: true, needsApproval: !cancelKnown && lacks(ops, 'void'), disabled: off ?? (paid ? 'Ödemesi alınmış adisyon iptal edilemez; iade ile geri alınır' : null) });
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0 }}>
        Adisyon işlemleri
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontVariantNumeric: 'tabular-nums' }}>
          {ticket.tableName ? `${ticket.tableName} · ` : ''}#{ticket.number} · {fmtMoney(ticket.total, currency)}
        </Typography>
        {blocked && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {offlineMove && offlineMoney ? 'Masa taşıma ve adisyon indirimi kullanılabilir. Diğer işlemler için bağlantı gerekli.'
              : offlineMove ? 'Masa taşıma kullanılabilir. Diğer işlemler için bağlantı gerekli.'
              : offlineMoney ? 'Adisyon indirimi kullanılabilir. Diğer işlemler için bağlantı gerekli.' : blocked}
          </Alert>
        )}
        <ActionGrid label="Adisyon işlemleri" items={visibleItems(items, ops)} onPick={onPick} />
        {open.length > 0 && (
          <Box role="group" aria-label="Bağlantılar" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1.5 }}>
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
            Kapat <Kbd sx={{ ml: 1 }}>Esc</Kbd>
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  );
}
