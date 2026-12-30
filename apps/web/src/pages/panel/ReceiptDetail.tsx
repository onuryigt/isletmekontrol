/**
 * Fiş ayrıntısı ve yönetici incelemesi (37. aşama). Ayrıntı penceresi
 * kalemleri, ödemeleri, kaynağı ve şüpheli işlem türünü gösterir; inceleme
 * formu hem burada hem şüpheli işlem listesindeki hızlı pencerede kullanılır.
 */
import CloseIcon from '@mui/icons-material/Close';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Radio,
  RadioGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useMediaQuery,
} from '@mui/material';
import type { Theme } from '@mui/material/styles';
import { FormEvent, type ReactNode, useState } from 'react';

import type { SaleAlertRow, SaleDetail, SaleReview, SaleReviewStatus } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { fmtDateTime, fmtMoney, fmtNumber, fmtPct } from '../../lib/format';
import { SALE_REVIEW_INVALIDATE, useAccountMutation, useSaleDetail } from '../../lib/queries';
import { PosReceiptActions } from './PosReceiptActions';
import { itemDepthNote, ReceiptDepthSections, receiptDepthFacts } from './sales-reports/ReceiptDepth';
import { fmtTaxRate, receiptBadges, receiptTitle, reviewBadge, SOURCE_KIND_LABEL, SUSPICIOUS_LABEL, suspiciousBadge } from '../../lib/receipts';
import { t as translate, tx } from '../../i18n';
import { rich, slot } from './richText';

const NOTE_MAX = 500;
const numeric = { fontVariantNumeric: 'tabular-nums' } as const;

/** Yapılmış incelemenin özeti: sonuç, kim, ne zaman, not. */
export function ReviewSummary({ review }: { review: SaleReview }) {
  const badge = reviewBadge(review.status);
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <StatusBadge status={badge.status} label={translate(badge.label)} />
        <Typography variant="body2" color="text.secondary">
          {review.reviewerName ?? translate('Bir yönetici')} · {fmtDateTime(review.reviewedAt)}
        </Typography>
      </Stack>
      {review.note && (
        <Typography variant="body2" sx={{ mt: 0.75, whiteSpace: 'pre-wrap' }}>
          {review.note}
        </Typography>
      )}
    </Box>
  );
}

/**
 * İnceleme formu: "Sorun yok" ya da "Sorunlu" (not zorunlu). Var olan
 * inceleme değiştirilebilir ya da geri alınabilir.
 */
export function ReviewForm({ saleId, review, odd = false, onSaved }: { saleId: string; review: SaleReview | null; /** Sıra dışı fişler listesinden: şubenin kurallarına girmese de incelenir. */ odd?: boolean; onSaved?: () => void }) {
  const [status, setStatus] = useState<SaleReviewStatus | null>(review?.status ?? null);
  const [note, setNote] = useState(review?.note ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useAccountMutation<{ status: SaleReviewStatus; note?: string; odd?: true }>((api, body) => api.put(`/sales-alerts/${saleId}/review`, body), SALE_REVIEW_INVALIDATE);
  const clear = useAccountMutation<void>((api) => api.delete(`/sales-alerts/${saleId}/review`), SALE_REVIEW_INVALIDATE);
  const busy = save.isPending || clear.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = note.trim();
    if (!status) return setProblem(translate('Sorun yok ya da Sorunlu seçin.'));
    if (status === 'ISSUE' && !text) return setProblem(translate('Sorunlu işaretlerken ne olduğunu not olarak yazın.'));
    setProblem(null);
    save.mutate({ status, ...(text ? { note: text } : {}), ...(odd ? { odd: true } : {}) }, { onSuccess: () => onSaved?.() });
  }

  return (
    <Box component="form" onSubmit={submit} noValidate>
      <ErrorAlert error={save.error ?? clear.error} />
      <RadioGroup
        row
        aria-label={translate('İnceleme sonucu')}
        value={status ?? ''}
        onChange={(e) => {
          setStatus(e.target.value as SaleReviewStatus);
          setProblem(null);
        }}
      >
        <FormControlLabel value="OK" control={<Radio />} label={translate('Sorun yok')} />
        <FormControlLabel value="ISSUE" control={<Radio />} label={translate('Sorunlu')} />
      </RadioGroup>
      <TextField
        label={translate('Not')}
        value={note}
        onChange={(e) => {
          setNote(e.target.value.slice(0, NOTE_MAX));
          setProblem(null);
        }}
        multiline
        minRows={2}
        fullWidth
        required={status === 'ISSUE'}
        error={!!problem}
        helperText={problem ?? (status === 'ISSUE' ? translate('Ne olduğunu yazın: kim, neden, ne yapıldı.') : translate('İsteğe bağlı. Örneğin: müşteri fikir değiştirdi, kasiyer doğruladı.'))}
        sx={{ mt: 1 }}
      />
      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
        <Button type="submit" variant="contained" disabled={busy}>
          {translate('İncelemeyi kaydet')}
        </Button>
        {review && (
          <Button color="inherit" disabled={busy} onClick={() => clear.mutate(undefined, { onSuccess: () => onSaved?.() })}>
            {translate('İncelemeyi geri al')}
          </Button>
        )}
      </Stack>
    </Box>
  );
}

const OWN_SALE_TEXT = tx('Bu fiş sizin adınıza kayıtlı; kendi fişinizi inceleyemezsiniz. Fişi başka bir yönetici inceleyebilir.');

/** Şüpheli işlem listesinden açılan hızlı inceleme penceresi. */
export interface ReviewDialogRow extends Pick<SaleAlertRow, 'id' | 'externalId' | 'receiptNo' | 'branchName' | 'soldAt' | 'staffName' | 'total' | 'discountTotal' | 'currency' | 'review'> {
  /** Şubenin kuralına giren tür; sıra dışı fişte yerine `reasons` gösterilir. */
  kind?: SaleAlertRow['kind'];
  discountPct?: number;
  reasons?: string[];
}

export function ReviewDialog({ row, canReview, onClose, onOpenDetail }: { row: ReviewDialogRow; canReview: boolean; onClose(): void; onOpenDetail(): void }) {
  const badge = row.kind && suspiciousBadge(row.kind);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="review-title">
      <DialogTitle id="review-title">{translate('Fiş {fis} incelemesi', { fis: receiptTitle(row) })}</DialogTitle>
      <DialogContent>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
          {badge && <StatusBadge status={badge.status} label={translate(badge.label)} />}
          <Typography variant="body2" color="text.secondary">
            {row.branchName} · {fmtDateTime(row.soldAt)}
            {row.staffName ? ` · ${row.staffName}` : ''}
          </Typography>
        </Stack>
        <Typography sx={{ mb: 2 }}>
          {rich(translate('Tutar {tutar}', { tutar: slot('tutar') }), { tutar: <b>{fmtMoney(row.total, row.currency)}</b> })}
          {row.discountTotal > 0 && (
            <>
              {' '}
              · {rich(translate('indirim {tutar} ({oran})', { tutar: slot('tutar'), oran: fmtPct(row.discountPct ?? (row.discountTotal * 100) / (row.total + row.discountTotal)) }), { tutar: <b>{fmtMoney(row.discountTotal, row.currency)}</b> })}
            </>
          )}
        </Typography>
        {!!row.reasons?.length && (
          <Box component="ul" sx={{ m: 0, mb: 2, pl: 2.5 }}>
            {row.reasons.map((text) => (
              <Typography component="li" variant="body2" key={text}>
                {text}
              </Typography>
            ))}
          </Box>
        )}
        {row.review && (
          <Box sx={{ mb: 2 }}>
            <ReviewSummary review={row.review} />
          </Box>
        )}
        {canReview ? <ReviewForm saleId={row.id} review={row.review} odd={!!row.reasons} onSaved={onClose} /> : <Alert severity="info">{translate(OWN_SALE_TEXT)}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onOpenDetail}>{translate('Fiş ayrıntısı')}</Button>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="dt" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary' }}>
        {label}
      </Typography>
      <Typography component="dd" sx={{ m: 0, fontSize: 14, overflowWrap: 'anywhere' }}>
        {children}
      </Typography>
    </Box>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600, mt: 3, mb: 1 }}>
      {children}
    </Typography>
  );
}

function DetailBody({ sale }: { sale: SaleDetail }) {
  const itemsTotal = sale.items.reduce((a, i) => a + i.total, 0);
  const itemStaff = sale.items.some((i) => i.staffName && i.staffName !== sale.staffName);
  // Açık adisyonda kısmi ödeme olağandır (POS-5): kalan ayrıca gösterilir, "eksik" uyarısı çıkmaz.
  const paidDiff = sale.paidTotal === null || sale.status === 'CANCELLED' || sale.status === 'OPEN' ? 0 : sale.paidTotal - sale.total;
  return (
    <>
      <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' }, gap: 2, m: 0 }}>
        <Fact label={translate('Şube')}>{sale.branchName}</Fact>
        <Fact label={translate('Fiş zamanı')}>{fmtDateTime(sale.soldAt)}</Fact>
        <Fact label={translate('Personel')}>{sale.staffName ?? translate('Belirtilmemiş')}</Fact>
        <Fact label={translate('Tür')}>{sale.type === 'RETURN' ? translate('İade fişi') : sale.status === 'OPEN' ? translate('Açık adisyon') : translate('Satış fişi')}</Fact>
        <Fact label={translate('Toplam')}>
          <Box component="span" sx={{ fontWeight: 600, ...numeric }}>
            {fmtMoney(sale.total, sale.currency)}
          </Box>
        </Fact>
        <Fact label={translate('İndirim')}>{sale.discountTotal > 0 ? `${fmtMoney(sale.discountTotal, sale.currency)} (${fmtPct(sale.discountPct)})` : translate('Yok')}</Fact>
        <Fact label={translate('Ödenen')}>{sale.paidTotal === null ? translate('Ödeme bilgisi gelmedi') : fmtMoney(sale.paidTotal, sale.currency)}</Fact>
        <Fact label={translate('KDV')}>{sale.taxTotal === null ? '–' : fmtMoney(sale.taxTotal, sale.currency)}</Fact>
        <Fact label={translate('Kaynak')}>
          {sale.sourceName}
          <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
            {SOURCE_KIND_LABEL[sale.sourceKind] ? translate(SOURCE_KIND_LABEL[sale.sourceKind]) : ''}
          </Box>
        </Fact>
        <Fact label={translate('Kasadaki kimlik')}>{sale.externalId}</Fact>
        <Fact label={translate('Bize ulaştı')}>{fmtDateTime(sale.receivedAt)}</Fact>
        {sale.cancelledAt && <Fact label={translate('İptal zamanı')}>{fmtDateTime(sale.cancelledAt)}</Fact>}
        {receiptDepthFacts(sale).map(([label, value]) => (
          <Fact key={label} label={label}>
            {value}
          </Fact>
        ))}
      </Box>
      {paidDiff !== 0 && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {paidDiff > 0 ? translate('Ödenen tutar fiş toplamından {tutar} fazla.', { tutar: fmtMoney(Math.abs(paidDiff), sale.currency) }) : translate('Ödenen tutar fiş toplamından {tutar} eksik.', { tutar: fmtMoney(Math.abs(paidDiff), sale.currency) })}
        </Alert>
      )}
      {sale.cancelledAfterClose && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {translate('Bu fiş kasadan önce tamamlanmış olarak geldi, sonra iptal edildi.')}
        </Alert>
      )}

      <SectionTitle>{translate('Kalemler|belge')}</SectionTitle>
      {sale.items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Kasa bu fişin ürün satırlarını göndermedi.')}
        </Typography>
      ) : (
        <TableContainer sx={(t) => ({ border: `1px solid ${dsOf(t).line}`, borderRadius: 2 })}>
          <Table size="small" aria-label={translate('Fiş kalemleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Ürün')}</TableCell>
                <TableCell>{translate('Kategori')}</TableCell>
                <TableCell align="right">{translate('Miktar')}</TableCell>
                <TableCell align="right">{translate('Birim fiyat')}</TableCell>
                <TableCell align="right">{translate('KDV')}</TableCell>
                {itemStaff && <TableCell>{translate('Giren|kişi')}</TableCell>}
                <TableCell align="right">{translate('Tutar')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {sale.items.map((i, n) => (
                <TableRow key={n}>
                  <TableCell>
                    {i.name}
                    {i.productCode && (
                      <Box component="span" sx={{ color: 'text.secondary', fontSize: 12, ml: 0.75 }}>
                        {i.productCode}
                      </Box>
                    )}
                    {itemDepthNote(i, sale.currency) && (
                      <Box component="span" sx={{ display: 'block', color: 'text.secondary', fontSize: 12 }}>
                        {itemDepthNote(i, sale.currency)}
                      </Box>
                    )}
                  </TableCell>
                  <TableCell>{i.category ?? '–'}</TableCell>
                  <TableCell align="right" sx={numeric}>
                    {fmtNumber(i.quantity, 3)}
                  </TableCell>
                  <TableCell align="right" sx={numeric}>
                    {fmtMoney(i.unitPrice, sale.currency)}
                  </TableCell>
                  <TableCell align="right" sx={numeric}>
                    {fmtTaxRate(i.taxRateBp, i.taxLabel)}
                  </TableCell>
                  {itemStaff && <TableCell>{i.staffName ?? '–'}</TableCell>}
                  <TableCell align="right" sx={numeric}>
                    {fmtMoney(i.total, sale.currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={itemStaff ? 6 : 5} sx={{ fontWeight: 600, color: 'text.primary' }}>
                  {translate('{n} kalem', { n: sale.items.length })}
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 600, color: 'text.primary', ...numeric }}>
                  {fmtMoney(itemsTotal, sale.currency)}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </TableContainer>
      )}

      <SectionTitle>{translate('Ödemeler')}</SectionTitle>
      {sale.payments.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Bu fiş için ödeme bilgisi gelmedi.')}
        </Typography>
      ) : (
        <TableContainer sx={(t) => ({ border: `1px solid ${dsOf(t).line}`, borderRadius: 2, maxWidth: 420 })}>
          <Table size="small" aria-label={translate('Fiş ödemeleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Ödeme tipi')}</TableCell>
                <TableCell align="right">{translate('Tutar')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {sale.payments.map((p, n) => (
                <TableRow key={n}>
                  <TableCell>{p.label}</TableCell>
                  <TableCell align="right" sx={numeric}>
                    {fmtMoney(p.amount, sale.currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <ReceiptDepthSections sale={sale} />

      {sale.sourceKind === 'POS' && <PosReceiptActions saleId={sale.id} branchId={sale.branchId} currency={sale.type === 'RETURN' ? '' : sale.currency} />}

      {(sale.flags.length > 0 || sale.review) && (
        <Box component="section" aria-label={translate('İnceleme')}>
          <SectionTitle>{translate('İnceleme')}</SectionTitle>
          {sale.flags.length > 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {translate('Şubenin kurallarına göre şüpheli işlem: {islemler}.', { islemler: sale.flags.map((f) => translate(SUSPICIOUS_LABEL[f])).join(', ') })}
            </Typography>
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {translate('Bu fiş şubenin şimdiki kurallarına göre şüpheli işlem değil; önceki inceleme kayıtlı duruyor.')}
            </Typography>
          )}
          {sale.review && (
            <Box sx={{ mb: 2 }}>
              <ReviewSummary review={sale.review} />
            </Box>
          )}
          {sale.flags.length > 0 && (sale.canReview ? <ReviewForm key={sale.review?.reviewedAt ?? 'new'} saleId={sale.id} review={sale.review} /> : <Alert severity="info">{translate(OWN_SALE_TEXT)}</Alert>)}
        </Box>
      )}
    </>
  );
}

/** Fiş ayrıntısı penceresi. Fiş, adresteki `fis` değeriyle açılır. */
export function ReceiptDetailDialog({ saleId, onClose }: { saleId: string; onClose(): void }) {
  const detail = useSaleDetail(saleId);
  const fullScreen = useMediaQuery((t: Theme) => t.breakpoints.down('sm'));
  const sale = detail.data;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={fullScreen} aria-labelledby="receipt-title">
      <DialogTitle id="receipt-title" sx={{ pr: 7 }}>
        {sale ? translate('Fiş {fis}', { fis: receiptTitle(sale) }) : translate('Fiş ayrıntısı')}
        {sale && (
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
            {receiptBadges({ ...sale, reviewStatus: sale.review?.status ?? null }).map((b) => (
              <StatusBadge key={b.key} status={b.status} label={translate(b.label)} />
            ))}
          </Stack>
        )}
        <IconButton aria-label={translate('Pencereyi kapat')} onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <ErrorAlert error={detail.error} />
        {detail.isPending && <Loading label={translate('Fiş yükleniyor')} />}
        {sale && <DetailBody sale={sale} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
