/** Sadakatte geçerli ürünler: damga ya da puan kazandıranlar ve ödül olabilenler (docs/sozlesme/sadakat-ve-komisyon.md). */
import { Alert, Autocomplete, Box, FormControlLabel, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t } from '../../../i18n';
import type { LoyaltyProgram, LoyaltyScopeSide, ProgramType } from '../../../lib/loyalty';
import { useSession } from '../../../lib/session';

export type ScopeOption = { kind: 'category' | 'item'; id: string; name: string };
/** `picked: null` bütün ürünlerdir. `touched` değilse taraf gönderilmez: silinmiş seçim boş listeyle "bütün ürünler"e dönmez. */
export type ScopeSide = { picked: ScopeOption[] | null; touched: boolean };
export type ScopeForm = { earn: ScopeSide; reward: ScopeSide };

const sideOf = (s?: LoyaltyScopeSide): ScopeSide => ({
  picked: !s || s.all ? null : [...s.categories.map((c) => ({ kind: 'category' as const, ...c })), ...s.items.map((i) => ({ kind: 'item' as const, ...i }))],
  touched: false,
});
export const scopeForm = (p: LoyaltyProgram): ScopeForm => ({ earn: sideOf(p.products?.earn), reward: sideOf(p.products?.reward) });

const titles = (type: ProgramType) => ({
  earn: type === 'POINTS' ? t('Puan kazandıran ürünler') : t('Damga kazandıran ürünler'),
  reward: type === 'DISCOUNT' ? t('Üye indirimi alan ürünler') : t('Ödül olabilen ürünler'),
});
/** Yüzde indirimde kazanım yoktur. */
const sidesOf = (type: ProgramType) => (type === 'DISCOUNT' ? ['reward'] as const : ['earn', 'reward'] as const);

/** Kaydedilecek alanlar ya da kullanıcıya gösterilecek hata. */
export function scopeBody(form: ScopeForm, type: ProgramType): { error: string } | { body: Record<string, unknown> } {
  const body: Record<string, unknown> = {};
  for (const key of sidesOf(type)) {
    const { picked, touched } = form[key];
    if (!touched) continue;
    if (picked && !picked.length) return { error: t('{alan}: en az bir ürün ya da kategori seçin.', { alan: titles(type)[key] }) };
    const ids = (kind: ScopeOption['kind']) => (picked ?? []).filter((o) => o.kind === kind).map((o) => o.id);
    body[`${key}Scope`] = picked && { itemIds: ids('item'), categoryIds: ids('category') };
  }
  return { body };
}

type Menu = { categories?: { id: string; name: string; parentId: string | null }[]; items: { id: string; name: string }[] };
function optionsOf(menu: Menu): ScopeOption[] {
  const categories = menu.categories ?? [];
  const byId = new Map(categories.map((c) => [c.id, c]));
  const path = (id: string) => {
    const names: string[] = [];
    for (let c = byId.get(id); c && names.length < 10; c = c.parentId ? byId.get(c.parentId) : undefined) names.unshift(c.name);
    return names.join(' › ');
  };
  return [...categories.map((c) => ({ kind: 'category' as const, id: c.id, name: path(c.id) })), ...menu.items.map((i) => ({ kind: 'item' as const, id: i.id, name: i.name }))];
}

export function ProductScopeCard({ program, type, form, onChange }: { program: LoyaltyProgram; type: ProgramType; form: ScopeForm; onChange(next: ScopeForm): void }) {
  const { accountId, api } = useSession();
  const mode = program.products?.mode;
  const editable = !!mode && mode !== 'PRODUCT' && program.canEdit;
  const menu = useQuery({
    queryKey: ['pos-loyalty', accountId, program.businessId], enabled: editable,
    queryFn: () => api.get<Menu>('/pos-admin/loyalty?businessId=' + program.businessId),
  });
  if (!mode) return null;
  const options = menu.data ? optionsOf(menu.data) : [];
  return (
    <Box data-tour="c-sadakat-urunler"><SectionCard title={t('Geçerli ürünler')} subtitle={t('Seçim bütün şubelerde geçerlidir. Açık adisyonlar açıldıkları andaki seçimi kullanır.')}>
      {mode === 'PRODUCT' ? (
        <Alert severity="info">{t('Ürün puanı kullanılıyor. Kazandıran ve ödül olan ürünleri Kasada sadakat sayfasından düzenleyin.')} <Link className="link" to="/panel/sadakat/kasa">{t('Kasada sadakat')}</Link></Alert>
      ) : (
        <Stack spacing={2}>
          <ErrorAlert error={menu.error} />
          {sidesOf(type).map((key) => {
            const { picked, touched } = form[key];
            const title = titles(type)[key];
            const set = (value: ScopeOption[] | null) => onChange({ ...form, [key]: { picked: value, touched: true } });
            return (
              <Stack key={key} spacing={1}>
                <Typography fontWeight={700}>{title}</Typography>
                <RadioGroup row value={picked ? 'SOME' : 'ALL'} onChange={(e) => set(e.target.value === 'ALL' ? null : picked ?? [])}>
                  <FormControlLabel value="ALL" disabled={!program.canEdit} control={<Radio slotProps={{ input: { 'aria-label': `${title}: ${t('Bütün ürünler')}` } }} />} label={t('Bütün ürünler')} />
                  <FormControlLabel value="SOME" disabled={!program.canEdit} control={<Radio slotProps={{ input: { 'aria-label': `${title}: ${t('Yalnız seçtiklerim')}` } }} />} label={t('Yalnız seçtiklerim')} />
                </RadioGroup>
                {picked && !picked.length && !touched && <Alert severity="warning">{t('Seçtiğiniz ürünler menüden kalkmış, şu an hiçbir ürün sayılmıyor. Yeni ürün seçin ya da bütün ürünlere dönün.')}</Alert>}
                {picked && (
                  <Autocomplete
                    multiple disableCloseOnSelect size="small" disabled={!program.canEdit} loading={editable && menu.isPending} options={options} value={picked}
                    onChange={(_, value) => set(value)} groupBy={(o) => (o.kind === 'category' ? t('Kategoriler') : t('Ürünler'))}
                    getOptionLabel={(o) => o.name} getOptionKey={(o) => o.kind + o.id} isOptionEqualToValue={(a, b) => a.kind === b.kind && a.id === b.id}
                    noOptionsText={t('Ürün bulunamadı.')} loadingText={t('Yükleniyor…')}
                    renderInput={(params) => <TextField {...params} label={title} helperText={t('Kategori, alt kategorilerini de kapsar.')} />}
                  />
                )}
              </Stack>
            );
          })}
        </Stack>
      )}
    </SectionCard></Box>
  );
}
