/**
 * Bulunduğu ekrandan çıkmadan görev verme: başlık ve ayrıntı dolu gelir,
 * yönetici kişiyi seçer. Bütün seçenekler Görevler sayfasındadır.
 */
import TaskIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, MenuItem, Stack, Switch, TextField, type Theme, useMediaQuery } from '@mui/material';
import { type FormEvent, useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t, plainText } from '../i18n';
import { can } from '../lib/permissions';
import { useAccountMutation, useBranchStaff, useOnce } from '../lib/queries';
import { useSafePost } from '../lib/safePost';
import { useAccess } from '../lib/session';
import { ErrorAlert, useSteadyClose } from './common';

export interface QuickTaskProps {
  branchId: string;
  title: string;
  description?: string;
  urgent?: boolean;
  /** Aynı satırda birkaç düğme varsa ekran okuyucuya hangi iş olduğunu söyler. */
  about?: string;
  /** Görev açıldıktan sonraki adım, ör. devir işini listeden düşürmek; seçim kişide kalır. */
  after?: { label: string; run(): Promise<unknown> };
  /** Görev bir kayda bağlanacaksa başka adrese gider; `refresh` o kaydı gösteren listelerdir. */
  send?: { path: string; wrap(task: object): object; refresh: string[] };
}

const TEAM = 'team';
const TITLE_MAX = 160;
const TEXT_MAX = 2000;
const fit = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** Açılmış görevin seçilen son zamanı: cihazın saatiyle o günün sonu. */
const endOf = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(23, 59, 0, 0); return d.toISOString(); };

/** `onOpen` verilirse pencereyi çağıran çizer: satır listeden düşse de açık kalır. */
export function QuickTaskButton({ onOpen, ...props }: QuickTaskProps & { onOpen?(): void }) {
  const { data: access } = useAccess();
  const [open, setOpen] = useState(false);
  if (!can(access, 'TASK_MANAGE')) return null;
  return <>
    <Button size="small" startIcon={<TaskIcon />} onClick={onOpen ?? (() => setOpen(true))} aria-label={props.about ? t('Görev ver: {is}', { is: props.about }) : undefined} sx={{ minHeight: 44, flexShrink: 0, marginInlineStart: -0.625 }}>
      {t('Görev ver')}
    </Button>
    {open && <QuickTaskDialog {...props} onClose={() => setOpen(false)} />}
  </>;
}

export function QuickTaskDialog({ branchId, after, send, onClose, ...props }: QuickTaskProps & { onClose(): void }) {
  const start = { ...props, title: plainText(props.title), description: props.description && plainText(props.description) };
  const id = useId();
  const fullScreen = useMediaQuery((x: Theme) => x.breakpoints.down('sm'));
  const [title, setTitle] = useState(fit(start.title, TITLE_MAX));
  // Başlığa sığmayan işin tamamı açıklamadadır.
  const [description, setDescription] = useState(fit([start.title.length > TITLE_MAX ? start.title : '', start.description].filter(Boolean).join('\n\n'), TEXT_MAX));
  // Kendiliğinden herkese gitmesin: kasa farkı gibi bir iş yanlışlıkla bütün ekibe duyurulmaz.
  const [who, setWho] = useState('');
  const [due, setDue] = useState('');
  const [urgent, setUrgent] = useState(!!start.urgent);
  const [follow, setFollow] = useState(!!after);
  const [made, setMade] = useState(false);
  const [followError, setFollowError] = useState<unknown>(null);
  const staff = useBranchStaff(branchId);
  const safe = useSafePost();
  const save = useAccountMutation((api, body: object) => (send ? api.post(send.path, send.wrap(body)) : safe.post(api, '/tasks', body)), ['tasks', ...(send?.refresh ?? [])]);
  const once = useOnce(save);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();                           // altındaki formu göndermesin
    once({
      branchId, title: title.trim(), urgent,
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(who !== TEAM ? { targetKind: 'PERSON', assignees: [{ membershipId: who, notify: true }] } : {}),
      ...(due ? { dueAt: endOf(Number(due)) } : {}),
    }, () => {
      setMade(true);
      if (after && follow) after.run().catch(setFollowError);
    });
  };

  const steady = useSteadyClose(true, onClose);
  return (
    <Dialog open onClose={save.isPending ? undefined : steady} fullWidth maxWidth="sm" fullScreen={fullScreen} aria-labelledby={id}>
      <DialogTitle id={id}>{t('Görev ver')}</DialogTitle>
      {made ? <>
        <DialogContent>
          <Alert severity="success">{t('Görev açıldı.')} <Link component={RouterLink} to="/panel/gorevler">{t('Görevlere git')}</Link></Alert>
          <ErrorAlert error={followError} />
        </DialogContent>
        <DialogActions><Button onClick={onClose}>{t('Kapat')}</Button></DialogActions>
      </> : (
        <form onSubmit={submit} style={{ display: 'contents' }}>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              <TextField label={t('Başlık')} value={title} onChange={(e) => setTitle(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: TITLE_MAX } }} />
              <TextField select label={t('Kime')} value={who} onChange={(e) => setWho(e.target.value)} fullWidth slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="" disabled>{t('Seçin')}</MenuItem>
                <MenuItem value={TEAM}>{t('Şubedeki herkes')}</MenuItem>
                {(staff.data ?? []).map((p) => <MenuItem key={p.membershipId} value={p.membershipId}>{p.fullName} · {p.roleName}</MenuItem>)}
              </TextField>
              <ErrorAlert error={staff.error} onRetry={() => void staff.refetch()} />
              <TextField select label={t('Son zaman')} value={due} onChange={(e) => setDue(e.target.value)} fullWidth slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">{t('Son zaman yok')}</MenuItem>
                <MenuItem value="0">{t('Bugün')}</MenuItem>
                <MenuItem value="1">{t('Yarın')}</MenuItem>
                <MenuItem value="7">{t('Bir hafta içinde')}</MenuItem>
              </TextField>
              <TextField label={t('Açıklama')} helperText={t('Görevi alan kişi bu yazıyı görür.')} value={description} onChange={(e) => setDescription(e.target.value)} multiline minRows={2} maxRows={8} fullWidth slotProps={{ htmlInput: { maxLength: TEXT_MAX } }} />
              <FormControlLabel control={<Switch checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />} label={t('Acil')} sx={{ minHeight: 44 }} />
              {after && <FormControlLabel control={<Switch checked={follow} onChange={(e) => setFollow(e.target.checked)} />} label={after.label} sx={{ minHeight: 44 }} />}
              <ErrorAlert error={save.error} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button color="inherit" onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={save.isPending || title.trim().length < 2 || !who}>{t('Görevi ver')}</Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}
