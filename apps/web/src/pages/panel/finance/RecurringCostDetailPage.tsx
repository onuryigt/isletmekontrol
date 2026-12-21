/**
 * Sabit gider ayrıntısı (57. aşama): tanım, ödeme planı (ödenen, bekleyen,
 * geciken, atlanan), ödemeden doğan giderler, belgeler, bağlı cari kart ve
 * değişiklik geçmişi. Ödendi / atla / düzenle / arşivle buradan da yapılır.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import {
  Box,
  Button,
  Card,
  Chip,
  Grid,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { FINANCE_INVALIDATE, type Occurrence, OCCURRENCE_BADGE, type RecurringCostDetail, useRecurringCostDetail } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { canAny } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { Documents, useFinanceScope } from './common';
import { LEDGER_READERS } from '../../../lib/ledger';
import { TagChips } from './ledgerCommon';
import { CostDialog, DecideDialog } from './RecurringCostsPage';

const LIST_PATH = '/panel/finans/sabit-maliyetler';
const PAGE = 60;

type Row = RecurringCostDetail['occurrences'][number];
type StatusFilter = '' | 'PENDING' | 'OVERDUE' | 'PAID' | 'SKIPPED';

const FILTERS: { value: StatusFilter; slug: string; label: string }[] = [
  { value: '', slug: '', label: 'Hepsi' },
  { value: 'OVERDUE', slug: 'geciken', label: 'Geciken' },
  { value: 'PENDING', slug: 'bekleyen', label: 'Bekleyen' },
  { value: 'PAID', slug: 'odenen', label: 'Ödenen' },
  { value: 'SKIPPED', slug: 'atlanan', label: 'Atlanan' },
];

const matches = (o: Row, f: StatusFilter) => (f === '' ? true : f === 'OVERDUE' ? o.overdue : o.status === f);

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Stack direction="row" spacing={2} justifyContent="space-between" sx={{ py: 0.5 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ textAlign: 'right' }}>
        {children}
      </Typography>
    </Stack>
  );
}

export function RecurringCostDetailPage() {
  const { id } = useParams();
  const access = useAccess().data;
  const detail = useRecurringCostDetail(id);
  const scope = useFinanceScope();
  const [search, setSearch] = useSearchParams();
  const filter = FILTERS.find((f) => f.slug === (search.get('durum') ?? ''))?.value ?? '';
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [deciding, setDeciding] = useState<{ occurrence: Occurrence; action: 'pay' | 'skip' } | null>(null);
  const archive = useAccountMutation((api, c: { id: string; archived: boolean }) => api.post(`/finance/recurring-costs/${c.id}/${c.archived ? 'restore' : 'archive'}`), FINANCE_INVALIDATE);

  const pickFilter = (slug: string) => {
    setShown(PAGE);
    setSearch(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (slug) next.set('durum', slug);
        else next.delete('durum');
        return next;
      },
      { replace: true },
    );
  };

  const back = (
    <Button component={RouterLink} to={LIST_PATH} size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 1, ml: -0.5 }}>
      Sabit maliyetler
    </Button>
  );

  if (detail.isPending) return <Loading />;
  if (detail.error || !detail.data) {
    return (
      <>
        {back}
        <ErrorAlert error={detail.error} onRetry={() => void detail.refetch()} />
        {!detail.error && <EmptyState title="Sabit gider bulunamadı" />}
      </>
    );
  }

  const d = detail.data;
  const c = d.cost;
  const rows = d.occurrences.filter((o) => matches(o, filter));
  const countOf = (f: StatusFilter) => d.occurrences.filter((o) => matches(o, f)).length;
  const canSeeParty = canAny(access, LEDGER_READERS);

  return (
    <>
      {back}
      <PageHeader
        title={c.name}
        subtitle={[c.branchName, c.categoryName, c.scheduleText].filter(Boolean).join(' · ')}
        action={
          c.canManage ? (
            <Stack direction="row" spacing={1}>
              {!c.archivedAt && (
                <Button variant="outlined" onClick={() => setEditing(true)}>
                  Düzenle
                </Button>
              )}
              <Button color={c.archivedAt ? 'primary' : 'inherit'} onClick={() => (c.archivedAt ? archive.mutate({ id: c.id, archived: true }) : setArchiving(true))} disabled={archive.isPending}>
                {c.archivedAt ? 'Arşivden çıkar' : 'Arşivle'}
              </Button>
            </Stack>
          ) : undefined
        }
      />
      {c.archivedAt && (
        <Box sx={{ mb: 2 }}>
          <StatusBadge status="locked" label={`Arşivli (${fmtDate(c.archivedAt.slice(0, 10))})`} />
        </Box>
      )}
      <ErrorAlert error={archive.error} />

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Ödenen" value={fmtMoney(d.totals.paid)} note={`${d.totals.paidCount} ödeme${d.totals.lastPaidDate ? ` · son ${fmtDate(d.totals.lastPaidDate)}` : ''}`} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Bekleyen" value={fmtMoney(d.totals.pending)} note={`${d.totals.pendingCount} ödeme · 30 gün içinde ${fmtMoney(d.totals.upcoming30)}`} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Geciken" value={fmtMoney(d.totals.overdue)} note={`${d.totals.overdueCount} ödeme`} trend={d.totals.overdueCount ? 'bad' : 'neutral'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Aylık karşılığı" value={fmtMoney(d.monthlyEstimate)} note={d.totals.skippedCount ? `${d.totals.skippedCount} ödeme atlandı` : undefined} />
        </Grid>
      </Grid>

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 12, md: 6 }}>
          <SectionCard title="Tanım" padding={2}>
            <Fact label="Tutar">
              {fmtMoney(c.amount)} ({c.amountTypeLabel.toLocaleLowerCase('tr')})
            </Fact>
            <Fact label="Takvim">{c.scheduleText}</Fact>
            <Fact label="Başlangıç">{fmtDate(c.startDate)}</Fact>
            <Fact label="Bitiş">{c.endDate ? fmtDate(c.endDate) : 'Süresiz'}</Fact>
            <Fact label="Sonraki ödeme">{c.nextDue ? fmtDate(c.nextDue) : '–'}</Fact>
            <Fact label="Ödeme şekli">{c.paymentMethodLabel}</Fact>
            <Fact label="Şube">{c.branchName}</Fact>
            <Fact label="Kategori">{c.categoryName}</Fact>
            <Fact label="Tanımlayan">{c.createdByName ?? '–'}</Fact>
            {c.note && <Fact label="Not">{c.note}</Fact>}
            {!!c.tags?.length && (
              <Box sx={{ mt: 1 }}>
                <TagChips tags={c.tags} />
              </Box>
            )}
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 6 }}>
          <Stack spacing={2}>
            <SectionCard title="Ödenen yer" padding={2}>
              {d.supplier ? (
                <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                  {canSeeParty ? (
                    <Box component={RouterLink} to={`/panel/finans/cariler/${d.supplier.id}`} sx={{ color: 'primary.main', fontWeight: 500 }}>
                      {d.supplier.name}
                    </Box>
                  ) : (
                    <Typography>{d.supplier.name}</Typography>
                  )}
                  {d.supplier.archived && <Chip size="small" label="Arşivli kart" />}
                </Stack>
              ) : (
                <Typography color="text.secondary">{c.supplierName ? `${c.supplierName} (cari karta bağlı değil)` : 'Tedarikçi girilmemiş.'}</Typography>
              )}
            </SectionCard>
            <SectionCard title="Belgeler" padding={2}>
              <Documents ownerType="RECURRING_COST" ownerId={c.id} documents={c.documents} canManage={c.canManage && !c.archivedAt} />
            </SectionCard>
          </Stack>
        </Grid>
      </Grid>

      <SectionCard title="Ödeme planı" subtitle="Yeniden eskiye; ödendi denince gider kaydı oluşur ve buraya bağlanır." padding={2}>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }} role="group" aria-label="Ödeme durumu">
          {FILTERS.map((f) => {
            const active = f.value === filter;
            return <Chip key={f.slug || 'all'} label={`${f.label} (${countOf(f.value)})`} color={active ? 'primary' : 'default'} variant={active ? 'filled' : 'outlined'} aria-pressed={active} onClick={() => pickFilter(f.slug)} />;
          })}
        </Stack>
        {rows.length === 0 ? (
          <EmptyState title="Bu durumda ödeme yok" text={filter ? 'Başka bir durum seçin.' : 'Takvimi olmayan sabit giderde ödemeler elle eklenir.'} />
        ) : (
          <ResponsiveTable
            label="Ödeme planı"
            rows={rows.slice(0, shown)}
            rowKey={(o) => o.id}
            card={(o) => ({
              label: `${fmtDate(o.dueDate)} ödemesi`,
              title: `${fmtDate(o.dueDate)}${o.dueDate === d.today ? ' · bugün' : ''}`,
              amount: fmtMoney(o.amount),
              badge: <StatusBadge status={o.overdue ? 'behind' : OCCURRENCE_BADGE[o.status]} label={o.overdue ? 'Gecikti' : o.statusLabel} />,
              tone: o.overdue ? 'error' : undefined,
              fields: [
                o.expense && {
                  label: 'Gider kaydı',
                  value: [`${fmtMoney(o.expense.amount)} · ${fmtDate(o.expense.businessDate)}`, o.expense.paymentMethodLabel, o.expense.documents ? `${o.expense.documents} belge` : null, o.expense.deleted ? 'gider silinmiş' : null].filter(Boolean).join(' · '),
                },
                !!o.decidedAt && { label: 'Karar', value: [o.decidedByName ?? '–', fmtDateTime(o.decidedAt), o.note].filter(Boolean).join(' · ') },
              ],
              actions:
                o.status === 'PENDING' && o.canManage && !c.archivedAt ? (
                  <>
                    <Button size="small" onClick={() => setDeciding({ occurrence: o, action: 'pay' })} aria-label={`${fmtDate(o.dueDate)}: ödendi`}>
                      Ödendi
                    </Button>
                    <Button size="small" color="inherit" onClick={() => setDeciding({ occurrence: o, action: 'skip' })} aria-label={`${fmtDate(o.dueDate)}: atla`}>
                      Atla
                    </Button>
                  </>
                ) : undefined,
            })}
          >
          <TableContainer component={Card} variant="outlined">
            <Table size="small" aria-label="Ödeme planı">
              <TableHead>
                <TableRow>
                  <TableCell>Vade</TableCell>
                  <TableCell align="right">Beklenen</TableCell>
                  <TableCell>Durum</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Gider kaydı</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Karar</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.slice(0, shown).map((o) => (
                  <TableRow key={o.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {fmtDate(o.dueDate)}
                      {o.dueDate === d.today && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          bugün
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {fmtMoney(o.amount)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={o.overdue ? 'behind' : OCCURRENCE_BADGE[o.status]} label={o.overdue ? 'Gecikti' : o.statusLabel} />
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {o.expense ? (
                        <>
                          {fmtMoney(o.expense.amount)} · {fmtDate(o.expense.businessDate)}
                          <Typography variant="caption" color="text.secondary" component="div">
                            {[o.expense.paymentMethodLabel, o.expense.documents ? `${o.expense.documents} belge` : null, o.expense.deleted ? 'gider silinmiş' : null].filter(Boolean).join(' · ')}
                          </Typography>
                        </>
                      ) : (
                        '–'
                      )}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {o.decidedAt ? (
                        <>
                          {o.decidedByName ?? '–'}
                          <Typography variant="caption" color="text.secondary" component="div">
                            {[fmtDateTime(o.decidedAt), o.note].filter(Boolean).join(' · ')}
                          </Typography>
                        </>
                      ) : (
                        '–'
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {o.status === 'PENDING' && o.canManage && !c.archivedAt && (
                        <>
                          <Button size="small" onClick={() => setDeciding({ occurrence: o, action: 'pay' })} aria-label={`${fmtDate(o.dueDate)}: ödendi`}>
                            Ödendi
                          </Button>
                          <Button size="small" color="inherit" onClick={() => setDeciding({ occurrence: o, action: 'skip' })} aria-label={`${fmtDate(o.dueDate)}: atla`}>
                            Atla
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          </ResponsiveTable>
        )}
        {rows.length > shown && (
          <Button size="small" sx={{ mt: 1 }} onClick={() => setShown((n) => n + PAGE)}>
            Daha fazla göster ({rows.length - shown})
          </Button>
        )}
      </SectionCard>

      <Box sx={{ mt: 2 }}>
        <SectionCard title="Geçmiş" subtitle="Tanımdaki değişiklikler ve ödeme kararları" padding={2}>
          {d.history.length === 0 ? (
            <Typography color="text.secondary">Kayıt yok.</Typography>
          ) : (
            <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />}>
              {d.history.map((h) => (
                <Stack key={h.id} direction="row" spacing={2} justifyContent="space-between" sx={{ py: 0.75 }}>
                  <div>
                    <Typography variant="body2">{h.label ?? h.action}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {[h.actorName, typeof h.meta?.dueDate === 'string' ? `vade ${fmtDate(h.meta.dueDate)}` : null].filter(Boolean).join(' · ')}
                    </Typography>
                  </div>
                  <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                    {fmtDateTime(h.at)}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          )}
        </SectionCard>
      </Box>

      {editing && <CostDialog cost={c} branches={scope.branches} initialBranch={c.branchId} onClose={() => setEditing(false)} />}
      {deciding && <DecideDialog occurrence={deciding.occurrence} action={deciding.action} onClose={() => setDeciding(null)} />}
      <ConfirmDialog
        open={archiving}
        title={`${c.name} arşivlensin mi?`}
        text="Yeni ödeme üretilmez; bugünden sonraki bekleyen ödemeler takvimden kalkar. Geciken ve ödenmiş olanlar ile giderler silinmez. Arşivden çıkarınca takvim yeniden oluşur."
        confirmLabel="Arşivle"
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archive.mutate({ id: c.id, archived: false }, { onSuccess: () => setArchiving(false) })}
        onClose={() => {
          setArchiving(false);
          archive.reset();
        }}
      />
    </>
  );
}
