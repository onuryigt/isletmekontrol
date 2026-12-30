/**
 * Onay geçmişi (POS-4b): yerinde PIN veya uzaktan verilen
 * onaylar ve hatalı PIN denemeleri. Üstte özet (toplam, onaylanan, hatalı
 * PIN, medyan karar süresi, en çok onaylayanlar, işlem türüne dağılım);
 * süzgeçler adres çubuğunda kalır (sayfa yenilenince korunur). Satır
 * açılınca bağlam kartı: adisyon özeti, onay anındaki kalemler, isteyenin o
 * günkü iptal/zayi/ikramı ve şüpheli işaretleri.
 */
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Alert, Box, Button, Card, Collapse, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useId, useMemo, useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { DateRangeField } from '../../../components/table/DateRangeField';
import { useUrlFilters } from '../../../components/table/useUrlFilters';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { isDay, presetRange } from '../../../lib/dateRange';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import {
  APPROVAL_ACTION_OPTIONS,
  APPROVAL_STATUS_LABEL,
  type ApprovalDayKind,
  type ApprovalItem,
  type ApprovalSummary,
  DAY_KIND_LABEL,
  decisionText,
  usePosApprovals,
  usePosStaffOf,
} from '../../../lib/posApprovals';
import { APPROVAL_REASON_TEXT } from '../../../lib/posOps';
import { channels } from '../../pos/approvals';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { t as translate } from '../../../i18n';

/** Sunucu 93 günden uzun aralığı kabul etmez. */
const MAX_DAYS = 93;
const STATUSES = ['APPROVED', 'PIN_FAILED'] as const;

export function PosApprovalsPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const month = useMemo(() => presetRange('last30'), []);
  const { values, set, reset, active } = useUrlFilters({
    bas: { default: month.from, valid: isDay },
    bit: { default: month.to, valid: isDay },
    sube: { default: '' },
    durum: { default: '', valid: (v) => (STATUSES as readonly string[]).includes(v) },
    islem: { default: '', valid: (v) => APPROVAL_ACTION_OPTIONS.some((o) => o.value === v) },
    isteyen: { default: '' },
    onaylayan: { default: '' },
  });
  const branches = units.branches.filter((b) => b.businessId === businessId);
  const branchId = branches.some((b) => b.id === values.sube) ? values.sube : undefined;
  const staff = usePosStaffOf(useMemo(() => (branchId ? [branchId] : branches.map((b) => b.id)), [branchId, branches]));
  const q = usePosApprovals(
    { businessId, branchId, status: values.durum, action: values.islem, requester: values.isteyen, approver: values.onaylayan, from: values.bas, to: values.bit },
    values.bas <= values.bit,
  );

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const pages = q.data?.pages ?? [];
  const items = pages.flatMap((p) => p.items);
  const summary = pages[0]?.summary;
  // Süzgeç seçenekleri: personel listesi + kayıtlarda geçen adlar (eski personel de seçilebilsin).
  const people = new Map(staff.map((s) => [s.id, s.name]));
  for (const it of items) {
    if (it.requester.membershipId && it.requester.name) people.set(it.requester.membershipId, it.requester.name);
    if (it.approver?.membershipId && it.approver.name) people.set(it.approver.membershipId, it.approver.name);
  }
  for (const a of summary?.topApprovers ?? []) if (a.membershipId) people.set(a.membershipId, a.name);
  const personOptions = [...people.entries()].sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  const personSelect = (label: string, key: 'isteyen' | 'onaylayan') => (
    <TextField select size="small" label={label} value={people.has(values[key]) || !values[key] ? values[key] : ''} onChange={(e) => set({ [key]: e.target.value })} sx={{ minWidth: 180 }}>
      <MenuItem value="">{translate('Herkes')}</MenuItem>
      {personOptions.map(([id, name]) => (
        <MenuItem key={id} value={id}>
          {name}
        </MenuItem>
      ))}
    </TextField>
  );

  return (
    <>
      <PageHeader
        title={translate('Onay geçmişi')}
        subtitle={translate('Yerinde veya uzaktan onaylanıp uygulanan işlemler ve hatalı PIN denemeleri.')}
      />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <Alert severity="info" icon={false} sx={{ mb: 2 }}>
            <Typography sx={{ fontSize: 13.5 }}>{translate('Bekleyen uzaktan onay taleplerini Onay talepleri sayfasında inceleyebilirsiniz.')}</Typography>
          </Alert>
          <SectionCard>
            <Stack direction="row" spacing={1.5} alignItems="center" useFlexGap flexWrap="wrap" component="form" aria-label={translate('Onay süzgeçleri')} data-tour="f-onay-gecmis-suzgec" onSubmit={(e) => e.preventDefault()}>
              <BusinessPicker
                businesses={units.businesses}
                value={businessId}
                onChange={(id) => {
                  setBusinessId(id);
                  set({ sube: null, isteyen: null, onaylayan: null });
                }}
              />
              <DateRangeField value={{ from: values.bas, to: values.bit }} onChange={(r) => set({ bas: r.from, bit: r.to })} maxDays={MAX_DAYS} />
              {branches.length > 1 && (
                <TextField select size="small" label={translate('Şube')} value={branchId ?? ''} onChange={(e) => set({ sube: e.target.value })} sx={{ minWidth: 180 }}>
                  <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
                  {branches.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
              <TextField select size="small" label={translate('Durum')} value={values.durum} onChange={(e) => set({ durum: e.target.value })} sx={{ minWidth: 160 }}>
                <MenuItem value="">{translate('Hepsi')}</MenuItem>
                {STATUSES.map((s) => (
                  <MenuItem key={s} value={s}>
                    {translate(APPROVAL_STATUS_LABEL[s])}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select size="small" label={translate('İşlem|olay')} value={values.islem} onChange={(e) => set({ islem: e.target.value })} sx={{ minWidth: 180 }}>
                <MenuItem value="">{translate('Hepsi')}</MenuItem>
                {APPROVAL_ACTION_OPTIONS.map((o) => (
                  <MenuItem key={o.value} value={o.value}>
                    {o.label}
                  </MenuItem>
                ))}
              </TextField>
              {personSelect(translate('İsteyen'), 'isteyen')}
              {personSelect(translate('Onaylayan'), 'onaylayan')}
              {active > 0 && (
                <Button onClick={reset} sx={{ minHeight: 44 }}>
                  {translate('Süzgeçleri temizle ({adet})', { adet: active })}
                </Button>
              )}
            </Stack>
          </SectionCard>
          <Box sx={{ mt: 2 }} aria-busy={q.isFetching}>
            {values.bas > values.bit ? (
              <Alert severity="warning">{translate('Başlangıç günü bitişten sonra olamaz.')}</Alert>
            ) : q.isError && !pages.length ? (
              <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
            ) : !summary ? (
              <Loading label={translate('Onay geçmişi yükleniyor')} />
            ) : (
              <Stack spacing={2}>
                <SummaryCards summary={summary} />
                <SectionCard title={translate('Onaylar')} subtitle={translate('{adet} kayıt, en yeniden eskiye. Ayrıntı için satırı açın.', { adet: fmtNumber(summary.total) })}>
                  {items.length === 0 ? (
                    <EmptyState
                      title={translate('Bu aralıkta onay yok')}
                      text={active > 0 ? translate('Süzgeçlere uyan onay bulunmadı. Süzgeçleri değiştirin ya da temizleyin.') : translate('Seçilen tarihlerde satış ekranında yönetici onayı istenmemiş.')}
                    />
                  ) : (
                    <Stack component="ul" spacing={1} aria-label={translate('Onay kayıtları')} data-tour="f-onay-gecmis-liste" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                      {items.map((it) => (
                        <ApprovalRow key={it.id} it={it} />
                      ))}
                    </Stack>
                  )}
                  {q.isError && pages.length > 0 && <ErrorAlert error={q.error} onRetry={() => void q.fetchNextPage()} />}
                  {q.hasNextPage && (
                    <Box sx={{ mt: 2, textAlign: 'center' }}>
                      <Button variant="outlined" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage} sx={{ minHeight: 44, minWidth: 160 }}>
                        {q.isFetchingNextPage ? translate('Yükleniyor…') : translate('Daha fazla')}
                      </Button>
                    </Box>
                  )}
                </SectionCard>
              </Stack>
            )}
          </Box>
        </>
      )}
    </>
  );
}

// ---- Özet ----

function SummaryCards({ summary }: { summary: ApprovalSummary }) {
  const ds = useDs();
  const maxAction = Math.max(1, ...summary.byAction.map((a) => a.count));
  return (
    <>
      {summary.truncated && <Alert severity="warning">{translate('Bu aralıkta çok kayıt var; özet ilk 20.000 kayıttan hesaplandı. Tarih aralığını daraltın.')}</Alert>}
      <Grid container spacing={1.5} data-tour="f-onay-gecmis-ozet">
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Toplam')} value={fmtNumber(summary.total)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Onaylanan')} value={fmtNumber(summary.approved)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Hatalı PIN')} value={fmtNumber(summary.pinFailed)} trend={summary.pinFailed ? 'bad' : 'neutral'} note={summary.pinFailed ? translate('incelemeniz önerilir') : undefined} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={translate('Medyan karar süresi')}
            value={decisionText(summary.medianDecisionSeconds)}
            note={summary.decisionSamples ? translate('{adet} onaydan', { adet: fmtNumber(summary.decisionSamples) }) : translate('ölçülmüş süre yok')}
          />
        </Grid>
      </Grid>
      <Grid container spacing={1.5}>
        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" component="section" aria-label={translate('En çok onaylayanlar')} sx={{ p: 2, height: '100%' }}>
            <Typography fontWeight={700} sx={{ mb: 1 }}>
              {translate('En çok onaylayanlar')}
            </Typography>
            {summary.topApprovers.length === 0 ? (
              <Typography sx={{ fontSize: 13.5, color: ds.ink3 }}>{translate('Onaylanan işlem yok.')}</Typography>
            ) : (
              <Box component="ol" sx={{ m: 0, pl: 2.5, display: 'grid', gap: 0.5 }}>
                {summary.topApprovers.map((a) => (
                  <Box component="li" key={a.membershipId ?? a.name} sx={{ fontSize: 14 }}>
                    <Stack direction="row" justifyContent="space-between" spacing={1}>
                      <span>{a.name}</span>
                      <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', color: ds.ink2 }}>
                        {translate('{adet} onay', { adet: fmtNumber(a.count) })}
                      </Box>
                    </Stack>
                  </Box>
                ))}
              </Box>
            )}
          </Card>
        </Grid>
        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" component="section" aria-label={translate('İşlem türüne dağılım')} sx={{ p: 2, height: '100%' }}>
            <Typography fontWeight={700} sx={{ mb: 1 }}>
              {translate('İşlem türüne dağılım')}
            </Typography>
            {summary.byAction.length === 0 ? (
              <Typography sx={{ fontSize: 13.5, color: ds.ink3 }}>{translate('Kayıt yok.')}</Typography>
            ) : (
              <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'minmax(90px, auto) 1fr auto', columnGap: 1.5, rowGap: 0.75, alignItems: 'center' }}>
                {summary.byAction.map((a) => (
                  <Box key={a.action} sx={{ display: 'contents' }}>
                    <Box component="dt" sx={{ fontSize: 13.5 }}>
                      {a.label}
                    </Box>
                    <Box component="dd" aria-hidden sx={{ m: 0, height: 8, borderRadius: '4px', bgcolor: ds.surface2, overflow: 'hidden' }}>
                      <Box sx={{ height: 1, width: `${(a.count / maxAction) * 100}%`, bgcolor: ds.accent }} />
                    </Box>
                    <Box component="dd" sx={{ m: 0, fontSize: 13.5, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
                      {fmtNumber(a.count)}
                    </Box>
                  </Box>
                ))}
              </Box>
            )}
          </Card>
        </Grid>
      </Grid>
    </>
  );
}

// ---- Satır ve bağlam kartı ----

function ticketText(it: ApprovalItem): string {
  const t = it.ticket;
  const num = t?.number ?? it.snapshot?.number ?? null;
  return [num != null ? `#${num}` : null, t?.tableName, it.branchName].filter(Boolean).join(' · ') || '—';
}

function ApprovalRow({ it }: { it: ApprovalItem }) {
  const ds = useDs();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const failed = it.status === 'PIN_FAILED';
  const who = `${it.requester.name ?? translate('Bilinmeyen')} → ${it.approver?.name ?? '—'}`;
  return (
    <Card component="li" variant="outlined" aria-label={`${it.actionLabel}, ${fmtDateTime(it.at)}`} sx={{ borderColor: it.flags.length ? ds.crit : undefined }}>
      <Box
        component="button"
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        sx={{
          all: 'unset',
          boxSizing: 'border-box',
          width: '100%',
          minHeight: 56,
          px: 1.5,
          py: 1,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: -2, borderRadius: 1 },
        }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography fontWeight={700}>{it.actionLabel}</Typography>
            <StatusBadge status={failed ? 'critical' : 'ontrack'} label={APPROVAL_STATUS_LABEL[it.status] ? translate(APPROVAL_STATUS_LABEL[it.status]) : it.status} />
            {it.method === 'REMOTE' && <Typography variant="caption">{translate('Uzaktan · {kanal}', { kanal: translate(channels[it.decidedVia ?? ''] ?? 'Onay') })}</Typography>}
            {it.flags.length > 0 && <StatusBadge status="critical" label={translate('{adet} işaret', { adet: it.flags.length })} />}
          </Stack>
          <Typography variant="body2" sx={{ color: ds.ink2, mt: 0.25 }}>
            {fmtDateTime(it.at)} · {ticketText(it)} · {who}
            {it.decisionSeconds !== null ? ` · ${decisionText(it.decisionSeconds)}` : ''}
          </Typography>
          {it.summary && (
            <Typography variant="body2" color="text.secondary">
              {it.summary}
            </Typography>
          )}
        </Box>
        <Typography fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          {it.amount != null ? fmtMoney(it.amount) : ''}
        </Typography>
        {open ? <ExpandLessIcon aria-hidden /> : <ExpandMoreIcon aria-hidden />}
      </Box>
      <Collapse in={open} unmountOnExit>
        <Box id={panelId} role="region" aria-label={translate('{actionLabel} bağlamı', { actionLabel: it.actionLabel })} sx={{ px: 1.5, pb: 1.5, borderTop: `1px solid ${ds.line}`, pt: 1.5 }}>
          <ContextCard it={it} />
        </Box>
      </Collapse>
    </Card>
  );
}

function ContextCard({ it }: { it: ApprovalItem }) {
  const ds = useDs();
  const lines = (it.snapshot?.lines ?? []).filter((l) => !l.parentLineId);
  const kinds: ApprovalDayKind[] = ['VOID', 'WASTE', 'TREAT'];
  const reasons = it.reasons.map((r) => (APPROVAL_REASON_TEXT[r] ? translate(APPROVAL_REASON_TEXT[r]) : r)).join(', ');
  return (
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, md: 6 }}>
        <Typography component="h3" sx={{ fontWeight: 700, fontSize: 14, mb: 0.5 }}>
          {translate('Adisyon')}
        </Typography>
        {it.ticket ? (
          <Typography variant="body2">
            {ticketText(it)}
            {it.ticket.lineCount != null ? translate(' · {adet} kalem', { adet: it.ticket.lineCount }) : ''}
            {it.ticket.total != null ? translate(' · şimdiki toplam {tutar}', { tutar: fmtMoney(it.ticket.total) }) : ''}
          </Typography>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {translate('Adisyon bilgisi yok.')}
          </Typography>
        )}
        {it.snapshot?.ticketTotal != null && (
          <Typography variant="body2" color="text.secondary">
            {translate('Onay anındaki toplam: {tutar}', { tutar: fmtMoney(it.snapshot.ticketTotal) })}
          </Typography>
        )}
        {lines.length > 0 && (
          <Box component="ul" aria-label={translate('Onay anındaki kalemler')} sx={{ m: 0, mt: 1, p: 0, listStyle: 'none', display: 'grid', gap: 0.25 }}>
            {lines.map((l) => (
              <Box component="li" key={l.lineId} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, fontSize: 13.5 }}>
                <span>
                  {fmtNumber(l.quantity)} × {l.name}
                  {l.treat ? ' (ikram)' : ''}
                </span>
                <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', color: ds.ink2 }}>
                  {fmtMoney(l.total)}
                </Box>
              </Box>
            ))}
          </Box>
        )}
        <Typography variant="body2" sx={{ mt: 1, color: ds.ink2 }}>
          {reasons ? translate('Onay nedeni: {neden}.', { neden: reasons }) : ''}
          {it.terminalName ? translate(' Terminal: {terminal}.', { terminal: it.terminalName }) : ''}
        </Typography>
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <Typography component="h3" sx={{ fontWeight: 700, fontSize: 14, mb: 0.5 }}>
          {translate('{kisi}: o günkü işlemleri', { kisi: it.requester.name ?? translate('İsteyen') })}
        </Typography>
        <Box component="dl" aria-label={translate('İsteyenin o günkü işlemleri')} sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto auto 1fr', columnGap: 1.5, rowGap: 0.25, fontSize: 13.5 }}>
          {kinds.map((k) => (
            <Box key={k} sx={{ display: 'contents' }}>
              <Box component="dt" sx={{ color: 'text.secondary' }}>
                {translate(DAY_KIND_LABEL[k])}
              </Box>
              <Box component="dd" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>
                {translate('{adet} adet', { adet: fmtNumber(it.requesterDay.counts[k] ?? 0) })}
              </Box>
              <Box component="dd" sx={{ m: 0, fontVariantNumeric: 'tabular-nums', color: ds.ink2 }}>
                {fmtMoney(it.requesterDay.amounts[k] ?? 0)}
              </Box>
            </Box>
          ))}
        </Box>
        <Typography component="h3" sx={{ fontWeight: 700, fontSize: 14, mt: 1.5, mb: 0.5 }}>
          {translate('Şüpheli işaretleri')}
        </Typography>
        {it.flags.length ? (
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap aria-label={translate('Şüpheli işaretleri')}>
            {it.flags.map((f) => (
              <StatusBadge key={f.key} status="critical" label={f.label} />
            ))}
          </Stack>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {translate('İşaret yok.')}
          </Typography>
        )}
      </Grid>
    </Grid>
  );
}
