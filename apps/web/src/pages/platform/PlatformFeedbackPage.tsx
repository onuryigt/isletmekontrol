/**
 * Platform panelindeki öneri kutusu: bütün hesaplardan gelen öneri ve geri
 * bildirimler; durum (Yeni, İnceleniyor, Planlandı, Yayında, Şimdilik yok)
 * ve ekibin notu. Durum ya da not değişince gönderen kişiye bildirim gider.
 */
import { Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Rating, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert, PageHeader } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { fmtDateTime } from '../../lib/format';
import { FEEDBACK_KINDS, FEEDBACK_STATUS_COLOR, FEEDBACK_STATUS_OPTIONS, PlatformFeedbackRow, qs } from '../../lib/iletisim';
import { usePlatform, usePlatformQuery } from './platformApi';

const STATUS_TABS = [
  { key: 'active', label: 'Süren' },
  { key: 'new', label: 'Yeni' },
  { key: 'planned', label: 'Planlanan' },
  { key: 'done', label: 'Yayında' },
  { key: 'all', label: 'Hepsi' },
];

export function PlatformFeedbackPage() {
  const [status, setStatus] = useState('active');
  const [kind, setKind] = useState('all');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<PlatformFeedbackRow | null>(null);
  const list = usePlatformQuery<{ items: PlatformFeedbackRow[]; total: number; newCount: number }>(
    ['feedback', status, kind, q],
    `/platform/feedback${qs({ status, kind, q: q.trim() || undefined })}`,
  );
  const rows = list.data?.items ?? [];
  return (
    <>
      <PageHeader title="Öneriler" subtitle="Hesapların panelden gönderdiği öneri, hata bildirimi ve beğeniler. Verdiğiniz durum ve not gönderene panelde görünür." />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 1 }} alignItems={{ sm: 'center' }}>
        <TextField size="small" label="Ara" value={q} onChange={(e) => setQ(e.target.value)} />
        <TextField select size="small" label="Tür" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="all">Bütün türler</MenuItem>
          {FEEDBACK_KINDS.map((k) => (
            <MenuItem key={k.value} value={k.value.toLowerCase()}>
              {k.label}
            </MenuItem>
          ))}
        </TextField>
        {list.data && <Chip color={list.data.newCount ? 'warning' : 'default'} label={`${list.data.newCount} yeni`} />}
      </Stack>
      <Tabs value={status} onChange={(_, v: string) => setStatus(v)} variant="scrollable" sx={{ mb: 2 }}>
        {STATUS_TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} />
        ))}
      </Tabs>
      <ResponsiveTable
        label="Öneriler"
        rows={rows}
        rowKey={(r) => r.id}
        loading={list.isPending}
        error={list.error}
        empty="Bu süzgece uyan öneri yok."
        card={(r) => ({
          title: r.title,
          subtitle: `${r.account_name} · ${r.kindLabel} · ${fmtDateTime(r.created_at)}`,
          badge: <Chip size="small" color={FEEDBACK_STATUS_COLOR[r.status]} label={r.statusLabel} />,
          fields: [{ label: 'Açıklama', value: r.body }, r.team_note ? { label: 'Not', value: r.team_note } : null],
          actions: (
            <Button size="small" onClick={() => setEditing(r)} aria-label={`${r.title} durumunu değiştir`}>
              Durum
            </Button>
          ),
        })}
      >
        <Card>
          <Table size="small" aria-label="Öneriler">
            <TableHead>
              <TableRow>
                <TableCell>Öneri</TableCell>
                <TableCell>Hesap</TableCell>
                <TableCell>Tür</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell>Tarih</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell sx={{ maxWidth: 420 }}>
                    <Typography variant="body2" fontWeight={600}>
                      {r.title}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" component="div" sx={{ whiteSpace: 'pre-wrap' }}>
                      {r.body}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {r.created_by_name}
                      {r.page ? ` · ${r.page}` : ''}
                    </Typography>
                    {r.rating ? <Rating size="small" value={r.rating} readOnly sx={{ display: 'flex' }} /> : null}
                  </TableCell>
                  <TableCell>{r.account_name}</TableCell>
                  <TableCell>{r.kindLabel}</TableCell>
                  <TableCell>
                    <Chip size="small" color={FEEDBACK_STATUS_COLOR[r.status]} label={r.statusLabel} />
                    {r.team_note && (
                      <Typography variant="caption" color="text.secondary" component="div">
                        {r.team_note}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{fmtDateTime(r.created_at)}</TableCell>
                  <TableCell>
                    <Button size="small" onClick={() => setEditing(r)}>
                      Durum
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </ResponsiveTable>
      {editing && <StatusDialog row={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function StatusDialog({ row, onClose }: { row: PlatformFeedbackRow; onClose(): void }) {
  const p = usePlatform();
  const qc = useQueryClient();
  const [status, setStatus] = useState(row.status);
  const [note, setNote] = useState(row.team_note ?? '');
  const save = useMutation({
    mutationFn: () => p.post(`/platform/feedback/${row.id}`, { status, teamNote: note.trim() || undefined }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['platform', 'feedback'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{row.title}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Box sx={{ pt: 1 }}>
          <Stack spacing={2}>
            <TextField select label="Durum" value={status} onChange={(e) => setStatus(e.target.value)}>
              {FEEDBACK_STATUS_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {o.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Gönderene not (isteğe bağlı)" multiline minRows={3} value={note} onChange={(e) => setNote(e.target.value)} helperText="Not panelde öneriyi gönderen kişiye görünür." />
          </Stack>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>Vazgeç</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate()}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
