/**
 * "Dikkat isteyenler": şu an bir yöneticinin bakması gereken birkaç şey,
 * önce kritikler. Ne görüneceğini sunucu yetkiye göre süzer; liste boşsa
 * sakin bir "her şey yolunda" satırı görünür.
 */
import { Box, Button, Divider, Link, Stack, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../api/client';
import type { TodayOverview } from '../../api/types';
import { useNarrowScreen } from '../../components/ResponsiveTable';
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

/** Katlı listede görünen satır; kalanı "Hepsini göster" ile açılır. */
const ROWS = 8;
const PHONE_ROWS = 5;

export function AttentionList({ today, failed, showBranch }: { today: TodayOverview | undefined; failed: boolean; showBranch: boolean }) {
  const [all, setAll] = useState(false);
  const limit = useNarrowScreen() ? PHONE_ROWS : ROWS;
  const sent = today?.attention.items ?? [];
  const items = all ? sent : sent.slice(0, limit);
  const more = (today?.attention.total ?? 0) - sent.length;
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
                {/* Telefonda önem rozeti sağ üstte durur; metin bütün genişliği kullanır. */}
                <Box sx={{ display: { xs: 'flow-root', sm: 'flex' }, gap: 1.25, alignItems: 'flex-start' }}>
                  <Box sx={{ pt: 0.25, flexShrink: 0, float: { xs: 'inline-end', sm: 'none' }, marginInlineStart: { xs: 1, sm: 0 } }}>
                    <StatusBadge status={SEVERITY_STATUS[item.severity]} label={translate(SEVERITY_LABEL[item.severity])} />
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    {showBranch && (item.branchName ?? item.data.businessName) && (
                      <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 500 }}>{item.branchName ?? item.data.businessName}</Typography>
                    )}
                    <Typography variant="body2" sx={{ lineHeight: 1.45 }}>
                      {t.text}
                    </Typography>
                    <Link component={RouterLink} to={item.link} variant="body2" sx={{ fontWeight: 500, marginInlineEnd: 2, display: 'inline-flex', alignItems: 'center', minHeight: { xs: 44, md: 0 } }}>
                      {t.action}
                    </Link>
                    <AttentionDetails item={item} />
                  </Box>
                </Box>
              </Box>
            );
          })}
        </Box>
      )}
      {sent.length > limit && (
        <Button size="small" aria-expanded={all} onClick={() => setAll((v) => !v)} sx={{ mt: 1, ml: -1, minHeight: { xs: 44, md: 32 } }}>
          {all ? translate('Daha az göster') : translate('Hepsini göster ({n})', { n: sent.length })}
        </Button>
      )}
      {more > 0 && (all || sent.length <= limit) && (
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
