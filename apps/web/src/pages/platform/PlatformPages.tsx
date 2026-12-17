/** Yönetici panelinin liste sayfaları: özet, hesaplar, ödemeler, faturalar, e-postalar, işlem kaydı. */
import {
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  Grid,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ReactNode, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime, fmtDay, fmtMoney } from '../../lib/format';
import { INVOICE_STATUS, label, NOTICE_KIND, PAYMENT_KIND, PAYMENT_STATUS, stateLabel, SUB_STATUS } from './labels';
import {
  AccountRow,
  InvoiceRow,
  NoticeRow,
  Overview,
  Paged,
  PaymentRow,
  PlatformAuditResponse,
  PlatformRole,
  usePlatform,
  usePlatformMe,
  usePlatformQuery,
} from './platformApi';

const PAGE = 25;

function qs(params: Record<string, string | number | undefined>): string {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
}

function AccountLink({ id, name }: { id: string; name: string }) {
  return (
    <Link component={RouterLink} to={`/yonetim/hesaplar/${id}`}>
      {name}
    </Link>
  );
}

function ListTable({ head, children, empty }: { head: string[]; children: ReactNode[]; empty: string }) {
  if (!children.length) return <EmptyState title={empty} />;
  return (
    <TableContainer component={Card} variant="outlined">
      <Table size="small">
        <TableHead>
          <TableRow>
            {head.map((h) => (
              <TableCell key={h}>{h}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>{children}</TableBody>
      </Table>
    </TableContainer>
  );
}

function Pager({ total, page, onPage }: { total: number; page: number; onPage(p: number): void }) {
  if (total <= PAGE) return null;
  return (
    <TablePagination
      component="div"
      count={total}
      page={page}
      rowsPerPage={PAGE}
      rowsPerPageOptions={[PAGE]}
      onPageChange={(_, p) => onPage(p)}
      labelDisplayedRows={({ from, to, count }) => `${from}–${to} / ${count}`}
    />
  );
}

function FilterSelect<T extends string>({ value, onChange, options, label: text }: { value: T; onChange(v: T): void; options: [T, string][]; label: string }) {
  return (
    <TextField select size="small" label={text} value={value} onChange={(e) => onChange(e.target.value as T)} sx={{ minWidth: 200 }}>
      {options.map(([v, l]) => (
        <MenuItem key={v} value={v}>
          {l}
        </MenuItem>
      ))}
    </TextField>
  );
}

// ---- Özet ----

const OVERVIEW_CARDS: { key: keyof Overview; label: string; to?: string; warn?: boolean }[] = [
  { key: 'accounts', label: 'Hesap', to: '/yonetim/hesaplar' },
  { key: 'new_7d', label: 'Son 7 günde yeni hesap' },
  { key: 'branches', label: 'Açık şube' },
  { key: 'trials', label: 'Denemede', to: '/yonetim/hesaplar?filtre=trial' },
  { key: 'trials_ended', label: 'Denemesi bitmiş', to: '/yonetim/hesaplar?filtre=trial_ended' },
  { key: 'trials_ending_3d', label: '3 gün içinde denemesi biten', to: '/yonetim/hesaplar?filtre=trial' },
  { key: 'active', label: 'Ücretli aktif', to: '/yonetim/hesaplar?filtre=active' },
  { key: 'past_due', label: 'Ödemesi gecikmiş', to: '/yonetim/hesaplar?filtre=past_due', warn: true },
  { key: 'read_only', label: 'Salt okunur', to: '/yonetim/hesaplar?filtre=read_only' },
  { key: 'suspended', label: 'Askıda', to: '/yonetim/hesaplar?filtre=suspended' },
  { key: 'closing', label: 'Kapatılıyor', to: '/yonetim/hesaplar?filtre=closing' },
  { key: 'failed_payments_7d', label: 'Son 7 günde başarısız ödeme', to: '/yonetim/odemeler', warn: true },
  { key: 'invoices_attention', label: 'Elle bakılacak fatura', to: '/yonetim/faturalar', warn: true },
  { key: 'notices_failed', label: 'Gönderilemeyen e-posta', to: '/yonetim/epostalar', warn: true },
  { key: 'active_views', label: 'Açık görüntüleme' },
];

const WORKSPACES: Record<PlatformRole, { title: string; subtitle: string; stats: (keyof Overview)[]; links: [string, string][] }> = {
  ADMIN: {
    title: 'Platform özeti',
    subtitle: 'İşletmelerin durumunu takip edin ve platform ayarlarını yönetin.',
    stats: ['accounts', 'branches', 'active', 'new_7d'],
    links: [['Ekip yetkileri', 'ekip'], ['Yapay zekâ ayarları', 'yapay-zeka'], ['Kasa sürümleri', 'guncellemeler'], ['Destek talepleri', 'destek']],
  },
  OPERATIONS: {
    title: 'Müşteri takibi',
    subtitle: 'Deneme sürelerini, ödemeleri ve fatura işlemlerini takip edin.',
    stats: ['trials', 'trials_ending_3d', 'trials_ended', 'active'],
    links: [['Müşteri ara', 'hesaplar'], ['Ödemeleri incele', 'odemeler'], ['Faturaları kontrol et', 'faturalar']],
  },
  SUPPORT: {
    title: 'Teknik destek masası',
    subtitle: 'Talepleri yanıtlayın, kasa raporlarını kontrol edin veya bir hesabı salt okunur açın.',
    stats: ['accounts', 'branches', 'active_views', 'read_only'],
    links: [['Yanıt bekleyen talepler', 'destek?durum=open'], ['Terminal raporları', 'guncellemeler'], ['Hesap ara', 'hesaplar']],
  },
};

export function PlatformOverviewPage() {
  const me = usePlatformMe();
  const role = me.data?.isPlatformAdmin ? me.data.role : null;
  const q = usePlatformQuery<Overview>(['overview', role], '/platform/overview', !!role);
  if (!role) return null;
  const space = WORKSPACES[role];
  const rows = OVERVIEW_CARDS.filter(({ key }) =>
    !space.stats.includes(key) && q.data?.[key] != null &&
    (role !== 'SUPPORT' || ['suspended', 'closing'].includes(key)) &&
    (role !== 'OPERATIONS' || key !== 'active_views'),
  );
  return (
    <>
      <PageHeader title={space.title} subtitle={space.subtitle} />
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} sx={{ mb: 3 }}>
        {space.links.map(([label, path], i) => (
          <Button component={RouterLink} to={'/yonetim/' + path} variant={i ? 'outlined' : 'contained'} key={path}>{label}</Button>
        ))}
      </Stack>
      <ErrorAlert error={q.error} />
      {q.isPending ? <Loading /> : q.data ? (
        <Grid container spacing={2}>
          {space.stats.map((key) => {
            const stat = OVERVIEW_CARDS.find((c) => c.key === key)!;
            const content = (
              <CardContent>
                <Typography variant="body2" color="text.secondary">{stat.label}</Typography>
                <Typography variant="h4" component="p" sx={{ mt: 1, fontWeight: 700 }}>{q.data[stat.key] ?? '—'}</Typography>
              </CardContent>
            );
            return (
              <Grid key={key} size={{ xs: 6, md: 3 }}>
                <Card variant="outlined" sx={{ height: '100%' }}>
                  {stat.to ? <CardActionArea component={RouterLink} to={stat.to} sx={{ height: '100%' }}>{content}</CardActionArea> : content}
                </Card>
              </Grid>
            );
          })}
          {[true, false].map((warn) => {
            const items = rows.filter((row) => !!row.warn === warn);
            if (!items.length) return null;
            return (
              <Grid key={String(warn)} size={{ xs: 12, md: role === 'SUPPORT' ? 12 : 6 }}>
                <Card variant="outlined">
                  <Typography variant="h6" component="h2" sx={{ px: 2, py: 1.5 }}>
                    {warn ? 'İşlem bekleyenler' : 'Hesap durumu'}
                  </Typography>
                  {items.map(({ key, label, to }) => (
                    <Stack key={key} direction="row" justifyContent="space-between" alignItems="center" gap={1}
                      sx={{ minHeight: 48, px: 2, borderTop: 1, borderColor: 'divider' }}>
                      {to ? <Link component={RouterLink} to={to} color="inherit" underline="hover">{label}</Link> : label}
                      <Typography fontWeight={700} color={warn && q.data[key] ? 'error.main' : 'text.primary'}>{q.data[key]}</Typography>
                    </Stack>
                  ))}
                </Card>
              </Grid>
            );
          })}
        </Grid>
      ) : null}
    </>
  );
}

// ---- Hesaplar ----

type AccountFilter = 'all' | 'trial' | 'trial_ended' | 'active' | 'past_due' | 'read_only' | 'suspended' | 'closing';
const ACCOUNT_FILTERS: [AccountFilter, string][] = [
  ['all', 'Tümü'],
  ['trial', 'Denemede'],
  ['trial_ended', 'Denemesi bitmiş'],
  ['active', 'Ücretli aktif'],
  ['past_due', 'Ödemesi gecikmiş'],
  ['read_only', 'Salt okunur'],
  ['suspended', 'Askıda'],
  ['closing', 'Kapatılıyor'],
];

function initialFilter(): AccountFilter {
  const f = new URLSearchParams(window.location.search).get('filtre');
  return (ACCOUNT_FILTERS.find(([v]) => v === f)?.[0] ?? 'all') as AccountFilter;
}

export function PlatformAccountsPage() {
  const me = usePlatformMe();
  const billing = me.data?.isPlatformAdmin && me.data.role !== 'SUPPORT';
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const filters = billing ? ACCOUNT_FILTERS : ACCOUNT_FILTERS.filter(([value]) => !['active', 'past_due'].includes(value));
  const [filter, setFilter] = useState<AccountFilter>(() => {
    const initial = initialFilter();
    return filters.some(([value]) => value === initial) ? initial : 'all';
  });
  const [page, setPage] = useState(0);

  // Yazarken her harfte istek atmasın.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setPage(0);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const path = `/platform/accounts${qs({ q, filter, limit: PAGE, offset: page * PAGE })}`;
  const list = usePlatformQuery<Paged<AccountRow>>(['accounts', q, filter, page, billing], path);

  return (
    <>
      <PageHeader title="Hesaplar" subtitle={list.data ? `${list.data.total} hesap` : undefined} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <TextField
          size="small"
          label="Ara"
          placeholder={billing ? "Hesap, işletme, sahip adı ya da e-postası, VKN/TCKN" : "Hesap, işletme, sahip adı ya da e-postası"}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ flexGrow: 1 }}
        />
        <FilterSelect
          label="Durum"
          value={filter}
          options={filters}
          onChange={(v) => {
            setFilter(v);
            setPage(0);
          }}
        />
      </Stack>
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : list.data ? (
        <>
          <ListTable head={['Hesap', 'Sahip', 'Durum', ...(billing ? ['Abonelik'] : []), 'Şube', 'Kişi', 'Açılış']} empty="Bu ölçütlere uyan hesap yok.">
            {list.data.items.map((a) => {
              const st = stateLabel(a.effective);
              return (
                <TableRow key={a.id} hover>
                  <TableCell>
                    <AccountLink id={a.id} name={a.name} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{a.owner_name ?? '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {a.owner_email}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={st.color} label={st.label} />
                    {a.effective.status === 'TRIAL' && a.trial_ends_at && (
                      <Typography variant="caption" display="block" color="text.secondary">
                        {fmtDay(a.trial_ends_at)} tarihine kadar
                      </Typography>
                    )}
                  </TableCell>
                  {billing && <TableCell>{a.subscription_status ? `${label(SUB_STATUS, a.subscription_status)} · ${a.branch_limit} şube` : '—'}</TableCell>}
                  <TableCell>{a.branch_count}</TableCell>
                  <TableCell>{a.member_count}</TableCell>
                  <TableCell>{fmtDay(a.created_at)}</TableCell>
                </TableRow>
              );
            })}
          </ListTable>
          <Pager total={list.data.total} page={page} onPage={setPage} />
        </>
      ) : null}
    </>
  );
}

// ---- Ödemeler ----

type PaymentFilter = 'failed' | 'succeeded' | 'pending' | 'all';

export function PlatformPaymentsPage() {
  const [status, setStatus] = useState<PaymentFilter>('failed');
  const [page, setPage] = useState(0);
  const list = usePlatformQuery<Paged<PaymentRow>>(['payments', status, page], `/platform/payments${qs({ status, limit: PAGE, offset: page * PAGE })}`);
  return (
    <>
      <PageHeader title="Ödemeler" subtitle="Kart kaydı değişiklikleri dahil tüm ödeme denemeleri" />
      <Box sx={{ mb: 2 }}>
        <FilterSelect
          label="Durum"
          value={status}
          options={[
            ['failed', 'Başarısız'],
            ['pending', 'Bekleyen'],
            ['succeeded', 'Başarılı'],
            ['all', 'Tümü'],
          ]}
          onChange={(v) => {
            setStatus(v);
            setPage(0);
          }}
        />
      </Box>
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : list.data ? (
        <>
          <ListTable head={['Tarih', 'Hesap', 'Tür', 'Tutar', 'Durum', 'Neden']} empty="Bu durumda ödeme yok.">
            {list.data.items.map((r) => {
              const st = PAYMENT_STATUS[r.status] ?? { label: r.status, color: 'default' as const };
              return (
                <TableRow key={r.id} hover>
                  <TableCell>{fmtDateTime(r.created_at)}</TableCell>
                  <TableCell>
                    <AccountLink id={r.account_id} name={r.account_name} />
                  </TableCell>
                  <TableCell>{label(PAYMENT_KIND, r.kind)}</TableCell>
                  <TableCell>{fmtMoney(r.total_kurus)}</TableCell>
                  <TableCell>
                    <Chip size="small" color={st.color} label={st.label} />
                  </TableCell>
                  <TableCell>{r.failure_reason ?? '—'}</TableCell>
                </TableRow>
              );
            })}
          </ListTable>
          <Pager total={list.data.total} page={page} onPage={setPage} />
        </>
      ) : null}
    </>
  );
}

// ---- Faturalar ----

type InvoiceFilter = 'attention' | 'retrying' | 'all';

export function PlatformInvoicesPage() {
  const [filter, setFilter] = useState<InvoiceFilter>('attention');
  const [page, setPage] = useState(0);
  const list = usePlatformQuery<Paged<InvoiceRow> & { providerEnabled: boolean }>(
    ['invoices', filter, page],
    `/platform/invoices${qs({ filter, limit: PAGE, offset: page * PAGE })}`,
  );
  return (
    <>
      <PageHeader title="Faturalar" subtitle="Elle kesilmesi ya da yeniden denenmesi gereken e-Arşiv / e-Fatura kayıtları" />
      <Box sx={{ mb: 2 }}>
        <FilterSelect
          label="Göster"
          value={filter}
          options={[
            ['attention', 'Elle bakılacak'],
            ['retrying', 'Yeniden denenecek'],
            ['all', 'Tümü'],
          ]}
          onChange={(v) => {
            setFilter(v);
            setPage(0);
          }}
        />
      </Box>
      {list.data && !list.data.providerEnabled && (
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          Fatura entegratörü bağlı değil: faturalar entegratörün kendi ekranından elle kesilir, numarası hesabın sayfasından girilir.
        </Typography>
      )}
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : list.data ? (
        <>
          <ListTable head={['Tarih', 'Hesap', 'Açıklama', 'Tutar', 'Durum', 'Son hata']} empty="Bakılacak fatura yok.">
            {list.data.items.map((r) => {
              const st = INVOICE_STATUS[r.status] ?? { label: r.status, color: 'default' as const };
              return (
                <TableRow key={r.id} hover>
                  <TableCell>{fmtDateTime(r.created_at)}</TableCell>
                  <TableCell>
                    <AccountLink id={r.account_id} name={r.account_name} />
                  </TableCell>
                  <TableCell>{r.description}</TableCell>
                  <TableCell>{fmtMoney(r.total_kurus)}</TableCell>
                  <TableCell>
                    <Chip size="small" color={st.color} label={st.label} />
                    {r.number && (
                      <Typography variant="caption" display="block">
                        {r.number}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{r.last_error ?? '—'}</TableCell>
                </TableRow>
              );
            })}
          </ListTable>
          <Pager total={list.data.total} page={page} onPage={setPage} />
        </>
      ) : null}
    </>
  );
}

// ---- E-postalar ----

type NoticeFilter = 'failed' | 'retrying' | 'all';

export function PlatformNoticesPage() {
  const [filter, setFilter] = useState<NoticeFilter>('failed');
  const [page, setPage] = useState(0);
  const list = usePlatformQuery<Paged<NoticeRow>>(['notices', filter, page], `/platform/notices${qs({ filter, limit: PAGE, offset: page * PAGE })}`);
  return (
    <>
      <PageHeader title="E-postalar" subtitle="Abonelik e-postaları: gönderilemeyenler ve yeniden denenecekler" />
      <Box sx={{ mb: 2 }}>
        <FilterSelect
          label="Göster"
          value={filter}
          options={[
            ['failed', 'Gönderilemeyen'],
            ['retrying', 'Yeniden denenecek'],
            ['all', 'Tümü'],
          ]}
          onChange={(v) => {
            setFilter(v);
            setPage(0);
          }}
        />
      </Box>
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : list.data ? (
        <>
          <ListTable head={['Tarih', 'Hesap', 'E-posta', 'Deneme', 'Durum', 'Son hata']} empty="Bakılacak e-posta yok.">
            {list.data.items.map((r) => (
              <TableRow key={r.id} hover>
                <TableCell>{fmtDateTime(r.created_at)}</TableCell>
                <TableCell>
                  <AccountLink id={r.account_id} name={r.account_name} />
                </TableCell>
                <TableCell>{label(NOTICE_KIND, r.kind)}</TableCell>
                <TableCell>{r.attempts}</TableCell>
                <TableCell>
                  {r.gave_up ? (
                    <Chip size="small" color="error" label="Vazgeçildi" />
                  ) : r.sent_at && (r.recipient_count ?? 0) > 0 ? (
                    <Chip size="small" color="success" label="Gönderildi" />
                  ) : (
                    <Chip size="small" label="Sırada" />
                  )}
                </TableCell>
                <TableCell>{r.last_error ?? '—'}</TableCell>
              </TableRow>
            ))}
          </ListTable>
          <Pager total={list.data.total} page={page} onPage={setPage} />
        </>
      ) : null}
    </>
  );
}

// ---- İşlem kaydı ----

export function PlatformAuditPage() {
  const p = usePlatform();
  const q = useInfiniteQuery({
    queryKey: ['platform', 'audit'],
    queryFn: ({ pageParam }) => p.get<PlatformAuditResponse>(`/platform/audit${qs({ before: pageParam ?? undefined, limit: 50 })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    enabled: !!p.session,
  });
  const items = q.data?.pages.flatMap((pg) => pg.items) ?? [];
  return (
    <>
      <PageHeader title="İşlem kaydı" subtitle="Yönetici panelinde yapılan her görüntüleme ve işlem. Kayıtlar silinemez." />
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading />
      ) : (
        <>
          <ListTable head={['Zaman', 'Kim', 'İşlem', 'Hesap', 'Neden', 'IP']} empty="Henüz kayıt yok.">
            {items.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{fmtDateTime(r.createdAt)}</TableCell>
                <TableCell>
                  <Typography variant="body2">{r.actor.fullName}</Typography>
                  {r.actor.email && (
                    <Typography variant="caption" color="text.secondary">
                      {r.actor.email}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>{r.label}</TableCell>
                <TableCell>{r.accountId ? <AccountLink id={r.accountId} name="Hesabı aç" /> : '—'}</TableCell>
                <TableCell>{r.reason ?? '—'}</TableCell>
                <TableCell>{r.ip ?? '—'}</TableCell>
              </TableRow>
            ))}
          </ListTable>
          {q.hasNextPage && (
            <Box sx={{ mt: 2 }}>
              <Button onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
                Daha eski kayıtlar
              </Button>
            </Box>
          )}
        </>
      )}
    </>
  );
}
