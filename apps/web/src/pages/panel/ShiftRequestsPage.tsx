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
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { ShiftRequest } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime, SHIFT_REQUEST_STATUS, SHIFT_REQUEST_TYPE_LABEL } from '../../lib/format';
import { can } from '../../lib/permissions';
import { SHIFT_REQUEST_INVALIDATE, useAccountMutation, useBranches, useBusinesses, useShiftRequestsToDecide } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { crossBranchText, expiryText, requestSummary, waitingCount } from '../../lib/shiftRequests';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';

type TabKey = 'OPEN' | 'DONE';

/** Bir talep: bekliyorsa onayla / (notla) reddet; değilse durumu. */
function RequestCard({ request, highlighted, onReject }: { request: ShiftRequest; highlighted: boolean; onReject(r: ShiftRequest): void }) {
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

  return (
    <Card
      ref={ref}
      component="section"
      aria-label={`${request.requesterName} vardiya talebi`}
      sx={{ borderWidth: highlighted ? 2 : 1, borderStyle: 'solid', borderColor: highlighted ? 'primary.main' : 'divider' }}
    >
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography fontWeight={700} sx={{ flex: 1 }}>
            {SHIFT_REQUEST_TYPE_LABEL[request.type]} · {request.branchName}
            {request.crossBranch ? ` ↔ ${request.targetBranchName}` : ''}
          </Typography>
          <Chip size="small" color={s.color} label={s.label} />
        </Stack>
        <Typography sx={{ mt: 0.5 }}>{requestSummary(request, 'MANAGER')}</Typography>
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
            Karar notu: {request.decisionNote}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          Talep: {fmtDateTime(request.createdAt)}
          {request.decidedAt ? ` · ${request.status === 'EXPIRED' ? 'Kapandı' : 'Karar'}: ${fmtDateTime(request.decidedAt)}` : ''}
        </Typography>
        {expiry && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {expiry}
          </Typography>
        )}
        {request.status === 'PENDING_PEER' && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {request.targetName} henüz yanıt vermedi; kabul ederse onayınıza düşer.
          </Typography>
        )}
        {pending && request.problem && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            Şu an onaylanamaz: {request.problem}
          </Alert>
        )}
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={approve.error} />
        </Box>
        {pending &&
          (!request.canDecide ? (
            <Typography variant="body2" color="text.secondary">
              {request.crossBranch && request.awaitingBranches?.length === 1
                ? `Bir şube onayladı; ${request.awaitingBranches[0].name} şubesinin onayı bekleniyor.`
                : 'Bu talebe siz karar veremezsiniz; başka bir yönetici onaylamalı.'}
            </Typography>
          ) : (
            <Stack direction="row" spacing={1} justifyContent="flex-end">
              <Button color="error" onClick={() => onReject(request)} disabled={approve.isPending}>
                Reddet…
              </Button>
              <Button variant="contained" color="success" onClick={() => approve.mutate()} disabled={approve.isPending || !!request.problem}>
                Onayla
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
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Talebi reddet</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{requestSummary(request, 'MANAGER')}</DialogContentText>
        <ErrorAlert error={reject.error} />
        <TextField
          autoFocus
          fullWidth
          multiline
          minRows={2}
          label="Ret nedeni (isteğe bağlı, personel görür)"
          placeholder="Ör. O gün kadro yetersiz"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 500 } }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button color="error" variant="contained" disabled={reject.isPending} onClick={() => reject.mutate({ note: note.trim() || undefined }, { onSuccess: onClose })}>
          Reddet
        </Button>
      </DialogActions>
    </Dialog>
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
  const done = useShiftRequestsToDecide('DONE', tab === 'DONE' || focusDone, branchId || undefined);
  const focusedDone = focusDone ? (done.data ?? []).find((r) => r.id === focusId) : undefined;
  const rank = (r: ShiftRequest) => (r.id === focusId ? 0 : r.status === 'PENDING' && r.canDecide ? 1 : 2);
  const sorted = [...openList].sort((a, b) => rank(a) - rank(b));
  const waiting = waitingCount(openList);
  const current = tab === 'OPEN' ? open : done;
  const list = tab === 'OPEN' ? sorted : (done.data ?? []);

  return (
    <>
      <PageHeader
        title="Vardiya talepleri"
        subtitle="Personelin saat değişikliği, takas ve devir istekleri. Onaylanan talep vardiya planına kendiliğinden işlenir; şubeler arası talepte iki şube ayrı onaylar. Süresinde sonuçlanmayan talep kendiliğinden kapanır."
        action={
          <Button component={RouterLink} to="/panel/vardiya">
            Vardiya planı
          </Button>
        }
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} aria-label="Talep durumu">
          <Tab value="OPEN" label={waiting ? `Açık (${waiting})` : 'Açık'} />
          <Tab value="DONE" label="Sonuçlanan" />
        </Tabs>
        <Box sx={{ flex: 1 }} />
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Tüm şubeler" />
        )}
      </Stack>
      {tab === 'OPEN' && focusedDone && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {focusedDone.requesterName} adlı kişinin bu talebi artık açık değil: {SHIFT_REQUEST_STATUS[focusedDone.status].label.toLocaleLowerCase('tr')}
          {focusedDone.status === 'EXPIRED' && focusedDone.expiredReasonText ? ` (${focusedDone.expiredReasonText.toLocaleLowerCase('tr')})` : ''}.
        </Alert>
      )}
      <ErrorAlert error={current.error} />
      {current.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        tab === 'OPEN' ? (
          <EmptyState title="Açık talep yok" text="Personel vardiya değişikliği ya da takas istediğinde burada görünür ve size bildirim gelir." />
        ) : (
          <EmptyState title="Henüz sonuçlanan yok" text="Son 30 günde sonuçlanan talepler burada görünür." />
        )
      ) : (
        <Stack spacing={1.5}>
          {list.map((r) => (
            <RequestCard key={r.id} request={r} highlighted={r.id === focusId} onReject={setRejecting} />
          ))}
        </Stack>
      )}
      {rejecting && <RejectDialog request={rejecting} onClose={() => setRejecting(null)} />}
    </>
  );
}
