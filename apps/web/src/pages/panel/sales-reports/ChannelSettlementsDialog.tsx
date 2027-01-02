/**
 * Paket platformu hakedişleri (s-rapor): platformun bir dönem için gerçekten
 * ödediği tutar elle girilir. Kanal payları raporu bunu tahmini komisyonla
 * karşılaştırır. Girmek ve silmek satış yönetimi izni ve şube kapsamı ister;
 * her kayıt işlem geçmişine yazılır.
 */
import { useSafePost } from '../../../lib/safePost';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { readKurus } from '../../../lib/numberInput';
import { useBranches } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { t as translate } from '../../../i18n';

export interface ChannelSettlement {
  id: string;
  branchId: string;
  branchName: string;
  platform: string;
  periodFrom: string;
  periodTo: string;
  grossAmount: number | null;
  commissionAmount: number | null;
  payoutAmount: number;
  note: string | null;
  createdByName: string;
  createdAt: string;
  canManage: boolean;
}

/** "1.234,50" → 123450 kuruş; boş → null; geçersiz → 'invalid'. */
export function parseKurus(text: string): number | null | 'invalid' {
  return text.trim() ? (readKurus(text) ?? 'invalid') : null;
}

export function ChannelSettlementsDialog({
  open,
  onClose,
  range,
  platforms,
  canManage,
}: {
  open: boolean;
  onClose(): void;
  range: { from: string; to: string };
  platforms: string[];
  canManage: boolean;
}) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const branches = useBranches();
  const list = useQuery({
    queryKey: ['channel-settlements', accountId, range.from, range.to],
    queryFn: () => api.get<ChannelSettlement[]>(`/sales-reports-network/channel-settlements?from=${range.from}&to=${range.to}`),
    enabled: open && !!accountId,
  });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['channel-settlements'] });
    void qc.invalidateQueries({ queryKey: ['sales-report'] });
  };
  const safe = useSafePost();
  const create = useMutation({ mutationFn: (body: Record<string, unknown>) => safe.post(api, '/sales-reports-network/channel-settlements', body), onSettled: done });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/sales-reports-network/channel-settlements/${id}`), onSettled: done });

  const firstBranch = branches.data?.[0]?.id ?? '';
  const [form, setForm] = useState({ branchId: '', platform: platforms[0] ?? '', periodFrom: range.from, periodTo: range.to, payout: '', commission: '', note: '' });
  const branchId = form.branchId || firstBranch;
  const payout = parseKurus(form.payout);
  const commission = parseKurus(form.commission);
  const invalid = payout === null || payout === 'invalid' || commission === 'invalid' || !form.platform.trim() || !branchId || !form.periodFrom || !form.periodTo || form.periodFrom > form.periodTo;

  const submit = () => {
    create.mutate(
      {
        branchId,
        platform: form.platform.trim(),
        periodFrom: form.periodFrom,
        periodTo: form.periodTo,
        payoutAmount: payout,
        ...(typeof commission === 'number' ? { commissionAmount: commission } : {}),
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
      },
      { onSuccess: () => setForm((f) => ({ ...f, payout: '', commission: '', note: '' })) },
    );
  };

  return (
    <Dialog open={open} onClose={create.isPending || remove.isPending ? undefined : onClose} fullWidth maxWidth="md" aria-labelledby="settlement-title">
      <DialogTitle id="settlement-title">{translate('Platform hakedişleri')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Platformun hesabınıza geçirdiği net tutarı (hakediş) ve isterseniz kestiği komisyonu girin. Rapor, dönemi rapor aralığının içinde kalan kayıtları tahmini komisyonla karşılaştırır.')}
        </Typography>
        {canManage && (
          <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }} component="form" aria-label={translate('Yeni hakediş')} onSubmit={(e) => { e.preventDefault(); if (!invalid) submit(); }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
              <TextField select size="small" label={translate('Şube')} value={branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} sx={{ minWidth: 180 }}>
                {(branches.data ?? []).map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                size="small"
                label={translate('Platform')}
                value={form.platform}
                onChange={(e) => setForm({ ...form, platform: e.target.value })}
                helperText={platforms.length ? translate('Rapordaki adlar: {join}', { join: platforms.join(', ') }) : translate('Rapordaki platform adıyla aynı yazın')}
                sx={{ minWidth: 180 }}
              />
              <TextField size="small" type="date" label={translate('Dönem başı')} value={form.periodFrom} onChange={(e) => setForm({ ...form, periodFrom: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField size="small" type="date" label={translate('Dönem sonu')} value={form.periodTo} onChange={(e) => setForm({ ...form, periodTo: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField size="small" label={translate('Hakediş (TL)')} value={form.payout} onChange={(e) => setForm({ ...form, payout: e.target.value })} error={payout === 'invalid'} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField size="small" label={translate('Kesinti (TL, isteğe bağlı)')} value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} error={commission === 'invalid'} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField size="small" label={translate('Not')} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} sx={{ flex: '1 1 200px' }} />
              <Button type="submit" variant="contained" disabled={invalid || create.isPending}>
                {translate('Ekle')}
              </Button>
            </Stack>
            <ErrorAlert error={create.error} />
          </Paper>
        )}
        {list.isLoading && <Loading rows={3} />}
        <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
        <ErrorAlert error={remove.error} />
        {list.data && list.data.length === 0 && <EmptyState title={translate('Hakediş girilmemiş')} text={translate('Bu dönemle kesişen hakediş kaydı yok.')} />}
        <Stack component="ul" spacing={0.75} sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('Hakediş kayıtları')}>
          {(list.data ?? []).map((s) => (
            <Paper key={s.id} component="li" variant="outlined" sx={{ p: 1, display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
              <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 120 }}>
                {s.platform}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 220px' }}>
                {s.branchName} · {fmtDate(s.periodFrom)} – {fmtDate(s.periodTo)}
                {s.note ? ` · ${s.note}` : ''}
              </Typography>
              <Typography variant="body2">{translate('Hakediş')}{' '}{fmtMoney(s.payoutAmount)}</Typography>
              {s.commissionAmount !== null && <Typography variant="body2" color="text.secondary">{translate('Kesinti')}{' '}{fmtMoney(s.commissionAmount)}</Typography>}
              {s.canManage && (
                <IconButton size="small" aria-label={translate('Hakedişi sil: {platform} {fmtDate}', { platform: s.platform, fmtDate: fmtDate(s.periodFrom) })} onClick={() => remove.mutate(s.id)} disabled={remove.isPending}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              )}
            </Paper>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending || remove.isPending}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
