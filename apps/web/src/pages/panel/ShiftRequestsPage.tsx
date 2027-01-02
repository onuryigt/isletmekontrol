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
  DialogContentText,
  DialogTitle,
  Grid,
  Link,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import type { ShiftRequest } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { fmtDateTime, SHIFT_REQUEST_STATUS, SHIFT_REQUEST_TYPE_LABEL, fmtPct } from '../../lib/format';
import { can } from '../../lib/permissions';
import { SHIFT_REQUEST_INVALIDATE, useAccountMutation, useBranches, useBusinesses, useShiftRequestsToDecide } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { crossBranchText, expiryText, requestSummary, waitingCount } from '../../lib/shiftRequests';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { Row, SimpleTable } from './SalesInsights';
import {
  byRequester,
  durationText,
  filterRequests,
  hoursLeft,
  isUrgent,
  REQUEST_TYPES,
  requestStats,
  typeCounts,
  type TypeFilter,
} from './shiftRequestInsights';
import { t as translate, currentLocale } from '../../i18n';

type TabKey = 'OPEN' | 'DONE';

/** Bir talep: bekliyorsa onayla / (notla) reddet; değilse durumu. */
function RequestCard({
  request,
  highlighted,
  onReject,
  openPerson,
}: {
  request: ShiftRequest;
  highlighted: boolean;
  onReject(r: ShiftRequest): void;
  openPerson?: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView?.({ block: 'center' });
  }, [highlighted]);
  const approve = useAccountMutation(
    (api, _v: void) => api.post(`/shift-requests/${request.id}/decide`, { decision: 'APPROVED' }),
    SHIFT_REQUEST_INVALIDATE,
  );
  const s = SHIFT_REQUEST_STATUS[request.status];
  const pending = request.status === 'PENDING';
  const cross = crossBranchText(request);
  const expiry = expiryText(request);
  const now = new Date();
  const left = isUrgent(request, now) ? hoursLeft(request, now) : null;

  return (
    <Card
      ref={ref}
      component="section"
      aria-label={translate('{requesterName} vardiya talebi', { requesterName: request.requesterName })}
      sx={{ borderWidth: highlighted ? 2 : 1, borderStyle: 'solid', borderColor: highlighted ? 'primary.main' : 'divider' }}
    >
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography fontWeight={700} sx={{ flex: 1 }}>
            {translate(SHIFT_REQUEST_TYPE_LABEL[request.type])} · {request.branchName}
            {request.crossBranch ? ` ↔ ${request.targetBranchName}` : ''}
          </Typography>
          {left !== null && <StatusBadge status="critical" label={translate('{durationText} içinde kapanır', { durationText: durationText(left) })} />}
          <Chip size="small" color={s.color} label={translate(s.label)} />
        </Stack>
        <Typography sx={{ mt: 0.5 }}>{requestSummary(request, 'MANAGER')}</Typography>
        {openPerson && (
          <Link component="button" type="button" variant="body2" onClick={() => openPerson(request.requesterId)} sx={{ mt: 0.5 }}>
            {translate('{kisi} kişi kartı', { kisi: request.requesterName })}
          </Link>
        )}
        {cross && (
          <Typography variant="body2" color="info.main" sx={{ mt: 0.5 }}>
            {cross}
          </Typography>
        )}
        {request.note && (
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            “{request.note}”
          </Typography>
        )}
        {request.decisionNote && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {translate('Karar notu:')} {request.decisionNote}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {translate('Talep:')} {fmtDateTime(request.createdAt)}
          {request.decidedAt ? ` · ${request.status === 'EXPIRED' ? translate('Kapandı') : translate('Karar')}: ${fmtDateTime(request.decidedAt)}` : ''}
        </Typography>
        {expiry && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {expiry}
          </Typography>
        )}
        {request.status === 'PENDING_PEER' && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {translate('{kisi} henüz yanıt vermedi; kabul ederse onayınıza düşer.', { kisi: request.targetName ?? '' })}
          </Typography>
        )}
        {pending && request.problem && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {translate('Şu an onaylanamaz:')} {request.problem}
          </Alert>
        )}
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={approve.error} />
        </Box>
        {pending &&
          (!request.canDecide ? (
            <Typography variant="body2" color="text.secondary">
              {request.crossBranch && request.awaitingBranches?.length === 1
                ? translate('Bir şube onayladı; {name} şubesinin onayı bekleniyor.', { name: request.awaitingBranches[0].name })
                : translate('Bu talebe siz karar veremezsiniz; başka bir yönetici onaylamalı.')}
            </Typography>
          ) : (
            <Stack direction="row" spacing={1} justifyContent="flex-end">
              <Button color="error" onClick={() => onReject(request)} disabled={approve.isPending}>
                {translate('Reddet…')}
              </Button>
              <Button variant="contained" color="success" onClick={() => approve.mutate()} disabled={approve.isPending || !!request.problem}>
                {translate('Onayla')}
              </Button>
            </Stack>
          ))}
      </CardContent>
    </Card>
  );
}

function RejectDialog({ request, onClose }: { request: ShiftRequest; onClose(): void }) {
  const [note, setNote] = useState('');
  const reject = useAccountMutation(
    (api, v: { note?: string }) => api.post(`/shift-requests/${request.id}/decide`, { decision: 'REJECTED', ...v }),
    SHIFT_REQUEST_INVALIDATE,
  );
  return (
    <Dialog open onClose={reject.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Talebi reddet')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{requestSummary(request, 'MANAGER')}</DialogContentText>
        <ErrorAlert error={reject.error} />
        <TextField
          autoFocus
          fullWidth
          multiline
          minRows={2}
          label={translate('Ret nedeni (isteğe bağlı, personel görür)')}
          placeholder={translate('Ör. O gün kadro yetersiz')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 500 } }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={reject.isPending}>{translate('Vazgeç')}</Button>
        <Button color="error" variant="contained" disabled={reject.isPending} onClick={() => reject.mutate({ note: note.trim() || undefined }, { onSuccess: onClose })}>
          {translate('Reddet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Üstteki dört kart: bekleyen, başka onayda, onay oranı, karar süresi. */
function RequestTiles({ stats }: { stats: ReturnType<typeof requestStats> }) {
  return (
    <Grid container spacing={1.5} sx={{ mb: 2 }}>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={translate('Onayınızı bekleyen')}
          value={stats.toDecide}
          trend={stats.urgentToDecide ? 'bad' : 'neutral'}
          note={stats.urgentToDecide ? translate('{n} tanesi 24 saat içinde kendiliğinden kapanır', { n: stats.urgentToDecide }) : stats.toDecide ? translate('acil olan yok') : translate('şu an karar bekleyen yok')}
        />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Başka onayda')} value={stats.elsewhere} note={translate('iş arkadaşının yanıtı ya da diğer şubenin onayı')} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={translate('Onay oranı')}
          value={stats.approvalPct === null ? '—' : fmtPct(stats.approvalPct, 2)}
          note={stats.decided ? translate('son 30 günde {approved} onay, {rejected} ret', { approved: stats.approved, rejected: stats.rejected }) : translate('son 30 günde karar yok')}
        />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={translate('Karar süresi')}
          value={stats.medianDecisionHours === null ? '—' : durationText(stats.medianDecisionHours)}
          trend={stats.expired ? 'bad' : 'neutral'}
          note={stats.expired ? translate('{expired} talep karar verilmeden kapandı', { expired: stats.expired }) : translate('talepten karara, ortanca')}
        />
      </Grid>
    </Grid>
  );
}

/**
 * Yönetici (V2 panel): kapsadığı şubelerin vardiya değişikliği, takas ve devir
 * talepleri. Onay bekleyenler önce; `?id=` (bildirimden) en üstte ve çerçeveli.
 * Çakışma uyarısı sunucunun telefondakiyle aynı denetiminden gelir (`problem`).
 */
export function ShiftRequestsPage() {
  const [search] = useSearchParams();
  const focusId = search.get('id') ?? undefined;
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [tab, setTab] = useState<TabKey>('OPEN');
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [rejecting, setRejecting] = useState<ShiftRequest | null>(null);
  const open = useShiftRequestsToDecide('OPEN', true, branchId || undefined);
  const openList = open.data ?? [];
  const focusDone = !!focusId && open.isSuccess && !openList.some((r) => r.id === focusId);
  // Sonuçlananlar özet kartları için de gerekir (son 30 gün).
  const done = useShiftRequestsToDecide('DONE', true, branchId || undefined);
  const doneList = done.data ?? [];
  const focusedDone = focusDone ? doneList.find((r) => r.id === focusId) : undefined;
  const navigate = useNavigate();
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;
  const [q, setQ] = useState('');
  const [type, setType] = useState<TypeFilter>('ALL');
  const now = useMemo(() => new Date(), [open.dataUpdatedAt]);
  const rank = (r: ShiftRequest) => (r.id === focusId ? 0 : r.status === 'PENDING' && r.canDecide ? (isUrgent(r, now) ? 1 : 2) : 3);
  const sorted = [...openList].sort((a, b) => rank(a) - rank(b));
  const waiting = waitingCount(openList);
  const current = tab === 'OPEN' ? open : done;
  const all = tab === 'OPEN' ? sorted : doneList;
  const list = filterRequests(all, q, type);
  const counts = typeCounts(all);
  const stats = requestStats(openList, doneList, now);
  const people = byRequester(openList, doneList);

  return (
    <>
      <PageHeader
        title={translate('Vardiya talepleri')}
        subtitle={translate('Personelin saat değişikliği, takas ve devir istekleri. Onaylanan talep vardiya planına kendiliğinden işlenir; şubeler arası talepte iki şube ayrı onaylar. Süresinde sonuçlanmayan talep kendiliğinden kapanır.')}
        action={
          <Button component={RouterLink} to="/panel/vardiya">
            {translate('Vardiya planı')}
          </Button>
        }
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} aria-label={translate('Talep durumu')}>
          <Tab value="OPEN" label={waiting ? translate('Açık ({waiting})', { waiting }) : translate('Açık')} />
          <Tab value="DONE" label={translate('Sonuçlanan')} />
        </Tabs>
        <Box sx={{ flex: 1 }} />
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel={translate('Tüm şubeler')} />
        )}
      </Stack>
      {tab === 'OPEN' && focusedDone && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('{kisi} adlı kişinin bu talebi artık açık değil: {durum}', { kisi: focusedDone.requesterName, durum: translate(SHIFT_REQUEST_STATUS[focusedDone.status].label).toLocaleLowerCase(currentLocale()) })}
          {focusedDone.status === 'EXPIRED' && focusedDone.expiredReasonText ? ` (${focusedDone.expiredReasonText.toLocaleLowerCase('tr')})` : ''}.
        </Alert>
      )}
      {open.isSuccess && <RequestTiles stats={stats} />}
      {all.length > 0 && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
          <Stack direction="row" spacing={1} role="group" aria-label={translate('Talep türü')} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            <Chip label={translate('Tümü ({n})', { n: all.length })} color={type === 'ALL' ? 'primary' : 'default'} variant={type === 'ALL' ? 'filled' : 'outlined'} onClick={() => setType('ALL')} />
            {REQUEST_TYPES.filter((t) => counts[t] > 0).map((t) => (
              <Chip
                key={t}
                label={`${translate(SHIFT_REQUEST_TYPE_LABEL[t])} (${counts[t]})`}
                color={type === t ? 'primary' : 'default'}
                variant={type === t ? 'filled' : 'outlined'}
                onClick={() => setType(t)}
              />
            ))}
          </Stack>
          <Box sx={{ flex: 1 }} />
          <TextField size="small" label={translate('Kişi ya da şube ara')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
        </Stack>
      )}
      <ErrorAlert error={current.error} />
      {current.isPending ? (
        <Loading />
      ) : list.length === 0 && all.length > 0 ? (
        <EmptyState title={translate('Eşleşen talep yok')} text={translate('Aramayı ya da tür seçimini değiştirin.')} />
      ) : list.length === 0 ? (
        tab === 'OPEN' ? (
          <EmptyState title={translate('Açık talep yok')} text={translate('Personel vardiya değişikliği ya da takas istediğinde burada görünür ve size bildirim gelir.')} />
        ) : (
          <EmptyState title={translate('Henüz sonuçlanan yok')} text={translate('Son 30 günde sonuçlanan talepler burada görünür.')} />
        )
      ) : (
        <Stack spacing={1.5}>
          {list.map((r) => (
            <RequestCard key={r.id} request={r} highlighted={r.id === focusId} onReject={setRejecting} openPerson={openPerson} />
          ))}
        </Stack>
      )}
      {people.length > 1 && (
        <Box sx={{ mt: 3 }}>
          <SectionCard title={translate('Kim ne sıklıkla talep ediyor')} subtitle={translate('Açık talepler ve son 30 günde sonuçlananlar')}>
            <SimpleTable head={[translate('Kişi'), translate('Talep'), translate('Açık'), translate('Onaylanan'), translate('Reddedilen'), translate('Süresi dolan|durum')]} label={translate('Talep edenler')}>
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
                    p.total,
                    p.open,
                    p.approved,
                    p.rejected,
                    p.expired,
                  ]}
                />
              ))}
            </SimpleTable>
          </SectionCard>
        </Box>
      )}
      {rejecting && <RejectDialog request={rejecting} onClose={() => setRejecting(null)} />}
    </>
  );
}
