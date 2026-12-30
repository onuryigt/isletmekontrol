/**
 * "Sıra dışı fişler": her fişe verilen puan ve nedenleri, puanı yüksek olan önce.
 * Hesap sunucudadır (`docs/sozlesme/supheli-islem.md`); puan suçlama gibi gösterilmez.
 */
import { Alert, Box, Button, Card, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { t as translate } from '../../i18n';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from '../../lib/format';
import { type ReceiptFilters, receiptTitle, REVIEW_FILTERS, reviewBadge, type ReviewFilter } from '../../lib/receipts';
import { type OddReceipt, oddReceiptsPath, useOddReceipts } from '../../lib/saleDeviations';
import { ReceiptPager } from './ReceiptAlerts';
import { ReviewDialog } from './ReceiptDetail';

const HIGH = 60;

function Receipt({ row, onOpen, onReview }: { row: OddReceipt; onOpen(): void; onReview(): void }) {
  const fis = receiptTitle(row);
  const review = row.review && reviewBadge(row.review.status);
  return (
    <Card component="li" sx={{ p: 2 }}>
      <Stack direction="row" spacing={2} justifyContent="space-between" alignItems="flex-start">
        <Box sx={{ minWidth: 0 }}>
          <Link component="button" type="button" onClick={onOpen} aria-label={translate('Fiş {fis} ayrıntısı', { fis })} sx={{ fontSize: 16, fontWeight: 600, textAlign: 'left', overflowWrap: 'anywhere' }}>
            {fis}
          </Link>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {[row.branchName, fmtDateTime(row.soldAt), row.staffName, fmtMoney(row.total, row.currency)].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="flex-end">
          <StatusBadge status={row.score >= HIGH ? 'behind' : 'info'} label={translate('Puan {n}', { n: row.score })} />
          {review && <StatusBadge status={review.status} label={translate(review.label)} />}
        </Stack>
      </Stack>
      <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
        {row.reasons.map((r) => (
          <Typography component="li" variant="body2" key={r.code}>
            {r.text}
          </Typography>
        ))}
      </Box>
      {row.review?.note && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1, overflowWrap: 'anywhere' }}>
          {`${row.review.reviewerName ?? translate('Bir yönetici')}: ${row.review.note}`}
        </Typography>
      )}
      <Button onClick={onReview} sx={{ mt: 1, minHeight: 44 }} aria-label={row.review ? translate('Fiş {fis}: incelemeyi değiştir', { fis }) : translate('Fiş {fis}: incele', { fis })}>
        {row.review ? translate('Değiştir') : translate('İncele')}
      </Button>
    </Card>
  );
}

export function OddReceipts({ filters, update, enabled, membershipId }: { filters: ReceiptFilters; update(patch: Partial<ReceiptFilters>): void; enabled: boolean; membershipId: string | undefined }) {
  const q = useOddReceipts(oddReceiptsPath(filters), enabled);
  const [reviewing, setReviewing] = useState<OddReceipt | null>(null);
  const data = q.error ? undefined : q.data;
  const young = data?.branches.filter((b) => !b.compared) ?? [];
  return (
    <>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
        <TextField select size="small" label={translate('İnceleme durumu')} value={filters.review} onChange={(e) => update({ review: e.target.value as ReviewFilter })} sx={{ minWidth: 220 }}>
          {REVIEW_FILTERS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {translate(o.label)}
            </MenuItem>
          ))}
        </TextField>
        {data && (
          <Typography variant="body2" color="text.secondary">
            {translate('{bas} – {bit} arasındaki geçmişle karşılaştırılır.', { bas: fmtDate(data.history.from), bit: fmtDate(data.history.to) })}
          </Typography>
        )}
      </Stack>
      <Alert severity="info" sx={{ mb: 2 }}>
        {translate('Puan bir hata ya da suç göstermez; önce hangi fişe bakacağınızı söyler. Nedenler fişin altında yazar.')}
        {young.length > 0 && ` ${translate('{subeler}: geçmişi az (en az {n} fiş gerekir), indirim, tutar ve saat karşılaştırılmadı.', { subeler: young.map((b) => b.branchName).join(', '), n: data!.history.needed })}`}
      </Alert>
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {enabled && q.isPending && <Loading label={translate('Fişler puanlanıyor')} />}
      {data && (
        <Box sx={{ opacity: q.isPlaceholderData ? 0.6 : 1 }}>
          {data.rows.length === 0 ? (
            <EmptyState title={translate('Sıra dışı fiş yok')} text={translate('Bu aralıkta {n} fişe bakıldı. Tarihi, şubeyi ya da inceleme durumunu değiştirerek tekrar bakabilirsiniz.', { n: fmtNumber(data.scored, 0) })} />
          ) : (
            <>
              <Typography variant="body2" color="text.secondary" role="status" sx={{ mb: 1 }}>
                {translate('{toplam} fişin {n} tanesi, puanı yüksek olan önce', { toplam: fmtNumber(data.scored, 0), n: fmtNumber(data.total, 0) })}
              </Typography>
              <Stack component="ul" spacing={1.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {data.rows.map((r) => (
                  <Receipt key={r.id} row={r} onOpen={() => update({ saleId: r.id })} onReview={() => setReviewing(r)} />
                ))}
              </Stack>
              <ReceiptPager total={data.total} page={filters.page} onPage={(page) => update({ page })} />
            </>
          )}
        </Box>
      )}
      {reviewing && (
        <ReviewDialog
          row={{ ...reviewing, reasons: reviewing.reasons.map((r) => r.text) }}
          canReview={!reviewing.staffMembershipId || reviewing.staffMembershipId !== membershipId}
          onClose={() => setReviewing(null)}
          onOpenDetail={() => {
            const id = reviewing.id;
            setReviewing(null);
            update({ saleId: id });
          }}
        />
      )}
    </>
  );
}
