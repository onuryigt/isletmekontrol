/**
 * Satış raporunun yapay zekâ yorumu. Ekrandan yalnız süzgeçler gider; sunucu
 * raporu kişinin yetkisiyle yeniden hesaplar ve kişi adlarını modele vermez.
 * Yorum saklanmaz: süzgeç değişince ya da sayfa kapanınca kalkar.
 */
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { ErrorAlert } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t } from '../../../i18n';
import { AI_PATH, fmtCredits, useAiOverview } from '../../../lib/ai';
import { can, isOwner } from '../../../lib/permissions';
import { answerLost } from '../../../lib/safePost';
import type { SalesReport } from '../../../lib/salesReports';
import { useAccess, useSession } from '../../../lib/session';
import { newOpId } from '../../pos/posApi';

interface Comment {
  text: string;
  credits: number;
  report: { totals: SalesReport['totals'] | null; rowsUsed: number; rowCount: number };
}

export function ReportComment({ slug, qs, totals, disabled, onRefresh }: { slug: string; qs: string; totals: SalesReport['totals']; disabled: boolean; onRefresh(): void }) {
  const { api, view } = useSession();
  const { data: access } = useAccess();
  const allowed = !view && can(access, 'AI_USE');
  const { data: ai } = useAiOverview(allowed);
  const [seen, setSeen] = useState(totals);
  // Çift tıklamanın ikinci olayı düğme kapanmadan gelir; her soru kredi harcar.
  const asking = useRef(false);
  // Yanıtı kaybolan soru aynı kimlikle yinelenir; ikinci kez kredi harcamaz.
  const requestId = useRef<string | undefined>(undefined);
  const qc = useQueryClient();
  const ask = useMutation({
    mutationFn: () => api.post<Comment>('/ai/report-comment', { slug, params: Object.fromEntries(new URLSearchParams(qs)), clientRequestId: (requestId.current ??= newOpId()) }),
    // Kalan kredi değişti.
    onSettled: (_, err) => {
      asking.current = false;
      if (!err || !answerLost(err)) requestId.current = undefined;
      for (const key of ['ai', 'ai-usage']) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
  if (!allowed || !ai?.features?.assistant || !ai.features.freeText) return null;

  const start = () => {
    if (asking.current) return;
    asking.current = true;
    setSeen(totals);
    ask.mutate();
  };
  const out = ask.data;
  const same = (shown: typeof totals) => JSON.stringify(out?.report.totals ?? null) === JSON.stringify(shown ?? null);
  // Rapor yenilenince ekrandaki sayılar yorumunkiyle eşitlenir ve uyarı kalkar.
  const changed = !!out && !same(seen) && !same(totals);
  const noCredits = ask.error instanceof ApiError && ask.error.code === 'AI_CREDITS_EXHAUSTED';
  return (
    <Box className="no-print" sx={{ mb: 2.5 }}>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1.5} alignItems="center">
        <Button variant="outlined" onClick={start} disabled={disabled || ask.isPending} startIcon={ask.isPending ? <CircularProgress size={16} color="inherit" /> : undefined} sx={{ minHeight: 44 }}>
          {ask.isPending ? t('Yorumlanıyor…') : out ? t('Yeniden yorumla') : t('Yapay zekâ ile yorumla')}
        </Button>
        <Typography variant="body2" color="text.secondary">{!ai.ownKey && `${t('Kredi harcar.')} `}{t('Kişi adları yapay zekâya gönderilmez.')}</Typography>
      </Stack>
      <Box aria-live="polite" sx={{ '&:not(:empty)': { mt: 1.5 } }}>
        {!ask.isPending && <ErrorAlert error={ask.error} />}
        {noCredits && isOwner(access) && <Button component={Link} to={`${AI_PATH}?sekme=kredi`}>{t('Kredi satın al')}</Button>}
        {out && !ask.isPending && !ask.error && (
          <SectionCard title={t('Yapay zekâ yorumu')}>
            {changed && (
              <Alert severity="info" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={onRefresh}>{t('Raporu yenile')}</Button>}>
                {t('Rapor açıldıktan sonra sayılar değişti; yorum güncel sayılara göre yazıldı.')}
              </Alert>
            )}
            <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: 760 }}>{out.text}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              {out.report.rowsUsed < out.report.rowCount && `${t('{toplam} satırın ilk {n} satırına göre yorumlandı.', { toplam: out.report.rowCount, n: out.report.rowsUsed })} `}
              {out.credits > 0 ? t('{fmtCredits} harcandı', { fmtCredits: fmtCredits(out.credits) }) : t('Kredi harcanmadı')}
              {'. '}
              {t('Yorum yanılabilir; karar vermeden önce rapordaki sayılara bakın.')}
            </Typography>
          </SectionCard>
        )}
      </Box>
    </Box>
  );
}
