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
    if (!title.trim()) return 'Başlık yazın.';
    if (!body.trim()) return 'Duyuru metnini yazın.';
    if (audience === 'MEMBERS' && memberIds.length === 0) return 'En az bir kişi seçin.';
    if (m === 'schedule') {
      const iso = localInputToIso(scheduleAt);
      if (!iso) return 'Gönderim zamanını seçin.';
      if (new Date(iso).getTime() <= Date.now() + 60_000) return 'Gönderim zamanı ileri bir an olmalı.';
      if (opts && new Date(iso).getTime() > Date.now() + opts.limits.scheduleDays * 86_400_000) return `Duyuru en çok ${opts.limits.scheduleDays} gün ileriye zamanlanabilir.`;
    }
    if (m === 'send' && count && count.count === 0) return 'Bu hedef kitlede şu an kimse yok. Hedefi değiştirin ya da zamanlayın.';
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
          m === 'send' ? `Duyuru ${res.recipientCount} kişiye gönderildi.` : m === 'schedule' ? 'Duyuru zamanlandı.' : 'Taslak kaydedildi.',
        ),
      onSettled: () => setConfirmSend(false),
    });
  }

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{announcement ? 'Duyuruyu düzenle' : 'Yeni duyuru'}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={options.error} />
        <Stack spacing={2.25} sx={{ mt: 1 }}>
          {!announcement && (templates.data?.length ?? 0) > 0 && (
            <TextField select size="small" label="Şablondan başla" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <MenuItem value="">Şablon kullanma</MenuItem>
              {templates.data!.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField
            label="Başlık"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            slotProps={{ htmlInput: { maxLength: opts?.limits.title ?? 120 } }}
            helperText={`${title.length} / ${opts?.limits.title ?? 120}`}
          />
          <TextField
            label="Metin"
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
              Görsel
            </Typography>
            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
              {preview ? (
                <Box component="img" src={preview} alt="Duyuru görseli" sx={{ maxHeight: 120, maxWidth: 220, borderRadius: 1, border: '1px solid', borderColor: 'divider' }} />
              ) : (
                (file || (announcement?.hasImage && !removeImage) || (template?.hasImage && !removeImage)) && (
                  <Typography variant="body2" color="text.secondary">
                    Görsel ekli
                  </Typography>
                )
              )}
              <Button variant="outlined" size="small" startIcon={<ImageIcon />} onClick={() => fileInput.current?.click()}>
                {file || (announcement?.hasImage && !removeImage) || (template?.hasImage && !removeImage) ? 'Görseli değiştir' : 'Görsel ekle'}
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
                  Görseli kaldır
                </Button>
              )}
              <input
                ref={fileInput}
                type="file"
                hidden
                accept="image/jpeg,image/png,image/webp"
                aria-label="Görsel dosyası"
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
              JPG, PNG ya da WebP, en fazla 5 MB.
            </Typography>
          </Box>

          <Box>
            <Typography fontWeight={600}>Kime gidecek?</Typography>
            <RadioGroup value={audience} onChange={(e) => setAudience(e.target.value as AnnouncementAudience)} aria-label="Hedef kitle">
              {(['ALL', 'MEMBERS', 'ON_SHIFT', 'CLOCKED_IN'] as AnnouncementAudience[]).map((a) => (
                <Box key={a}>
                  <FormControlLabel value={a} control={<Radio />} label={AUDIENCE_LABEL[a]} />
                  <Typography variant="body2" color="text.secondary" sx={{ ml: 4, mt: -0.75 }}>
                    {AUDIENCE_HELP[a]}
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
            noOptionsText="Şube yok"
            renderInput={(params) => (
              <TextField
                {...params}
                label="Şubeler"
                helperText={branchIds.length ? undefined : opts?.accountScope ? 'Boş bırakırsanız bütün şubeler.' : 'Boş bırakırsanız sorumlu olduğunuz bütün şubeler.'}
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
              noOptionsText="Kişi yok"
              renderInput={(params) => <TextField {...params} label="Kişiler" />}
            />
          )}
          <Alert severity={count && count.count === 0 ? 'warning' : 'info'} icon={false}>
            {countError
              ? 'Kişi sayısı hesaplanamadı.'
              : count === null
                ? 'Kişi sayısı hesaplanıyor…'
                : count.count === 0
                  ? audience === 'ON_SHIFT'
                    ? 'Bugün bu şubelerde vardiyası olan kimse yok. Zamanlarsanız gönderim günü yeniden bakılır.'
                    : audience === 'CLOCKED_IN'
                      ? 'Şu an bu şubelerde mesaide kimse yok. Zamanlarsanız gönderim anında yeniden bakılır.'
                      : 'Bu seçimle duyuru kimseye gitmez.'
                  : `Şu an ${count.count} kişiye gider${count.names.length ? `: ${count.names.join(', ')}${count.count > count.names.length ? ' ve diğerleri' : ''}` : ''}.`}
          </Alert>

          <Box>
            <Typography fontWeight={600} sx={{ mb: 0.5 }}>
              Zamanla (isteğe bağlı)
            </Typography>
            <TextField
              size="small"
              type="datetime-local"
              label="Gönderim zamanı"
              value={scheduleAt}
              onChange={(e) => setScheduleAt(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              helperText="Seçerseniz duyuru o an gönderilir; o zamana kadar düzenleyebilir ya da zamanlamayı kaldırabilirsiniz."
            />
          </Box>
          {formError && <Alert severity="warning">{formError}</Alert>}
          {confirmSend && (
            <Alert severity="info">
              Duyuru şimdi {count?.count ?? 0} kişiye gönderilecek ve telefonlarına bildirim gidecek. Gönderilen duyuru değiştirilemez. Onaylamak için yeniden "Şimdi gönder"e basın.
            </Alert>
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button onClick={() => run('draft')} disabled={save.isPending}>
          {mode === 'draft' && save.isPending ? 'Kaydediliyor…' : 'Taslak olarak kaydet'}
        </Button>
        {scheduleAt ? (
          <Button variant="contained" onClick={() => run('schedule')} disabled={save.isPending}>
            Zamanla
          </Button>
        ) : (
          <Button variant="contained" onClick={() => run('send')} disabled={save.isPending}>
            Şimdi gönder
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
