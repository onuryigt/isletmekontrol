/** Adisyonun sadakat dökümü: indirimler ile puan hareketleri iki ayrı listedir (docs/sozlesme/uye-raporlari.md, 5. bölüm). */
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { financeQs } from '../../../lib/finance';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { pointsLabel, type ProgramType, SOURCE_LABEL, TX_KIND_LABEL, type TxKind, type TxSource } from '../../../lib/loyalty';
import { useAccountQuery } from '../../../lib/queries';

interface Breakdown {
  id: string; number: number; createdAt: string; branchName: string | null; name: string;
  total: number; refundedTotal: number; amount: number; productDiscount: number; ticketDiscount: number;
  items: { name: string; quantity: number; total: number }[];
  discounts: { paymentId: string; type: 'PRODUCT' | 'TICKET'; amount: number; net: number; products: { name: string; quantity: number; amount: number }[] }[];
  movements: { id: string; kind: TxKind; source: TxSource; points: number; reversed: boolean; createdAt: string }[];
}

function Lines({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return (
    <Box component="section" aria-label={title}>
      <Typography variant="subtitle2" component="h3">{title}</Typography>
      {children.length ? <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>{children}</Box> : <Typography variant="body2" color="text.secondary">{empty}</Typography>}
    </Box>
  );
}

function Line({ left, note, right }: { left: ReactNode; note?: ReactNode; right: string }) {
  return (
    <Stack component="li" direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
      <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <Typography variant="body2" component="div">{left}</Typography>
        {note && <Typography variant="caption" color="text.secondary" component="div">{note}</Typography>}
      </Box>
      <Typography variant="body2" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{right}</Typography>
    </Stack>
  );
}

const count = (name: string, n: number) => (n === 1 ? name : `${name} × ${fmtNumber(n)}`);

export function LoyaltyTicketDialog({ id, businessId, type, close }: { id: string; businessId: string; type: ProgramType | null | undefined; close(): void }) {
  const currency = useLoyaltyCurrency();
  const q = useAccountQuery<Breakdown>('pos-loyalty-records', `/pos-admin/loyalty/records/tickets/${id}${financeQs({ businessId })}`, true, ['ticket', id]);
  const d = q.data;
  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="loyalty-ticket-title">
      <DialogTitle id="loyalty-ticket-title">{d ? t('Adisyon #{no}', { no: d.number }) : t('Adisyon dökümü')}</DialogTitle>
      <DialogContent>
        {q.isPending && <Loading />}
        <ErrorAlert error={q.error} />
        {d && (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">{[d.name, fmtDateTime(d.createdAt), d.branchName].filter(Boolean).join(' · ')}</Typography>
            <Lines title={t('Ürünler')} empty={t('Adisyonda ürün yok.')}>
              {d.items.map((x, i) => <Line key={i} left={count(x.name, x.quantity)} right={fmtMoney(x.total, currency)} />)}
            </Lines>
            <Lines title={t('Sadakat indirimleri')} empty={t('Bu adisyonda sadakat indirimi yok.')}>
              {d.discounts.map((x, i) => (
                <Line
                  key={x.paymentId + i}
                  left={x.type === 'PRODUCT' ? t('Ürün indirimi') : t('Adisyon indirimi')}
                  note={[x.products.map((p) => count(p.name, p.quantity)).join(', '), x.net !== x.amount && t('İade sonrası kalan; verilen {tutar}', { tutar: fmtMoney(x.amount, currency) })].filter(Boolean).join(' · ')}
                  right={fmtMoney(x.net, currency)}
                />
              ))}
            </Lines>
            <Lines title={t('Puan hareketleri')} empty={t('Bu adisyona puan yazılmamış.')}>
              {d.movements.map((m) => (
                <Line
                  key={m.id}
                  left={<Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center"><span>{t(TX_KIND_LABEL[m.kind])}</span>{m.reversed && <StatusBadge status="info" label={t('Geri alındı')} />}</Stack>}
                  note={`${t(SOURCE_LABEL[m.source])} · ${fmtDateTime(m.createdAt)}`}
                  right={pointsLabel(type, m.points, currency)}
                />
              ))}
            </Lines>
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.5, fontVariantNumeric: 'tabular-nums' }}>
              {([
                [t('Adisyon tutarı'), d.total],
                ...(d.refundedTotal ? [[t('İade edilen'), d.refundedTotal]] : []),
                [t('Ürün indirimi'), d.productDiscount],
                [t('Adisyon indirimi'), d.ticketDiscount],
                [t('Toplam sadakat indirimi'), d.amount],
              ] as [string, number][]).map(([label, v]) => (
                <Box key={label} sx={{ display: 'contents' }}>
                  <Typography component="dt" variant="body2">{label}</Typography>
                  <Typography component="dd" variant="body2" sx={{ m: 0, textAlign: 'end' }}>{fmtMoney(v, currency)}</Typography>
                </Box>
              ))}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions><Button onClick={close}>{t('Kapat')}</Button></DialogActions>
    </Dialog>
  );
}
