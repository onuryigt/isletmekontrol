import { Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import type { NotePresetAdmin } from '../../../lib/pos';
import { POS_NOTES_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';

type Opt = { id: string; name: string };

/**
 * Hazır notun kapsamı (u-sadakat-qr 9): not yalnız seçilen kategorilerde
 * (alt kategoriler dahil) ya da ürünlerde çıkar. İkisi de boşsa her üründe.
 */
export function NoteScopeDialog({ note, items, categories, onClose }: { note: NotePresetAdmin; items: Opt[]; categories: Opt[]; onClose(): void }) {
  const pick = (all: Opt[], ids: string[] | undefined) => all.filter((o) => ids?.includes(o.id));
  const [cats, setCats] = useState<Opt[]>(pick(categories, note.categoryIds));
  const [prods, setProds] = useState<Opt[]>(pick(items, note.itemIds));
  const save = useAccountMutation((api) => api.patch(`/pos/note-presets/${note.id}`, { categoryIds: cats.map((c) => c.id), itemIds: prods.map((p) => p.id) }), POS_NOTES_INVALIDATE);
  const all = !cats.length && !prods.length;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="not-kapsam-baslik">
      <DialogTitle id="not-kapsam-baslik">"{note.text}" · Nerede görünsün?</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">Kategori ya da ürün seçerseniz not satış ekranında yalnız onlarda çıkar; alt kategoriler de kapsanır. Adisyon geneli notunda yalnız kapsamsız notlar görünür.</Typography>
          <Autocomplete multiple options={categories} value={cats} getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
            onChange={(_, v) => { save.reset(); setCats(v.slice(0, 200)); }} renderInput={(p) => <TextField {...p} label="Kategoriler" />} />
          <Autocomplete multiple options={items} value={prods} getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
            onChange={(_, v) => { save.reset(); setProds(v.slice(0, 200)); }} renderInput={(p) => <TextField {...p} label="Ürünler" />} />
          <Alert severity="info" role="status">{all ? 'Kapsam boş: not her üründe görünür.' : `Not ${cats.length} kategori ve ${prods.length} üründe görünür.`}</Alert>
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Kaydet</Button>
      </DialogActions>
    </Dialog>
  );
}
