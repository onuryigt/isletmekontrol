/** İndirim türünün kategoriye göre oranları ve adının diğer dillerdeki karşılığı (docs/sozlesme/indirim-kapsami.md). */
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Accordion, AccordionDetails, AccordionSummary, Box, Button, IconButton, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';

import { ErrorAlert } from '../../../components/common';
import { LANG_LABEL, LANGS, type Lang } from '../../../lib/posCatalog';
import { bpInput, bpOf, type OpsCategoryRate } from '../../../lib/posOps';
import { sourceCategoryChoices } from '../../../lib/posOptionPages';
import { usePosMenu } from '../../../lib/posPanel';
import { t as translate } from '../../../i18n';

export interface RateRow { categoryId: string; text: string }

export const rateRows = (rates: readonly OpsCategoryRate[] | undefined): RateRow[] => (rates ?? []).map((r) => ({ categoryId: r.categoryId, text: r.value ? bpInput(r.value) : '0' }));
/** Oran, on binde; 0 yazılabilir (indirilmez), boş ya da geçersiz metin null. */
export const rateOf = (text: string): number | null => (/^%?0+([.,]0+)?$/.test(text.trim()) ? 0 : bpOf(text));

export function CategoryRateFields({ businessId, rows, tried, capped, onChange }: { businessId: string; rows: RateRow[]; tried: boolean; /** Üst sınır yazılı: ikisi birlikte olmaz, sınır sessizce silinmez. */ capped: boolean; onChange(rows: RateRow[]): void }) {
  const menu = usePosMenu(businessId);
  const categories = menu.data?.categories ?? [];
  const choices = sourceCategoryChoices(categories);
  const put = (i: number, patch: Partial<RateRow>) => onChange(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  return (
    <Box role="group" aria-label={translate('Kategoriye göre oran')}>
      <Typography sx={{ fontWeight: 600 }}>{translate('Kategoriye göre oran')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {translate('Buradaki kategori kendi oranını alır, alt kategorileri de kapsar. 0 yazılan kategoriye indirim yapılmaz. Yalnız bu kategorilerde geçsin istiyorsanız yukarıdaki genel oranı 0 yazın.')}
      </Typography>
      <Stack spacing={1.5}>
        {rows.map((r, i) => {
          const taken = new Set(rows.filter((_, n) => n !== i).map((x) => x.categoryId));
          const known = choices.some((c) => c.id === r.categoryId);
          return (
            <Stack key={i} direction="row" spacing={1} alignItems="flex-start">
              <TextField select size="small" label={translate('Kategori')} value={r.categoryId} onChange={(e) => put(i, { categoryId: e.target.value })} error={tried && !r.categoryId} sx={{ flex: 1, minWidth: 0 }}>
                {r.categoryId && !known && <MenuItem value={r.categoryId}>{menu.data ? sourceCategoryChoices(categories, r.categoryId).find((c) => c.id === r.categoryId)?.label ?? translate('Silinmiş kategori') : '…'}</MenuItem>}
                {choices.map((c) => (
                  <MenuItem key={c.id} value={c.id} disabled={taken.has(c.id)}>{c.label}</MenuItem>
                ))}
              </TextField>
              <TextField
                size="small"
                label={translate('Kategori oranı')}
                value={r.text}
                onChange={(e) => put(i, { text: e.target.value })}
                error={tried && rateOf(r.text) === null}
                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 }, input: { startAdornment: <InputAdornment position="start">%</InputAdornment> } }}
                sx={{ width: 130 }}
              />
              <IconButton onClick={() => onChange(rows.filter((_, n) => n !== i))} aria-label={translate('Kategori oranını kaldır')} sx={{ width: 44, height: 44 }}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>
          );
        })}
      </Stack>
      <ErrorAlert error={menu.error} />
      <Button startIcon={<AddIcon />} disabled={capped || rows.length >= 200} aria-describedby={capped ? 'pos-discount-capped' : undefined} onClick={() => onChange([...rows, { categoryId: '', text: '' }])} sx={{ mt: 1, minHeight: 44 }}>
        {translate('Kategori oranı ekle')}
      </Button>
      {capped && <Typography id="pos-discount-capped" variant="body2" color="text.secondary">{translate('Üst sınırı olan indirime kategori oranı eklenemez. Eklemek için önce üst sınırı silin.')}</Typography>}
    </Box>
  );
}

export function DiscountNameFields({ value, onChange }: { value: Partial<Record<Lang, string>>; onChange(v: Partial<Record<Lang, string>>): void }) {
  const filled = LANGS.filter((l) => (value[l] ?? '').trim()).length;
  const count = filled ? ` (${filled})` : '';
  return (
    <Accordion disableGutters variant="outlined" slotProps={{ transition: { unmountOnExit: true } }} sx={{ borderRadius: 2, '&:before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls="pos-discount-langs" id="pos-discount-langs-h" sx={{ minHeight: 48 }}>
        <Typography>{translate('İndirim adı: diğer diller')}{count}</Typography>
      </AccordionSummary>
      <AccordionDetails id="pos-discount-langs">
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {translate('Boş bırakılan dilde Türkçe ad gösterilir. Raporlarda her zaman Türkçe ad yazar.')}
        </Typography>
        <Stack spacing={1.5}>
          {LANGS.map((l) => (
            <TextField key={l} size="small" label={translate('{dil} ad', { dil: translate(LANG_LABEL[l]) })} value={value[l] ?? ''} onChange={(e) => onChange({ ...value, [l]: e.target.value })} slotProps={{ htmlInput: { maxLength: 80, lang: l, dir: 'auto' } }} />
          ))}
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}
