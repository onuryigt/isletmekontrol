/**
 * Dosyam (39. aşama): çalışanın kendi personel dosyası. Künyesi, özlük
 * bilgileri (kimlik numarası ve IBAN maskeli), belgeleri ve kendisine açık
 * kayıtlar. Bilgilerini doğrudan değiştiremez: düzeltme gönderir, yöneticisi
 * onaylayınca dosyasına işlenir.
 */
import EditIcon from '@mui/icons-material/EditOutlined';
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { FormEvent, useState } from 'react';

import type { MyPersonnelFile, PersonnelProfile } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../components/common';
import { Fact } from '../../components/personnel/Fact';
import { PhotoBlock } from '../../components/personnel/PhotoBlock';
import { ProfileFields } from '../../components/personnel/ProfileFields';
import { StatusBadge } from '../../components/ui';
import { fmtDate, fmtDay } from '../../lib/format';
import {
  daysLeftText,
  DOCUMENT_STATUS,
  formFromProfile,
  PROFILE_INVALIDATE,
  PROFILE_SECTIONS,
  profileFormError,
  profilePatch,
  profileValueText,
  RECORD_KIND,
  useMyFile,
} from '../../lib/personnel';
import { useAccountMutation } from '../../lib/queries';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

export function MyFilePage() {
  const file = useMyFile();
  const [editing, setEditing] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [sent, setSent] = useState(false);
  const withdraw = useAccountMutation<void>((api) => api.delete('/personnel/my-file/changes'), PROFILE_INVALIDATE);
  const data = file.data;
  // Süresi geçen, yaklaşan ya da eksik belge varsa belgeler bilgilerin üstüne çıkar.
  const docsFirst = !!data && (data.missingDocuments.length > 0 || data.documents.some((d) => d.status === 'EXPIRED' || d.status === 'EXPIRING'));

  return (
    <StaffShell title={t('Dosyam')}>
      <ErrorAlert error={file.error} onRetry={() => void file.refetch()} />
      {file.isPending ? (
        <Loading />
      ) : (
        data && (
          <Stack spacing={2}>
            <Card sx={{ p: 2 }}>
              <PhotoBlock id={data.person.id} name={data.person.user.fullName} hasPhoto={data.profile.hasPhoto} canManage version={data.profile.updatedAt} />
              <Typography variant="h6" component="h2" sx={{ mt: 1.5 }}>
                {data.person.user.fullName}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {data.person.role.name}
                {data.person.branches.length > 0 ? ` · ${data.person.branches.map((b) => b.name).join(', ')}` : ''}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {data.person.hiredOn ? data.person.seniority ? t('İşe giriş {tarih} · kıdem {kidem}', { tarih: fmtDate(data.person.hiredOn), kidem: data.person.seniority.text }) : t('İşe giriş {tarih}', { tarih: fmtDate(data.person.hiredOn) }) : t('İşe giriş tarihiniz henüz girilmemiş.')}
              </Typography>
            </Card>

            {sent && !data.pendingChange && <Alert severity="success">{t('Düzeltmeniz gönderildi.')}</Alert>}
            {data.pendingChange && (
              <Alert
                severity="info"
                action={
                  <Button color="inherit" size="small" onClick={() => setWithdrawing(true)}>
                    {t('Geri çek')}
                  </Button>
                }
              >
                <strong>{t('Düzeltmeniz onay bekliyor.')}</strong>{' '}{t('Yöneticiniz onaylayınca dosyanıza işlenir.')}
                <br />
                {data.pendingChange.fields.map((f) => t(f.label)).join(', ')}
              </Alert>
            )}
            {!data.pendingChange && data.lastDecision && <LastDecision change={data.lastDecision} />}

            {docsFirst && <Documents data={data} />}
            <Card sx={{ p: 2 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
                <Typography variant="h6" component="h2">
                  {t('Bilgilerim')}
                </Typography>
                <Button variant="contained" startIcon={<EditIcon />} onClick={() => setEditing(true)}>
                  {t('Düzeltme gönder')}
                </Button>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {t('Kimlik numarası ve banka bilgileriniz şifreli saklanır; burada yalnızca son haneleri görünür.')}
              </Typography>
              <Stack spacing={2.5}>
                {PROFILE_SECTIONS.map((s) => {
                  const rows = s.fields.map((f) => ({ field: f.field, label: t(f.label), text: f.sensitive ? sensitiveText(data.profile, f.field) : profileValueText(f.field, (data.profile as unknown as Record<string, string | number | null>)[f.field]) }));
                  const filled = rows.filter((r) => r.text);
                  // Boş alanlar tek satırda toplanır; telefonda yirmi kez "Girilmemiş" okunmaz.
                  const empty = rows.filter((r) => !r.text);
                  return (
                    <Box key={s.key} component="section" aria-label={t(s.title)}>
                      <Typography variant="subtitle2" sx={{ mb: 1 }}>
                        {t(s.title)}
                      </Typography>
                      {filled.length > 0 && (
                        <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 2, rowGap: 1.5, m: 0, mb: empty.length ? 1.5 : 0 }}>
                          {filled.map((r) => (
                            <Fact key={r.field} label={r.label}>
                              {r.text}
                            </Fact>
                          ))}
                        </Box>
                      )}
                      {empty.length > 0 && (
                        <Typography variant="body2" color="text.secondary">
                          {t('Girilmemiş: {alanlar}', { alanlar: empty.map((r) => r.label).join(', ') })}
                        </Typography>
                      )}
                    </Box>
                  );
                })}
              </Stack>
            </Card>

            {!docsFirst && <Documents data={data} />}
            <Records data={data} />
          </Stack>
        )
      )}

      {editing && data && (
        <CorrectionDialog
          profile={data.profile}
          onClose={() => setEditing(false)}
          onSent={() => {
            setSent(true);
            setEditing(false);
          }}
        />
      )}
      <ConfirmDialog
        open={withdrawing}
        title={t('Düzeltme geri çekilsin mi?')}
        text={t('Onay bekleyen düzeltme isteğiniz iptal edilir; dosyanızdaki bilgiler değişmez.')}
        confirmLabel={t('Geri çek')}
        busy={withdraw.isPending}
        error={withdraw.error}
        onClose={() => {
          setWithdrawing(false);
          withdraw.reset();
        }}
        onConfirm={() =>
          withdraw.mutate(undefined, {
            onSuccess: () => {
              setWithdrawing(false);
              setSent(false);
            },
          })
        }
      />
    </StaffShell>
  );
}

function sensitiveText(profile: PersonnelProfile, field: string) {
  const s = profile.sensitive[field as keyof PersonnelProfile['sensitive']];
  return s?.set ? s.masked : '';
}

function LastDecision({ change }: { change: NonNullable<MyPersonnelFile['lastDecision']> }) {
  const approved = change.status === 'APPROVED';
  const fields = (approved && change.appliedFields.length ? change.appliedFields : change.fields).map((f) => t(f.label)).join(', ');
  return (
    <Alert severity={approved ? 'success' : 'warning'}>
      <strong>{approved ? t('Son düzeltmeniz onaylandı.') : t('Son düzeltmeniz reddedildi.')}</strong>
      {change.decidedAt ? ` ${fmtDay(change.decidedAt)}` : ''}
      <br />
      {approved ? t('Dosyanıza işlenen: {fields}', { fields }) : t('İstenen: {fields}', { fields })}
      {change.decisionNote && (
        <>
          <br />
          {t('Yönetici notu:')}{' '}{change.decisionNote}
        </>
      )}
    </Alert>
  );
}

function Documents({ data }: { data: MyPersonnelFile }) {
  return (
    <Card component="section" aria-label={t('Belgelerim')} sx={{ p: 2 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 0.5 }}>
        {t('Belgelerim')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t('Belgelerinizi yöneticiniz ekler. Süresi yaklaşınca size de bildirim gelir.')}
      </Typography>
      {data.missingDocuments.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          {t('Eksik zorunlu belge: {belgeler}. Belgenizi yöneticinize iletin.', { belgeler: data.missingDocuments.map((m) => m.typeName).join(', ') })}
        </Alert>
      )}
      {data.documents.length === 0 ? (
        <EmptyState title={t('Kayıtlı belgeniz yok')} />
      ) : (
        <Stack spacing={1.25} divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
          {data.documents.map((d) => (
            <Box key={d.id}>
              <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Typography sx={{ fontWeight: 600 }}>{d.typeName}</Typography>
                <StatusBadge status={DOCUMENT_STATUS[d.status].status} label={t(DOCUMENT_STATUS[d.status].label)} />
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {[
                  d.number ? t('No: {no}', { no: d.number }) : '',
                  d.expiresOn ? t('Bitiş {tarih}', { tarih: fmtDate(d.expiresOn) }) : '',
                  d.daysLeft !== null && d.status !== 'VALID' ? daysLeftText(d.daysLeft) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}
    </Card>
  );
}

function Records({ data }: { data: MyPersonnelFile }) {
  if (data.records.length === 0) return null;
  return (
    <Card component="section" aria-label={t('Dosyamdaki kayıtlar')} sx={{ p: 2 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
        {t('Dosyamdaki kayıtlar')}
      </Typography>
      <Stack spacing={1.5} divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
        {data.records.map((r) => (
          <Box key={r.id} component="article" aria-label={`${t(RECORD_KIND[r.kind].label)}: ${r.title}`}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
              <StatusBadge status={RECORD_KIND[r.kind].status} label={t(RECORD_KIND[r.kind].label)} />
              <Typography variant="body2" color="text.secondary">
                {fmtDate(r.occurredOn)}
              </Typography>
              {r.isNew && <StatusBadge status="info" label={t('Yeni')} />}
            </Stack>
            <Typography sx={{ fontWeight: 600, mt: 0.5 }}>{r.title}</Typography>
            {r.body && (
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                {r.body}
              </Typography>
            )}
          </Box>
        ))}
      </Stack>
    </Card>
  );
}

function CorrectionDialog({ profile, onClose, onSent }: { profile: PersonnelProfile; onClose(): void; onSent(): void }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const [initial] = useState(() => formFromProfile(profile));
  const [form, setForm] = useState(initial);
  const [clear, setClear] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const body = profilePatch(form, initial, clear);
  const send = useAccountMutation<void>((api) => api.post('/personnel/my-file/changes', { ...body, ...(note.trim() ? { note: note.trim() } : {}) }), PROFILE_INVALIDATE);

  function submit(e: FormEvent) {
    e.preventDefault();
    const err = profileFormError(form);
    setLocalError(err);
    if (err) return;
    send.mutate(undefined, { onSuccess: onSent });
  }
  return (
    <Dialog open onClose={send.isPending ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={fullScreen}>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t('Bilgilerimi düzelt')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={send.error} />
          {localError && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {localError}
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('Değiştirdiğiniz alanlar yöneticinizin onayına gider; onaylanınca dosyanıza işlenir. Değiştirmediğiniz alanlar gönderilmez.')}
          </Typography>
          <ProfileFields
            form={form}
            onChange={(field, value) => setForm((f) => ({ ...f, [field]: value }))}
            sensitive
            current={profile.sensitive}
            clear={clear}
            onClearToggle={(field) => setClear((c) => (c.includes(field) ? c.filter((x) => x !== field) : [...c, field]))}
          />
          <TextField label={t('Yöneticinize not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} sx={{ mt: 3 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={send.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={send.isPending || Object.keys(body).length === 0}>
            {t('Onaya gönder')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
