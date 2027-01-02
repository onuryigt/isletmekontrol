/**
 * Belgeler (39. aşama): kişinin kendi belge ve sertifikaları (ör. hijyen
 * belgesi, ehliyet), veriliş ve bitiş tarihleri, isteğe bağlı dosyası.
 * Belge türleri hesapta tanımlanır; süresi yaklaşan ve dolan belgeler için
 * bildirim gider.
 */
import AddIcon from '@mui/icons-material/Add';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { MemberDocument, PersonnelDocumentType } from '../../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { fmtDate } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { daysLeftText, DOCUMENT_INVALIDATE, DOCUMENT_STATUS, fileSizeText, useDocumentTypes, usePersonDocuments } from '../../../lib/personnel';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { type PersonTabProps, TabToolbar } from './parts';
import { t as translate } from '../../../i18n';

export const DOCUMENT_FILE_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
export const DOCUMENT_TYPES_PATH = '/panel/belgeler?sekme=turler';

export function DocumentsTab({ id, card }: PersonTabProps) {
  const docs = usePersonDocuments(id);
  const [editing, setEditing] = useState<MemberDocument | { typeId: string } | null>(null);
  const [deleting, setDeleting] = useState<MemberDocument | null>(null);
  const remove = useAccountMutation((api, docId: string) => api.delete(`/personnel/documents/${docId}`), DOCUMENT_INVALIDATE);
  const canManage = card.can.fileManage;
  const list = docs.data?.documents ?? [];
  const missing = docs.data?.missing ?? [];
  const expired = list.filter((d) => d.status === 'EXPIRED').length;
  const expiring = list.filter((d) => d.status === 'EXPIRING').length;

  return (
    <>
      <TabToolbar
        summary={
          docs.data
            ? [translate('{n} belge', { n: list.length }), expired ? translate('{n} süresi dolmuş', { n: expired }) : '', expiring ? translate('{n} süresi yaklaşıyor', { n: expiring }) : '', missing.length ? translate('{n} zorunlu belge eksik', { n: missing.length }) : '']
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
      >
        {canManage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ typeId: '' })}>
            {translate('Belge ekle')}
          </Button>
        )}
      </TabToolbar>
      <ErrorAlert error={docs.error} onRetry={() => void docs.refetch()} />
      {missing.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {translate('Zorunlu belgeler eksik')}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1, mt: 0.75 }}>
            {missing.map((m) =>
              canManage ? (
                <Button key={m.typeId} size="small" variant="outlined" color="inherit" onClick={() => setEditing({ typeId: m.typeId })}>
                  {translate('{tur} ekle', { tur: m.typeName })}
                </Button>
              ) : (
                <Typography key={m.typeId} variant="body2">
                  {m.typeName}
                </Typography>
              ),
            )}
          </Stack>
        </Alert>
      )}
      {docs.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            title={translate('Belge eklenmemiş')}
            text={translate('Hijyen belgesi, ehliyet, sertifika gibi belgeleri bitiş tarihleriyle ekleyin; süresi yaklaşınca haber veririz.')}
            action={
              canManage && (
                <Button variant="outlined" onClick={() => setEditing({ typeId: '' })}>
                  {translate('Belge ekle')}
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={translate('Belgeler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Belge')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Veriliş')}</TableCell>
                  <TableCell>{translate('Bitiş')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell>{translate('Dosya')}</TableCell>
                  {canManage && <TableCell align="right" aria-label={translate('İşlemler|eylem')} />}
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {d.typeName}
                      </Typography>
                      {(d.number || d.note) && (
                        <Typography variant="body2" color="text.secondary">
                          {[d.number ? translate('No: {no}', { no: d.number }) : '', d.note ?? ''].filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, whiteSpace: 'nowrap' }}>{d.issuedOn ? fmtDate(d.issuedOn) : ''}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{d.expiresOn ? fmtDate(d.expiresOn) : ''}</TableCell>
                    <TableCell>
                      <StatusBadge status={DOCUMENT_STATUS[d.status].status} label={translate(DOCUMENT_STATUS[d.status].label)} />
                      {d.daysLeft !== null && d.status !== 'VALID' && (
                        <Typography variant="body2" color="text.secondary">
                          {daysLeftText(d.daysLeft)}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <DocumentFile doc={d} canManage={canManage} />
                    </TableCell>
                    {canManage && (
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title={translate('Düzenle')}>
                          <IconButton aria-label={translate('{tur} belgesini düzenle', { tur: d.typeName })} onClick={() => setEditing(d)}>
                            <EditIcon />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={translate('Sil')}>
                          <IconButton aria-label={translate('{tur} belgesini sil', { tur: d.typeName })} onClick={() => setDeleting(d)}>
                            <DeleteIcon />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}

      {editing && (
        <DocumentDialog
          membershipId={id}
          personName={card.person.user.fullName}
          document={'id' in editing ? editing : null}
          presetTypeId={'id' in editing ? undefined : editing.typeId}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title={translate('Belge silinsin mi?')}
        text={translate('{tur} belgesi ve varsa dosyası kalıcı olarak silinir.', { tur: deleting?.typeName ?? '' })}
        confirmLabel={translate('Sil')}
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

/** Belgenin dosyası: indir, yükle ya da değiştir, kaldır. */
export function DocumentFile({ doc, canManage }: { doc: MemberDocument; canManage: boolean }) {
  const { api } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const upload = useAccountMutation((api, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.upload(`/personnel/documents/${doc.id}/file`, form);
  }, DOCUMENT_INVALIDATE);
  const removeFile = useAccountMutation<void>((api) => api.delete(`/personnel/documents/${doc.id}/file`), DOCUMENT_INVALIDATE);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const { blob, filename } = await api.download(`/personnel/documents/${doc.id}/file`, doc.fileName ?? 'belge');
      saveBlob(blob, filename);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) upload.mutate(file);
  }

  return (
    <Box>
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexWrap: 'wrap' }}>
        {doc.hasFile ? (
          <Button size="small" startIcon={<DownloadIcon />} onClick={() => void download()} disabled={busy} aria-label={translate('{tur} dosyasını indir', { tur: doc.typeName })}>
            {translate('İndir')}{doc.fileSize ? ` (${fileSizeText(doc.fileSize)})` : ''}
          </Button>
        ) : (
          !canManage && (
            <Typography variant="body2" color="text.secondary">
              {translate('Dosya yok')}
            </Typography>
          )
        )}
        {canManage && (
          <>
            <Button size="small" startIcon={<AttachFileIcon />} onClick={() => input.current?.click()} disabled={upload.isPending} aria-label={(doc.hasFile ? translate('{tur} için dosya değiştir', { tur: doc.typeName }) : translate('{tur} için dosya yükle', { tur: doc.typeName }))}>
              {doc.hasFile ? translate('Değiştir') : translate('Dosya yükle')}
            </Button>
            {doc.hasFile && (
              <Button size="small" color="error" onClick={() => removeFile.mutate()} disabled={removeFile.isPending} aria-label={translate('{tur} dosyasını kaldır', { tur: doc.typeName })}>
                {translate('Kaldır')}
              </Button>
            )}
            <input ref={input} type="file" hidden accept={DOCUMENT_FILE_ACCEPT} onChange={pick} data-testid={`belge-dosya-${doc.id}`} />
          </>
        )}
      </Stack>
      <ErrorAlert error={error ?? upload.error ?? removeFile.error} />
    </Box>
  );
}

export function DocumentDialog(props: { membershipId: string; personName: string; document: MemberDocument | null; presetTypeId?: string; onClose(): void }) {
  const { document: doc } = props;
  const { data: access } = useAccess();
  const types = useDocumentTypes(false);
  const { api } = useSession();
  const [typeId, setTypeId] = useState(doc?.typeId ?? props.presetTypeId ?? '');
  const [number, setNumber] = useState(doc?.number ?? '');
  const [issuedOn, setIssuedOn] = useState(doc?.issuedOn ?? '');
  const [expiresOn, setExpiresOn] = useState(doc?.expiresOn ?? '');
  const [note, setNote] = useState(doc?.note ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<unknown>(null);
  const [uploading, setUploading] = useState(false);

  // Düzenlenen belgenin türü arşivlenmiş olabilir: listede yine görünsün.
  const options: Pick<PersonnelDocumentType, 'id' | 'name' | 'hasExpiry' | 'warnDays'>[] = [...(types.data ?? [])];
  if (doc && !options.some((t) => t.id === doc.typeId)) options.unshift({ id: doc.typeId, name: doc.typeName, hasExpiry: !!doc.expiresOn, warnDays: 0 });
  const type = options.find((t) => t.id === typeId);
  const needsExpiry = !!type?.hasExpiry;
  const dateOrder = !!issuedOn && !!expiresOn && expiresOn < issuedOn;

  const save = useAccountMutation<void, MemberDocument>((api) => {
    const payload = { typeId, number: number.trim() || null, issuedOn: issuedOn || null, expiresOn: expiresOn || null, note: note.trim() || null };
    return doc ? api.patch<MemberDocument>(`/personnel/documents/${doc.id}`, payload) : api.post<MemberDocument>(`/personnel/people/${props.membershipId}/documents`, payload);
  }, DOCUMENT_INVALIDATE);

  function submit(e: FormEvent) {
    e.preventDefault();
    setFileError(null);
    save.mutate(undefined, {
      onSuccess: async (saved) => {
        if (file && saved?.id) {
          const form = new FormData();
          form.append('file', file);
          // Belge yazıldı: dosya giderken ikinci kez kaydedilmez, pencere kapatılabilir.
          setUploading(true);
          try {
            await api.upload(`/personnel/documents/${saved.id}/file`, form);
          } catch (err) {
            // Belge kaydedildi, dosya yüklenemedi: pencere açık kalır, hata gösterilir.
            setFileError(err);
            return;
          } finally {
            setUploading(false);
          }
        }
        props.onClose();
      },
    });
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : props.onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{doc ? translate('Belgeyi düzenle') : translate('{kisi} için belge ekle', { kisi: props.personName })}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? types.error} />
          {!!fileError && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {translate('Belge kaydedildi ama dosya yüklenemedi. Dosyayı belge listesinden yeniden yükleyebilirsiniz.')}
            </Alert>
          )}
          <Stack spacing={2} sx={{ pt: 1 }}>
            {types.data && options.length === 0 ? (
              <Alert severity="info">
                {translate('Henüz belge türü tanımlanmamış.')}{' '}
                {can(access, 'PERSONNEL_MANAGE') ? (
                  <Link component={RouterLink} to={DOCUMENT_TYPES_PATH}>
                    {translate('Belge türlerini tanımlayın')}
                  </Link>
                ) : (
                  translate('Belge türlerini hesap yöneticisi tanımlar.')
                )}
              </Alert>
            ) : (
              <TextField
                select
                label={translate('Belge türü')}
                value={options.some((t) => t.id === typeId) ? typeId : ''}
                onChange={(e) => setTypeId(e.target.value)}
                helperText={type ? (type.hasExpiry ? translate('Bitiş tarihi zorunlu. Bitişten {n} gün önce uyarı verilir.', { n: type.warnDays }) : translate('Bu türde bitiş tarihi zorunlu değil.')) : undefined}
              >
                {options.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField label={translate('Belge numarası')} value={number} onChange={(e) => setNumber(e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField type="date" label={translate('Veriliş tarihi')} value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
              <TextField
                type="date"
                label={needsExpiry ? translate('Bitiş tarihi (zorunlu)') : translate('Bitiş tarihi')}
                value={expiresOn}
                onChange={(e) => setExpiresOn(e.target.value)}
                error={dateOrder}
                helperText={dateOrder ? translate('Bitiş tarihi verilişten önce olamaz.') : undefined}
                slotProps={{ inputLabel: { shrink: true } }}
                fullWidth
              />
            </Stack>
            <TextField label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
            {!doc && (
              <Box>
                <Button component="label" startIcon={<AttachFileIcon />} variant="outlined">
                  {file ? translate('Dosyayı değiştir') : translate('Dosya ekle (isteğe bağlı)')}
                  <input type="file" hidden accept={DOCUMENT_FILE_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </Button>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                  {file ? `${file.name} (${fileSizeText(file.size)})` : translate('Fotoğraf (JPEG, PNG, WebP) ya da PDF.')}
                </Typography>
              </Box>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose} disabled={save.isPending}>{fileError || uploading ? translate('Kapat') : translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || uploading || !!fileError || !typeId || (needsExpiry && !expiresOn) || dateOrder}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
