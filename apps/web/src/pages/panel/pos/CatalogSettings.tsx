import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, Checkbox, Dialog, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '../../../components/common';
import type { MenuAdmin, MenuItem as Item } from '../../../lib/pos';
import { optionGroupPath } from '../../../lib/posOptionPages';
import { barcodeIndex } from './catalogBarcodes';

export function CloseForm({ onClose }: { onClose(): void }) {
  return <IconButton aria-label="Kapat" onClick={onClose} sx={{ float: 'right', mt: -1 }}><CloseIcon /></IconButton>;
}

export function useArchiveConfirm() {
  const [pending, set] = useState<{ name: string; run(): void }>();
  const ask = (name: string, run: () => void) => set({ name, run });
  const dialog = <ConfirmDialog open={!!pending} title="Arşivlensin mi?" confirmLabel="Arşivle"
    text={pending ? '“' + pending.name + '” arşive taşınacak. Arşivden geri alabilirsiniz.' : ''}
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
      <TextField select size="small" label="Etiket yazdır" value={label === null ? '' : String(label)}
        sx={{ minWidth: 160 }} slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
        onChange={e => setLabel(e.target.value ? e.target.value === 'true' : null)}>
        <MenuItem value="">Tanımsız</MenuItem><MenuItem value="true">Evet</MenuItem><MenuItem value="false">Hayır</MenuItem>
      </TextField>
      <Button variant="outlined" aria-expanded={open} onClick={() => setOpen(!open)}>Yazıcılar ({ids.length})</Button>
    </Stack>
    {open && <Stack spacing={1} sx={{ mt: 1 }}>
      <TextField size="small" label="Yazıcı ara" value={query} onChange={e => setQuery(e.target.value)} />
      <Stack direction="row" flexWrap="wrap">
        <Button disabled={!shown.length} onClick={() => setIds([...new Set([...ids, ...shown.map(p => p.id)])])}>Tümünü seç</Button>
        <Button onClick={() => setIds([])}>Temizle</Button>
        <Button onClick={() => setOpen(false)}>Yazıcıları kapat</Button>
      </Stack>
      <Box sx={{ maxHeight: 220, overflow: 'auto' }}>
        {!shown.length && <Typography variant="body2">Uygun yazıcı veya ekran bulunamadı.</Typography>}
        {shown.map(p => <FormControlLabel key={p.id} sx={{ display: 'flex', ml: 0 }} label={p.name}
          control={<Checkbox checked={ids.includes(p.id)} onChange={e => setIds(e.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} />} />)}
      </Box>
      <Typography variant="caption">Arama açıkken yalnız sonuçlar seçilir. İstasyon bağlantıları korunur.</Typography>
    </Stack>}
  </Box>;
  return { changes, fields };
}

export function BarcodeConflicts({ menu, onEdit, onClose }: { menu: MenuAdmin; onEdit(item: Item): void; onClose(): void }) {
  const conflicts = [...barcodeIndex(menu)].filter(([, owners]) => owners.length > 1);
  return <Dialog open onClose={onClose} fullWidth aria-labelledby="barcode-conflicts">
    <DialogTitle id="barcode-conflicts">
      <IconButton aria-label="Kataloğa dön" onClick={onClose}><ArrowBackIcon /></IconButton>
      Tekrarlanan barkodlar ({conflicts.length})
    </DialogTitle>
    <DialogContent>
      {!conflicts.length && <Alert severity="success">Tekrarlanan barkod yok.</Alert>}
      {conflicts.map(([code, owners]) => <Box key={code} sx={{ mb: 2 }}>
        <Typography fontWeight={600}>{code}</Typography>
        {owners.map(({ item, source, groupId }, i) => <Stack key={i} direction="row" flexWrap="wrap" alignItems="center" gap={1}>
          <Typography variant="body2">{source}</Typography>
          {item && <Button onClick={() => onEdit(item)}>{item.name} · Düzenle</Button>}
          {groupId && <Button component={Link} to={optionGroupPath(groupId)}>Porsiyona git</Button>}
        </Stack>)}
      </Box>)}
    </DialogContent>
  </Dialog>;
}
