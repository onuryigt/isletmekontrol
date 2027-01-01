/**
 * "Dikkat isteyenler": şu an bir yöneticinin bakması gereken birkaç şey,
 * önce kritikler. Ne görüneceğini sunucu yetkiye göre süzer; liste boşsa
 * sakin bir "her şey yolunda" satırı görünür.
 */
import { Box, Divider, Link, Stack, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../api/client';
import type { TodayOverview } from '../../api/types';
import { SectionCard, StatusBadge } from '../../components/ui';
import { AttentionDetails } from './AttentionDetails';
import { SEVERITY_LABEL, SEVERITY_STATUS, attentionText } from '../../lib/attention';
import { useSession } from '../../lib/session';
import { t as translate } from '../../i18n';

export function useToday(branchId = '') {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const path = `/overview/today${branchId ? `?branchId=${branchId}` : ''}`;
  const detailPath = `${path}${branchId ? '&' : '?'}detail=true`;
  const known = ['overview-detail', accountId];
  return useQuery({
    queryKey: ['overview-today', accountId, path],
    // Ayrıntıyı tanımayan sunucu `detail` için 400 döner: önce sade yanıtta alan aranır, sonra hep ayrıntılı istenir.
    queryFn: async () => {
      if (qc.getQueryData(known)) {
        try {
          return await api.get<TodayOverview>(detailPath);
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 400) throw e;
          qc.setQueryData(known, false);
        }
      }
      const plain = await api.get<TodayOverview>(path);
      if (plain.attentionDetail === undefined) return plain;
      try {
        const full = await api.get<TodayOverview>(detailPath);
        qc.setQueryData(known, true);
        return full;
      } catch {
        return plain;
      }
    },
    enabled: !!accountId,
    refetchInterval: 2 * 60_000,
    retry: false,
  });
}

export function AttentionList({ today, failed, showBranch }: { today: TodayOverview | undefined; failed: boolean; showBranch: boolean }) {
  const items = today?.attention.items ?? [];
  const more = (today?.attention.total ?? 0) - items.length;
  return (
    <SectionCard title={translate('Dikkat isteyenler')} subtitle={items.length ? translate('Önce kritik olanlar') : undefined}>
      {failed ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Liste şu an yüklenemedi; birazdan kendiliğinden yenilenir.')}
        </Typography>
      ) : !today ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Yükleniyor…')}
        </Typography>
      ) : items.length === 0 ? (
        <Stack direction="row" spacing={1} alignItems="center">
          <StatusBadge status="ahead" label={translate('Yolunda')} />
          <Typography variant="body2" color="text.secondary">
            {translate('Şu an bakmanız gereken bir şey yok.')}
          </Typography>
        </Stack>
      ) : (
        <Box component="ul" aria-label={translate('Dikkat isteyenler listesi')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {items.map((item, i) => {
            const t = attentionText(item);
            return (
              <Box component="li" key={item.id} data-kind={item.kind}>
                {i > 0 && <Divider sx={{ my: 1.25 }} />}
                <Stack direction="row" spacing={1.25} alignItems="flex-start">
                  <Box sx={{ pt: 0.25, flexShrink: 0 }}>
                    <StatusBadge status={SEVERITY_STATUS[item.severity]} label={translate(SEVERITY_LABEL[item.severity])} />
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    {showBranch && (item.branchName ?? item.data.businessName) && (
                      <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 500 }}>{item.branchName ?? item.data.businessName}</Typography>
                    )}
                    <Typography variant="body2" sx={{ lineHeight: 1.45 }}>
                      {t.text}
                    </Typography>
                    <Link component={RouterLink} to={item.link} variant="body2" sx={{ fontWeight: 500, display: 'inline-flex', alignItems: 'center', minHeight: { xs: 44, md: 0 } }}>
                      {t.action}
                    </Link>
                    <AttentionDetails item={item} />
                  </Box>
                </Stack>
              </Box>
            );
          })}
        </Box>
      )}
      {more > 0 && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5, mb: 0 }}>
          {translate('{n} kayıt daha var; en önemlileri gösteriliyor.', { n: more })}
        </Typography>
      )}
    </SectionCard>
  );
}

/** Satış ve ücret görmeyen yöneticiler için tek başına dikkat kartı. */
export function AttentionCard() {
  const q = useToday();
  return <AttentionList today={q.data} failed={q.isError} showBranch />;
}
