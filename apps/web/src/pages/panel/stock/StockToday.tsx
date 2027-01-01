/**
 * "Bugün depoda": depoda bekleyen işler ve en sık yapılan kayıtlar.
 * Ana sayfada ciro görmeyen depo çalışanına, Stok sayfasında herkese açılır.
 * Hangi işin görüneceğini sunucu yetkiye göre süzer.
 */
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Box, Button, ButtonBase, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';

import type { MyAccess } from '../../../api/types';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { t, tx } from '../../../i18n';
import { moduleOn } from '../../../lib/modules';
import { can } from '../../../lib/permissions';
import { PURCHASING_PATH } from '../../../lib/purchasing';
import { useAccess, useSession } from '../../../lib/session';
import { ALL_BRANCHES } from '../../../lib/sharedBranch';
import { STOCK_PATHS, stockQs } from '../../../lib/stock';
import { STOCK2_PATHS } from '../../../lib/stock2';
import { REQUEST_PATH } from '../../../lib/stockRequests';

type TaskKey = 'INCOMING' | 'ORDERS' | 'REQUESTS' | 'PREPARING' | 'COUNT_OPEN' | 'COUNT_APPROVE';
interface StockTask {
  key: TaskKey;
  count: number;
  late: number;
  first: { no: string | null; who: string | null } | null;
  since: string | null;
}

const LABEL: Record<TaskKey, string> = {
  INCOMING: tx('Teslim alınacak transfer'),
  ORDERS: tx('Gelmesi beklenen sipariş'),
  REQUESTS: tx('Karşılanacak ürün talebi'),
  PREPARING: tx('Yola çıkacak transfer'),
  COUNT_OPEN: tx('Tamamlanacak sayım'),
  COUNT_APPROVE: tx('Onay bekleyen sayım'),
};

/** Listeyi, sayılan kayıtların hepsini gösterecek süzgeçle açar. */
function taskPath(task: StockTask, branchId: string) {
  const sube = branchId || ALL_BRANCHES;
  const bas = task.since ?? undefined;
  switch (task.key) {
    case 'INCOMING': return `${STOCK2_PATHS.transfers}${stockQs({ sube, durum: 'IN_TRANSIT', yon: 'IN', bas })}`;
    case 'PREPARING': return `${STOCK2_PATHS.transfers}${stockQs({ sube, durum: 'PREPARING', yon: 'OUT' })}`;
    case 'REQUESTS': return `${REQUEST_PATH}${stockQs({ sube, yon: 'OUT', durum: 'WAITING', bas })}`;
    case 'ORDERS': return `${PURCHASING_PATH}${stockQs({ sube, sekme: 'teslim' })}`;
    case 'COUNT_OPEN': return `${STOCK2_PATHS.counts}${stockQs({ sube, durum: 'OPEN', bas })}`;
    case 'COUNT_APPROVE': return `${STOCK2_PATHS.counts}${stockQs({ sube, durum: 'SUBMITTED', bas })}`;
  }
}

/** Bekleyen iş çıkarabilen yetkiler. */
const TASK_PERMISSIONS = ['STOCK_TRANSFER', 'STOCK_ENTRY', 'STOCK_COUNT', 'STOCK_ADJUST'] as const;
const ACTIONS = [
  { permission: 'STOCK_ENTRY', label: tx('Stok girişi'), to: STOCK_PATHS.entries },
  { permission: 'STOCK_COUNT', label: tx('Sayım'), to: STOCK2_PATHS.counts },
  { permission: 'STOCK_WASTE', label: tx('Zayi'), to: STOCK_PATHS.wastes },
  { permission: 'STOCK_TRANSFER', label: tx('Transfer'), to: STOCK2_PATHS.transfers },
  { permission: 'STOCK_REQUEST', label: tx('Ürün talebi'), to: REQUEST_PATH },
] as const;

export const hasStockWork = (access: MyAccess | undefined) => moduleOn(access, 'STOCK') && TASK_PERMISSIONS.some((p) => can(access, p));

export function StockToday({ branchId = '', home }: { branchId?: string; home?: boolean }) {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const allowed = hasStockWork(access);
  const q = useQuery({
    queryKey: ['stock-overview', accountId, 'today', branchId],
    queryFn: () => api.get<{ items: StockTask[] }>(`/stock/today${stockQs({ branchId })}`),
    enabled: !!accountId && allowed,
    refetchInterval: 2 * 60_000,
    retry: false,
  });
  const items = q.data?.items ?? [];
  // Stok sayfasında bekleyen iş yoksa yer kaplamaz; düğmeleri sayfanın üstünde zaten durur.
  if (!allowed || (!home && !items.length)) return null;
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard title={t('Bugün depoda')}>
        {items.length > 0 ? (
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {items.map((task) => (
              <Box component="li" key={task.key} sx={{ '& + &': { borderTop: 1, borderColor: 'divider' } }}>
                <ButtonBase component={RouterLink} to={taskPath(task, branchId)} sx={{ width: '100%', minHeight: 56, py: 1, gap: 1.5, justifyContent: 'flex-start', textAlign: 'start' }}>
                  <Typography component="span" sx={{ fontSize: 20, fontWeight: 600, minWidth: 32, fontVariantNumeric: 'tabular-nums' }}>{task.count}</Typography>
                  <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
                    <Typography component="span" variant="body2" sx={{ display: 'block', fontWeight: 500 }}>{t(LABEL[task.key])}</Typography>
                    {task.first?.who && (
                      <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>
                        <bdi>{task.first.who}</bdi>
                        {task.first.no && <> · <bdi>{task.first.no}</bdi></>}
                      </Typography>
                    )}
                  </Box>
                  {task.late > 0 && <StatusBadge status="behind" label={t('Geciken {n}', { n: task.late })} />}
                  <ChevronRightIcon fontSize="small" color="action" sx={{ '[dir=rtl] &': { transform: 'scaleX(-1)' } }} />
                </ButtonBase>
              </Box>
            ))}
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {q.isError ? t('Liste şu an yüklenemedi; birazdan kendiliğinden yenilenir.') : q.data ? t('Bekleyen iş yok.') : t('Yükleniyor…')}
          </Typography>
        )}
        {home && (
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 2 }}>
            {ACTIONS.filter((a) => can(access, a.permission)).map((a) => (
              <Button key={a.permission} variant="outlined" component={RouterLink} to={a.to} sx={{ minHeight: 44 }}>{t(a.label)}</Button>
            ))}
          </Stack>
        )}
      </SectionCard>
    </Box>
  );
}
