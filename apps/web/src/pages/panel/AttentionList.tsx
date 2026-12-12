/**
 * "Dikkat isteyenler": şu an bir yöneticinin bakması gereken birkaç şey,
 * önce kritikler. Ne görüneceğini sunucu yetkiye göre süzer; liste boşsa
 * sakin bir "her şey yolunda" satırı görünür.
 */
import { Box, Divider, Link, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';

import type { TodayOverview } from '../../api/types';
import { SectionCard, StatusBadge } from '../../components/ui';
import { SEVERITY_LABEL, SEVERITY_STATUS, attentionText } from '../../lib/attention';
import { useSession } from '../../lib/session';

export function useToday(branchId = '') {
  const { api, accountId } = useSession();
  const path = `/overview/today${branchId ? `?branchId=${branchId}` : ''}`;
  return useQuery({
    queryKey: ['overview-today', accountId, path],
    queryFn: () => api.get<TodayOverview>(path),
    enabled: !!accountId,
    refetchInterval: 2 * 60_000,
    retry: false,
  });
}

export function AttentionList({ today, failed, showBranch }: { today: TodayOverview | undefined; failed: boolean; showBranch: boolean }) {
  const items = today?.attention.items ?? [];
  const more = (today?.attention.total ?? 0) - items.length;
  return (
    <SectionCard title="Dikkat isteyenler" subtitle={items.length ? 'Önce kritik olanlar' : undefined}>
      {failed ? (
        <Typography variant="body2" color="text.secondary">
          Liste şu an yüklenemedi; birazdan kendiliğinden yenilenir.
        </Typography>
      ) : !today ? (
        <Typography variant="body2" color="text.secondary">
          Yükleniyor…
        </Typography>
      ) : items.length === 0 ? (
        <Stack direction="row" spacing={1} alignItems="center">
          <StatusBadge status="ahead" label="Yolunda" />
          <Typography variant="body2" color="text.secondary">
            Şu an bakmanız gereken bir şey yok.
          </Typography>
        </Stack>
      ) : (
        <Box component="ul" aria-label="Dikkat isteyenler listesi" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {items.map((item, i) => {
            const t = attentionText(item);
            return (
              <Box component="li" key={item.id} data-kind={item.kind}>
                {i > 0 && <Divider sx={{ my: 1.25 }} />}
                <Stack direction="row" spacing={1.25} alignItems="flex-start">
                  <Box sx={{ pt: 0.25, flexShrink: 0 }}>
                    <StatusBadge status={SEVERITY_STATUS[item.severity]} label={SEVERITY_LABEL[item.severity]} />
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    {showBranch && item.branchName && (
                      <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 500 }}>{item.branchName}</Typography>
                    )}
                    <Typography variant="body2" sx={{ lineHeight: 1.45 }}>
                      {t.text}
                    </Typography>
                    <Link component={RouterLink} to={item.link} variant="body2" sx={{ fontWeight: 500 }}>
                      {t.action}
                    </Link>
                  </Box>
                </Stack>
              </Box>
            );
          })}
        </Box>
      )}
      {more > 0 && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5, mb: 0 }}>
          {more} kayıt daha var; en önemlileri gösteriliyor.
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
