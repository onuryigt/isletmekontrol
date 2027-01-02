import { useSharedBranch } from '../../lib/sharedBranch';
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  Link,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import type { Branch, Business, OpenShift, OpenShiftApplication, OpenShiftState } from '../../api/types';
import { AvailabilityConfirmDialog } from '../../components/AvailabilityConfirm';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { APPLICATION_STATUS, availabilityConflict, availabilityWarning } from '../../lib/availability';
import { addDays, dayKey, fmtDateTime, fmtLongDay, fmtNumber, fmtShiftRange, shiftTimes, timeOf, fmtPct } from '../../lib/format';
import { can } from '../../lib/permissions';
import { OPEN_SHIFT_INVALIDATE, useAccountMutation, useBranches, useBusinesses, useOpenShifts } from '../../lib/queries';
import { useSafePost } from '../../lib/safePost';
import { useAccess } from '../../lib/session';
import { BranchSelect, initialRecordBranch } from './BranchFilter';
import { arrangeOpen, hoursToStart, openShiftStats, startRisk, startsInText, takers } from './openShiftInsights';
import { Row, SimpleTable } from './SalesInsights';
import { currentLocale, t, tx } from '../../i18n';

type TabKey = 'OPEN' | 'DONE';

const STATE: Record<OpenShiftState, { label: string; color: 'info' | 'success' | 'default' | 'warning' }> = {
  OPEN: { label: tx('Başvuruya açık'), color: 'info' },
  FILLED: { label: tx('Verildi|vardiya'), color: 'success' },
  CANCELLED: { label: tx('Kaldırıldı'), color: 'default' },
  PAST: { label: tx('Süresi geçti'), color: 'default' },
};

const cardName = (o: { startsAt: string; endsAt: string }) => t('{gun} {bas}–{bit} açık vardiya', { gun: fmtLongDay(o.startsAt), bas: timeOf(o.startsAt), bit: timeOf(o.endsAt) });

/** Bir başvuru: not, çakışma, müsaitlik uyarısı ve Seç. */
function ApplicantRow({
  app,
  live,
  busy,
  onSelect,
  openPerson,
}: {
  app: OpenShiftApplication;
  live: boolean;
  busy: boolean;
  onSelect(): void;
  openPerson?: (id: string) => void;
}) {
  const waiting = live && app.status === 'APPLIED';
  const warning = waiting ? availabilityWarning(app.availability) : null;
  const s = APPLICATION_STATUS[app.status];
  return (
    <Box component="li" aria-label={t('{kisi} başvurusu', { kisi: app.fullName })} sx={{ listStyle: 'none', py: 1 }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography fontWeight={600} sx={{ flex: 1 }}>
          {openPerson ? (
            <Link component="button" type="button" onClick={() => openPerson(app.membershipId)} sx={{ fontWeight: 600 }}>
              {app.fullName}
            </Link>
          ) : (
            app.fullName
          )}
        </Typography>
        {!waiting && <Chip size="small" color={s.color} variant="outlined" label={t(s.label)} />}
        {waiting && (
          <Button size="small" variant="contained" onClick={onSelect} disabled={busy || !!app.conflict}>
            {t('Seç')}
          </Button>
        )}
      </Stack>
      {app.note && (
        <Typography variant="body2" color="text.secondary">
          “{app.note}”
        </Typography>
      )}
      {waiting && app.conflict && (
        <Alert severity="warning" sx={{ mt: 0.5 }}>
          {t('Seçilemez: {neden}', { neden: app.conflict })}
        </Alert>
      )}
      {warning && (
        <Typography variant="body2" color="warning.main" sx={{ mt: 0.5 }}>
          {warning}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary">
        {t('Başvuru: {zaman}', { zaman: fmtDateTime(app.createdAt) })}
      </Typography>
    </Box>
  );
}

function OpenShiftCard({ item, highlighted, openPerson }: { item: OpenShift; highlighted: boolean; openPerson?: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView?.({ block: 'center' });
  }, [highlighted]);
  const [confirm, setConfirm] = useState<{ applicationId: string; message: string } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const select = useAccountMutation(
    (api, body: { applicationId: string; allowUnavailable?: boolean }) => api.post<OpenShift>(`/open-shifts/${item.id}/select`, body),
    OPEN_SHIFT_INVALIDATE,
  );
  const cancel = useAccountMutation((api, _v: void) => api.post<OpenShift>(`/open-shifts/${item.id}/cancel`), OPEN_SHIFT_INVALIDATE);
  const live = item.state === 'OPEN';
  const state = STATE[item.state];

  function choose(applicationId: string) {
    select.mutate(
      { applicationId },
      {
        onError: (err) => {
          const message = availabilityConflict(err);
          if (message) setConfirm({ applicationId, message });
        },
      },
    );
  }

  const waiting = item.applications.filter((a) => a.status === 'APPLIED');
  const now = new Date();
  const risk = startRisk(item, now);
  return (
    <Card
      ref={ref}
      component="section"
      aria-label={cardName(item)}
      sx={{ borderWidth: highlighted ? 2 : 1, borderStyle: 'solid', borderColor: highlighted ? 'primary.main' : 'divider' }}
    >
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography fontWeight={700} sx={{ flex: 1 }}>
            {fmtShiftRange(item)} · {item.branchName}
          </Typography>
          {risk === 'empty' && <StatusBadge status="critical" label={t('{sure} sonra başlıyor, başvuran yok', { sure: startsInText(hoursToStart(item, now)) })} />}
          {risk === 'soon' && <StatusBadge status="behind" label={t('{sure} sonra başlıyor', { sure: startsInText(hoursToStart(item, now)) })} />}
          <Chip size="small" color={state.color} label={item.state === 'FILLED' && item.filledName ? t('Verildi: {kisi}', { kisi: item.filledName }) : t(state.label)} />
        </Stack>
        {item.note && (
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            {item.note}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {t('Yayın: {zaman}', { zaman: fmtDateTime(item.createdAt) })}
          {item.filledAt ? ' · ' + t('Seçim: {zaman}', { zaman: fmtDateTime(item.filledAt) }) : ''}
          {item.cancelledAt ? ' · ' + t('Kaldırıldı: {zaman}', { zaman: fmtDateTime(item.cancelledAt) }) : ''}
        </Typography>
        <Divider sx={{ my: 1 }} />
        {item.applications.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {live ? t('Henüz başvuran yok. Şubedeki personele bildirim gitti.') : t('Başvuran olmadı.')}
          </Typography>
        ) : (
          <>
            <Typography variant="body2" fontWeight={600}>
              {live ? t('Başvuranlar ({n})', { n: waiting.length }) : t('Başvuranlar')}
            </Typography>
            <Box component="ul" aria-label={t('Başvuranlar')} sx={{ m: 0, p: 0 }}>
              {item.applications.map((a) => (
                <ApplicantRow key={a.id} app={a} live={live} busy={select.isPending} onSelect={() => choose(a.id)} openPerson={openPerson} />
              ))}
            </Box>
          </>
        )}
        {select.error && !availabilityConflict(select.error) ? <ErrorAlert error={select.error} /> : null}
        <ErrorAlert error={cancel.error} />
        {live && (
          <Stack direction="row" justifyContent="flex-end">
            <Button color="error" onClick={() => setCancelling(true)} disabled={cancel.isPending}>
              {t('Yayından kaldır')}
            </Button>
          </Stack>
        )}
      </CardContent>
      <AvailabilityConfirmDialog
        message={confirm?.message ?? null}
        busy={select.isPending}
        error={confirm && select.error && !availabilityConflict(select.error) ? select.error : undefined}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && select.mutate({ applicationId: confirm.applicationId, allowUnavailable: true }, { onSuccess: () => setConfirm(null) })}
      />
      <ConfirmDialog
        open={cancelling}
        title={t('Yayından kaldır')}
        text={waiting.length ? t('Bu açık vardiya kaldırılacak; başvuran {n} kişiye bildirim gider.', { n: waiting.length }) : t('Bu açık vardiya kaldırılacak.')}
        confirmLabel={t('Yayından kaldır')}
        danger
        busy={cancel.isPending}
        error={cancel.error}
        onClose={() => setCancelling(false)}
        onConfirm={() => cancel.mutate(undefined, { onSuccess: () => setCancelling(false) })}
      />
    </Card>
  );
}

/** Üstteki dört kart: açık, seçim bekleyen, doldurma oranı, doldurma süresi. */
function OpenShiftTiles({ stats }: { stats: ReturnType<typeof openShiftStats> }) {
  return (
    <Grid container spacing={1.5} sx={{ mb: 2 }}>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={t('Açık vardiya')}
          value={stats.open}
          trend={stats.emptySoon ? 'bad' : 'neutral'}
          note={stats.emptySoon ? t('{n} tanesi 48 saat içinde başlıyor, başvuran yok', { n: stats.emptySoon }) : stats.open ? t('yakında başlayan boş vardiya yok') : t('şu an yayında olan yok')}
        />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={t('Seçim bekleyen')} value={stats.awaitingChoice} note={t('başvurusu olan, henüz kimse seçilmemiş')} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={t('Doldurma oranı')}
          value={stats.fillPct === null ? '—' : fmtPct(stats.fillPct, 2)}
          trend={stats.unfilled ? 'bad' : 'neutral'}
          note={stats.filled + stats.unfilled ? t('son 30 günde {filled} verildi, {unfilled} boş kaldı', { filled: stats.filled, unfilled: stats.unfilled }) : t('son 30 günde sonuçlanan yok')}
        />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={t('Doldurma süresi')}
          value={stats.medianFillHours === null ? '—' : startsInText(stats.medianFillHours)}
          note={stats.avgApplicants === null ? t('yayından seçime, ortanca') : t('vardiya başına ortalama {n} başvuru', { n: fmtNumber(stats.avgApplicants, 3) })}
        />
      </Grid>
    </Grid>
  );
}

/** Açık vardiya yayınlama: şube, gün, saatler (bitiş önceyse ertesi gün), not. */
function PublishDialog({ branches, businesses, initialBranch, onClose }: { branches: Branch[]; businesses: Business[]; initialBranch: string; onClose(): void }) {
  const [branchId, setBranchId] = useState(() => initialRecordBranch(branches, initialBranch));
  const [day, setDay] = useState(() => dayKey(addDays(new Date(), 1)));
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const safe = useSafePost();
  const publish = useAccountMutation((api, body: Record<string, unknown>) => safe.post<OpenShift>(api, '/open-shifts', body), OPEN_SHIFT_INVALIDATE);

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!branchId || !day || !start || !end) return setFormError(t('Şube, gün ve saatleri girin.'));
    const { startsAt, endsAt } = shiftTimes(day, start, end);
    if (!safe.uncertain() && startsAt.getTime() <= Date.now()) return setFormError(t('Açık vardiya ileri bir saat için yayınlanabilir.'));
    publish.mutate(
      { branchId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), ...(note.trim() ? { note: note.trim() } : {}) },
      { onSuccess: onClose },
    );
  }

  const overnight = start && end && end <= start;
  return (
    <Dialog open onClose={publish.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t('Açık vardiya yayınla')}</DialogTitle>
        <DialogContent>
          {formError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {formError}
            </Alert>
          )}
          <ErrorAlert error={publish.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <BranchSelect branches={branches} businesses={businesses} value={branchId} onChange={setBranchId} required fullWidth />
            <TextField type="date" label={t('Gün')} value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label={t('Başlangıç')} value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                fullWidth
                type="time"
                label={t('Bitiş')}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                helperText={overnight ? t('Ertesi gün biter.') : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            <TextField label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Örn. akşam servisi, kasa')} slotProps={{ htmlInput: { maxLength: 200 } }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={publish.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={publish.isPending || !branchId}>
            {t('Yayınla')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/**
 * Yönetici (V2 panel): kimseye verilmemiş vardiyayı şubedeki personele
 * yayınlar; başvuranlardan birini seçince vardiya plana yazılır. Seçimde
 * vardiya planındaki çakışma kuralları ve müsaitlik uyarısı aynen geçerli.
 * `?id=` (bildirimden) o vardiyayı en üstte ve çerçeveli gösterir.
 */
export function OpenShiftsPanelPage() {
  const [search] = useSearchParams();
  const focusId = search.get('id') ?? undefined;
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [tab, setTab] = useState<TabKey>('OPEN');
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [publishing, setPublishing] = useState(false);
  const open = useOpenShifts('OPEN', true, branchId || undefined);
  const openList = open.data ?? [];
  const focusDone = !!focusId && open.isSuccess && !openList.some((o) => o.id === focusId);
  // Sonuçlananlar özet kartları için de gerekir (son 30 gün).
  const done = useOpenShifts('DONE', true, branchId || undefined);
  const doneList = done.data ?? [];
  const focusedDone = focusDone ? doneList.find((o) => o.id === focusId) : undefined;
  const sorted = arrangeOpen(openList, focusId);
  const current = tab === 'OPEN' ? open : done;
  const list = tab === 'OPEN' ? sorted : doneList;
  const withApplicants = openList.filter((o) => o.applicantCount > 0).length;
  const now = useMemo(() => new Date(), [open.dataUpdatedAt]);
  const stats = openShiftStats(openList, doneList, now);
  const people = takers(openList, doneList);
  const navigate = useNavigate();
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;

  return (
    <>
      <PageHeader
        title={t('Açık vardiyalar')}
        subtitle={t('Kimseye verilmemiş vardiyayı yayınlayın; şubedeki personel başvurur, siz birini seçersiniz. Seçilen kişinin vardiyası plana kendiliğinden yazılır.')}
        action={
          <Stack direction="row" spacing={1}>
            <Button component={RouterLink} to="/panel/vardiya">
              {t('Vardiya planı')}
            </Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setPublishing(true)} disabled={!branches.data?.length}>
              {t('Açık vardiya yayınla')}
            </Button>
          </Stack>
        }
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} aria-label={t('Açık vardiya durumu')}>
          <Tab value="OPEN" label={openList.length ? t('Açık ({n})', { n: openList.length }) : t('Açık')} />
          <Tab value="DONE" label={t('Sonuçlanan')} />
        </Tabs>
        <Box sx={{ flex: 1 }} />
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel={t('Tüm şubeler')} />
        )}
      </Stack>
      {open.isSuccess && <OpenShiftTiles stats={stats} />}
      {tab === 'OPEN' && withApplicants > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('{n} açık vardiyada seçim bekleyen başvuru var.', { n: withApplicants })}
        </Alert>
      )}
      {tab === 'OPEN' && focusedDone && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Bu açık vardiya artık açık değil: {durum}.', { durum: t(STATE[focusedDone.state].label).toLocaleLowerCase(currentLocale()) + (focusedDone.state === 'FILLED' && focusedDone.filledName ? ` (${focusedDone.filledName})` : '') })}
        </Alert>
      )}
      <ErrorAlert error={current.error} />
      {current.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        tab === 'OPEN' ? (
          <EmptyState title={t('Açık vardiya yok')} text={t('Bir vardiyaya kimseyi bulamadığınızda yayınlayın; şubedeki personele bildirim gider.')} />
        ) : (
          <EmptyState title={t('Henüz sonuçlanan yok')} text={t('Son 30 günde verilen, kaldırılan ya da süresi geçen açık vardiyalar burada görünür.')} />
        )
      ) : (
        <Stack spacing={1.5}>
          {list.map((o) => (
            <OpenShiftCard key={o.id} item={o} highlighted={o.id === focusId} openPerson={openPerson} />
          ))}
        </Stack>
      )}
      {people.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <SectionCard title={t('Kim açık vardiya alıyor')} subtitle={t('Açık vardiyalar ve son 30 günde sonuçlananlar')}>
            <SimpleTable head={[t('Kişi'), t('Başvuru'), t('Aldığı')]} label={t('Başvuranlar ve alanlar')}>
              {people.slice(0, 8).map((p) => (
                <Row
                  key={p.id}
                  cells={[
                    openPerson ? (
                      <Link component="button" type="button" onClick={() => openPerson(p.id)}>
                        {p.name}
                      </Link>
                    ) : (
                      p.name
                    ),
                    p.applied,
                    p.selected,
                  ]}
                />
              ))}
            </SimpleTable>
          </SectionCard>
        </Box>
      )}
      {publishing && branches.data && (
        <PublishDialog branches={branches.data} businesses={businesses.data ?? []} initialBranch={branchId} onClose={() => setPublishing(false)} />
      )}
    </>
  );
}
