/** Besin değeri: ürün kartındaki kutular, ürün ayrıntısındaki liste ve reçetenin tahmini toplamı. */
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, InputAdornment, Stack, TextField, Typography } from '@mui/material';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtNumber } from '../../../lib/format';
import { basisText, NUTRIENTS, nutrientText, type Nutrition, type NutritionDraft, type RecipeNutrition } from '../../../lib/nutrition';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import type { UnitFamily } from '../../../lib/stock';
import { STOCK2_INVALIDATE } from '../../../lib/stock2';

export function NutritionFields({ value, family, onChange }: { value: NutritionDraft; family: UnitFamily | undefined; onChange(v: NutritionDraft): void }) {
  const filled = NUTRIENTS.filter((n) => value[n.key]?.trim()).length;
  const basis = basisText(family);
  return (
    <Accordion disableGutters variant="outlined" defaultExpanded={filled > 0} slotProps={{ transition: { unmountOnExit: true } }} sx={{ borderRadius: 1.5, '&::before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls="stok-besin" id="stok-besin-h">
        <Typography>
          {t('Besin değeri')}
          {filled ? ` (${filled})` : ''}
        </Typography>
      </AccordionSummary>
      <AccordionDetails id="stok-besin">
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {basis
            ? t('{olcu} için yazın. Boş kutu "bilinmiyor", 0 "içermiyor" demektir; bardak ve peçete gibi yenmeyen malzemeye 0 yazın.', { olcu: basis })
            : family
              ? t('Uzunlukla ölçülen ürüne besin değeri girilmez.')
              : t('Önce stok birimini seçin.')}
        </Typography>
        {basis && (
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
            {NUTRIENTS.map((n) => (
              <TextField
                key={n.key}
                size="small"
                label={t(n.label)}
                value={value[n.key] ?? ''}
                onChange={(e) => onChange({ ...value, [n.key]: e.target.value })}
                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 9 }, input: { endAdornment: <InputAdornment position="end">{n.unit}</InputAdornment> } }}
              />
            ))}
          </Box>
        )}
      </AccordionDetails>
    </Accordion>
  );
}

export function NutritionList({ values, atLeast }: { values: Nutrition; atLeast?: boolean }) {
  return (
    <Box component="dl" sx={{ m: 0, display: 'grid', columnGap: 3, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
      {NUTRIENTS.filter((n) => values[n.key] !== undefined).map((n) => (
        <Stack key={n.key} direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
          <Typography component="dt" variant="body2" color="text.secondary">
            {t(n.label)}
          </Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums', textAlign: 'end' }}>
            {atLeast ? t('en az {deger}', { deger: nutrientText(n.key, values[n.key]!) }) : nutrientText(n.key, values[n.key]!)}
          </Typography>
        </Stack>
      ))}
    </Box>
  );
}

/** Reçetenin tahmini besin değeri. Menüdeki kalori kendiliğinden değişmez; kişi isterse buradan yazar. */
export function RecipeNutritionBox({ data, canEdit }: { data: RecipeNutrition; canEdit: boolean }) {
  const save = useAccountMutation((api, v: { id: string; calories: number }) => api.patch(`/pos/menu/items/${v.id}`, { calories: v.calories }), [...POS_MENU_INVALIDATE, ...STOCK2_INVALIDATE]);
  const energy = data.values.energyKcal;
  const menu = data.menuItem;
  const differs = !!menu && energy !== undefined && menu.calories !== energy;
  return (
    <Box component="section" aria-label={t('Besin değeri (tahmini)')} sx={{ mt: 2 }}>
      <Typography variant="subtitle2">{t('Besin değeri (tahmini)')}</Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
        {data.per === 'UNIT' ? t('1 {birim} için; pişirme kaybı hesaba girmez.', { birim: data.unit ?? '' }) : t('Bir porsiyon için; pişirme kaybı hesaba girmez.')}
      </Typography>
      <NutritionList values={data.values} atLeast={!data.complete} />
      {!data.complete && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          {t('Toplam eksik: şu malzemelerin stok kartına besin değeri yazın: {liste}.', { liste: data.missing.map((m) => m.name).join(', ') })}
        </Alert>
      )}
      {differs && data.complete && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mt: 1 }}>
          <Typography variant="body2">
            {menu.calories === null ? t('Menüde kalori yazmıyor.') : t('Menüde {kcal} kcal yazıyor.', { kcal: fmtNumber(menu.calories) })}
          </Typography>
          {canEdit && (
            <Button size="small" variant="outlined" disabled={save.isPending} onClick={() => save.mutate({ id: menu.id, calories: energy })} sx={{ minHeight: 44 }}>
              {t('Menüye {kcal} kcal yaz', { kcal: fmtNumber(energy) })}
            </Button>
          )}
        </Stack>
      )}
      <ErrorAlert error={save.error} />
    </Box>
  );
}
