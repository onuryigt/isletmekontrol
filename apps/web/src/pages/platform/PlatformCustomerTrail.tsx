import { Alert, Box, Button, Card, Divider, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';

import type { AuditTrailItem } from '../../api/phase54';
import { ErrorAlert, Loading } from '../../components/common';
import { addDays, combine, dayKey } from '../../lib/format';
import { auditSubject } from '../panel/AuditTrailPage';
import { usePlatform } from './platformApi';

/** Müşterinin kendi işlem geçmişi (yönetim ucundan; dışa aktarma yok). */
interface TrailPage {
  items: AuditTrailItem[];
  nextBefore: string | null;
  actions?: Record<string, string>;
}

type Filters = { action: string; from: string; until: string };
const empty: Filters = { action: '', from: '', until: '' };
const stamp = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'medium' });

function invalid(f: Filters) {
  for (const day of [f.from, f.until]) {
    if (day && (!/^\d{4}-\d\d-\d\d$/.test(day) || dayKey(combine(day, '00:00')) !== day)) return 'Geçerli bir tarih seçin.';
  }
  if (f.from && f.until && f.from > f.until) return 'Bitiş tarihi başlangıçtan önce olamaz.';
  return '';
}

function path(accountId: string, f: Filters, before: string | null) {
  const p = new URLSearchParams({ limit: '50' });
  if (f.action) p.set('action', f.action);
  // Ekrandaki son gün dahil; API üst sınırı hariç tutar.
  if (f.from) p.set('from', combine(f.from, '00:00').toISOString());
  if (f.until) p.set('to', addDays(combine(f.until, '00:00'), 1).toISOString());
  if (before) p.set('before', before);
  return `/platform/accounts/${accountId}/audit-trail?${p}`;
}

export function PlatformCustomerTrail({ accountId }: { accountId: string }) {
  const p = usePlatform();
  const [fields, set] = useState(empty);
  const [applied, apply] = useState(empty);
  const [actions, setActions] = useState<Record<string, string>>({});
  const issue = invalid(fields);
  const q = useInfiniteQuery({
    queryKey: ['platform', 'customer-trail', accountId, applied],
    queryFn: async ({ pageParam }) => {
      const page = await p.get<TrailPage>(path(accountId, applied, pageParam));
      if (page.actions) setActions(page.actions);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: last => last.nextBefore ?? undefined,
    enabled: !!p.session,
    refetchOnWindowFocus: false,
  });
  const rows = q.data?.pages.flatMap(page => page.items) ?? [];
  return <>
    <Card component="form" variant="outlined" sx={{ p: 2, mb: 2 }}
      onSubmit={e => { e.preventDefault(); if (!issue) apply(fields); }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(3,minmax(0,1fr))' }, gap: 1.5 }}>
        <TextField size="small" select label="İşlem türü" value={fields.action}
          onChange={e => set({ ...fields, action: e.target.value })}>
          <MenuItem value="">Tüm işlemler</MenuItem>
          {Object.entries(actions).sort((a, b) => a[1].localeCompare(b[1], 'tr')).map(([value, label]) =>
            <MenuItem key={value} value={value} sx={{ whiteSpace: 'normal' }}>{label}</MenuItem>)}
        </TextField>
        {(['from', 'until'] as const).map(k => <TextField key={k} size="small" type="date" InputLabelProps={{ shrink: true }}
          label={k === 'from' ? 'Başlangıç' : 'Bitiş (dahil)'} value={fields[k]}
          onChange={e => set({ ...fields, [k]: e.target.value })} />)}
      </Box>
      {issue && <Alert severity="warning" sx={{ mt: 1.5 }}>{issue}</Alert>}
      <Stack direction="row" justifyContent="flex-end" useFlexGap flexWrap="wrap" gap={1} mt={1.5}>
        <Button onClick={() => { set(empty); apply(empty); }}>Temizle</Button>
        <Button variant="contained" type="submit" disabled={!!issue}>Filtrele</Button>
      </Stack>
    </Card>
    <ErrorAlert error={q.error} />
    {q.isPending ? <Loading /> : !rows.length ? !q.error && <Alert severity="info">Bu filtrelerle eşleşen kayıt yok.</Alert> :
      <Card variant="outlined">
        <Stack divider={<Divider />}>
          {rows.map(row => {
            const subject = auditSubject(row);
            return <Box key={row.id} sx={{
              display: 'grid', gap: 1, p: 2, overflowWrap: 'anywhere',
              gridTemplateColumns: { xs: 'minmax(0,1fr)', md: '180px minmax(0,1fr) minmax(0,2fr)' },
            }}>
              <Typography variant="body2" color="text.secondary">{stamp.format(new Date(row.createdAt))}</Typography>
              <Box>
                <Typography fontWeight={600} variant="body2">{row.actor?.fullName ?? 'Sistem'}</Typography>
                {row.actor?.email && <Typography variant="caption" color="text.secondary">{row.actor.email}</Typography>}
              </Box>
              <Box>
                <Typography variant="body2" fontWeight={600}>{row.label}</Typography>
                {(subject || row.branch?.name) && <Typography variant="body2" color="text.secondary">
                  {[subject, row.branch?.name].filter(Boolean).join(' · ')}
                </Typography>}
              </Box>
            </Box>;
          })}
        </Stack>
        {q.hasNextPage && <Button fullWidth sx={{ py: 1.5 }} onClick={() => void q.fetchNextPage()} disabled={q.isFetching}>
          Daha eski kayıtlar
        </Button>}
      </Card>}
  </>;
}
