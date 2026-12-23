import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { brandColors, darkTokens } from '../../design/tokens';
import type { PlatformSupportList } from '../../api/phase54';
import { SupportConnect } from './SupportConnect';
import { adminPath } from '../../lib/staffSite';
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
import { ReactNode, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime, fmtMoney } from '../../lib/format';
import { INVOICE_STATUS, label, NOTICE_KIND, PAYMENT_KIND, PAYMENT_STATUS } from './labels';
import {
  InvoiceRow,
  NoticeRow,
  Overview,
  Paged,
  PaymentRow,
  PlatformRole,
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
    <Link component={RouterLink} to={`${adminPath()}/hesaplar/${id}`}>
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
  { key: 'accounts', label: 'Hesap', to: adminPath('/hesaplar') },
  { key: 'new_7d', label: 'Son 7 günde yeni hesap', to: adminPath('/hesaplar?filtre=new_7d') },
  { key: 'branches', label: 'Açık şube' },
  { key: 'trials', label: 'Denemede', to: adminPath('/hesaplar?filtre=trial') },
  { key: 'trials_ended', label: 'Denemesi bitmiş', to: adminPath('/hesaplar?filtre=trial_ended') },
  { key: 'trials_ending_3d', label: '3 gün içinde denemesi biten', to: adminPath('/hesaplar?filtre=trial_ending_3d') },
  { key: 'active', label: 'Ücretli aktif', to: adminPath('/hesaplar?filtre=active') },
  { key: 'past_due', label: 'Ödemesi gecikmiş', to: adminPath('/hesaplar?filtre=past_due'), warn: true },
  { key: 'read_only', label: 'Salt okunur', to: adminPath('/hesaplar?filtre=read_only') },
  { key: 'suspended', label: 'Askıda', to: adminPath('/hesaplar?filtre=suspended') },
  { key: 'closing', label: 'Kapatılıyor', to: adminPath('/hesaplar?filtre=closing') },
  { key: 'failed_payments_7d', label: 'Son 7 günde başarısız ödeme', to: adminPath('/odemeler'), warn: true },
  { key: 'invoices_attention', label: 'Elle bakılacak fatura', to: adminPath('/faturalar'), warn: true },
  { key: 'notices_failed', label: 'Gönderilemeyen e-posta', to: adminPath('/epostalar'), warn: true },
  { key: 'active_views', label: 'Açık görüntüleme' },
];

const WORKSPACES: Record<PlatformRole, { title: string; subtitle: string; stats: (keyof Overview)[]; links: [string, string][] }> = {
  ADMIN: {
    title: 'Platform özeti',
    subtitle: 'İşletmelerin durumunu takip edin ve platform ayarlarını yönetin.',
    stats: ['accounts', 'branches', 'active', 'new_7d'],
    links: [['Fiyatları yönet', 'market'], ['İletişim ayarları', 'iletisim'], ['Hata incele', 'tanilama'], ['Ekip yetkileri', 'ekip']],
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
  const inbox = usePlatformQuery<PlatformSupportList>(['support', 'overview', role],
    '/platform/support/tickets?status=open&limit=3&offset=0', role === 'ADMIN' || role === 'SUPPORT');
  if (!role) return null;
  const space = WORKSPACES[role];
  const rows = OVERVIEW_CARDS.filter(({ key }) =>
    !space.stats.includes(key) && q.data?.[key] != null &&
    (role !== 'SUPPORT' || ['suspended', 'closing'].includes(key)) &&
    (role !== 'OPERATIONS' || key !== 'active_views'),
  );
  return (
    <>
      <Stack gap={2} sx={{ bgcolor: brandColors.ink, color: darkTokens.ink, p: { xs: 2, md: 3 }, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
          <Box>
            <Typography variant="overline" sx={{ color: brandColors.saffron }}>Firma yönetimi</Typography>
            <Typography variant="h4" component="h1" fontWeight={750} sx={{fontSize:{xs:22,sm:28}}}>{space.title}</Typography>
          </Box>
          <Button color="inherit" startIcon={<RefreshRounded />} disabled={q.isFetching || inbox.isFetching}
            onClick={() => { void q.refetch(); if (role !== 'OPERATIONS') void inbox.refetch(); }}>
            {q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toLocaleTimeString('tr-TR', {hour:'2-digit',minute:'2-digit'}) + ' · ' : ''}Yenile
          </Button>
        </Stack>
        <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} sx={{
          '& .MuiButton-contained': { bgcolor: brandColors.saffron, color:brandColors.ink, '&:hover':{bgcolor:brandColors.saffronPressed} },
          '& .MuiButton-outlined': { bgcolor:darkTokens.surface2, color:darkTokens.ink, '&:hover':{ bgcolor:brandColors.ink, borderColor:brandColors.saffron } },
          '& .MuiButton-root': { minHeight:44, borderColor:darkTokens.line2, flex:{ xs:'1 1 44%',sm:'0 0 auto' } },
        }}>
          {role !== 'OPERATIONS' && <SupportConnect />}
          {space.links.map(([label, path], i) => (
            <Button component={RouterLink} to={adminPath('/') + path} variant={!i && role === 'OPERATIONS' ? 'contained' : 'outlined'} key={path}>{label}</Button>
          ))}
        </Stack>
      </Stack>
      {role !== 'OPERATIONS' && <ErrorAlert error={inbox.error} />}
      {inbox.data && <Card variant="outlined" sx={{ mb:2, p:2 }}>
        <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
          <Typography variant="h6" component="h2" sx={{ flexGrow:1 }}>Destek kuyruğu</Typography>
          <Chip label={inbox.data.openCount + ' yanıt bekliyor'} />
          {!!inbox.data.urgentOpenCount && <Chip color="error" label={inbox.data.urgentOpenCount + ' acil'} />}
          <Button component={RouterLink} to={adminPath('/destek?durum=open')}>Tüm talepler</Button>
        </Stack>
        {inbox.data.items.map(t => <Stack component={RouterLink} to={adminPath('/destek/') + t.id} key={t.id}
          direction={{xs:'column',sm:'row'}} gap={1} sx={{ borderTop:1, borderColor:'divider', mt:1, pt:1, color:'inherit', textDecoration:'none', '&:hover':{ textDecoration:'underline' } }}>
          <Typography fontWeight={650} sx={{ overflowWrap:'anywhere' }}>#{t.number} · {t.account_name}</Typography>
          <Typography sx={{ flexGrow:1, overflowWrap:'anywhere' }}>{t.subject}</Typography>
          <Typography color="text.secondary">{fmtDateTime(t.last_message_at)}</Typography>
        </Stack>)}
      </Card>}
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

export { PlatformAccountsPage } from './PlatformAccountsPage';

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
