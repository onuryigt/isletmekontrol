import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import {
  Box, Button, Card, CardActionArea, Chip, Link, MenuItem, Stack, TablePagination, TextField, Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation, useSearchParams } from 'react-router-dom';
import { adminPath } from '../../lib/staffSite';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { dayKey, fmtDate } from '../../lib/format';
import { label, stateLabel, SUB_STATUS } from './labels';
import { BUSINESS_MODEL_LABEL } from '../../lib/businessModel';
import { AccountRow, Overview, Paged, usePlatformMe, usePlatformQuery } from './platformApi';

const FILTERS = {
  all: 'Tümü', new_7d: 'Son 7 günde açılan', trial: 'Denemede', trial_ending_3d: '3 gün içinde denemesi biten',
  trial_ended: 'Denemesi bitmiş', active: 'Ücretli aktif', past_due: 'Ödemesi gecikmiş',
  multi_branch: 'Birden çok şubeli', at_capacity: 'Şube limitine ulaşan', no_branch: 'Açık şubesi olmayan',
  read_only: 'Salt okunur', suspended: 'Askıda', closing: 'Kapatılıyor',
};
type Filter = keyof typeof FILTERS;
const BILLING = ['active', 'past_due', 'at_capacity'];
const fields = Object.keys(FILTERS) as Filter[];
const PAGE = 25;

function timeline(a: AccountRow, billing: boolean) {
  const dates = [
    ['Silinecek', a.deletion_scheduled_for],
    ['Askıya alındı', a.suspended_at],
    ['Deneme sonu', a.status === 'TRIAL' && a.trial_ends_at],
    ['Erişim sonu', a.access_ends_at],
    ['Dönem sonu', billing && a.current_period_end],
    ['Açılış', a.created_at],
  ] as const;
  const next = dates.find(([, date]) => !!date);
  return next && next[1] ? next[0] + ' · ' + fmtDate(dayKey(new Date(next[1]))) : null;
}

export function PlatformAccountsPage() {
  const me = usePlatformMe();
  const role = me.data?.isPlatformAdmin ? me.data.role : null;
  const billing = role === 'ADMIN' || role === 'OPERATIONS';
  const [params, setParams] = useSearchParams();
  const filters = fields.filter((key) => billing || !BILLING.includes(key));
  const filter = filters.find((k) => k === params.get('filtre')) ?? 'all';
  const requestedPage = Number(params.get('sayfa') || 1);
  const page = Number.isInteger(requestedPage) && requestedPage >= 1 && requestedPage <= 40_001 ? requestedPage - 1 : 0;
  const location = useLocation();
  // Arama metni (vergi numarası veya e-posta olabilir) adres çubuğuna yazılmaz.
  const restored = typeof location.state?.accountQuery === 'string' ? location.state.accountQuery.slice(0, 120) : '';
  const [search, setSearch] = useState(restored);
  const [q, setQ] = useState(restored);
  useEffect(() => {
    setSearch(restored);
    setQ(restored);
  }, [restored, location.key]);
  const overview = usePlatformQuery<Overview>(['overview', role], '/platform/overview', !!role);
  const query = new URLSearchParams({ filter, limit: String(PAGE), offset: String(page * PAGE) });
  if (q) query.set('q', q);
  const list = usePlatformQuery<Paged<AccountRow>>(['accounts', q, filter, page, role], '/platform/accounts?' + query, !!role);

  function change(next: Filter, index = 0, term = search.trim()) {
    const out = new URLSearchParams();
    if (next !== 'all') out.set('filtre', next);
    if (index) out.set('sayfa', String(index + 1));
    setQ(term);
    setParams(out, { replace: true, state: { accountQuery: term } });
  }
  useEffect(() => {
    if (search.trim() === q) return;
    const timer = setTimeout(() => change(filter), 350);
    return () => clearTimeout(timer);
  }, [search, q, filter]);

  const stats: [Filter, keyof Overview, string][] = [
    ['all', 'accounts', 'Tüm hesaplar'], ['new_7d', 'new_7d', 'Yeni · 7 gün'],
    ['trial_ending_3d', 'trials_ending_3d', 'Deneme bitiyor · 3 gün'],
    billing ? ['past_due', 'past_due', 'Geciken tahsilat'] : ['suspended', 'suspended', 'Askıdaki hesaplar'],
  ];
  function reset(next: Filter = 'all') {
    setSearch('');
    change(next, 0, '');
  }
  return (
    <>
      <PageHeader title="Hesaplar" subtitle="Müşterileri bulun, şube kullanımını ve erişim sürelerini izleyin."
        action={<Button variant="outlined" startIcon={<RefreshRounded />} disabled={list.isFetching || overview.isFetching}
          onClick={() => { void list.refetch(); void overview.refetch(); }}>Yenile</Button>} />
      {overview.data && (
        <Box component="nav" aria-label="Portföyün tamamı" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4,1fr)' }, gap: 1.25, mb: 2 }}>
          {stats.map(([key, metric, text]) => {
            const active = key === filter && !q;
            return (
              <Card key={key} variant="outlined" sx={{ borderColor: active ? 'primary.main' : 'divider' }}>
                <CardActionArea onClick={() => reset(key)} aria-pressed={active}
                  sx={{ p: 1.75, height: '100%', textAlign: 'left', bgcolor: active ? 'action.selected' : undefined }}>
                  <Typography variant="body2" color="text.secondary">{text}</Typography>
                  <Typography variant="h5" component="p" fontWeight={700}>{overview.data?.[metric] ?? '—'}</Typography>
                </CardActionArea>
              </Card>
            );
          })}
        </Box>
      )}
      <ErrorAlert error={overview.error} />
      <Card variant="outlined">
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2 }}>
          <TextField label="Ara" size="small" sx={{ flex: 1 }} value={search} inputProps={{ maxLength: 120 }}
            placeholder={'Hesap, şube, işletme, sahip, e-posta, kimlik' + (billing ? ', VKN/TCKN' : '')}
            onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') change(filter); }} />
          <TextField select label="Durum" size="small" sx={{ minWidth: 220 }} value={filter}
            onChange={(e) => change(e.target.value as Filter)}>
            {filters.map((k) => <MenuItem key={k} value={k}>{FILTERS[k]}</MenuItem>)}
          </TextField>
          <Button onClick={() => reset()} disabled={!search && filter === 'all' && !page}>Temizle</Button>
        </Stack>
        <ErrorAlert error={list.error} />
        {list.isPending ? <Loading /> : list.data && (
          <>
            {!list.data.items.length ? (
              <EmptyState title="Bu ölçütlere uyan hesap yok." action={page > 0 ?
                <Button onClick={() => change(filter)}>İlk sayfaya dön</Button> : undefined} />
            ) : (
              <>
                <Typography role="status" variant="body2" color="text.secondary" sx={{ px: 2, pb: 1.5 }}>
                  {list.data.total} hesap · {FILTERS[filter]}
                </Typography>
                {list.data.items.map((a) => {
                  const state = stateLabel(a.effective);
                  const target = adminPath('/hesaplar/') + a.id;
                  const back = { list: location.search, accountQuery: q };
                  const full = billing && !!a.branch_limit && a.branch_count >= a.branch_limit && a.subscription_status !== 'CANCELED';
                  return (
                    <Box key={a.id} component="article" aria-label={a.name} sx={{
                      p: 2, display: 'grid', alignItems: 'center', gap: 1.5, overflowWrap: 'anywhere',
                      gridTemplateColumns: { xs: '1fr auto', lg: 'minmax(0,1.4fr) minmax(0,1.2fr) minmax(0,1fr) auto' },
                      borderTop: 1, borderColor: 'divider', '&:hover': { bgcolor: 'action.hover' },
                    }}>
                      <Box>
                        <Link component={RouterLink} to={target} state={back} color="inherit" underline="hover" fontWeight={700}>{a.name}</Link>
                        <Typography variant="body2" color="text.secondary">{a.owner_name ?? 'Hesap sahibi yok'}</Typography>
                        <Typography variant="body2" color="text.secondary">{a.owner_email}</Typography>
                      </Box>
                      <Box sx={{ gridColumn: { xs: '1/-1', lg: 'auto' } }}>
                        <Chip size="small" color={state.color} label={state.label} />
                        <Typography variant="body2" sx={{ mt: 0.5 }}>{timeline(a, billing)}</Typography>
                        {billing && a.subscription_status && <Typography variant="caption" color={a.subscription_status === 'PAST_DUE' ? 'error.main' : 'text.secondary'}>
                          Abonelik · {label(SUB_STATUS, a.subscription_status)}
                        </Typography>}
                      </Box>
                      <Box sx={{ gridColumn: { xs: '1/-1', lg: 'auto' } }}>
                        <Typography variant="body2" fontWeight={600}>{a.branch_count}{billing && a.branch_limit ? ' / ' + a.branch_limit : ''} şube</Typography>
                        <Typography variant="body2" color="text.secondary">{a.business_count} işletme · {a.member_count} kişi</Typography>
                        {a.business_model && <Chip size="small" variant="outlined" sx={{ mt: 0.5 }} label={BUSINESS_MODEL_LABEL[a.business_model]} />}
                        {full && <Typography variant="caption" color="warning.main">Şube limiti dolu</Typography>}
                      </Box>
                      <Button component={RouterLink} to={target} state={back} endIcon={<ChevronRightRounded />}
                        aria-label={a.name + ' hesabını aç'} sx={{ gridRow: { xs: 1, lg: 'auto' }, gridColumn: { xs: 2, lg: 'auto' }, minHeight: 44 }}>Aç</Button>
                    </Box>
                  );
                })}
                {list.data.total > PAGE && <TablePagination component="div" count={list.data.total} page={page} rowsPerPage={PAGE}
                  rowsPerPageOptions={[PAGE]} onPageChange={(_, index) => change(filter, index, q)}
                  getItemAriaLabel={(type) => type === 'next' ? 'Sonraki sayfa' : 'Önceki sayfa'}
                  labelDisplayedRows={({ from, to, count }) => from + '–' + to + ' / ' + count} />}
              </>
            )}
          </>
        )}
      </Card>
    </>
  );
}
