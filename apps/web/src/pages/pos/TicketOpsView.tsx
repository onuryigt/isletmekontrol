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

function packageLabel(line: TicketLine) {
  return line.discount?.name ? 'Paket · ' + line.discount.name : 'Paket';
}

/** Ekran okuyucu için kalem işlemleri özeti. */
export function lineOpsText(l: TicketLine, currency?: string): string {
  const out: string[] = [];
  if (l.treat) out.push(`ikram${l.treat.reason ? ` (${l.treat.reason})` : ''}`);
  if (l.promo) out.push(`promosyon ${l.promo.name}, ${fmtMoney(l.promo.amount, currency)}`);
  if (l.discount && l.packageGrantId) out.push(packageLabel(l) + ', ' + fmtMoney(l.discount.amount, currency));
  else if (l.discount) out.push(`indirim ${discountLabel(l.discount, currency)}, ${fmtMoney(l.discount.amount, currency)}`);
  if (l.listUnitPrice && l.listUnitPrice !== l.unitPrice) out.push(`fiyat değişti, liste fiyatı ${fmtMoney(l.listUnitPrice, currency)}`);
  if (l.sent) out.push('kayda geçti');
  return out.join(', ');
}

/** Kalem rozetleri: "İkram", "-%10" (ipucunda sebep ve kim), fiyat değişikliği. */
export function LineBadges({ currency, line }: { currency?: string; line: TicketLine }) {
  const ds = useDs();
  const d = line.discount;
  const changed = !!line.listUnitPrice && line.listUnitPrice !== line.unitPrice;
  const promo = line.promo && line.promo.amount > 0 && !line.treat ? line.promo : null;
  if (!line.treat && !d && !changed && !promo) return null;
  return (
    <Box component="span" sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, fontSize: 15, fontWeight: 600, color: ds.ink }}>
      {line.treat && (
        <Tooltip title={[line.treat.reason, line.treat.note, line.treat.byName ? `İkram eden: ${line.treat.byName}` : null].filter(Boolean).join(' · ') || 'İkram'}>
          <span>İkram</span>
        </Tooltip>
      )}
      {promo && (
        <Tooltip title={`Otomatik promosyon: ${promo.name}`}>
          <span aria-label={`Promosyon ${promo.name}, −${fmtMoney(promo.amount, currency)}`}>{`${promo.name} −${fmtMoney(promo.amount, currency)}`}</span>
        </Tooltip>
      )}
      {d && line.packageGrantId && <span>{packageLabel(line)} · {discountLabel(d, currency)}</span>}
      {d && !line.packageGrantId && (
        <Tooltip title={[d.name, d.reason, d.byName ? `Yapan: ${d.byName}` : null].filter(Boolean).join(' · ') || 'İndirim'}>
          <span aria-label={`İndirim ${discountLabel(d, currency)}`}>{discountLabel(d, currency)}</span>
        </Tooltip>
      )}
      {changed && (
        <Tooltip title={line.priceReason ? `Fiyat değişikliği: ${line.priceReason}` : 'Fiyat değiştirildi'}>
          <Box component="s" sx={{ fontWeight: 500, color: ds.ink2 }}>{`Liste ${fmtMoney(line.listUnitPrice!, currency)}`}</Box>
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
  const gross = shownTotal(line);
  const net = lineNet(line);
  if (net === gross) return <>{plainMoney(gross, currency)}</>;
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end' }}>
      <span>{plainMoney(net, currency)}</span>
      <Box component="s" aria-label={`Liste tutarı ${fmtMoney(gross, currency)}`} sx={{ fontSize: 15, fontWeight: 500, color: ds.ink2 }}>
        {plainMoney(gross, currency)}
      </Box>
    </Box>
  );
}

/** Kayda geçmiş kalem: gönderilmemişler yazıyla ayrıldığı için yalnız ekran okuyucuya söylenir. */
export const SentMark = () => <Box component="span" aria-label="Kayda geçti" sx={srOnly} />;

/** POS-4 toplam dökümü; düzeltme yoksa null (eski iki satır kalır). */
export function TotalsBreakdown({ currency, ticket }: { currency?: string; ticket: Pick<Ticket, 'subtotal' | 'treatTotal' | 'discountTotal' | 'serviceChargeTotal' | 'discount' | 'discounts' | 'serviceCharge' | 'taxTotal' | 'total' | 'promoTotal' | 'promotions'> }) {
  const ds = useDs();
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
    <Box component="dl" aria-label="Toplam dökümü" sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, '& dt': { color: ds.ink2 }, '& dd': { m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }}>
      {row('Ara toplam (KDV dahil)', fmtMoney(ticket.subtotal, currency), { aria: 'Ara toplam' })}
      {treat > 0 && row('İkram', `−${fmtMoney(treat, currency)}`, { tone: ds.good })}
      {promo > 0 && row('Promosyon', `−${fmtMoney(promo, currency)}`, { tone: ds.good })}
      {lineDisc > 0 && row('Kalem indirimleri', `−${fmtMoney(lineDisc, currency)}`, { tone: ds.good })}
      {ticket.discounts && ticket.discounts.length > 1 ? ticket.discounts.map((d, i) => (
        <Fragment key={d.id ?? i}>
          {row(`${i + 1}. indirim (${d.name || discountLabel(d, currency)})`, `−${fmtMoney(d.amount, currency)}`, { tone: ds.good, aria: `${i + 1}. adisyon indirimi` })}
        </Fragment>
      )) : ticketDisc > 0 && row(`Adisyon indirimi (${discountLabel(ticket.discount!, currency).replace(/^-/, '')})`, `−${fmtMoney(ticketDisc, currency)}`, { tone: ds.good, aria: 'Adisyon indirimi' })}
      {svc > 0 &&
        row(`Servis ücreti${ticket.serviceCharge ? ` (${serviceChargeText(ticket.serviceCharge, currency)})` : ''}`, `+${fmtMoney(svc, currency)}`, {
          aria: 'Servis ücreti',
          hint: ticket.serviceCharge?.guestCountMissing ? 'Kişi sayısı girilmedi; servis ücreti uygulanmadı.' : null,
        })}
      {row('KDV (dahil)', fmtMoney(ticket.taxTotal, currency), { aria: 'KDV' })}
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
        {anyApplied ? 'Neden bu indirim?' : 'Promosyonlar'}
        {open ? <ExpandLessIcon sx={{ fontSize: 18 }} aria-hidden /> : <ExpandMoreIcon sx={{ fontSize: 18 }} aria-hidden />}
      </ButtonBase>
      <Collapse in={open} id={id}>
        <Box component="ul" aria-label="Promosyon açıklamaları" sx={{ listStyle: 'none', m: 0, p: 0, pb: 0.5 }}>
          {notes.map((n) => (
            <Box component="li" key={n.promotionId} sx={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 1, py: 0.25, fontSize: 13, color: n.applied ? ds.ink : ds.ink3 }}>
              <span>
                <Box component="span" sx={{ fontWeight: 700 }}>
                  {n.name || t('İndirim', 'Discount')}
                </Box>
                {n.text ? ` · ${moneyText(n.text)}` : ''}
                {!n.applied && (
                  <Box component="span" sx={srOnly}>
                    {' '}(uygulanmadı)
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
  const picked = notes.filter((n) => n.selected);
  if (!picked.length) return null;
  return (
    <Box component="ul" aria-label="Seçili kampanyalar" sx={{ listStyle: 'none', m: 0, px: 1.5, pb: 1, display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
      {picked.map((n) => {
        const on = n.applied && n.amount > 0;
        const kind = n.mode === 'COUPON' ? 'Kupon' : 'Kampanya';
        const text = `${kind}: ${n.name}${on ? ` −${fmtMoney(n.amount, currency)}` : ' (uygulanmadı)'}`;
        return (
          <li key={n.promotionId}>
            <Tooltip title={n.text ? moneyText(n.text) : text}>
              <Chip
                icon={<SellOutlinedIcon sx={{ fontSize: 16 }} />}
                label={text}
                onClick={onOpen}
                aria-label={`${text}${!on && n.text ? `: ${moneyText(n.text)}` : ''}${onOpen ? ', değiştir' : ''}`}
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
          İptal/zayi edilenler ({removed.length}) · {fmtMoney(total, currency)}
        </span>
        {open ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
      </ButtonBase>
      <Collapse in={open} id={id}>
        <Box component="ul" aria-label="İptal/zayi edilenler" sx={{ listStyle: 'none', m: 0, px: 2, pb: 1 }}>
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
                  {r.kind === 'WASTE' ? 'Zayi' : 'İptal'}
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
  if (ticket.status === 'OPEN' || ticket.status === 'PAID') return null;
  const merged = ticket.status === 'MERGED';
  const c = ticket.cancel;
  const text = merged
    ? `Adisyon #${ticket.number} başka bir adisyonla birleştirildi. Ekran salt okunur.`
    : `Adisyon #${ticket.number} iptal edildi${c?.reason ? `: ${c.reason}` : ''}${c?.note ? ` (${c.note})` : ''}${c?.byName ? ` · ${c.byName}` : ''}. Ekran salt okunur.`;
  return (
    <Alert
      severity={merged ? 'info' : 'warning'}
      role="status"
      sx={{ mx: 1.5, mb: 1, alignItems: 'center' }}
      action={
        <Box sx={{ display: 'flex', gap: 0.5 }}>
          {merged && ticket.mergedIntoId && onOpenMerged && (
            <Button color="inherit" size="small" variant="outlined" onClick={() => onOpenMerged(ticket.mergedIntoId!)}>
              Birleşen adisyonu aç
            </Button>
          )}
          {onLeave && (
            <Button color="inherit" size="small" onClick={onLeave}>
              Kapat
            </Button>
          )}
        </Box>
      }
    >
      {text}
    </Alert>
  );
}
