/** Seçili seçim gruplarının ortak alanlarını ve sırasını tek kayıtta değiştirir. */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, MenuItem, Stack, TextField } from '@mui/material';
import { type ReactNode, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert } from '../../../components/common';
import { fmtNumber } from '../../../lib/format';
import type { OptionGroupAdmin } from '../../../lib/pos';
import { sortByName } from '../../../lib/posOptionPages';
import { POS_GROUPS_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useNarrow } from './common';
import { t } from '../../../i18n';

interface GroupSet {
  minSelect?: number;
  maxSelect?: number | null;
  allowRepeat?: boolean;
  prompt?: string | null;
  paused?: boolean;
  archived?: boolean;
}
interface BulkGroupResult {
  selected: number;
  changed: number;
  unchanged: number;
  moved: number;
}
const LIMITS = Array.from({ length: 10 }, (_, i) => i + 1);

/** Boş değer "Değiştirme": alan istekte hiç gitmez. */
function Choice({ label, value, onChange, children }: { label: string; value: string; onChange(v: string): void; children: ReactNode }) {
  return (
    <TextField select fullWidth label={label} value={value} onChange={(e) => onChange(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
      <MenuItem value="">{t('Değiştirme')}</MenuItem>
      {children}
    </TextField>
  );
}

export function BulkGroupDialog({ businessId, groups, onClose, onDone }: { businessId: string; groups: OptionGroupAdmin[]; onClose(): void; onDone(text: string): void }) {
  const narrow = useNarrow();
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [repeat, setRepeat] = useState('');
  const [paused, setPaused] = useState('');
  const [archived, setArchived] = useState('');
  const [asking, setAsking] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [reorder, setReorder] = useState(false);
  const save = useAccountMutation((api, body: { businessId: string; ids: string[]; reorder?: true; set?: GroupSet }) => api.post<BulkGroupResult>('/pos/option-groups/bulk', body), POS_GROUPS_INVALIDATE);

  const set: GroupSet = {
    ...(min && { minSelect: Number(min) }),
    ...(max && { maxSelect: Number(max) || null }),
    ...(repeat && { allowRepeat: repeat === '1' }),
    ...(asking && { prompt: prompt.trim() || null }),
    ...(paused && { paused: paused === '1' }),
    ...(archived && { archived: archived === '1' }),
  };
  const dirty = Object.keys(set).length > 0;
  const products = new Set(groups.flatMap((g) => g.items.map((i) => i.id))).size;
  const blocker = save.error instanceof ApiError ? (save.error.details as { groupName?: string } | undefined)?.groupName : undefined;
  const close = () => !save.isPending && onClose();
  const submit = () =>
    save.mutate(
      { businessId, ids: (reorder ? sortByName(groups, 'asc', (g) => g.name) : groups).map((g) => g.id), ...(reorder && { reorder: true as const }), ...(dirty && { set }) },
      {
        onSuccess: (r) =>
          onDone(
            r.changed && r.moved
              ? t('{adet} seçim grubu güncellendi, {sira} grubun sırası değişti.', { adet: fmtNumber(r.changed), sira: fmtNumber(r.moved) })
              : r.changed
                ? t('{adet} seçim grubu güncellendi.', { adet: fmtNumber(r.changed) })
                : r.moved
                  ? t('{adet} grubun sırası değişti.', { adet: fmtNumber(r.moved) })
                  : t('Seçili gruplar zaten böyle.'),
          ),
      },
    );

  return (
    <Dialog open onClose={close} maxWidth="sm" fullWidth fullScreen={narrow} aria-labelledby="pos-bulk-group-title">
      <DialogTitle id="pos-bulk-group-title">{t('{adet} seçim grubunu düzenle', { adet: fmtNumber(groups.length) })}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{t('Yalnız değiştirdiğiniz alanlar kaydedilir. Bir grup kurala uymazsa hiçbiri değişmez.')}</DialogContentText>
        <Box inert={save.isPending}>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <Choice label={t('En az seçim')} value={min} onChange={setMin}>
                <MenuItem value="0">{t('İsteğe bağlı')}</MenuItem>
                {LIMITS.map((n) => (
                  <MenuItem key={n} value={String(n)}>
                    {n}
                  </MenuItem>
                ))}
              </Choice>
              <Choice label={t('En çok seçim')} value={max} onChange={setMax}>
                <MenuItem value="0">{t('Sınırsız')}</MenuItem>
                {LIMITS.map((n) => (
                  <MenuItem key={n} value={String(n)}>
                    {n}
                  </MenuItem>
                ))}
              </Choice>
            </Stack>
            <Choice label={t('Aynı seçenek')} value={repeat} onChange={setRepeat}>
              <MenuItem value="1">{t('Birden çok kez seçilebilir')}</MenuItem>
              <MenuItem value="0">{t('Bir kez seçilebilir')}</MenuItem>
            </Choice>
            <Choice label={t('Satış ekranında')} value={paused} onChange={setPaused}>
              <MenuItem value="1">{t('Geçici kapat')}</MenuItem>
              <MenuItem value="0">{t('Satışa aç')}</MenuItem>
            </Choice>
            <Choice label={t('Arşiv')} value={archived} onChange={setArchived}>
              <MenuItem value="1">{t('Arşivle')}</MenuItem>
              <MenuItem value="0">{t('Arşivden çıkar')}</MenuItem>
            </Choice>
            {archived === '1' && products > 0 && <Alert severity="warning">{t('Bu gruplar {adet} üründe kullanılıyor; arşivlenince satış ekranında sorulmaz.', { adet: fmtNumber(products) })}</Alert>}
            <Box>
              <FormControlLabel control={<Checkbox checked={asking} onChange={(e) => setAsking(e.target.checked)} />} label={t('Soru metnini değiştir')} />
              {asking && <TextField fullWidth label={t('Soru metni')} value={prompt} onChange={(e) => setPrompt(e.target.value)} helperText={t('Boş: soru metni kaldırılır.')} slotProps={{ htmlInput: { maxLength: 120 } }} />}
            </Box>
            <FormControlLabel control={<Checkbox checked={reorder} onChange={(e) => setReorder(e.target.checked)} />} label={t('Seçilenleri ada göre sırala')} />
          </Stack>
        </Box>
        <Box sx={{ mt: 2 }}>
          {blocker && (
            <Alert severity="error" sx={{ mb: 1 }}>
              {t('"{ad}" grubu uygun değil, hiçbir grup değişmedi.', { ad: blocker })}
            </Alert>
          )}
          <ErrorAlert error={save.error} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={save.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" disabled={(!dirty && !reorder) || save.isPending} onClick={submit}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
