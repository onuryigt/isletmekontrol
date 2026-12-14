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

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const ORDER_TYPE: Record<string, string> = { DINE_IN: 'Masada', TAKEAWAY: 'Gel-al', DELIVERY: 'Paket servis' };
const VOID_STATE: Record<string, string> = { FAILED: 'Geçmedi', PENDING: 'Bekliyor', REMOVED: 'Silindi', VOIDED: 'Silindi', PENDING_DEVICE_VOID: 'Cihazda iptal bekliyor' };

/** Fişin özet alanlarına eklenecek satırlar: [başlık, değer]. Boş olanlar gelmez. */
export function receiptDepthFacts(sale: SaleDetail): [string, ReactNode][] {
  const out: [string, ReactNode][] = [];
  const add = (label: string, value: ReactNode | null | undefined | false) => {
    if (value !== null && value !== undefined && value !== false && value !== '') out.push([label, value]);
  };
  add('Masa', sale.tableName && (sale.tableSection ? `${sale.tableName} (${sale.tableSection})` : sale.tableName));
  add('Kişi sayısı', sale.guestCount ? String(sale.guestCount) : null);
  add('Kanal', sale.channel ?? (sale.orderType ? ORDER_TYPE[sale.orderType] : null));
  add('İş günü', sale.businessDate && sale.businessDate.slice(0, 10) !== sale.soldAt.slice(0, 10) ? fmtDate(sale.businessDate.slice(0, 10)) : null);
  add('Açılış', sale.openedAt ? fmtDateTime(sale.openedAt) : null);
  add('Kapanış', sale.closedAt ? fmtDateTime(sale.closedAt) : null);
  add('Servis bedeli', sale.serviceCharge ? fmtMoney(sale.serviceCharge) : null);
  add('Bahşiş', sale.tipTotal ? `${fmtMoney(sale.tipTotal)} (toplama girmez)` : null);
  add('İkram', sale.treatTotal ? fmtMoney(sale.treatTotal) : null);
  add('İndirim adı', sale.discountName);
  add('İndirim nedeni', sale.discountReason);
  add('İptal eden', sale.cancelledByName);
  add('İptal notu', sale.cancelNote);
  add('Cihaz', sale.deviceName);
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
export function itemDepthNote(i: SaleDetail['items'][number]): string {
  const parts: string[] = [];
  if (i.treat) parts.push(i.grossTotal ? `İkram (${fmtMoney(i.grossTotal)})` : 'İkram');
  if (i.inBundle) parts.push('Menü içinde');
  if (i.discountTotal) parts.push(`${i.discountName ?? 'İndirim'} ${fmtMoney(i.discountTotal)}`);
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
        <Box component="section" aria-label="Banka bilgileri">
          <Title>Banka bilgileri</Title>
          <TableContainer sx={frame}>
            <Table size="small" aria-label="Ödemelerin banka bilgileri">
              <TableHead>
                <TableRow>
                  <TableCell>Ödeme tipi</TableCell>
                  <TableCell>Banka</TableCell>
                  <TableCell>Kart</TableCell>
                  <TableCell>Onay kodu</TableCell>
                  <TableCell>Referans</TableCell>
                  <TableCell>Terminal</TableCell>
                  <TableCell>Ödeme zamanı</TableCell>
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
        <Box component="section" aria-label="Geçmeyen ödemeler">
          <Title>Geçmeyen ve silinen ödemeler</Title>
          <TableContainer sx={(t) => ({ ...frame(t), maxWidth: 560 })}>
            <Table size="small" aria-label="Geçmeyen ve silinen ödemeler">
              <TableHead>
                <TableRow>
                  <TableCell>Ödeme tipi</TableCell>
                  <TableCell>Durum</TableCell>
                  <TableCell>Silen</TableCell>
                  <TableCell align="right">Tutar</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {voids.map((p, n) => (
                  <TableRow key={n}>
                    <TableCell>{p.label}</TableCell>
                    <TableCell>{VOID_STATE[p.state] ?? p.state}</TableCell>
                    <TableCell>{p.removedByName ?? '–'}</TableCell>
                    <TableCell align="right" sx={numeric}>
                      {fmtMoney(p.amount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            Bu satırlar ödenen tutara ve ciroya girmez.
          </Typography>
        </Box>
      )}
      {removed.length > 0 && (
        <Box component="section" aria-label="Silinen kalemler">
          <Title>Silinen kalemler</Title>
          <TableContainer sx={frame}>
            <Table size="small" aria-label="Silinen kalemler">
              <TableHead>
                <TableRow>
                  <TableCell>Ürün</TableCell>
                  <TableCell align="right">Miktar</TableCell>
                  <TableCell align="right">Tutar</TableCell>
                  <TableCell>Zayi</TableCell>
                  <TableCell>Silen</TableCell>
                  <TableCell>Neden</TableCell>
                  <TableCell>Zaman</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {removed.map((r, n) => (
                  <TableRow key={n}>
                    <TableCell>{r.name}</TableCell>
                    <TableCell align="right" sx={numeric}>
                      {r.quantity.toLocaleString('tr-TR')}
                    </TableCell>
                    <TableCell align="right" sx={numeric}>
                      {fmtMoney(r.total)}
                    </TableCell>
                    <TableCell>{r.waste ? 'Zayi' : r.sentToKitchen === false ? 'Hazırlanmadan silindi' : '–'}</TableCell>
                    <TableCell>{r.removedByName ?? '–'}</TableCell>
                    <TableCell>{[r.reason, r.note].filter(Boolean).join(' · ') || '–'}</TableCell>
                    <TableCell>{r.removedAt ? fmtDateTime(r.removedAt) : '–'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            Silinen kalemler satış değildir; fiş toplamına girmez.
          </Typography>
        </Box>
      )}
    </>
  );
}
