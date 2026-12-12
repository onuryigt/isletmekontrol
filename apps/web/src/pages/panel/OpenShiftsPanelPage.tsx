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
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { Branch, Business, OpenShift, OpenShiftApplication, OpenShiftState } from '../../api/types';
import { AvailabilityConfirmDialog } from '../../components/AvailabilityConfirm';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { APPLICATION_STATUS, availabilityConflict, availabilityWarning } from '../../lib/availability';
import { addDays, dayKey, fmtDateTime, fmtLongDay, fmtShiftRange, shiftTimes, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { OPEN_SHIFT_INVALIDATE, useAccountMutation, useBranches, useBusinesses, useOpenShifts } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';

type TabKey = 'OPEN' | 'DONE';

const STATE: Record<OpenShiftState, { label: string; color: 'info' | 'success' | 'default' | 'warning' }> = {
  OPEN: { label: 'Başvuruya açık', color: 'info' },
  FILLED: { label: 'Verildi', color: 'success' },
  CANCELLED: { label: 'Kaldırıldı', color: 'default' },
  PAST: { label: 'Süresi geçti', color: 'default' },
};

const cardName = (o: { startsAt: string; endsAt: string }) => `${fmtLongDay(o.startsAt)} ${timeOf(o.startsAt)}–${timeOf(o.endsAt)} açık vardiya`;

/** Bir başvuru: not, çakışma, müsaitlik uyarısı ve Seç. */
function ApplicantRow({ app, live, busy, onSelect }: { app: OpenShiftApplication; live: boolean; busy: boolean; onSelect(): void }) {
  const waiting = live && app.status === 'APPLIED';
  const warning = waiting ? availabilityWarning(app.availability) : null;
  const s = APPLICATION_STATUS[app.status];
  return (
    <Box component="li" aria-label={`${app.fullName} başvurusu`} sx={{ listStyle: 'none', py: 1 }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography fontWeight={600} sx={{ flex: 1 }}>
          {app.fullName}
        </Typography>
        {!waiting && <Chip size="small" color={s.color} variant="outlined" label={s.label} />}
        {waiting && (
          <Button size="small" variant="contained" onClick={onSelect} disabled={busy || !!app.conflict}>
            Seç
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
          Seçilemez: {app.conflict}
        </Alert>
      )}
      {warning && (
        <Typography variant="body2" color="warning.main" sx={{ mt: 0.5 }}>
          {warning}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary">
        Başvuru: {fmtDateTime(app.createdAt)}
      </Typography>
    </Box>
  );
}

function OpenShiftCard({ item, highlighted }: { item: OpenShift; highlighted: boolean }) {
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
          <Chip size="small" color={state.color} label={item.state === 'FILLED' && item.filledName ? `Verildi: ${item.filledName}` : state.label} />
        </Stack>
        {item.note && (
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            {item.note}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          Yayın: {fmtDateTime(item.createdAt)}
          {item.filledAt ? ` · Seçim: ${fmtDateTime(item.filledAt)}` : ''}
          {item.cancelledAt ? ` · Kaldırıldı: ${fmtDateTime(item.cancelledAt)}` : ''}
        </Typography>
        <Divider sx={{ my: 1 }} />
        {item.applications.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {live ? 'Henüz başvuran yok. Şubedeki personele bildirim gitti.' : 'Başvuran olmadı.'}
          </Typography>
        ) : (
          <>
            <Typography variant="body2" fontWeight={600}>
              {live ? `Başvuranlar (${waiting.length})` : 'Başvuranlar'}
            </Typography>
            <Box component="ul" aria-label="Başvuranlar" sx={{ m: 0, p: 0 }}>
              {item.applications.map((a) => (
                <ApplicantRow key={a.id} app={a} live={live} busy={select.isPending} onSelect={() => choose(a.id)} />
              ))}
            </Box>
          </>
        )}
        {select.error && !availabilityConflict(select.error) ? <ErrorAlert error={select.error} /> : null}
        <ErrorAlert error={cancel.error} />
        {live && (
          <Stack direction="row" justifyContent="flex-end">
            <Button color="error" onClick={() => setCancelling(true)} disabled={cancel.isPending}>
              Yayından kaldır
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
        title="Yayından kaldır"
        text={waiting.length ? `Bu açık vardiya kaldırılacak; başvuran ${waiting.length} kişiye bildirim gider.` : 'Bu açık vardiya kaldırılacak.'}
        confirmLabel="Yayından kaldır"
        danger
        busy={cancel.isPending}
        error={cancel.error}
        onClose={() => setCancelling(false)}
        onConfirm={() => cancel.mutate(undefined, { onSuccess: () => setCancelling(false) })}
      />
    </Card>
  );
}

/** Açık vardiya yayınlama: şube, gün, saatler (bitiş önceyse ertesi gün), not. */
function PublishDialog({ branches, businesses, initialBranch, onClose }: { branches: Branch[]; businesses: Business[]; initialBranch: string; onClose(): void }) {
  const [branchId, setBranchId] = useState(initialBranch || branches[0]?.id || '');
  const [day, setDay] = useState(() => dayKey(addDays(new Date(), 1)));
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const publish = useAccountMutation((api, body: Record<string, unknown>) => api.post<OpenShift>('/open-shifts', body), OPEN_SHIFT_INVALIDATE);

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!branchId || !day || !start || !end) return setFormError('Şube, gün ve saatleri girin.');
    const { startsAt, endsAt } = shiftTimes(day, start, end);
    if (startsAt.getTime() <= Date.now()) return setFormError('Açık vardiya ileri bir saat için yayınlanabilir.');
    publish.mutate(
      { branchId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), ...(note.trim() ? { note: note.trim() } : {}) },
      { onSuccess: onClose },
    );
  }

  const overnight = start && end && end <= start;
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>Açık vardiya yayınla</DialogTitle>
        <DialogContent>
          {formError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {formError}
            </Alert>
          )}
          <ErrorAlert error={publish.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <BranchSelect branches={branches} businesses={businesses} value={branchId} onChange={setBranchId} required fullWidth />
            <TextField type="date" label="Gün" value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label="Başlangıç" value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                fullWidth
                type="time"
                label="Bitiş"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                helperText={overnight ? 'Ertesi gün biter.' : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            <TextField label="Not" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Örn. akşam servisi, kasa" slotProps={{ htmlInput: { maxLength: 200 } }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={publish.isPending}>
            Yayınla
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
  const [branchId, setBranchId] = useState('');
  const [publishing, setPublishing] = useState(false);
  const open = useOpenShifts('OPEN', true, branchId || undefined);
  const openList = open.data ?? [];
  const focusDone = !!focusId && open.isSuccess && !openList.some((o) => o.id === focusId);
  const done = useOpenShifts('DONE', tab === 'DONE' || focusDone, branchId || undefined);
  const focusedDone = focusDone ? (done.data ?? []).find((o) => o.id === focusId) : undefined;
  const sorted = focusId ? [...openList.filter((o) => o.id === focusId), ...openList.filter((o) => o.id !== focusId)] : openList;
  const current = tab === 'OPEN' ? open : done;
  const list = tab === 'OPEN' ? sorted : (done.data ?? []);
  const withApplicants = openList.filter((o) => o.applicantCount > 0).length;

  return (
    <>
      <PageHeader
        title="Açık vardiyalar"
        subtitle="Kimseye verilmemiş vardiyayı yayınlayın; şubedeki personel başvurur, siz birini seçersiniz. Seçilen kişinin vardiyası plana kendiliğinden yazılır."
        action={
          <Stack direction="row" spacing={1}>
            <Button component={RouterLink} to="/panel/vardiya">
              Vardiya planı
            </Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setPublishing(true)} disabled={!branches.data?.length}>
              Açık vardiya yayınla
            </Button>
          </Stack>
        }
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} aria-label="Açık vardiya durumu">
          <Tab value="OPEN" label={openList.length ? `Açık (${openList.length})` : 'Açık'} />
          <Tab value="DONE" label="Sonuçlanan" />
        </Tabs>
        <Box sx={{ flex: 1 }} />
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Tüm şubeler" />
        )}
      </Stack>
      {tab === 'OPEN' && withApplicants > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {withApplicants} açık vardiyada seçim bekleyen başvuru var.
        </Alert>
      )}
      {tab === 'OPEN' && focusedDone && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Bu açık vardiya artık açık değil: {STATE[focusedDone.state].label.toLocaleLowerCase('tr')}
          {focusedDone.state === 'FILLED' && focusedDone.filledName ? ` (${focusedDone.filledName})` : ''}.
        </Alert>
      )}
      <ErrorAlert error={current.error} />
      {current.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        tab === 'OPEN' ? (
          <EmptyState title="Açık vardiya yok" text="Bir vardiyaya kimseyi bulamadığınızda yayınlayın; şubedeki personele bildirim gider." />
        ) : (
          <EmptyState title="Henüz sonuçlanan yok" text="Son 30 günde verilen, kaldırılan ya da süresi geçen açık vardiyalar burada görünür." />
        )
      ) : (
        <Stack spacing={1.5}>
          {list.map((o) => (
            <OpenShiftCard key={o.id} item={o} highlighted={o.id === focusId} />
          ))}
        </Stack>
      )}
      {publishing && branches.data && (
        <PublishDialog branches={branches.data} businesses={businesses.data ?? []} initialBranch={branchId} onClose={() => setPublishing(false)} />
      )}
    </>
  );
}
