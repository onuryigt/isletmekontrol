import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useLayoutEffect, useRef, useState } from 'react';
import { useLanguage } from '../terminalLanguage';
import { countMoney } from './countMoney';
import { cashAmount } from './cashRequests';
import type { Translate } from './ReportLists.types';
import { useCloseGuard } from './useCloseGuard';

const touch = { minHeight: 48 } as const;

export function cashKind(kind: string, t: Translate) {
  const names: Record<string, string> = {
    TRANSFER: t('Kasa aktarımı', 'Cash transfer'), IN: t('Para girişi', 'Cash in'), OUT: t('Para çıkışı', 'Cash out'), DROP: t('Ara çekim', 'Cash drop'),
    OPEN: t('Kasa açılışı', 'Opening'), HANDOVER: t('Vardiya devri', 'Handover'),
    EXPENSE: t('Gider', 'Expense'), EXPENSE_EDIT: t('Gider düzeltildi', 'Expense edited'),
    EXPENSE_DELETE: t('Gider silindi', 'Expense removed'),
  };
  return names[kind] ?? kind;
}

/** "Gider · ₺120,00". Eski kayıtta tür ya da tutar yoksa yalnız bilineni yazar. */
export function cashLabel(pending: string, currency: string | undefined, t: Translate) {
  if (!pending.includes('|')) return '';
  const amount = cashAmount(pending);
  return [cashKind(pending.split('|')[0], t), amount === undefined ? '' : countMoney(amount, currency)].filter(Boolean).join(' · ');
}

function LateNotice({ canReport }: { canReport: boolean }) {
  const { t } = useLanguage();
  return <>
    <Typography variant="body2">
      {t('İlk istek sonradan ulaşabilir. Hareketler listesinde görünürse ikinci kez yazmayın.', 'The first request may still arrive. If it appears in the timeline, do not enter it again.')}
    </Typography>
    {!canReport && <Typography variant="body2">
      {t('Hareketleri görme izniniz yok. Kaydı yetkili bir kişiyle kontrol edin.', 'Ask a manager to verify this entry. You cannot view register history.')}
    </Typography>}
  </>;
}

/** Vazgeçilen ya da önceki kasaya yazılmamış işlemin tutarı, yenisi girilirken görünür kalır. */
export function AbandonedCash({ label, past, canReport, dismiss }: { label: string; past?: boolean; canReport: boolean; dismiss(): void }) {
  const { t } = useLanguage();
  const title = past ? t('Kaydedilmemiş işlem', 'Unsaved transaction') : t('Vazgeçilen işlem', 'Cancelled transaction');
  return <Alert severity="warning" onClose={dismiss} aria-label={title}
    sx={{ mb: 1, '& .MuiAlert-action .MuiIconButton-root': { minWidth: 48, ...touch } }}>
    <b>{title}{label && ' · ' + label}</b>
    <LateNotice canReport={canReport}/>
  </Alert>;
}

/** Kasa kapanıp açılınca sonucu bilinmeyen işlem kaybolmaz. Yalnız sorulur, yeni kasaya gönderilmez ve orayı kilitlemez. */
export function PastCash({ label, check }: { label: string; check(): void }) {
  const { t } = useLanguage();
  return <Alert severity="warning" aria-label={t('Önceki kasadaki işlem', 'Transaction from the previous register session')}
    sx={{ mb: 1, '& .MuiAlert-message': { width: '100%', py: 0 } }}>
    <Box role="group" sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}>
      <Box sx={{ flex: '1 1 140px' }}>
        {t('Önceki kasadaki işlemin sonucu bilinmiyor.', 'A transaction from the previous register session is unconfirmed.')}
        <Typography fontWeight={700}>{label}</Typography>
      </Box>
      <Button sx={touch} onClick={check}>{t('Sonucu öğren', 'Check result')}</Button>
    </Box>
  </Alert>;
}

/**
 * Yanıtı gelmeyen kasa işlemi. Yeniden gönderme ve vazgeçme yalnız sunucu
 * "kayıt yok" dedikten sonra açılır.
 */
export function PendingCash({ label, missing, canLookup, canRetry, canReport, reviewing, reviewed, check, history, retry, abandon, finishReview }: {
  label: string; missing: boolean; canLookup: boolean; canRetry: boolean; canReport: boolean; reviewing: boolean; reviewed: boolean;
  check(): void; history(): void; retry(): void; abandon(): void; finishReview(): void;
}) {
  const { t } = useLanguage();
  const [asking, setAsking] = useState(false);
  const guard = useCloseGuard(asking);
  return <Alert severity="warning" sx={{ mb: 1, '& .MuiAlert-message': { width: '100%', py: 0, overflow: 'visible' } }}>
    <Box role="group" aria-label={t('Bekleyen işlem', 'Pending transaction')}>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}>
        <Box sx={{ flex: '1 1 140px' }}>
          {missing && canLookup
            ? canRetry
              ? t('Kaydedilmemiş görünüyor. Aynı bilgilerle yeniden deneyebilirsiniz.', 'No record found. You can retry with the same details.')
              : t('Kaydedilmemiş görünüyor. Aynı bilgileri forma yeniden girin ve tekrar gönderin.', 'No record found. Re-enter the same details in the form and submit again.')
            : t('Son işlemin sonucu bilinmiyor.', 'Last transaction unconfirmed.')}
          {label && <Typography fontWeight={700}>{label}</Typography>}
        </Box>
        <Button sx={touch} onClick={canLookup ? check : history}>
          {canLookup ? t('Sonucu öğren', 'Check result') : t('Kaydı kontrol et', 'Check record')}
        </Button>
      </Box>
      <Typography variant="body2">{t('Sonucu kontrol etmeden bu sekmeyi kapatmayın.', 'Keep this tab open until you verify the result.')}</Typography>
      {missing && canLookup && <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mt: 0.5 }}>
        {canRetry && <Button variant="outlined" sx={touch} onClick={retry}>{t('Aynı bilgilerle yeniden dene', 'Retry with the same details')}</Button>}
        <Button variant="outlined" sx={touch} onClick={() => setAsking(true)}>{t('Vazgeç', 'Cancel')}</Button>
      </Stack>}
      {reviewing && !canReport && <Typography>
        {t('Hareketleri görme izniniz yok. Kaydı yetkili bir kişiyle kontrol edin.', 'Ask a manager to verify this entry. You cannot view register history.')}
      </Typography>}
      {reviewing && !canLookup && reviewed && <Button sx={touch} onClick={finishReview}>
        {canReport ? t('Kontrol ettim', 'Reviewed') : t('Yetkili ile kontrol ettim', 'Checked with a manager')}
      </Button>}
    </Box>
    {asking && <Dialog open fullWidth maxWidth="xs" {...guard.dialog} onClose={() => setAsking(false)}
      aria-labelledby="abandon-title" aria-describedby="abandon-message">
      <DialogTitle id="abandon-title">{t('Bu işlemden vazgeçilsin mi?', 'Cancel this transaction?')}</DialogTitle>
      <DialogContent id="abandon-message" dividers>
        <Stack spacing={1}>
          {label && <Typography fontWeight={700}>{label}</Typography>}
          <LateNotice canReport={canReport}/>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button autoFocus sx={touch} onClick={() => setAsking(false)}>{t('Geri dön', 'Go back')}</Button>
        <Button sx={touch} color="error" variant="contained" disabled={!guard.ready}
          onClick={event => { if (guard.accepts(event)) { setAsking(false); abandon(); } }}>{t('Vazgeç', 'Cancel')}</Button>
      </DialogActions>
    </Dialog>}
  </Alert>;
}

/** Uyarı sorgu sürerken gizlenir. Odak içindeyken gizlendiyse sonuç gelince geri verilir. */
export function useAlertFocus(busy: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  useLayoutEffect(() => {
    if (busy || !held.current) return;
    held.current = false;
    const target = box.current?.querySelector<HTMLElement>('[role="group"] button') ?? box.current;
    target?.focus({ preventScroll: true });
  }, [busy]);
  return { box, hold() { held.current = true; } };
}
