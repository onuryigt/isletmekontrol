import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, Checkbox, Dialog, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '../../../components/common';
import type { MenuAdmin, MenuItem as Item } from '../../../lib/pos';
import { optionGroupPath } from '../../../lib/posOptionPages';
import { barcodeIndex } from './catalogBarcodes';
import { t } from '../../../i18n';

export function CloseForm({ onClose, disabled }: { onClose(): void; disabled?: boolean }) {
  return <IconButton aria-label={t('Kapat')} onClick={onClose} disabled={disabled} sx={{ float: 'right', mt: -1 }}><CloseIcon /></IconButton>;
}

export function useArchiveConfirm() {
  const [pending, set] = useState<{ name: string; run(): void }>();
  const ask = (name: string, run: () => void) => set({ name, run });
  const dialog = <ConfirmDialog open={!!pending} title={t('Arşivlensin mi?')} confirmLabel={t('Arşivle')}
    text={pending ? '“' + pending.name + t('” arşive taşınacak. Arşivden geri alabilirsiniz.') : ''}
    onClose={() => set(undefined)} onConfirm={() => { pending?.run(); set(undefined); }} />;
  return { ask, dialog };
}

export function useCatalogSettings(menu: MenuAdmin, initial?: { printerIds?: string[]; printLabel?: boolean | null } | null) {
  const [ids, setIds] = useState(initial?.printerIds ?? []);
  const [label, setLabel] = useState(initial?.printLabel ?? null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const printers = (menu.printers ?? []).map(p => ({
    id: p.id, name: [menu.branches.find(b => b.id === p.branchId)?.name, p.name, p.kind === 'KDS' ? 'KDS' : ''].filter(Boolean).join(' · '),
  }));
  const shown = printers.filter(p => p.name.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr')));
  const before = initial?.printerIds ?? [];
  const changes = {
    ...(label !== (initial?.printLabel ?? null) && { printLabel: label }),
    ...(ids.length !== before.length || ids.some(id => !before.includes(id)) ? { printerIds: ids } : {}),
  };
  const fields = <Box>
    <Stack direction="row" gap={1} flexWrap="wrap">
      <TextField select size="small" label={t('Etiket yazdır')} value={label === null ? '' : String(label)}
        sx={{ minWidth: 160 }} slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
        onChange={e => setLabel(e.target.value ? e.target.value === 'true' : null)}>
        <MenuItem value="">{t('Tanımsız')}</MenuItem><MenuItem value="true">{t('Evet')}</MenuItem><MenuItem value="false">{t('Hayır')}</MenuItem>
      </TextField>
      <Button variant="outlined" aria-expanded={open} onClick={() => setOpen(!open)}>{t('Yazıcılar ({adet})', { adet: ids.length })}</Button>
    </Stack>
    {open && <Stack spacing={1} sx={{ mt: 1 }}>
      <TextField size="small" label={t('Yazıcı ara')} value={query} onChange={e => setQuery(e.target.value)} />
      <Stack direction="row" flexWrap="wrap">
        <Button disabled={!shown.length} onClick={() => setIds([...new Set([...ids, ...shown.map(p => p.id)])])}>{t('Tümünü seç')}</Button>
        <Button onClick={() => setIds([])}>{t('Temizle')}</Button>
        <Button onClick={() => setOpen(false)}>{t('Yazıcıları kapat')}</Button>
      </Stack>
      <Box sx={{ maxHeight: 220, overflow: 'auto' }}>
        {!shown.length && <Typography variant="body2">{t('Uygun yazıcı veya ekran bulunamadı.')}</Typography>}
        {shown.map(p => <FormControlLabel key={p.id} sx={{ display: 'flex', ml: 0 }} label={p.name}
          control={<Checkbox checked={ids.includes(p.id)} onChange={e => setIds(e.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} />} />)}
      </Box>
      <Typography variant="caption">{t('Arama açıkken yalnız sonuçlar seçilir. İstasyon bağlantıları korunur.')}</Typography>
    </Stack>}
  </Box>;
  return { changes, fields, value: { ids, label }, restore: (v: { ids: string[]; label: boolean | null }) => { setIds(v.ids); setLabel(v.label); } };
}

export function BarcodeConflicts({ menu, onEdit, onClose }: { menu: MenuAdmin; onEdit(item: Item): void; onClose(): void }) {
  const conflicts = [...barcodeIndex(menu)].filter(([, owners]) => owners.length > 1);
  return <Dialog open onClose={onClose} fullWidth aria-labelledby="barcode-conflicts">
    <DialogTitle id="barcode-conflicts">
      <IconButton aria-label={t('Kataloğa dön')} onClick={onClose}><ArrowBackIcon /></IconButton>
      {t('Tekrarlanan barkodlar ({adet})', { adet: conflicts.length })}
    </DialogTitle>
    <DialogContent>
      {!conflicts.length && <Alert severity="success">{t('Tekrarlanan barkod yok.')}</Alert>}
      {conflicts.map(([code, owners]) => <Box key={code} sx={{ mb: 2 }}>
        <Typography fontWeight={600}>{code}</Typography>
        {owners.map(({ item, source, groupId }, i) => <Stack key={i} direction="row" flexWrap="wrap" alignItems="center" gap={1}>
          <Typography variant="body2">{source}</Typography>
          {item && <Button onClick={() => onEdit(item)}>{t('{urun} · Düzenle', { urun: item.name })}</Button>}
          {groupId && <Button component={Link} to={optionGroupPath(groupId)}>{t('Porsiyona git')}</Button>}
        </Stack>)}
      </Box>)}
    </DialogContent>
  </Dialog>;
}
