/**
 * Özlük bilgileri (39. aşama): fotoğraf, kişisel bilgiler, adres, banka ve
 * acil durum kişisi. Kimlik numarası, IBAN ve hesap numarası maskeli gelir;
 * açık hali yalnızca hassas veri yetkisi olan kişiye, isteyince gösterilir ve
 * görüntüleme işlem kaydına yazılır. Çalışanın gönderdiği düzeltmeler burada
 * onaylanır ya da reddedilir.
 */
import EditIcon from '@mui/icons-material/EditOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOffOutlined';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';

import type { PersonnelProfile, ProfileChangeRow } from '../../../api/types';
import { ErrorAlert, Loading } from '../../../components/common';
import { PhotoBlock } from '../../../components/personnel/PhotoBlock';
import { ProfileFields } from '../../../components/personnel/ProfileFields';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime, fmtDay } from '../../../lib/format';
import {
  CHANGE_STATUS,
  formFromProfile,
  PROFILE_INVALIDATE,
  PROFILE_SECTIONS,
  profileFormError,
  profilePatch,
  profileValueText,
  usePersonProfile,
  useProfileChanges,
} from '../../../lib/personnel';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { Fact, FactGrid, type PersonTabProps } from './parts';

export function ProfileTab({ id, card }: PersonTabProps) {
  const [reveal, setReveal] = useState(false);
  const profile = usePersonProfile(id, reveal && card.can.sensitive);
  const [editing, setEditing] = useState(false);
  const [decided, setDecided] = useState<string | null>(null);
  const changes = useProfileChanges({ membershipId: id, status: 'ALL' }, card.can.fileManage);
  const pending = changes.data?.changes.filter((c) => c.status === 'PENDING') ?? [];
  const history = changes.data?.changes.filter((c) => c.status !== 'PENDING').slice(0, 5) ?? [];
  const data = profile.data;

  return (
    <Stack spacing={2}>
      {decided && (
        <Alert severity="success" onClose={() => setDecided(null)}>
          {decided}
        </Alert>
      )}
      {pending.map((c) => (
        <PendingChange key={c.id} change={c} onDecided={setDecided} />
      ))}
      <ErrorAlert error={profile.error} onRetry={() => void profile.refetch()} />
      {profile.isPending ? (
        <Loading />
      ) : (
        data && (
          <>
            <SectionCard
              title="Özlük bilgileri"
              subtitle={data.updatedAt ? `Son güncelleme ${fmtDateTime(data.updatedAt)}` : 'Henüz bilgi girilmemiş.'}
              action={
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', justifyContent: 'flex-end', rowGap: 1 }}>
                  {card.can.sensitive && (
                    <Button startIcon={reveal ? <VisibilityOffIcon /> : <VisibilityIcon />} onClick={() => setReveal((v) => !v)}>
                      {reveal ? 'Hassas bilgileri gizle' : 'Hassas bilgileri göster'}
                    </Button>
                  )}
                  {card.can.fileManage && (
                    <Button variant="contained" startIcon={<EditIcon />} onClick={() => setEditing(true)}>
                      Bilgileri düzenle
                    </Button>
                  )}
                </Stack>
              }
            >
              <PhotoBlock id={id} name={card.person.user.fullName} hasPhoto={data.hasPhoto} canManage={card.can.fileManage} version={data.updatedAt} />
              {reveal && card.can.sensitive && (
                <Alert severity="info" sx={{ mt: 2 }}>
                  Kimlik numarası, IBAN ve hesap numarası açık gösteriliyor. Bu görüntüleme işlem kaydına yazıldı.
                </Alert>
              )}
            </SectionCard>
            {PROFILE_SECTIONS.map((s) => (
              <SectionCard key={s.key} title={s.title} subtitle={s.hint}>
                <FactGrid>
                  {s.fields.map((f) => (
                    <Fact key={f.field} label={f.label}>
                      {f.sensitive ? <SensitiveText profile={data} field={f.field} /> : fieldText(data, f.field)}
                    </Fact>
                  ))}
                </FactGrid>
              </SectionCard>
            ))}
          </>
        )
      )}
      {history.length > 0 && (
        <SectionCard title="Geçmiş düzeltme istekleri" subtitle="Karar verildikten sonra istenen değerler saklanmaz; yalnızca hangi alanların değiştiği kalır.">
          <Stack spacing={1.25}>
            {history.map((c) => (
              <Box key={c.id}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                  <StatusBadge status={CHANGE_STATUS[c.status].status} label={CHANGE_STATUS[c.status].label} />
                  <Typography variant="body2" color="text.secondary">
                    {c.decidedAt ? fmtDay(c.decidedAt) : fmtDay(c.updatedAt)}
                    {c.decidedByName ? ` · ${c.decidedByName}` : ''}
                  </Typography>
                </Stack>
                <Typography variant="body2" sx={{ mt: 0.25 }}>
                  {c.status === 'APPROVED' && c.appliedFields.length > 0 ? `Karta işlenen: ${c.appliedFields.map((f) => f.label).join(', ')}` : `İstenen: ${c.fields.map((f) => f.label).join(', ')}`}
                </Typography>
                {c.decisionNote && (
                  <Typography variant="body2" color="text.secondary">
                    Not: {c.decisionNote}
                  </Typography>
                )}
              </Box>
            ))}
          </Stack>
        </SectionCard>
      )}
      {editing && data && <ProfileEditDialog id={id} name={card.person.user.fullName} profile={data} sensitive={card.can.sensitiveManage} onClose={() => setEditing(false)} />}
    </Stack>
  );
}

function fieldText(profile: PersonnelProfile, field: string) {
  const v = (profile as unknown as Record<string, string | number | null>)[field];
  const text = profileValueText(field, v);
  if (field === 'birthDate' && text && profile.age !== null) return `${text} (${profile.age} yaş)`;
  if (field === 'salaryDay' && text) return `Her ayın ${text}. günü`;
  return text;
}

function SensitiveText({ profile, field }: { profile: PersonnelProfile; field: string }) {
  const s = profile.sensitive[field as keyof PersonnelProfile['sensitive']];
  if (!s?.set) return null;
  return (
    <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', letterSpacing: '0.02em' }}>
      {s.value ?? s.masked}
    </Box>
  );
}

function ProfileEditDialog({ id, name, profile, sensitive, onClose }: { id: string; name: string; profile: PersonnelProfile; sensitive: boolean; onClose(): void }) {
  const [initial] = useState(() => formFromProfile(profile));
  const [form, setForm] = useState(initial);
  const [clear, setClear] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const body = profilePatch(form, initial, clear);
  const save = useAccountMutation<void>((api) => api.put(`/personnel/people/${id}/profile`, body), PROFILE_INVALIDATE);

  function submit(e: FormEvent) {
    e.preventDefault();
    const err = profileFormError(form);
    setLocalError(err);
    if (err) return;
    save.mutate(undefined, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{name}: özlük bilgileri</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          {localError && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {localError}
            </Alert>
          )}
          {!sensitive && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Kimlik numarası, IBAN ve hesap numarasını yalnızca hassas veri yetkisi olan kişiler değiştirebilir.
            </Alert>
          )}
          <Box sx={{ pt: 1 }}>
            <ProfileFields
              form={form}
              onChange={(field, value) => setForm((f) => ({ ...f, [field]: value }))}
              sensitive={sensitive}
              current={profile.sensitive}
              clear={clear}
              onClearToggle={(field) => setClear((c) => (c.includes(field) ? c.filter((x) => x !== field) : [...c, field]))}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || Object.keys(body).length === 0}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface ApproveResult {
  applied: string[];
  declined: string[];
  carried: string[];
}

/** Onay bekleyen düzeltme: alan alan mevcut ve istenen değer; seçilenler onaylanır. */
function PendingChange({ change, onDecided }: { change: ProfileChangeRow; onDecided(message: string): void }) {
  const ds = useDs();
  const { api, accountId } = useSession();
  const [reveal, setReveal] = useState(false);
  const revealed = useQuery({
    queryKey: ['personnel-change-reveal', accountId, change.id, change.updatedAt],
    queryFn: () => api.get<ProfileChangeRow>(`/personnel/change-requests/${change.id}?reveal=true`),
    enabled: !!accountId && reveal,
    retry: false,
  });
  const items = (reveal && revealed.data ? revealed.data.items : change.items) ?? [];
  const decidable = (sensitive: boolean) => change.can.decide && (!sensitive || change.can.decideSensitive);
  const [picked, setPicked] = useState<string[]>(() => change.items.filter((i) => decidable(i.sensitive)).map((i) => i.field));
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const approve = useAccountMutation<void, ApproveResult>((api) => api.post(`/personnel/change-requests/${change.id}/approve`, { fields: picked }), PROFILE_INVALIDATE);
  const reject = useAccountMutation<void>((api) => api.post(`/personnel/change-requests/${change.id}/reject`, { note: note.trim() }), PROFILE_INVALIDATE);
  const hasSensitive = change.items.some((i) => i.sensitive);
  const blockedSensitive = hasSensitive && change.can.decide && !change.can.decideSensitive;
  const labelOf = (f: string) => change.fields.find((x) => x.field === f)?.label ?? f;

  const approvedText = (r: ApproveResult) =>
    [
      r.applied?.length ? `Karta işlendi: ${r.applied.map(labelOf).join(', ')}.` : 'Karta işlenen alan olmadı.',
      r.declined?.length ? `Onaylanmadı: ${r.declined.map(labelOf).join(', ')}.` : '',
      r.carried?.length ? `Hassas veri yetkisi olan bir yöneticinin onayını bekliyor: ${r.carried.map(labelOf).join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join(' ');

  return (
    <SectionCard
      title="Onay bekleyen düzeltme"
      subtitle={`${change.source === 'INVITATION' ? 'Davet kabul edilirken girildi' : 'Kişi kendi dosyasından gönderdi'} · ${fmtDateTime(change.updatedAt)}`}
      action={
        hasSensitive &&
        change.can.reveal && (
          <Button startIcon={reveal ? <VisibilityOffIcon /> : <VisibilityIcon />} onClick={() => setReveal((v) => !v)}>
            {reveal ? 'Hassas değerleri gizle' : 'Hassas değerleri göster'}
          </Button>
        )
      }
    >
      <ErrorAlert error={approve.error ?? revealed.error} />
      {change.note && (
        <Typography variant="body2" sx={{ mb: 1.5 }}>
          Kişinin notu: {change.note}
        </Typography>
      )}
      <TableContainer sx={{ border: '1px solid', borderColor: ds.line, borderRadius: 1.5 }}>
        <Table size="small" aria-label="İstenen değişiklikler">
          <TableHead>
            <TableRow>
              {change.can.decide && <TableCell padding="checkbox" aria-label="Onayla" />}
              <TableCell>Alan</TableCell>
              <TableCell>Kartta kayıtlı</TableCell>
              <TableCell>İstenen</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((i) => (
              <TableRow key={i.field}>
                {change.can.decide && (
                  <TableCell padding="checkbox">
                    <Checkbox
                      checked={picked.includes(i.field)}
                      disabled={!decidable(i.sensitive)}
                      onChange={(e) => setPicked((p) => (e.target.checked ? [...p, i.field] : p.filter((x) => x !== i.field)))}
                      slotProps={{ input: { 'aria-label': `${i.label} değişikliğini onayla` } }}
                    />
                  </TableCell>
                )}
                <TableCell sx={{ fontWeight: 600 }}>{i.label}</TableCell>
                <TableCell sx={{ color: ds.ink2 }}>{profileValueText(i.field, i.from) || 'Boş'}</TableCell>
                <TableCell>{i.clears || i.to === null ? <em>Silinsin</em> : profileValueText(i.field, i.to)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {blockedSensitive && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Kimlik numarası, IBAN ve hesap numarası değişikliklerini yalnızca hassas veri yetkisi olan bir yönetici onaylayabilir. Onayladığınızda bu alanlar beklemede kalır.
        </Typography>
      )}
      {change.can.decide ? (
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Button variant="contained" disabled={approve.isPending || picked.length === 0} onClick={() => approve.mutate(undefined, { onSuccess: (r) => onDecided(approvedText(r)) })}>
            Seçilenleri onayla ({picked.length})
          </Button>
          <Button color="error" onClick={() => setRejecting(true)}>
            Reddet
          </Button>
        </Stack>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          Bu isteği siz karara bağlayamazsınız.
        </Typography>
      )}
      {rejecting && (
        <Dialog open onClose={() => setRejecting(false)} fullWidth maxWidth="xs">
          <DialogTitle>Düzeltme reddedilsin mi?</DialogTitle>
          <DialogContent>
            <ErrorAlert error={reject.error} />
            <TextField
              label="Reddetme nedeni"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              multiline
              minRows={2}
              autoFocus
              helperText="Kişiye bildirimde gösterilir."
              slotProps={{ htmlInput: { maxLength: 300 } }}
              sx={{ mt: 1 }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRejecting(false)}>Vazgeç</Button>
            <Button color="error" variant="contained" disabled={reject.isPending || note.trim().length < 2} onClick={() => reject.mutate(undefined, { onSuccess: () => onDecided('Düzeltme isteği reddedildi; kişiye bildirildi.') })}>
              Reddet
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </SectionCard>
  );
}
