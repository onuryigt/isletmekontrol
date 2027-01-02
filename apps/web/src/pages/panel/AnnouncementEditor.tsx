/**
 * Duyuru hazırlama penceresi (42. aşama): başlık, metin, görsel, hedef
 * kitle (herkes, seçili kişiler, o gün vardiyası olanlar), şablondan
 * başlama; taslak olarak kaydetme, hemen gönderme ya da zamanlama.
 */
import ImageIcon from '@mui/icons-material/ImageOutlined';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ErrorAlert } from '../../components/common';
import {
  AUDIENCE_HELP,
  AUDIENCE_LABEL,
  type AnnouncementAudience,
  type AnnouncementDetail,
  imageProblem,
  isoToLocalInput,
  localInputToIso,
  NOTICE_INVALIDATE,
  useAnnouncementOptions,
  useAnnouncementTemplates,
  useAuthImage,
} from '../../lib/notices';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { t as translate } from '../../i18n';

type Mode = 'draft' | 'send' | 'schedule';

export function AnnouncementEditor({
  announcement,
  templateId: initialTemplate,
  onClose,
  onSaved,
}: {
  announcement?: AnnouncementDetail;
  templateId?: string;
  onClose(): void;
  onSaved(id: string, message: string): void;
}) {
  const options = useAnnouncementOptions();
  const templates = useAnnouncementTemplates(false, !announcement);
  const { api } = useSession();
  const opts = options.data;
  const canSend = opts?.canSend !== false;
  const [title, setTitle] = useState(announcement?.title ?? '');
  const [body, setBody] = useState(announcement?.body ?? '');
  const [audience, setAudience] = useState<AnnouncementAudience>(announcement?.audience ?? 'ALL');
  const [branchIds, setBranchIds] = useState<string[]>(announcement?.branchIds ?? []);
  const [memberIds, setMemberIds] = useState<string[]>(announcement?.memberIds ?? []);
  const [templateId, setTemplateId] = useState(initialTemplate ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [scheduleAt, setScheduleAt] = useState(announcement?.sendAt ? isoToLocalInput(announcement.sendAt) : '');
  const [mode, setMode] = useState<Mode | null>(null);
  const [confirmSend, setConfirmSend] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const template = (templates.data ?? []).find((t) => t.id === templateId) ?? null;
  const existingImage = useAuthImage(announcement?.hasImage && !removeImage && !file ? `/announcements/${announcement.id}/image` : null, announcement?.updatedAt);
  const templateImage = useAuthImage(!announcement && template?.hasImage && !file && !removeImage ? `/announcements/templates/${template.id}/image` : null, template?.updatedAt);
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') {
      setLocalPreview(null);
      return;
    }
    const u = URL.createObjectURL(file);
    setLocalPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const preview = localPreview ?? existingImage ?? templateImage;

  // Şablon seçilince başlık, metin ve hedef kitle doldurulur.
  useEffect(() => {
    if (!template || announcement) return;
    setTitle(template.title);
    setBody(template.body);
    setAudience(template.audience);
    setRemoveImage(false);
  }, [template, announcement]);

  // Canlı kişi sayısı.
  const audienceKey = useDebounced(JSON.stringify({ audience, branchIds, memberIds }), 300);
  const [count, setCount] = useState<{ count: number; names: string[] } | null>(null);
  const [countError, setCountError] = useState<unknown>(null);
  useEffect(() => {
    const a = JSON.parse(audienceKey) as { audience: AnnouncementAudience; branchIds: string[]; memberIds: string[] };
    if (a.audience === 'MEMBERS' && a.memberIds.length === 0) {
      setCount({ count: 0, names: [] });
      return;
    }
    let live = true;
    api
      .post<{ count: number; names: string[] }>('/announcements/audience-preview', { audience: a.audience, branchIds: a.branchIds, memberIds: a.audience === 'MEMBERS' ? a.memberIds : undefined })
      .then((r) => live && (setCount(r), setCountError(null)))
      .catch((e) => live && (setCount(null), setCountError(e)));
    return () => {
      live = false;
    };
  }, [audienceKey, api]);

  const branches = opts?.branches ?? [];
  const people = useMemo(() => {
    const list = opts?.people ?? [];
    if (!branchIds.length) return list;
    return list.filter((p) => p.allBranches || p.branchIds.some((id) => branchIds.includes(id)) || memberIds.includes(p.id));
  }, [opts, branchIds, memberIds]);

  const save = useAccountMutation(async (a, m: Mode) => {
    const payload = { title: title.trim(), body: body.trim(), audience, branchIds, memberIds: audience === 'MEMBERS' ? memberIds : [] };
    const saved = announcement
      ? await a.put<AnnouncementDetail>(`/announcements/${announcement.id}`, payload)
      : await a.post<AnnouncementDetail>('/announcements', { ...payload, templateId: templateId || undefined, templateImage: templateId ? !removeImage && !file : undefined });
    if (file) {
      const form = new FormData();
      form.append('file', file);
      await a.upload(`/announcements/${saved.id}/image`, form);
    } else if (removeImage && announcement?.hasImage) {
      await a.delete(`/announcements/${saved.id}/image`);
    }
    if (m === 'send') return a.post<AnnouncementDetail>(`/announcements/${saved.id}/send`, {});
    if (m === 'schedule') return a.post<AnnouncementDetail>(`/announcements/${saved.id}/send`, { sendAt: localInputToIso(scheduleAt) });
    return saved;
  }, NOTICE_INVALIDATE);

  function validate(m: Mode): string | null {
    if (!title.trim()) return translate('Başlık yazın.');
    if (!body.trim()) return translate('Duyuru metnini yazın.');
    if (audience === 'MEMBERS' && memberIds.length === 0) return translate('En az bir kişi seçin.');
    if (m === 'schedule') {
      const iso = localInputToIso(scheduleAt);
      if (!iso) return translate('Gönderim zamanını seçin.');
      if (new Date(iso).getTime() <= Date.now() + 60_000) return translate('Gönderim zamanı ileri bir an olmalı.');
      if (opts && new Date(iso).getTime() > Date.now() + opts.limits.scheduleDays * 86_400_000) return translate('Duyuru en çok {scheduleDays} gün ileriye zamanlanabilir.', { scheduleDays: opts.limits.scheduleDays });
    }
    if (m === 'send' && count && count.count === 0) return translate('Bu hedef kitlede şu an kimse yok. Hedefi değiştirin ya da zamanlayın.');
    return null;
  }

  function run(m: Mode) {
    const problem = validate(m);
    setFormError(problem);
    if (problem) return;
    if (m === 'send' && !confirmSend) {
      setConfirmSend(true);
      return;
    }
    setMode(m);
    save.mutate(m, {
      onSuccess: (res) =>
        onSaved(
          res.id,
          m === 'send' ? translate('Duyuru {recipientCount} kişiye gönderildi.', { recipientCount: res.recipientCount }) : m === 'schedule' ? translate('Duyuru zamanlandı.') : translate('Taslak kaydedildi.'),
        ),
      onSettled: () => setConfirmSend(false),
    });
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{announcement ? translate('Duyuruyu düzenle') : translate('Yeni duyuru')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={options.error} />
        <Stack spacing={2.25} sx={{ mt: 1 }}>
          {!announcement && (templates.data?.length ?? 0) > 0 && (
            <TextField select size="small" label={translate('Şablondan başla')} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <MenuItem value="">{translate('Şablon kullanma')}</MenuItem>
              {templates.data!.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField
            label={translate('Başlık')}
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            slotProps={{ htmlInput: { maxLength: opts?.limits.title ?? 120 } }}
            helperText={`${title.length} / ${opts?.limits.title ?? 120}`}
          />
          <TextField
            label={translate('Metin')}
            required
            multiline
            minRows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            slotProps={{ htmlInput: { maxLength: opts?.limits.body ?? 2000 } }}
            helperText={`${body.length} / ${opts?.limits.body ?? 2000}`}
          />

          <Box>
            <Typography fontWeight={600} sx={{ mb: 0.5 }}>
              {translate('Görsel')}
            </Typography>
            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
              {preview ? (
                <Box component="img" src={preview} alt={translate('Duyuru görseli')} sx={{ maxHeight: 120, maxWidth: 220, borderRadius: 1, border: '1px solid', borderColor: 'divider' }} />
              ) : (
                (file || (announcement?.hasImage && !removeImage) || (template?.hasImage && !removeImage)) && (
                  <Typography variant="body2" color="text.secondary">
                    {translate('Görsel ekli')}
                  </Typography>
                )
              )}
              <Button variant="outlined" size="small" startIcon={<ImageIcon />} onClick={() => fileInput.current?.click()}>
                {file || (announcement?.hasImage && !removeImage) || (template?.hasImage && !removeImage) ? translate('Görseli değiştir') : translate('Görsel ekle')}
              </Button>
              {(file || (announcement?.hasImage && !removeImage) || (template?.hasImage && !removeImage)) && (
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => {
                    setFile(null);
                    setRemoveImage(true);
                  }}
                >
                  {translate('Görseli kaldır')}
                </Button>
              )}
              <input
                ref={fileInput}
                type="file"
                hidden
                accept="image/jpeg,image/png,image/webp"
                aria-label={translate('Görsel dosyası')}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  const problem = imageProblem(f);
                  setFormError(problem);
                  if (!problem) {
                    setFile(f);
                    setRemoveImage(false);
                  }
                }}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {translate('JPG, PNG ya da WebP, en fazla 5 MB.')}
            </Typography>
          </Box>

          <Box>
            <Typography fontWeight={600}>{translate('Kime gidecek?')}</Typography>
            <RadioGroup value={audience} onChange={(e) => setAudience(e.target.value as AnnouncementAudience)} aria-label={translate('Hedef kitle')}>
              {(['ALL', 'MEMBERS', 'ON_SHIFT', 'CLOCKED_IN'] as AnnouncementAudience[]).map((a) => (
                <Box key={a}>
                  <FormControlLabel value={a} control={<Radio />} label={translate(AUDIENCE_LABEL[a])} />
                  <Typography variant="body2" color="text.secondary" sx={{ ml: 4, mt: -0.75 }}>
                    {translate(AUDIENCE_HELP[a])}
                  </Typography>
                </Box>
              ))}
            </RadioGroup>
          </Box>
          <Autocomplete
            multiple
            size="small"
            options={branches}
            value={branches.filter((b) => branchIds.includes(b.id))}
            onChange={(_, next) => setBranchIds(next.map((b) => b.id))}
            getOptionLabel={(b) => `${b.businessName} › ${b.name}`}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            disableCloseOnSelect
            noOptionsText={translate('Şube yok')}
            renderInput={(params) => (
              <TextField
                {...params}
                label={translate('Şubeler')}
                helperText={branchIds.length ? undefined : opts?.accountScope ? translate('Boş bırakırsanız bütün şubeler.') : translate('Boş bırakırsanız sorumlu olduğunuz bütün şubeler.')}
              />
            )}
          />
          {audience === 'MEMBERS' && (
            <Autocomplete
              multiple
              size="small"
              options={people}
              value={(opts?.people ?? []).filter((p) => memberIds.includes(p.id))}
              onChange={(_, next) => setMemberIds(next.map((p) => p.id))}
              getOptionLabel={(p) => `${p.name} (${p.roleName})`}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              disableCloseOnSelect
              noOptionsText={translate('Kişi yok')}
              renderInput={(params) => <TextField {...params} label={translate('Kişiler')} />}
            />
          )}
          <Alert severity={count && count.count === 0 ? 'warning' : 'info'} icon={false}>
            {countError
              ? translate('Kişi sayısı hesaplanamadı.')
              : count === null
                ? translate('Kişi sayısı hesaplanıyor…')
                : count.count === 0
                  ? audience === 'ON_SHIFT'
                    ? translate('Bugün bu şubelerde vardiyası olan kimse yok. Zamanlarsanız gönderim günü yeniden bakılır.')
                    : audience === 'CLOCKED_IN'
                      ? translate('Şu an bu şubelerde mesaide kimse yok. Zamanlarsanız gönderim anında yeniden bakılır.')
                      : translate('Bu seçimle duyuru kimseye gitmez.')
                  : !count.names.length ? translate('Şu an {n} kişiye gider.', { n: count.count }) : count.count > count.names.length ? translate('Şu an {n} kişiye gider: {kisiler} ve diğerleri.', { n: count.count, kisiler: count.names.join(', ') }) : translate('Şu an {n} kişiye gider: {kisiler}.', { n: count.count, kisiler: count.names.join(', ') })}
          </Alert>

          {canSend ? <Box>
            <Typography fontWeight={600} sx={{ mb: 0.5 }}>
              {translate('Zamanla (isteğe bağlı)')}
            </Typography>
            <TextField
              size="small"
              type="datetime-local"
              label={translate('Gönderim zamanı')}
              value={scheduleAt}
              onChange={(e) => setScheduleAt(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              helperText={translate('Seçerseniz duyuru o an gönderilir; o zamana kadar düzenleyebilir ya da zamanlamayı kaldırabilirsiniz.')}
            />
          </Box> : <Alert severity="info">{translate('Duyuru gönderme yetkiniz yok. Taslağı kaydedin; gönderme yetkisi olan biri gönderir.')}</Alert>}
          {formError && <Alert severity="warning">{formError}</Alert>}
          {confirmSend && (
            <Alert severity="info">
              {translate('Duyuru şimdi {n} kişiye gönderilecek ve telefonlarına bildirim gidecek. Kime gittiği sonradan değiştirilemez. Onaylamak için yeniden "Şimdi gönder"e basın.', { n: count?.count ?? 0 })}
            </Alert>
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button onClick={() => run('draft')} disabled={save.isPending}>
          {mode === 'draft' && save.isPending ? translate('Kaydediliyor…') : translate('Taslak olarak kaydet')}
        </Button>
        {!canSend ? null : scheduleAt ? (
          <Button variant="contained" onClick={() => run('schedule')} disabled={save.isPending}>
            {translate('Zamanla')}
          </Button>
        ) : (
          <Button variant="contained" onClick={() => run('send')} disabled={save.isPending}>
            {translate('Şimdi gönder')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
