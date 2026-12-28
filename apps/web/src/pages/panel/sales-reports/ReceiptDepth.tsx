/**
 * Fiş ayrıntısının 38. aşamada gelen kısmı: masa, kişi sayısı, kanal,
 * bahşiş, servis bedeli, ikram, indirim adı ve nedeni, iptal notu, cihaz;
 * silinen kalemler, geçmeyen ödemeler ve banka künyesi. Kasa bu bilgileri
 * göndermediyse hiçbir şey çizilmez.
 */
import { Box, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import type { SaleDetail } from '../../../api/types';
import { dsOf } from '../../../design/ds';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { currentLocale, t as translate, tx } from '../../../i18n';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const ORDER_TYPE: Record<string, string> = { DINE_IN: tx('Masada'), TAKEAWAY: tx('Gel-al'), DELIVERY: tx('Paket servis') };
const VOID_STATE: Record<string, string> = { FAILED: tx('Geçmedi'), PENDING: tx('Bekliyor'), REMOVED: tx('Silindi'), VOIDED: tx('Silindi'), PENDING_DEVICE_VOID: tx('Cihazda iptal bekliyor'), RETURNED: tx('İade edildi') };

/** Fişin özet alanlarına eklenecek satırlar: [başlık, değer]. Boş olanlar gelmez. */
export function receiptDepthFacts(sale: SaleDetail): [string, ReactNode][] {
  const out: [string, ReactNode][] = [];
  const add = (label: string, value: ReactNode | null | undefined | false) => {
    if (value !== null && value !== undefined && value !== false && value !== '') out.push([label, value]);
  };
  add(translate('Masa'), sale.tableName && (sale.tableSection ? `${sale.tableName} (${sale.tableSection})` : sale.tableName));
  add(translate('Kişi sayısı'), sale.guestCount ? String(sale.guestCount) : null);
  add(translate('Kanal'), sale.channel ?? (sale.orderType ? translate(ORDER_TYPE[sale.orderType]) : null));
  add(translate('İş günü'), sale.businessDate && sale.businessDate.slice(0, 10) !== sale.soldAt.slice(0, 10) ? fmtDate(sale.businessDate.slice(0, 10)) : null);
  add(translate('Açılış'), sale.openedAt ? fmtDateTime(sale.openedAt) : null);
  add(translate('Kapanış'), sale.closedAt ? fmtDateTime(sale.closedAt) : null);
  add(translate('Servis bedeli'), sale.serviceCharge ? fmtMoney(sale.serviceCharge, sale.currency) : null);
  add(translate('Bahşiş'), sale.tipTotal ? `${fmtMoney(sale.tipTotal, sale.currency)} (${translate('toplama girmez')})` : null);
  add(translate('İkram'), sale.treatTotal ? fmtMoney(sale.treatTotal, sale.currency) : null);
  add(translate('İndirim adı'), sale.discountName);
  add(translate('İndirim nedeni'), sale.discountReason);
  add(translate('İptal eden'), sale.cancelledByName);
  add(translate('İptal notu'), sale.cancelNote);
  add(translate('Cihaz'), sale.deviceName);
  return out;
}

function Title({ children }: { children: ReactNode }) {
  return (
    <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600, mt: 3, mb: 1 }}>
      {children}
    </Typography>
  );
}

/** Kalem adının yanına düşülecek kısa not: ikram, menü içi, kalem indirimi, not. */
export function itemDepthNote(i: SaleDetail['items'][number], currency?: string | null): string {
  const parts: string[] = [];
  if (i.treat) parts.push(i.grossTotal ? translate('İkram ({fmtMoney})', { fmtMoney: fmtMoney(i.grossTotal, currency) }) : translate('İkram'));
  else if (i.treatPart) parts.push(translate('İkram ({fmtMoney})', { fmtMoney: fmtMoney(i.treatPart, currency) }));
  if (i.inBundle) parts.push(translate('Menü içinde'));
  if (i.discountTotal) parts.push(`${i.discountName ?? translate('İndirim')} ${fmtMoney(i.discountTotal, currency)}`);
  if (i.note) parts.push(i.note);
  return parts.join(' · ');
}

/** Silinen kalemler, geçmeyen ödemeler ve banka künyesi. */
export function ReceiptDepthSections({ sale }: { sale: SaleDetail }) {
  const removed = sale.removedItems ?? [];
  const voids = sale.voidPayments ?? [];
  const banked = sale.payments.filter((p) => p.bank);
  if (removed.length === 0 && voids.length === 0 && banked.length === 0) return null;
  const frame = (t: Parameters<typeof dsOf>[0]) => ({ border: `1px solid ${dsOf(t).line}`, borderRadius: 2 });
  return (
    <>
      {banked.length > 0 && (
        <Box component="section" aria-label={translate('Banka bilgileri')}>
          <Title>{translate('Banka bilgileri')}</Title>
          <TableContainer sx={frame}>
            <Table size="small" aria-label={translate('Ödemelerin banka bilgileri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Ödeme tipi')}</TableCell>
                  <TableCell>{translate('Banka')}</TableCell>
                  <TableCell>{translate('Kart')}</TableCell>
                  <TableCell>{translate('Onay kodu')}</TableCell>
                  <TableCell>{translate('Referans')}</TableCell>
                  <TableCell>{translate('Terminal')}</TableCell>
                  <TableCell>{translate('Ödeme zamanı')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {banked.map((p, n) => (
                  <TableRow key={n}>
                    <TableCell>{p.label}</TableCell>
                    <TableCell>{p.bank!.bankName ?? '–'}</TableCell>
                    <TableCell sx={numeric}>{p.bank!.cardLast4 ? `•••• ${p.bank!.cardLast4}` : '–'}</TableCell>
                    <TableCell sx={numeric}>{p.bank!.authCode ?? '–'}</TableCell>
                    <TableCell sx={numeric}>{p.bank!.referenceNo ?? '–'}</TableCell>
                    <TableCell sx={numeric}>{p.bank!.terminalId ?? '–'}</TableCell>
                    <TableCell>{p.bank!.paidAt ? fmtDateTime(p.bank!.paidAt) : '–'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
      {voids.length > 0 && (
        <Box component="section" aria-label={translate('Geçmeyen ödemeler')}>
          <Title>{translate('Geçmeyen ve silinen ödemeler')}</Title>
          <TableContainer sx={(t) => ({ ...frame(t), maxWidth: 560 })}>
            <Table size="small" aria-label={translate('Geçmeyen ve silinen ödemeler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Ödeme tipi')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell>{translate('Silen')}</TableCell>
                  <TableCell align="right">{translate('Tutar')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {voids.map((p, n) => (
                  <TableRow key={n}>
                    <TableCell>{p.label}</TableCell>
                    <TableCell>{translate(VOID_STATE[p.state] ?? p.state)}</TableCell>
                    <TableCell>{p.removedByName ?? '–'}</TableCell>
                    <TableCell align="right" sx={numeric}>
                      {fmtMoney(p.amount, sale.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            {translate('Bu satırlar ödenen tutara ve ciroya girmez.')}
          </Typography>
        </Box>
      )}
      {removed.length > 0 && (
        <Box component="section" aria-label={translate('Silinen kalemler')}>
          <Title>{translate('Silinen kalemler')}</Title>
          <TableContainer sx={frame}>
            <Table size="small" aria-label={translate('Silinen kalemler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Ürün')}</TableCell>
                  <TableCell align="right">{translate('Miktar')}</TableCell>
                  <TableCell align="right">{translate('Tutar')}</TableCell>
                  <TableCell>{translate('Zayi')}</TableCell>
                  <TableCell>{translate('Silen')}</TableCell>
                  <TableCell>{translate('Neden')}</TableCell>
                  <TableCell>{translate('Zaman')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {removed.map((r, n) => (
                  <TableRow key={n}>
                    <TableCell>{r.name}</TableCell>
                    <TableCell align="right" sx={numeric}>
                      {r.quantity.toLocaleString(currentLocale())}
                    </TableCell>
                    <TableCell align="right" sx={numeric}>
                      {fmtMoney(r.total, sale.currency)}
                    </TableCell>
                    <TableCell>{r.waste ? translate('Zayi') : r.sentToKitchen === false ? translate('Hazırlanmadan silindi') : '–'}</TableCell>
                    <TableCell>{r.removedByName ?? '–'}</TableCell>
                    <TableCell>{[r.reason, r.note].filter(Boolean).join(' · ') || '–'}</TableCell>
                    <TableCell>{r.removedAt ? fmtDateTime(r.removedAt) : '–'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            {translate('Silinen kalemler satış değildir; fiş toplamına girmez.')}
          </Typography>
        </Box>
      )}
    </>
  );
}
