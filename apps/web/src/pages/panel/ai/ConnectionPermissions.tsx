/** Dış asistanın okuyacağı veri grupları ve yazabileceği araçlar (docs/sozlesme/dis-asistan-izinleri.md). */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, FormGroup, Stack, TextField, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t, tx } from '../../../i18n';
import { AI_INVALIDATE, type AiCategory, type AiConnection, type AiWriteTool, CATEGORY_LABEL, type WriteKind } from '../../../lib/ai';
import { useAccountMutation } from '../../../lib/queries';

/** Sunucudaki açıklama asistana yazılmıştır (alan adları, biçimler); kişiye bunlar gösterilir. */
const TOOL_HELP: Partial<Record<WriteKind, string>> = {
  INVOICE_DRAFT: tx('Alış ya da satış faturasını taslak kaydeder; cari bakiye ve stok değişmez.'),
  COLLECTION_DRAFT: tx('Alınan ödemeyi taslak kaydeder; cari bakiye ve kasa değişmez.'),
  PARTY_CREATE: tx('Yeni müşteri ya da tedarikçi kartı önerir.'),
  PARTY_UPDATE: tx('Müşteri ya da tedarikçi kartında değişiklik önerir.'),
  SHIFT_DRAFT: tx('Taslak vardiya planına vardiya ekler; personele duyurulmaz.'),
  LINE_MATCH: tx('Faturadaki ürün adını stok kartına bağlayan kuralı önerir.'),
  STOCK_ITEM: tx('Eksik stok kartını önerir; miktar ve maliyet yazmaz.'),
};

export interface CategoryPick { all: boolean; cats: AiCategory[] }
export const NO_CATEGORY: CategoryPick = { all: false, cats: [] };
export const hasCategory = (v: CategoryPick) => v.all || v.cats.length > 0;
/** Seçim her zaman açıkça gider; sunucu boş seçimi "hepsi" saymasın. */
export const categoryBody = (v: CategoryPick) => (v.all ? { allCategories: true } : { categories: v.cats });

export function CategoryChoice({ options, value, onChange }: { options: AiCategory[]; value: CategoryPick; onChange(v: CategoryPick): void }) {
  const id = useId();
  return (
    <Box role="group" aria-labelledby={id}>
      <Typography id={id} variant="subtitle2">{t('Erişilebilecek veri grupları')}</Typography>
      <FormGroup>
        {options.map((c) => (
          <FormControlLabel key={c} label={t(CATEGORY_LABEL[c])} control={
            <Checkbox checked={value.all || value.cats.includes(c)} disabled={value.all}
              onChange={(e) => onChange({ all: false, cats: e.target.checked ? [...value.cats, c] : value.cats.filter((x) => x !== c) })} />} />
        ))}
        <FormControlLabel label={t('Bütün gruplar')} control={<Checkbox checked={value.all} onChange={(e) => onChange({ ...value, all: e.target.checked })} />} />
      </FormGroup>
      <Typography variant="caption" color="text.secondary">{t('En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.')}</Typography>
    </Box>
  );
}

export function WriteToolChoice({ tools, value, onChange }: { tools: AiWriteTool[]; value: string[]; onChange(v: string[]): void }) {
  const id = useId();
  if (!tools.length) return null;
  return (
    <Box role="group" aria-labelledby={id}>
      <Typography id={id} variant="subtitle2">{t('Yazabileceği işlemler (isteğe bağlı)')}</Typography>
      <FormGroup>
        {tools.map((w) => (
          <Box key={w.name} sx={{ mb: 0.5 }}>
            <FormControlLabel label={w.title} control={
              <Checkbox checked={value.includes(w.name)} slotProps={{ input: { 'aria-describedby': id + w.name } }}
                onChange={(e) => onChange(e.target.checked ? [...value, w.name] : value.filter((x) => x !== w.name))} />} />
            <Typography id={id + w.name} variant="caption" component="div" color="text.secondary" sx={{ pl: 4 }}>
              {TOOL_HELP[w.kind] ? t(TOOL_HELP[w.kind]!) : w.description} {w.needsApproval ? t('Panelde onayınızı bekler.') : t('Yalnız taslak yazar.')}
            </Typography>
          </Box>
        ))}
      </FormGroup>
    </Box>
  );
}

/** Bağlantının araçları; hiç araç kalmazsa yazma kapanır. */
export function WriteToolsDialog({ c, tools, onClose }: { c: AiConnection; tools: AiWriteTool[]; onClose(): void }) {
  const [value, setValue] = useState(c.writeTools ?? []);
  // Kişinin artık veremediği araç seçimden düşer; sunucu onu kabul etmez.
  const picked = value.filter((name) => tools.some((w) => w.name === name));
  const save = useAccountMutation((api, body: object) => api.put(`/ai/connections/${c.id}/write`, body), AI_INVALIDATE);
  const title = t('{ad} yazma izinleri', { ad: c.name });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-label={title}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <ErrorAlert error={save.error} />
          {tools.length ? <WriteToolChoice tools={tools} value={picked} onChange={setValue} /> : <Alert severity="info">{t('Yetkinizle verebileceğiniz yazma işlemi yok.')}</Alert>}
          <Typography variant="caption" color="text.secondary">{t('Asistan hiçbir şeyi silemez ya da kesinleştiremez.')}</Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending || (!picked.length && !c.writeEnabled)}
          onClick={() => save.mutate(picked.length ? { enabled: true, tools: picked } : { enabled: false }, { onSuccess: onClose })}>
          {picked.length || !c.writeEnabled ? t('Kaydet') : t('Yazmayı kapat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function RenameDialog({ c, onClose }: { c: AiConnection; onClose(): void }) {
  const [name, setName] = useState(c.name);
  const save = useAccountMutation((api, v: string) => api.patch(`/ai/connections/${c.id}`, { name: v }), AI_INVALIDATE);
  const title = t('Bağlantının adını değiştir');
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-label={title}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim() && !save.isPending) save.mutate(name.trim(), { onSuccess: onClose }); }}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <ErrorAlert error={save.error} />
            <TextField label={t('Bağlantı adı')} value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} autoFocus required />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!name.trim() || save.isPending}>{t('Kaydet')}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
