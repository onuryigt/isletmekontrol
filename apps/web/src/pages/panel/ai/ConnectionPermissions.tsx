/** Dış asistanın okuyacağı veri grupları ve yazabileceği araçlar (docs/sozlesme/dis-asistan-izinleri.md). */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, FormGroup, Stack, TextField, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t, tx } from '../../../i18n';
import { AI_INVALIDATE, type AiCategory, type AiConnection, type AiReadTool, type AiWriteTool, CATEGORY_LABEL, type WriteKind } from '../../../lib/ai';
import { useAccountMutation } from '../../../lib/queries';

/** Sunucudaki açıklama asistana yazılmıştır (alan adları, biçimler); kişiye bunlar gösterilir. */
/** Sunucudaki açıklama asistana yazılmıştır; kişiye yalnız buradaki gösterilir, eksik tür derlenmez. */
const TOOL_HELP: Record<WriteKind, string> = {
  INVOICE_DRAFT: tx('Alış ya da satış faturasını taslak kaydeder; cari bakiye ve stok değişmez.'),
  COLLECTION_DRAFT: tx('Alınan ödemeyi taslak kaydeder; cari bakiye ve kasa değişmez.'),
  PARTY_CREATE: tx('Yeni müşteri ya da tedarikçi kartı önerir.'),
  PARTY_UPDATE: tx('Müşteri ya da tedarikçi kartında değişiklik önerir.'),
  SHIFT_DRAFT: tx('Taslak vardiya planına vardiya ekler; personele duyurulmaz.'),
  LINE_MATCH: tx('Faturadaki ürün adını stok kartına bağlayan kuralı önerir.'),
  STOCK_ITEM: tx('Eksik stok kartını önerir; miktar ve maliyet yazmaz.'),
  STOCK_CATEGORY: tx('Yeni stok kategorisi önerir; boş kaldıkça geri alınabilir.'),
  RECIPE: tx('Reçetesi olmayan ürün ya da yarı mamul için reçete önerir; var olan reçeteyi değiştirmez.'),
  LINE_MATCH_UPDATE: tx('Var olan fatura eşleşmesinde stok kartı, birim ya da çarpan düzeltmesi önerir.'),
  LINE_MATCH_REMOVE: tx('Yanlış fatura eşleşmesinin kaldırılmasını önerir; önceki faturalar değişmez.'),
  RECIPE_UPDATE: tx('Var olan reçetenin malzemelerini düzeltmeyi önerir; satış fiyatı ve seçenekler değişmez.'),
  OPTION_RECIPE: tx('Boy, çeşit ya da ekstranın stoktan düşecek malzemelerini önerir.'),
  STOCK_COST: tx('Stok kartına yeni birim maliyet önerir; stok miktarını değiştirmez.'),
};

export interface CategoryPick { all: boolean; cats: AiCategory[]; /** Seçili gruplardan çıkarılan raporlar. */ off?: string[] }
export const NO_CATEGORY: CategoryPick = { all: false, cats: [] };
const chosenReports = (v: CategoryPick, reports: AiReadTool[]) => reports.filter((r) => v.cats.includes(r.category) && !v.off?.includes(r.name)).map((r) => r.name);
const narrowed = (v: CategoryPick, reports: AiReadTool[]) => !v.all && reports.some((r) => v.cats.includes(r.category) && v.off?.includes(r.name));
export const hasCategory = (v: CategoryPick, reports: AiReadTool[] = []) => v.all || (narrowed(v, reports) ? chosenReports(v, reports).length > 0 : v.cats.length > 0);
/** Seçim her zaman açıkça gider; sunucu boş seçimi "hepsi" saymasın. Grubun hepsi seçiliyse grup gider: sonradan gelen rapor da okunur. */
export const categoryBody = (v: CategoryPick, reports: AiReadTool[] = []) =>
  v.all ? { allCategories: true } : narrowed(v, reports) ? { readTools: chosenReports(v, reports) } : { categories: v.cats };
/** Var olan bağlantının seçimi. */
export const pickOf = (c: AiConnection, reports: AiReadTool[] = []): CategoryPick => ({
  all: c.allCategories ?? !c.categories.length, cats: c.allCategories ? [] : c.categories,
  off: c.readTools?.length ? reports.filter((r) => !c.readTools!.includes(r.name)).map((r) => r.name) : [],
});

/** Seçili grubun raporları; kapalı gelir, sayısı düğmede yazar. */
function ReportChoice({ label, reports, off, onChange }: { label: string; reports: AiReadTool[]; off: string[]; onChange(off: string[]): void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const n = reports.filter((r) => !off.includes(r.name)).length;
  return (
    <Box sx={{ pl: 4 }}>
      <Button size="small" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}
        aria-label={t('{grup}: {toplam} rapordan {n} seçili', { grup: label, toplam: reports.length, n })}>
        {t('{toplam} rapordan {n} seçili', { toplam: reports.length, n })}
      </Button>
      {open && (
        <FormGroup id={id}>
          {reports.map((r) => (
            <FormControlLabel key={r.name} label={r.title} slotProps={{ typography: { variant: 'body2' } }} control={
              <Checkbox size="small" checked={!off.includes(r.name)} onChange={(e) => onChange(e.target.checked ? off.filter((x) => x !== r.name) : [...off, r.name])} />} />
          ))}
        </FormGroup>
      )}
    </Box>
  );
}

export function CategoryChoice({ options, value, reports = [], onChange }: { options: AiCategory[]; value: CategoryPick; /** Yoksa sunucu yalnız grup seçimini bilir. */ reports?: AiReadTool[]; onChange(v: CategoryPick): void }) {
  const id = useId();
  return (
    <Box role="group" aria-labelledby={id}>
      <Typography id={id} variant="subtitle2">{t('Erişilebilecek veri grupları')}</Typography>
      <FormGroup>
        {options.map((c) => {
          const own = reports.filter((r) => r.category === c);
          return (
            <Box key={c}>
              <FormControlLabel label={t(CATEGORY_LABEL[c])} control={
                <Checkbox checked={value.all || value.cats.includes(c)} disabled={value.all}
                  onChange={(e) => onChange({ all: false, cats: e.target.checked ? [...value.cats, c] : value.cats.filter((x) => x !== c), off: value.off?.filter((x) => !own.some((r) => r.name === x)) })} />} />
              {!value.all && value.cats.includes(c) && own.length > 1 &&
                <ReportChoice label={t(CATEGORY_LABEL[c])} reports={own} off={value.off ?? []} onChange={(off) => onChange({ ...value, off })} />}
            </Box>
          );
        })}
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
              {TOOL_HELP[w.kind] && t(TOOL_HELP[w.kind])} {w.needsApproval ? t('Panelde onayınızı bekler.') : t('Yalnız taslak yazar.')}
            </Typography>
          </Box>
        ))}
      </FormGroup>
    </Box>
  );
}

/** Bağlantının araçları; hiç araç kalmazsa yazma kapanır. */
export function WriteToolsDialog({ c, tools, add, onClose }: { c: AiConnection; tools: AiWriteTool[]; /** Yeniliklerden açılınca seçili gelecek işlemler. */ add?: string[]; onClose(): void }) {
  // Yazması kapalı bağlantıda yalnız yeni işlem seçili gelir; eski seçim habersiz açılmasın.
  const [value, setValue] = useState(add ? [...new Set([...(c.writeEnabled ? c.writeTools ?? [] : []), ...add])] : c.writeTools ?? []);
  // Kişinin artık veremediği araç seçimden düşer; sunucu onu kabul etmez.
  const picked = value.filter((name) => tools.some((w) => w.name === name));
  const save = useAccountMutation((api, body: object) => api.put(`/ai/connections/${c.id}/write`, body), AI_INVALIDATE);
  const title = t('{ad} yazma izinleri', { ad: c.name });
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-label={title}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <ErrorAlert error={save.error} />
          {tools.length ? <WriteToolChoice tools={tools} value={picked} onChange={setValue} /> : <Alert severity="info">{t('Yetkinizle verebileceğiniz yazma işlemi yok.')}</Alert>}
          <Typography variant="caption" color="text.secondary">{t('Asistan hiçbir şeyi silemez ya da kesinleştiremez.')}</Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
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
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-label={title}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim() && !save.isPending) save.mutate(name.trim(), { onSuccess: onClose }); }}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <ErrorAlert error={save.error} />
            <TextField label={t('Bağlantı adı')} value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} autoFocus required />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!name.trim() || save.isPending}>{t('Kaydet')}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
