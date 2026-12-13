/**
 * Notlar ve uyarılar (39. aşama): not, uyarı, ikaz ve teşekkür kayıtları.
 * Kayıtları yalnızca özlük yetkisi olan yöneticiler görür; "kişi de görsün"
 * işaretlenen kayıt çalışanın kendi dosyasında da çıkar.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import {
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { FormEvent, useState } from 'react';

import type { MemberRecord, MemberRecordKind } from '../../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDay } from '../../../lib/format';
import { RECORD_INVALIDATE, RECORD_KIND, RECORD_KINDS, todayKey, usePersonRecords } from '../../../lib/personnel';
import { useAccountMutation } from '../../../lib/queries';
import { type PersonTabProps, TabToolbar } from './parts';

export function RecordsTab({ id, card }: PersonTabProps) {
  const [kind, setKind] = useState<MemberRecordKind | ''>('');
  const records = usePersonRecords(id, kind);
  const [editing, setEditing] = useState<MemberRecord | 'new' | null>(null);
  const [deleting, setDeleting] = useState<MemberRecord | null>(null);
  const remove = useAccountMutation((api, recordId: string) => api.delete(`/personnel/records/${recordId}`), RECORD_INVALIDATE);
  const canManage = card.can.fileManage;
  const counts = records.data?.counts;
  const list = records.data?.records ?? [];
  const total = counts ? RECORD_KINDS.reduce((sum, k) => sum + (counts[k] ?? 0), 0) : 0;

  return (
    <>
      <TabToolbar
        summary={counts ? RECORD_KINDS.filter((k) => counts[k] > 0).map((k) => `${counts[k]} ${RECORD_KIND[k].label.toLocaleLowerCase('tr')}`).join(' · ') || undefined : undefined}
      >
        <TextField select label="Kayıt türü" value={kind} onChange={(e) => setKind(e.target.value as MemberRecordKind | '')} sx={{ minWidth: 200 }}>
          <MenuItem value="">Tümü{counts ? ` (${total})` : ''}</MenuItem>
          {RECORD_KINDS.map((k) => (
            <MenuItem key={k} value={k}>
              {RECORD_KIND[k].label}
              {counts ? ` (${counts[k] ?? 0})` : ''}
            </MenuItem>
          ))}
        </TextField>
        {canManage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            Kayıt ekle
          </Button>
        )}
      </TabToolbar>
      <ErrorAlert error={records.error} onRetry={() => void records.refetch()} />
      {records.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            title={kind ? `${RECORD_KIND[kind].label} kaydı yok` : 'Henüz kayıt yok'}
            text="Görüşme notları, uyarılar, ikazlar ve teşekkürler tarihleriyle burada tutulur. Kayıtları yalnızca yetkili yöneticiler görür."
          />
        </Card>
      ) : (
        <Stack spacing={1.5}>
          {list.map((r) => (
            <Card key={r.id} component="article" aria-label={`${RECORD_KIND[r.kind].label}: ${r.title}`} sx={{ p: 2 }}>
              <Stack direction="row" spacing={2} alignItems="flex-start">
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                    <StatusBadge status={RECORD_KIND[r.kind].status} label={RECORD_KIND[r.kind].label} />
                    <Typography variant="body2" color="text.secondary">
                      {fmtDate(r.occurredOn)}
                    </Typography>
                    {r.visibleToMember && <StatusBadge status="info" label={r.seenAt ? 'Kişi gördü' : 'Kişiye açık'} />}
                  </Stack>
                  <Typography sx={{ fontWeight: 600, mt: 0.75 }}>{r.title}</Typography>
                  {r.body && (
                    <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>
                      {r.body}
                    </Typography>
                  )}
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                    {r.createdByName ? `${r.createdByName} ekledi` : 'Eklendi'} · {fmtDay(r.createdAt)}
                    {r.updatedAt !== r.createdAt ? ' · sonradan düzenlendi' : ''}
                  </Typography>
                </Box>
                {canManage && (
                  <Stack direction="row">
                    <Tooltip title="Düzenle">
                      <IconButton aria-label={`${r.title} kaydını düzenle`} onClick={() => setEditing(r)}>
                        <EditIcon />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Sil">
                      <IconButton aria-label={`${r.title} kaydını sil`} onClick={() => setDeleting(r)}>
                        <DeleteIcon />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                )}
              </Stack>
            </Card>
          ))}
        </Stack>
      )}

      {editing && <RecordDialog membershipId={id} record={editing === 'new' ? null : editing} personName={card.person.user.fullName} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Kayıt silinsin mi?"
        text={`"${deleting?.title}" kaydı kalıcı olarak silinir. Silme işlemi işlem kaydına yazılır.`}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => {
          setDeleting(null);
          remove.reset();
        }}
        onConfirm={() => remove.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}

function RecordDialog({ membershipId, record, personName, onClose }: { membershipId: string; record: MemberRecord | null; personName: string; onClose(): void }) {
  const [kind, setKind] = useState<MemberRecordKind>(record?.kind ?? 'NOTE');
  const [occurredOn, setOccurredOn] = useState(record?.occurredOn ?? todayKey());
  const [title, setTitle] = useState(record?.title ?? '');
  const [body, setBody] = useState(record?.body ?? '');
  const [visible, setVisible] = useState(record?.visibleToMember ?? false);
  const save = useAccountMutation<void>((api) => {
    const payload = { kind, occurredOn, title: title.trim(), body: body.trim() || null, visibleToMember: visible };
    return record ? api.patch(`/personnel/records/${record.id}`, payload) : api.post(`/personnel/people/${membershipId}/records`, payload);
  }, RECORD_INVALIDATE);

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(undefined, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{record ? 'Kaydı düzenle' : `${personName} için kayıt ekle`}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select label="Kayıt türü" value={kind} onChange={(e) => setKind(e.target.value as MemberRecordKind)} helperText={RECORD_KIND[kind].hint} fullWidth>
                {RECORD_KINDS.map((k) => (
                  <MenuItem key={k} value={k}>
                    {RECORD_KIND[k].label}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                type="date"
                label="Tarih"
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayKey() } }}
                fullWidth
              />
            </Stack>
            <TextField label="Başlık" value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 160 } }} autoFocus={!record} />
            <TextField label="Açıklama" value={body} onChange={(e) => setBody(e.target.value)} multiline minRows={3} slotProps={{ htmlInput: { maxLength: 4000 } }} />
            <FormControlLabel
              control={<Switch checked={visible} onChange={(e) => setVisible(e.target.checked)} />}
              label={visible ? 'Kişi bu kaydı kendi dosyasında görür' : 'Yalnızca yetkili yöneticiler görür'}
            />
            {visible && !record?.visibleToMember && (
              <Typography variant="body2" color="text.secondary">
                Kaydedince kişiye bildirim gider.
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || title.trim().length < 2 || !occurredOn}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
