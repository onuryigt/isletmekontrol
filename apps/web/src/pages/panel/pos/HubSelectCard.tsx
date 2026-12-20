/**
 * Şube ayarı "Ana kasa" (yerel merkez, docs/pos-cevrimdisi.md §23): internet
 * kesildiğinde diğer cihazların işlemlerini toplayan kasa. Yalnız uygun
 * terminaller seçilebilir. Eski ana kasanın kuyruğunda gönderilmemiş işlem
 * varsa sunucu `409 POS_HUB_QUEUE_NOT_EMPTY` döner: açık uyarı ve bilinçli
 * onayla (`force`) değiştirilir.
 */
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDateTime } from '../../../lib/format';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';

export interface HubCandidate {
  id: string;
  name: string;
  eligible: boolean;
  reason?: string | null;
  lastSyncAt?: string | null;
  queuePending?: number | null;
  queueReportedAt?: string | null;
  bridgeSeenAt?: string | null;
}

export interface BranchHubView {
  hub: { terminalId: string; name: string | null; epoch: number; addresses?: unknown; port?: number; reportedAt?: string | null; rotatedAt?: string | null } | null;
  candidates: HubCandidate[];
}

const NONE = '';

export function HubSelectCard({ branchId, branchName }: { branchId: string; branchName: string }) {
  const path = `/pos/branches/${encodeURIComponent(branchId)}/hub`;
  const q = useAccountQuery<BranchHubView>('pos-branch-hub', path, true, [branchId]);
  const save = useAccountMutation((api, v: { terminalId: string | null; force?: boolean }) => api.put<BranchHubView>(path, v), ['pos-branch-hub', 'pos-terminals']);
  const current = q.data?.hub?.terminalId ?? NONE;
  const [pick, setPick] = useState(current);
  const [confirm, setConfirm] = useState<{ pending: number | null } | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setPick(current);
  }, [current, branchId]);

  if (q.isLoading) return <Loading />;
  // Eski sunucu (uç yok): ayar gösterilmez.
  if (q.error instanceof ApiError && q.error.status === 404) return null;
  const candidates = q.data?.candidates ?? [];
  const changed = pick !== current;

  const submit = (force = false) => {
    setDone(false);
    save.mutate(
      { terminalId: pick || null, ...(force ? { force: true } : {}) },
      {
        onSuccess: () => {
          setConfirm(null);
          setDone(true);
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 409 && err.code === 'POS_HUB_QUEUE_NOT_EMPTY') {
            const pending = (err.details as { pending?: unknown } | undefined)?.pending;
            setConfirm({ pending: typeof pending === 'number' ? pending : null });
          }
        },
      },
    );
  };

  const queueBlocked = save.error instanceof ApiError && save.error.code === 'POS_HUB_QUEUE_NOT_EMPTY';
  const hubName = q.data?.hub ? q.data.hub.name ?? candidates.find((c) => c.id === q.data?.hub?.terminalId)?.name ?? 'Adı yok' : null;

  return (
    <SectionCard
      title="Ana kasa"
      subtitle={`${branchName} şubesinde internet kesildiğinde diğer kasaların ve tabletlerin siparişlerini toplayan kasa. Ana kasa, kasa uygulamasıyla çalışan bir terminal olmalıdır.`}
    >
      <ErrorAlert error={q.error} />
      {!queueBlocked && <ErrorAlert error={save.error} />}
      {done && !changed && (
        <Alert severity="success" sx={{ mb: 2 }}>
          Ana kasa kaydedildi. Kasalar ayarı birkaç dakika içinde alır.
        </Alert>
      )}
      <Stack spacing={2}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="body2">Şu an:</Typography>
          {hubName ? <StatusBadge status="ahead" label={hubName} /> : <StatusBadge status="ontrack" label="Seçilmedi" />}
          {q.data?.hub?.reportedAt && (
            <Typography variant="body2" color="text.secondary">
              Son bildirim {fmtDateTime(q.data.hub.reportedAt)}
            </Typography>
          )}
        </Box>
        <TextField
          select
          label="Ana kasa olacak terminal"
          value={pick}
          onChange={(e) => {
            setPick(e.target.value);
            setDone(false);
            save.reset();
          }}
          sx={{ maxWidth: 420 }}
          helperText={candidates.length ? 'Yalnız uygun terminaller seçilebilir.' : 'Bu şubede terminal yok.'}
        >
          <MenuItem value={NONE}>Ana kasa yok</MenuItem>
          {candidates.map((c) => (
            <MenuItem key={c.id} value={c.id} disabled={!c.eligible}>
              <Box>
                <Typography variant="body2">{c.name}</Typography>
                {!c.eligible && c.reason && (
                  <Typography variant="caption" color="text.secondary">
                    {c.reason}
                  </Typography>
                )}
              </Box>
            </MenuItem>
          ))}
        </TextField>
        <Box>
          <Button variant="contained" disabled={!changed || save.isPending} onClick={() => submit(false)}>
            Kaydet
          </Button>
        </Box>
      </Stack>
      <ConfirmDialog
        open={!!confirm}
        title="Eski ana kasada gönderilmemiş işlem var"
        text={`Şu anki ana kasanın kuyruğunda ${confirm?.pending != null ? `${confirm.pending} ` : ''}işlem henüz buluta ulaşmadı. Şimdi değiştirirseniz bu işlemleri başka kasalardan gelen siparişler olarak eski ana kasa artık gönderemeyebilir. Önce o kasanın internete bağlanıp kuyruğu boşaltması önerilir. Yine de değiştirmek istiyor musunuz?`}
        confirmLabel="Bilerek değiştir"
        danger
        busy={save.isPending}
        error={save.error && !queueBlocked ? save.error : undefined}
        onClose={() => {
          setConfirm(null);
          save.reset();
        }}
        onConfirm={() => submit(true)}
      />
    </SectionCard>
  );
}
