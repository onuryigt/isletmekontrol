/**
 * Belge onayı: belge hazırlama ve düzenleme penceresi (45. aşama). Yayındaki
 * belgede içerik değişikliği yeni sürüm taslağı olarak saklanır; yayınlanana
 * kadar personel mevcut sürümü görür.
 */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { AckAudience, AckDocumentDetail, AckOptions } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { audienceIsEmpty, emptyAudience, fmtBytes } from '../../lib/ackDocuments';
import { dayKey } from '../../lib/format';
import { ACK_INVALIDATE, useAccountMutation, useAckOptions } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { t as translate } from '../../i18n';

interface Named {
  id: string;
  name: string;
}

/** Seçimin kaç kişiyi kapsadığı (sunucudaki kuralın aynısı; önizleme içindir). */
export function audienceCount(a: AckAudience, options: Pick<AckOptions, 'members' | 'branches'>): number {
  const businessOf = new Map(options.branches.map((b) => [b.id, b.businessId]));
  const unitBranches = new Set([...a.branchIds, ...options.branches.filter((b) => a.businessIds.includes(b.businessId)).map((b) => b.id)]);
  const hasUnits = a.businessIds.length + a.branchIds.length > 0;
  return options.members.filter((m) => {
    if (a.membershipIds.includes(m.id)) return true;
    if (m.isOwner) return false;
    if (a.all) return true;
    if (!hasUnits && a.roleIds.length === 0) return false;
    // Birimi olmayan kişi bütün şubelerde çalışır.
    const unitOk = !hasUnits || m.branchIds.length === 0 || m.branchIds.some((id) => unitBranches.has(id) || a.businessIds.includes(businessOf.get(id) ?? ''));
    const roleOk = a.roleIds.length === 0 || a.roleIds.includes(m.roleId);
    return unitOk && roleOk;
  }).length;
}

function MultiPick({ label, options, value, onChange, hint }: { label: string; options: Named[]; value: string[]; onChange(ids: string[]): void; hint?: (o: Named) => string }) {
  const selected = options.filter((o) => value.includes(o.id));
  return (
    <Autocomplete
      multiple
      size="small"
      options={options}
      value={selected}
      onChange={(_, next) => onChange(next.map((o) => o.id))}
      getOptionLabel={(o) => (hint ? `${o.name} (${hint(o)})` : o.name)}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      disableCloseOnSelect
      noOptionsText={translate('Seçenek yok')}
      renderInput={(params) => <TextField {...params} label={label} />}
    />
  );
}

export function AckDocumentEditor({ doc, onClose, onSaved }: { doc?: AckDocumentDetail; onClose(): void; onSaved(id: string): void }) {
  const options = useAckOptions();
  const { api } = useSession();
  const content = doc ? (doc.draft ?? doc.current) : null;
  const published = !!doc && doc.status !== 'DRAFT';

  const [title, setTitle] = useState(content?.title ?? '');
  const [type, setType] = useState(doc?.type?.id ?? '');
  const [body, setBody] = useState(content?.body ?? '');
  const [changeNote, setChangeNote] = useState(doc?.draft?.changeNote ?? '');
  const [requiresConfirmation, setRequiresConfirmation] = useState(doc?.requiresConfirmation ?? true);
  const [dueDate, setDueDate] = useState(doc?.dueDate ?? '');
  const [lateJoinerDays, setLateJoinerDays] = useState(String(doc?.lateJoinerDays ?? 7));
  const [reconfirm, setReconfirm] = useState(doc?.reconfirmOnNewVersion ?? true);
  const [audience, setAudience] = useState<AckAudience>(doc?.audience ?? emptyAudience());
  const [file, setFile] = useState<File | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const opts = options.data;
  // Hesap sahibi olmayan kişiye "herkes" kapalıysa işaret de kalkar.
  useEffect(() => {
    if (opts && !opts.canTargetAll && audience.all && !doc) setAudience((a) => ({ ...a, all: false }));
  }, [opts, audience.all, doc]);

  const types = useMemo(() => {
    const list = opts?.types ?? [];
    // Kaldırılmış bir tür belgede duruyorsa seçenekte de görünür.
    return doc?.type && !list.some((t) => t.id === doc.type!.id) ? [...list, doc.type] : list;
  }, [opts, doc]);
  const count = opts ? audienceCount(audience, opts) : null;
  const existingFile = content?.file ?? null;
  const contentChanged = published && !!doc && (title.trim() !== (doc.current?.title ?? '') || body.trim() !== (doc.current?.body ?? '').trim() || !!file || removeFile);

  const save = useAccountMutation(async (a, _: void) => {
    const payload = {
      title: title.trim(),
      body,
      type: type || null,
      requiresConfirmation,
      dueDate: dueDate || null,
      lateJoinerDays: Number(lateJoinerDays) || 0,
      reconfirmOnNewVersion: reconfirm,
      audience,
    };
    const saved = doc
      ? await a.put<AckDocumentDetail>(`/ack-documents/${doc.id}`, { ...payload, ...(published ? { changeNote: changeNote.trim() || null } : {}) })
      : await a.post<AckDocumentDetail>('/ack-documents', payload);
    if (file) {
      const form = new FormData();
      form.append('file', file);
      await api.upload(`/ack-documents/${saved.id}/file`, form);
    } else if (removeFile && existingFile) {
      await a.delete(`/ack-documents/${saved.id}/file`);
    }
    return saved;
  }, ACK_INVALIDATE);

  function submit() {
    if (title.trim().length < 3) return setFormError(translate('Başlık en az 3 karakter olmalı.'));
    if (dueDate && dueDate < dayKey(new Date()) && dueDate !== doc?.dueDate) return setFormError(translate('Son onay günü geçmişte olamaz.'));
    if (opts && file && file.size > opts.maxFileMb * 1024 * 1024) return setFormError(translate('Dosya en fazla {n} MB olabilir.', { n: opts.maxFileMb }));
    setFormError(null);
    save.mutate(undefined, { onSuccess: (saved) => onSaved(saved.id) });
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{doc ? translate('Belgeyi düzenle') : translate('Yeni belge')}</DialogTitle>
      <DialogContent dividers>
        <ErrorAlert error={options.error ?? save.error} />
        {formError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {formError}
          </Alert>
        )}
        {!opts ? (
          !options.error && <Loading />
        ) : (
          <Stack spacing={2.5}>
            {published && (
              <Alert severity="info">
                {translate('Belge yayında. Başlık, metin ve ek dosyadaki değişiklikler yeni sürüm taslağı olarak saklanır; siz yayınlayana kadar personel mevcut sürümü görür. Hedef kitle ve süre ayarları hemen geçerli olur.')}
              </Alert>
            )}

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={translate('Başlık')} value={title} onChange={(e) => setTitle(e.target.value)} fullWidth required slotProps={{ htmlInput: { maxLength: 160 } }} />
              <TextField select label={translate('Tür')} value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 200 }}>
                <MenuItem value="">{translate('Tür seçilmedi')}</MenuItem>
                {types.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.name}
                  </MenuItem>
                ))}
              </TextField>
              <Button onClick={() => setTypesOpen(true)} sx={{ flexShrink: 0, alignSelf: 'center' }}>
                {translate('Türler')}
              </Button>
            </Stack>

            <TextField
              label={translate('Belge metni')}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              multiline
              minRows={8}
              maxRows={22}
              fullWidth
              helperText={translate('Düz metin. Paragrafları boş satırla ayırın; "# " ile başlayan satır başlık, "- " ile başlayan satır madde olur. Metin yerine ya da metinle birlikte dosya ekleyebilirsiniz.')}
              slotProps={{ htmlInput: { maxLength: 50_000 } }}
            />

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.75 }}>
                {translate('Ek dosya')}
              </Typography>
              <input
                ref={fileInput}
                type="file"
                hidden
                accept="application/pdf,image/jpeg,image/png,image/webp"
                aria-label={translate('Ek dosya seç')}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setRemoveFile(false);
                  e.target.value = '';
                }}
              />
              <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                <Button variant="outlined" onClick={() => fileInput.current?.click()}>
                  {file || (existingFile && !removeFile) ? translate('Dosyayı değiştir') : translate('Dosya seç')}
                </Button>
                {file ? (
                  <Typography variant="body2">
                    {file.name} · {fmtBytes(file.size)}
                  </Typography>
                ) : existingFile && !removeFile ? (
                  <Typography variant="body2">
                    {existingFile.name} · {fmtBytes(existingFile.size)}
                  </Typography>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    {translate('PDF, JPEG, PNG ya da WebP; en fazla {n} MB.', { n: opts.maxFileMb })}
                  </Typography>
                )}
                {(file || (existingFile && !removeFile)) && (
                  <Button
                    color="inherit"
                    onClick={() => {
                      setFile(null);
                      if (existingFile) setRemoveFile(true);
                    }}
                  >
                    {translate('Dosyayı kaldır')}
                  </Button>
                )}
              </Stack>
            </Box>

            {published && contentChanged && (
              <TextField
                label={translate('Bu sürümde ne değişti?')}
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                fullWidth
                helperText={translate('Personele belgeyle birlikte gösterilir (isteğe bağlı).')}
                slotProps={{ htmlInput: { maxLength: 300 } }}
              />
            )}

            <Divider />

            <Box component="section" aria-label={translate('Hedef kitle')}>
              <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1 }}>
                <Typography variant="subtitle2">{translate('Hedef kitle')}</Typography>
                {count !== null && (
                  <Typography variant="body2" color="text.secondary" data-testid="audience-count">
                    {audienceIsEmpty(audience) ? translate('Henüz seçilmedi') : translate('Bu seçimle {count} kişi', { count })}
                  </Typography>
                )}
              </Stack>
              {opts.canTargetAll && (
                <FormControlLabel
                  control={<Switch checked={audience.all} onChange={(e) => setAudience((a) => ({ ...a, all: e.target.checked }))} />}
                  label={translate('Herkes (hesap sahipleri hariç)')}
                />
              )}
              <Stack spacing={1.5} sx={{ mt: 1 }}>
                {!audience.all && (
                  <>
                    {opts.businesses.length > 0 && (
                      <MultiPick label={translate('İşletmeler')} options={opts.businesses} value={audience.businessIds} onChange={(ids) => setAudience((a) => ({ ...a, businessIds: ids }))} />
                    )}
                    <MultiPick
                      label={translate('Şubeler')}
                      options={opts.branches}
                      value={audience.branchIds}
                      onChange={(ids) => setAudience((a) => ({ ...a, branchIds: ids }))}
                      hint={opts.businesses.length > 1 ? (o) => opts.branches.find((b) => b.id === o.id)?.businessName ?? '' : undefined}
                    />
                    <MultiPick label={translate('Roller')} options={opts.roles} value={audience.roleIds} onChange={(ids) => setAudience((a) => ({ ...a, roleIds: ids }))} />
                  </>
                )}
                <MultiPick
                  label={audience.all ? translate('Ayrıca adıyla seçilen kişiler (ör. hesap sahibi)') : translate('Kişiler')}
                  options={opts.members}
                  value={audience.membershipIds}
                  onChange={(ids) => setAudience((a) => ({ ...a, membershipIds: ids }))}
                  hint={(o) => opts.members.find((m) => m.id === o.id)?.roleName ?? ''}
                />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {translate('Şube ve rol birlikte seçilirse ikisine de uyan kişiler kapsanır; adıyla seçtiğiniz kişiler her durumda dahildir. Sonradan işe başlayan ve seçime uyan kişiler belgeyi kendiliğinden görür.')}
                {!opts.canTargetRolesAlone && ` ${translate('Yalnızca yetkili olduğunuz şube ve kişileri seçebilirsiniz; rol seçerken şube de seçin.')}`}
              </Typography>
            </Box>

            <Divider />

            <Box component="section" aria-label={translate('Onay ayarları')}>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {translate('Onay ayarları')}
              </Typography>
              <FormControlLabel
                control={<Switch checked={requiresConfirmation} onChange={(e) => setRequiresConfirmation(e.target.checked)} />}
                label={translate('Okundu onayı iste (kapalıysa belge yalnızca bilgilendirme olarak gösterilir)')}
              />
              {requiresConfirmation && (
                <>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 1.5 }}>
                    <TextField
                      type="date"
                      label={translate('Son onay günü')}
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: dayKey(new Date()) } }}
                      helperText={translate('Boş bırakılırsa süre yoktur.')}
                      sx={{ minWidth: 200 }}
                    />
                    {dueDate && (
                      <TextField
                        type="number"
                        label={translate('Sonradan katılana tanınan gün')}
                        value={lateJoinerDays}
                        onChange={(e) => setLateJoinerDays(e.target.value)}
                        slotProps={{ htmlInput: { min: 0, max: 90 } }}
                        helperText={translate('Yayından sonra işe başlayan kişinin süresi, başladığı günden bu kadar gün sonra dolar.')}
                      />
                    )}
                  </Stack>
                  <FormControlLabel
                    sx={{ mt: 1 }}
                    control={<Switch checked={reconfirm} onChange={(e) => setReconfirm(e.target.checked)} />}
                    label={translate('Yeni sürüm yayınlanınca herkesten yeniden onay iste')}
                  />
                </>
              )}
            </Box>
          </Stack>
        )}
        {typesOpen && opts && <TypesDialog options={opts} onClose={() => setTypesOpen(false)} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={!opts || save.isPending}>
          {doc ? translate('Kaydet') : translate('Taslağı kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Hesabın kendi belge türleri: ekleme ve listeden kaldırma. */
function TypesDialog({ options, onClose }: { options: AckOptions; onClose(): void }) {
  const [name, setName] = useState('');
  const add = useAccountMutation((a, body: { name: string }) => a.post('/ack-documents/types', body), ['ack-options']);
  const remove = useAccountMutation((a, id: string) => a.delete(`/ack-documents/types/${id}`), ['ack-options']);
  return (
    <Dialog open onClose={add.isPending || remove.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Belge türleri')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={add.error ?? remove.error} />
        <Stack spacing={0.5} sx={{ mb: 2 }}>
          {options.types.map((t) => (
            <Stack key={t.id} direction="row" alignItems="center" justifyContent="space-between" sx={{ minHeight: 36 }}>
              <Typography>{t.name}</Typography>
              {t.builtIn ? (
                <Typography variant="body2" color="text.secondary">
                  {translate('Hazır tür')}
                </Typography>
              ) : (
                options.canManageTypes && (
                  <IconButton size="small" aria-label={translate('{name} türünü kaldır', { name: t.name })} onClick={() => remove.mutate(t.id)} disabled={remove.isPending}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                )
              )}
            </Stack>
          ))}
        </Stack>
        <Stack direction="row" spacing={1}>
          <TextField size="small" label={translate('Yeni tür adı')} value={name} onChange={(e) => setName(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 40 } }} />
          <Button variant="outlined" disabled={name.trim().length < 2 || add.isPending} onClick={() => add.mutate({ name: name.trim() }, { onSuccess: () => setName('') })}>
            {translate('Ekle')}
          </Button>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          {translate('Kaldırılan tür yeni belgelerde seçilemez; o türdeki belgeler türünü korur.')}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={add.isPending || remove.isPending}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
