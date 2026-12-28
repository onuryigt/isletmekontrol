/** Yazışmanın takibi: kendi yanının sorumlusu, çözüm hedefi ve ilk yanıt süresi. Yalnız okuyan kişi değiştiremez. */
import { Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtDateTime } from '../../../lib/format';
import { firstReplyText, HQ_KEYS, type HqConversationDetail, localInput, sideName, useHqAssignees } from '../../../lib/iletisim';
import { useSession } from '../../../lib/session';

export function HqTracking({ c }: { c: HqConversationDetail }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const writes = !c.readOnly;
  const people = useHqAssignees(c.id, writes);
  const refresh = () => Promise.all(HQ_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const assign = useMutation({ mutationFn: (membershipId: string | null) => api.post(`/hq-messages/${c.id}/assignee`, { membershipId }), onSuccess: refresh });
  const target = useMutation({
    mutationFn: (resolveDueAt: string | null) => api.post(`/hq-messages/${c.id}/target`, { resolveDueAt }),
    onSuccess: async () => {
      await refresh();
      setEditing(false);
    },
  });
  const [editing, setEditing] = useState(false);
  const [due, setDue] = useState('');
  const canTarget = writes && (c.startedBy === c.mySide || (!c.peerBranchId && c.mySide === 'HQ'));
  const reply = firstReplyText(c.firstReply);
  // Sorumlu listede yoksa (yetkisi kalktıysa) seçimde adıyla kalır.
  const items = people.data?.items ?? [];
  const missing = c.assignee && !items.some((p) => p.membershipId === c.assignee!.membershipId) ? c.assignee : null;

  return (
    <Stack spacing={1.5} sx={{ mb: 1.5 }} data-tour="k-hq-takip">
      {reply && (
        <Typography variant="body2" color={c.firstReply?.late ? 'error' : 'text.secondary'}>
          {reply}
        </Typography>
      )}
      {writes ? (
        <TextField
          select
          size="small"
          label={t('Sorumlu')}
          value={c.assignee?.membershipId ?? ''}
          disabled={assign.isPending}
          onChange={(e) => assign.mutate(e.target.value || null)}
          helperText={t('Yeni mesajlar yalnız sorumluya bildirilir; acil konular herkese gider.')}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
        >
          <MenuItem value="">{t('Sorumlu yok')}</MenuItem>
          {missing && <MenuItem value={missing.membershipId}>{missing.name}</MenuItem>}
          {items.map((p) => (
            <MenuItem key={p.membershipId} value={p.membershipId}>
              {p.me ? t('{ad} (siz)', { ad: p.name }) : `${p.name} · ${p.role}`}
            </MenuItem>
          ))}
        </TextField>
      ) : (
        (['BRANCH', 'HQ'] as const).map((s) => (
          <Typography key={s} variant="body2">
            {t('{taraf} sorumlusu: {ad}', { taraf: sideName(c, s), ad: c.assignees?.[s]?.name ?? t('Sorumlu yok') })}
          </Typography>
        ))
      )}
      {writes && c.otherAssignee && <Typography variant="body2">{t('Karşı yanın sorumlusu: {ad}', { ad: c.otherAssignee.name })}</Typography>}
      {editing ? (
        <Stack spacing={1} component="form" inert={target.isPending} onSubmit={(e) => { e.preventDefault(); if (due) target.mutate(new Date(due).toISOString()); }}>
          <TextField size="small" type="datetime-local" label={t('Çözüm hedefi')} value={due} onChange={(e) => setDue(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            <Button type="submit" size="small" variant="contained" disabled={!due || target.isPending}>{t('Kaydet')}</Button>
            {c.resolveDueAt && <Button size="small" color="error" disabled={target.isPending} onClick={() => target.mutate(null)}>{t('Hedefi kaldır')}</Button>}
            <Button size="small" onClick={() => setEditing(false)}>{t('Vazgeç')}</Button>
          </Stack>
        </Stack>
      ) : (
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap">
          <Typography variant="body2" color={c.resolveOverdue ? 'error' : undefined}>
            {c.resolveDueAt ? t('Çözüm hedefi: {zaman}', { zaman: fmtDateTime(c.resolveDueAt) }) : t('Çözüm hedefi yok')}
          </Typography>
          {canTarget && (
            <Button size="small" onClick={() => { target.reset(); setDue(localInput(c.resolveDueAt)); setEditing(true); }}>
              {c.resolveDueAt ? t('Hedefi değiştir') : t('Hedef koy')}
            </Button>
          )}
        </Stack>
      )}
      <ErrorAlert error={people.error ?? assign.error ?? target.error} />
    </Stack>
  );
}
