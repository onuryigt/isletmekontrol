/**
 * POS-4 adisyon paneli parçaları: kalem rozetleri (ikram, indirim, fiyat
 * değişikliği, kayda geçti), toplamların dökümü (ara toplam, ikram, indirim,
 * servis ücreti, KDV), iptal/zayi edilenler listesi ve kapanmış (birleşmiş,
 * iptal edilmiş) adisyon şeridi. POS-4 alanlarını taşımayan eski sunucu
 * yanıtında hiçbiri görünmez.
 */
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import SellOutlinedIcon from '@mui/icons-material/SellOutlined';
import { Alert, Box, Button, ButtonBase, Chip, Collapse, Tooltip, Typography } from '@mui/material';
import { Fragment, useId, useState } from 'react';

import { useDs } from '../../design/ds';
import { fmtMoney } from '../../lib/format';
import type { Ticket, TicketLine } from '../../lib/pos';
import { discountLabel, serviceChargeText } from '../../lib/posTicketOps';
import { useLanguage } from './terminalLanguage';
import { qtyText, shownTotal } from './ticketModel';
import { srOnly, useFocusRing } from './ui';

/** Kalemin müşteriden alınan tutarı (ikram ve kalem indirimi sonrası). */
export const lineNet = (l: TicketLine) => (l.treat ? 0 : (l.netTotal ?? shownTotal(l)));

type Say = (tr: string, english: string, vars?: Record<string, string | number>) => string;
function packageLabel(t: Say, line: TicketLine) {
  return t('Paket', 'Package') + (line.discount?.name ? ' · ' + line.discount.name : '');
}

/** Ekran okuyucu için kalem işlemleri özeti. */
export function lineOpsText(t: Say, l: TicketLine, currency?: string): string {
  const out: string[] = [];
  if (l.treat) out.push(`${t('ikram', 'complimentary')}${l.treat.reason ? ` (${l.treat.reason})` : ''}`);
  if (l.promo) out.push(`${t('promosyon', 'promotion')} ${l.promo.name}, ${fmtMoney(l.promo.amount, currency)}`);
  if (l.discount && l.packageGrantId) out.push(packageLabel(t, l) + ', ' + fmtMoney(l.discount.amount, currency));
  else if (l.discount) out.push(`${t('indirim', 'discount')} ${discountLabel(l.discount, currency)}, ${fmtMoney(l.discount.amount, currency)}`);
  if (l.listUnitPrice && l.listUnitPrice !== l.unitPrice) out.push(t('fiyat değişti, liste fiyatı {price}', 'price changed, list price {price}', { price: fmtMoney(l.listUnitPrice, currency) }));
  if (l.sent) out.push(t('kayda geçti', 'saved'));
  return out.join(', ');
}

/** Kalem rozetleri: "İkram", "-%10" (ipucunda sebep ve kim), fiyat değişikliği. */
export function LineBadges({ currency, line }: { currency?: string; line: TicketLine }) {
  const ds = useDs();
  const { t } = useLanguage();
  const d = line.discount;
  const changed = !!line.listUnitPrice && line.listUnitPrice !== line.unitPrice;
  const promo = line.promo && line.promo.amount > 0 && !line.treat ? line.promo : null;
  if (!line.treat && !d && !changed && !promo) return null;
  return (
    <Box component="span" sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, fontSize: 15, fontWeight: 600, color: ds.ink }}>
      {line.treat && (
        <Tooltip title={[line.treat.reason, line.treat.note, line.treat.byName ? `${t('İkram eden', 'Comped by')}: ${line.treat.byName}` : null].filter(Boolean).join(' · ') || t('İkram', 'Complimentary')}>
          <span>{t('İkram', 'Complimentary')}</span>
        </Tooltip>
      )}
      {promo && (
        <Tooltip title={`${t('Otomatik promosyon', 'Automatic promotion')}: ${promo.name}`}>
          <span aria-label={`${t('Promosyon', 'Promotion')} ${promo.name}, −${fmtMoney(promo.amount, currency)}`}>{`${promo.name} −${fmtMoney(promo.amount, currency)}`}</span>
        </Tooltip>
      )}
      {d && line.packageGrantId && <span>{packageLabel(t, line)} · {discountLabel(d, currency)}</span>}
      {d && !line.packageGrantId && (
        <Tooltip title={[d.name, d.reason, d.byName ? `${t('Yapan', 'By')}: ${d.byName}` : null].filter(Boolean).join(' · ') || t('İndirim', 'Discount')}>
          <span aria-label={`${t('İndirim', 'Discount')} ${discountLabel(d, currency)}`}>{discountLabel(d, currency)}</span>
        </Tooltip>
      )}
      {changed && (
        <Tooltip title={line.priceReason ? `${t('Fiyat değişikliği', 'Price change')}: ${line.priceReason}` : t('Fiyat değiştirildi', 'Price changed')}>
          <Box component="s" sx={{ fontWeight: 500, color: ds.ink2 }}>{`${t('Liste', 'List')} ${fmtMoney(line.listUnitPrice!, currency)}`}</Box>
        </Tooltip>
      )}
    </Box>
  );
}

/** Fiş satırında para işareti yazmaz; toplamda yazar. */
const plainMoney = (kurus: number, currency?: string) => fmtMoney(kurus, currency).replace('₺', '');

/** Kalemin tutarı: ikram/indirimde net, altında üstü çizili brüt. */
export function LineAmount({ currency, line }: { currency?: string; line: TicketLine }) {
  const ds = useDs();
  const { t } = useLanguage();
  const gross = shownTotal(line);
  const net = lineNet(line);
  if (net === gross) return <>{plainMoney(gross, currency)}</>;
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end' }}>
      <span>{plainMoney(net, currency)}</span>
      <Box component="s" aria-label={`${t('Liste tutarı', 'List amount')} ${fmtMoney(gross, currency)}`} sx={{ fontSize: 15, fontWeight: 500, color: ds.ink2 }}>
        {plainMoney(gross, currency)}
      </Box>
    </Box>
  );
}

/** Kayda geçmiş kalem: gönderilmemişler yazıyla ayrıldığı için yalnız ekran okuyucuya söylenir. */
export function SentMark() {
  const { t } = useLanguage();
  return <Box component="span" aria-label={t('Kayda geçti', 'Saved')} sx={srOnly} />;
}

/** POS-4 toplam dökümü; düzeltme yoksa null (eski iki satır kalır). */
export function TotalsBreakdown({ currency, ticket }: { currency?: string; ticket: Pick<Ticket, 'subtotal' | 'treatTotal' | 'discountTotal' | 'serviceChargeTotal' | 'discount' | 'discounts' | 'serviceCharge' | 'taxTotal' | 'total' | 'promoTotal' | 'promotions'> }) {
  const ds = useDs();
  const { t } = useLanguage();
  const treat = ticket.treatTotal ?? 0;
  const disc = ticket.discountTotal ?? 0;
  const svc = ticket.serviceChargeTotal ?? 0;
  const promo = ticket.promoTotal ?? 0;
  // `discountTotal` kalem ve adisyon indirimlerinin toplamıdır: ayrı satırlarda gösterilir.
  const ticketDisc = ticket.discount ? Math.min(disc, ticket.discount.amount ?? 0) : 0;
  const lineDisc = Math.max(0, disc - ticketDisc);
  if (ticket.subtotal === undefined || (!treat && !disc && !svc && !promo && !ticket.promotions?.length)) return null;
  const row = (label: string, value: string, opts: { tone?: string; hint?: string | null; aria?: string } = {}) => (
    <>
      <Typography component="dt" variant="body2">
        {label}
        {opts.hint && (
          <Box component="span" sx={{ display: 'block', fontSize: 12, color: ds.warn }}>
            {opts.hint}
          </Box>
        )}
      </Typography>
      <Typography component="dd" variant="body2" aria-label={opts.aria ?? label} sx={{ color: opts.tone }}>
        {value}
      </Typography>
    </>
  );
  return (
    <Box component="dl" aria-label={t('Toplam dökümü', 'Total breakdown')} sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, '& dt': { color: ds.ink2 }, '& dd': { m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }}>
      {row(t('Ara toplam (KDV dahil)', 'Subtotal (VAT included)'), fmtMoney(ticket.subtotal, currency), { aria: t('Ara toplam', 'Subtotal') })}
      {treat > 0 && row(t('İkram', 'Complimentary'), `−${fmtMoney(treat, currency)}`, { tone: ds.good })}
      {promo > 0 && row(t('Promosyon', 'Promotion'), `−${fmtMoney(promo, currency)}`, { tone: ds.good })}
      {lineDisc > 0 && row(t('Kalem indirimleri', 'Item discounts'), `−${fmtMoney(lineDisc, currency)}`, { tone: ds.good })}
      {ticket.discounts && ticket.discounts.length > 1 ? ticket.discounts.map((d, i) => (
        <Fragment key={d.id ?? i}>
          {row(`${t('{n}. indirim', 'Discount {n}', { n: i + 1 })} (${d.name || discountLabel(d, currency)})`, `−${fmtMoney(d.amount, currency)}`, { tone: ds.good, aria: t('{n}. adisyon indirimi', 'Ticket discount {n}', { n: i + 1 }) })}
        </Fragment>
      )) : ticketDisc > 0 && row(`${t('Adisyon indirimi', 'Ticket discount')} (${discountLabel(ticket.discount!, currency).replace(/^-/, '')})`, `−${fmtMoney(ticketDisc, currency)}`, { tone: ds.good, aria: t('Adisyon indirimi', 'Ticket discount') })}
      {svc > 0 &&
        row(`${t('Servis ücreti', 'Service charge')}${ticket.serviceCharge ? ` (${serviceChargeText(ticket.serviceCharge, currency)})` : ''}`, `+${fmtMoney(svc, currency)}`, {
          aria: t('Servis ücreti', 'Service charge'),
          hint: ticket.serviceCharge?.guestCountMissing ? t('Kişi sayısı girilmedi; servis ücreti uygulanmadı.', 'Guest count missing; service charge not applied.') : null,
        })}
      {row(t('KDV (dahil)', 'VAT (included)'), fmtMoney(ticket.taxTotal, currency), { aria: t('KDV', 'VAT') })}
      {!!ticket.promotions?.length && (
        <Box sx={{ gridColumn: '1 / -1' }}>
          <PromoNotes currency={currency} notes={ticket.promotions} />
        </Box>
      )}
    </Box>
  );
}

/** Sunucu metnindeki sonek para biçimini ("20,00 ₺") ekranın tek biçimine ("₺20,00") çevirir. */
export const moneyText = (t: string) => t.replace(/(\d{1,3}(?:\.\d{3})*,\d{2})\s?(?:₺|TL)/g, '₺$1');

/** "Neden bu indirim?": uygulanan promosyonlar tutarıyla, uygulanmayanlar nedeniyle (soluk). */
export function PromoNotes({ currency, notes }: { currency?: string; notes: NonNullable<Ticket['promotions']> }) {
  const ds = useDs();
  const ring = useFocusRing();
  const id = useId();
  const [open, setOpen] = useState(false);
  const { t } = useLanguage();
  if (!notes.length) return null;
  // Uygulanan promosyon yoksa "Neden bu indirim?" yanıltıcı: yalnız açıklamalar.
  const anyApplied = notes.some((n) => n.applied && n.amount > 0);
  return (
    <Box>
      <ButtonBase
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        sx={{ minHeight: 44, gap: 0.5, color: ds.accent, fontSize: 13, fontWeight: 600, borderRadius: '6px', px: 0.5, ml: -0.5, ...ring }}
      >
        <HelpOutlineIcon sx={{ fontSize: 16 }} aria-hidden />
        {anyApplied ? t('Neden bu indirim?', 'Why this discount?') : t('Promosyonlar', 'Promotions')}
        {open ? <ExpandLessIcon sx={{ fontSize: 18 }} aria-hidden /> : <ExpandMoreIcon sx={{ fontSize: 18 }} aria-hidden />}
      </ButtonBase>
      <Collapse in={open} id={id}>
        <Box component="ul" aria-label={t('Promosyon açıklamaları', 'Promotion details')} sx={{ listStyle: 'none', m: 0, p: 0, pb: 0.5 }}>
          {notes.map((n) => (
            <Box component="li" key={n.promotionId} sx={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 1, py: 0.25, fontSize: 13, color: n.applied ? ds.ink : ds.ink3 }}>
              <span>
                <Box component="span" sx={{ fontWeight: 700 }}>
                  {n.name || t('İndirim', 'Discount')}
                </Box>
                {n.text ? ` · ${moneyText(n.text)}` : ''}
                {!n.applied && (
                  <Box component="span" sx={srOnly}>
                    {` (${t('uygulanmadı', 'not applied')})`}
                  </Box>
                )}
              </span>
              <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', color: n.applied ? ds.good : ds.ink3 }}>
                {n.applied && n.amount > 0 ? `−${fmtMoney(n.amount, currency)}` : '—'}
              </Box>
            </Box>
          ))}
        </Box>
      </Collapse>
    </Box>
  );
}

/** POS-4b: elle/kuponla seçilen kampanyalar (adisyon başında rozet); dokununca Kampanya / kupon penceresi. */
export function SelectedPromotions({ currency, notes, onOpen }: { currency?: string; notes: NonNullable<Ticket['promotions']>; onOpen?(): void }) {
  const ds = useDs();
  const { t } = useLanguage();
  const picked = notes.filter((n) => n.selected);
  if (!picked.length) return null;
  return (
    <Box component="ul" aria-label={t('Seçili kampanyalar', 'Selected promotions')} sx={{ listStyle: 'none', m: 0, px: 1.5, pb: 1, display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
      {picked.map((n) => {
        const on = n.applied && n.amount > 0;
        const kind = n.mode === 'COUPON' ? t('Kupon', 'Coupon') : t('Kampanya', 'Promotion');
        const text = `${kind}: ${n.name}${on ? ` −${fmtMoney(n.amount, currency)}` : ` (${t('uygulanmadı', 'not applied')})`}`;
        return (
          <li key={n.promotionId}>
            <Tooltip title={n.text ? moneyText(n.text) : text}>
              <Chip
                icon={<SellOutlinedIcon sx={{ fontSize: 16 }} />}
                label={text}
                onClick={onOpen}
                aria-label={`${text}${!on && n.text ? `: ${moneyText(n.text)}` : ''}${onOpen ? `, ${t('değiştir', 'change')}` : ''}`}
                variant={on ? 'filled' : 'outlined'}
                sx={{ height: 36, fontWeight: 700, maxWidth: '100%', bgcolor: on ? ds.goodSoft : undefined, color: on ? ds.good : ds.ink2, borderColor: on ? undefined : ds.line2, '& .MuiChip-icon': { color: 'inherit' }, ...(onOpen ? { '&::after': { content: '""', position: 'absolute', inset: -4 } , position: 'relative' } : {}) }}
              />
            </Tooltip>
          </li>
        );
      })}
    </Box>
  );
}

const timeText = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
};

/** İptal/zayi edilenler (katlanır). */
export function RemovedList({ currency, removed }: { currency?: string; removed: NonNullable<Ticket['removed']> }) {
  const ds = useDs();
  const { t } = useLanguage();
  const id = useId();
  const [open, setOpen] = useState(false);
  if (!removed.length) return null;
  const total = removed.reduce((a, r) => a + r.total, 0);
  return (
    <Box sx={{ borderBottom: `1px solid ${ds.line}` }}>
      <ButtonBase
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        sx={{ width: '100%', justifyContent: 'space-between', px: 2, minHeight: 44, color: ds.ink2, fontSize: 14, fontWeight: 600 }}
      >
        <span>
          {t('İptal/zayi edilenler', 'Voided and wasted')} ({removed.length}) · {fmtMoney(total, currency)}
        </span>
        {open ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
      </ButtonBase>
      <Collapse in={open} id={id}>
        <Box component="ul" aria-label={t('İptal/zayi edilenler', 'Voided and wasted')} sx={{ listStyle: 'none', m: 0, px: 2, pb: 1 }}>
          {removed.map((r) => (
            <Box component="li" key={r.id} sx={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 0.25, py: 0.75, borderTop: `1px dashed ${ds.line}` }}>
              <Typography variant="body2" sx={{ textDecoration: 'line-through', color: ds.ink2 }}>
                {qtyText(r.quantity)} × {r.name}
              </Typography>
              <Typography variant="body2" sx={{ textDecoration: 'line-through', color: ds.ink3, fontVariantNumeric: 'tabular-nums' }}>
                {fmtMoney(r.total, currency)}
              </Typography>
              <Typography variant="caption" sx={{ gridColumn: '1 / -1', color: ds.ink3 }}>
                <Box component="span" sx={{ fontWeight: 700, color: r.kind === 'WASTE' ? ds.warn : ds.crit }}>
                  {r.kind === 'WASTE' ? t('Zayi', 'Waste') : t('İptal', 'Voided')}
                </Box>
                {r.reason ? ` · ${r.reason}` : ''}
                {r.note ? ` · ${r.note}` : ''}
                {r.byName ? ` · ${r.byName}` : ''}
                {r.at ? ` · ${timeText(r.at)}` : ''}
              </Typography>
            </Box>
          ))}
        </Box>
      </Collapse>
    </Box>
  );
}

/** Kapanmış adisyon (birleştirildi, iptal edildi) şeridi; ekran salt okunur. */
export function ClosedBanner({ ticket, onOpenMerged, onLeave }: { ticket: Ticket; onOpenMerged?(id: string): void; onLeave?(): void }) {
  const { t } = useLanguage();
  if (ticket.status === 'OPEN' || ticket.status === 'PAID') return null;
  const merged = ticket.status === 'MERGED';
  const c = ticket.cancel;
  const text = merged
    ? t('Adisyon #{n} başka bir adisyonla birleştirildi. Ekran salt okunur.', 'Ticket #{n} was merged into another ticket. This screen is read-only.', { n: ticket.number ?? '' })
    : t('Adisyon #{n} iptal edildi{why}. Ekran salt okunur.', 'Ticket #{n} was canceled{why}. This screen is read-only.', { n: ticket.number ?? '', why: `${c?.reason ? `: ${c.reason}` : ''}${c?.note ? ` (${c.note})` : ''}${c?.byName ? ` · ${c.byName}` : ''}` });
  return (
    <Alert
      severity={merged ? 'info' : 'warning'}
      role="status"
      sx={{ mx: 1.5, mb: 1, alignItems: 'center' }}
      action={
        <Box sx={{ display: 'flex', gap: 0.5 }}>
          {merged && ticket.mergedIntoId && onOpenMerged && (
            <Button color="inherit" size="small" variant="outlined" onClick={() => onOpenMerged(ticket.mergedIntoId!)}>
              {t('Birleşen adisyonu aç', 'Open merged ticket')}
            </Button>
          )}
          {onLeave && (
            <Button color="inherit" size="small" onClick={onLeave}>
              {t('Kapat', 'Close')}
            </Button>
          )}
        </Box>
      }
    >
      {text}
    </Alert>
  );
}
