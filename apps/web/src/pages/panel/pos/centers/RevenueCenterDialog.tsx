/**
 * Gelir merkezinin adı, salon bölümleri ve cihazları tek pencerede. Bağlar
 * bölüm ve cihaz kayıtlarında durduğu için kaydetmek birkaç istektir; biri
 * başarısız olursa pencere açık kalır ve yeniden denemede kalanlar gider.
 */
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Autocomplete, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { ErrorAlert } from '../../../../components/common';
import { t } from '../../../../i18n';
import { fmtPct } from '../../../../lib/format';
import type { CenterRules, PosTerminal } from '../../../../lib/pos';
import type { AreaAdmin } from '../../../../lib/posFloor';
import { useAccountMutation } from '../../../../lib/queries';
import { type CenterCategory, centerCategoryName, centerRuleList, REVENUE_CENTER_NAME_MAX, REVENUE_CENTERS_INVALIDATE, type RevenueCenter } from '../../../../lib/revenueCenters';

interface Linkable {
  id: string;
  name: string;
  revenueCenterId?: string | null;
}

export function RevenueCenterDialog({ branchId, center, centers, areas, devices, people, groups, categories, currencies, stations, taxRates, ruleKeys, onClose }: { branchId: string; center: RevenueCenter | null; centers: RevenueCenter[]; areas: AreaAdmin[]; devices: PosTerminal[]; /** Yoksa sunucu kişi bağını tanımıyor. */ people?: { id: string; name: string }[]; /** Yoksa sunucu grubu tanımıyor. */ groups?: string[]; /** Yoksa sunucu merkeze özel menüyü tanımıyor. */ categories?: CenterCategory[]; /** Kuru girilmiş dövizler; yoksa sunucu merkeze özel dövizi tanımıyor. */ currencies?: string[]; /** Şubenin hazırlık yerleri; yoksa sunucu merkeze özel yeri tanımıyor. */ stations?: { id: string; name: string }[]; /** Seçilebilecek KDV oranları; yoksa sunucu merkeze özel oranı tanımıyor. */ taxRates?: number[]; /** Seçilebilen adisyon kuralları; yoksa sunucu merkeze özel kuralı tanımıyor. */ ruleKeys?: string[]; onClose(): void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(center?.name ?? '');
  const [group, setGroup] = useState(center?.groupName ?? '');
  // Yalnız kullanıcının değiştirdiği kutular gider; başkasının bu arada yaptığı bağ ezilmez.
  const [links, setLinks] = useState<Record<string, boolean>>({});
  const [memberIds, setMemberIds] = useState(() => (center?.members ?? []).map((m) => m.id));
  const [closed, setClosed] = useState(() => (center?.hiddenCategoryIds ?? []).filter((id) => !categories || categories.some((c) => c.id === id)));
  const [refused, setRefused] = useState(center?.closedCurrencies ?? []);
  // Arşivlenmiş yerin seçimi ekranda görünmez, kaydedilince düşer.
  const [swaps, setSwaps] = useState<Record<string, string>>(() => Object.fromEntries((center?.stationSwaps ?? []).filter((x) => [x.from, x.to].every((id) => stations?.some((s) => s.id === id))).map((x) => [x.from, x.to])));
  // Oranı boş satır yeni eklenmiştir. Silinmiş kategorinin oranı ekranda görünmez, kaydedilince düşer.
  const [taxes, setTaxes] = useState<{ categoryId: string; rateBp: number | null }[]>(() => (center?.taxRates ?? []).filter((x) => !categories || categories.some((c) => c.id === x.categoryId)));
  const [rules, setRules] = useState<CenterRules>(center?.ticketRules ?? {});
  const ruleList = centerRuleList(ruleKeys);
  // Başarılı adımlar yeniden denemede tekrarlanmaz.
  const done = useRef({ id: center?.id, name: center?.name ?? '', group: center?.groupName ?? '', links: {} as Record<string, boolean>, members: memberIds, closed, refused, swaps, taxes, rules });
  const linked = (x: Linkable) => links[x.id] ?? (!!center && x.revenueCenterId === center.id);
  const save = useAccountMutation(async (api) => {
    const d = done.current;
    const wanted = name.trim();
    if (!d.id) d.id = (await api.post<RevenueCenter>('/pos-admin/revenue-centers', { branchId, name: wanted })).id;
    else if (wanted !== d.name) await api.patch(`/pos-admin/revenue-centers/${d.id}`, { name: wanted });
    d.name = wanted;
    if (groups && group.trim() !== d.group) {
      await api.patch(`/pos-admin/revenue-centers/${d.id}`, { groupName: group.trim() });
      d.group = group.trim();
    }
    if (people && [...memberIds].sort().join() !== [...d.members].sort().join()) {
      await api.patch(`/pos-admin/revenue-centers/${d.id}`, { memberIds });
      d.members = memberIds;
    }
    if (categories && [...closed].sort().join() !== [...d.closed].sort().join()) {
      await api.patch(`/pos-admin/revenue-centers/${d.id}`, { hiddenCategoryIds: closed });
      d.closed = closed;
    }
    if (currencies && [...refused].sort().join() !== [...d.refused].sort().join()) {
      await api.patch(`/pos-admin/revenue-centers/${d.id}`, { closedCurrencies: refused });
      d.refused = refused;
    }
    const swapKey = (v: Record<string, string>) => Object.entries(v).map((x) => x.join('>')).sort().join();
    if (stations && swapKey(swaps) !== swapKey(d.swaps)) {
      await api.patch(`/pos-admin/revenue-centers/${d.id}`, { stationSwaps: Object.entries(swaps).map(([from, to]) => ({ from, to })) });
      d.swaps = swaps;
    }
    const taxKey = (v: typeof taxes) => v.map((x) => `${x.categoryId}:${x.rateBp}`).sort().join();
    if (taxRates && taxKey(taxes) !== taxKey(d.taxes)) {
      await api.patch(`/pos-admin/revenue-centers/${d.id}`, { taxRates: taxes });
      d.taxes = taxes;
    }
    const ruleKey = (v: CenterRules) => Object.entries(v).map((x) => x.join(':')).sort().join();
    if (ruleKeys && ruleKey(rules) !== ruleKey(d.rules)) {
      await api.patch(`/pos-admin/revenue-centers/${d.id}`, { ticketRules: rules });
      d.rules = rules;
    }
    for (const [path, rows] of [['areas', areas], ['terminals', devices]] as [string, Linkable[]][]) {
      for (const x of rows) {
        const on = links[x.id];
        const was = d.links[x.id] ?? (!!center && x.revenueCenterId === center.id);
        if (on === undefined || on === was) continue;
        await api.patch(`/pos/${path}/${x.id}`, { revenueCenterId: on ? d.id : null });
        d.links[x.id] = on;
      }
    }
  }, REVENUE_CENTERS_INVALIDATE);
  // Şubeden ayrılmış ama hâlâ bağlı kişi de listede durur, kaldırılabilir.
  const staff = [...(people ?? []), ...(center?.members ?? []).filter((m) => !people?.some((p) => p.id === m.id))];
  const refresh = () => REVENUE_CENTERS_INVALIDATE.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
  const close = () => {
    if (save.isPending) return;
    // Yarıda kalan kayıtta tamamlanan adımlar listede görünsün.
    if (save.isError) refresh();
    onClose();
  };
  const list = (title: string, empty: string, rows: Linkable[]) => (
    <Box role="group" aria-label={title}>
      <Typography variant="subtitle2">{title}</Typography>
      {!rows.length && (
        <Typography variant="body2" color="text.secondary">
          {empty}
        </Typography>
      )}
      {rows.map((x) => {
        const other = centers.find((c) => c.id === x.revenueCenterId && c.id !== center?.id);
        return (
          <FormControlLabel
            key={x.id}
            sx={{ display: 'flex', minHeight: 44, overflowWrap: 'anywhere' }}
            control={<Checkbox checked={linked(x)} disabled={save.isPending} onChange={(e) => setLinks((p) => ({ ...p, [x.id]: e.target.checked }))} />}
            label={other ? t('{ad} (şu an: {merkez})', { ad: x.name, merkez: other.name }) : x.name}
          />
        );
      })}
    </Box>
  );
  return (
    <Dialog open onClose={close} maxWidth="sm" fullWidth>
      <DialogTitle>{center ? t('Gelir merkezini düzenle') : t('Yeni gelir merkezi')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField label={t('Ad')} placeholder={t('Bar')} value={name} onChange={(e) => setName(e.target.value)} disabled={save.isPending} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: REVENUE_CENTER_NAME_MAX } }} />
          {groups && (
            <Autocomplete
              freeSolo
              options={groups}
              inputValue={group}
              onInputChange={(_, v) => setGroup(v)}
              disabled={save.isPending}
              renderInput={(params) => (
                <TextField {...params} label={t('Merkez grubu')} helperText={t('Aynı gruptaki merkezler, başka şubede olsalar da raporda tek satırda toplanır. Boş bırakılabilir.')} inputProps={{ ...params.inputProps, maxLength: REVENUE_CENTER_NAME_MAX }} />
              )}
            />
          )}
          {list(t('Salon bölümleri'), t('Bu şubede salon bölümü yok.'), areas)}
          {list(t('Cihazlar'), t('Bu şubede cihaz yok.'), devices)}
          {categories && (
            <Autocomplete
              multiple
              options={categories}
              value={closed.flatMap((id) => categories.find((c) => c.id === id) ?? [])}
              getOptionLabel={(c) => centerCategoryName(c, categories)}
              getOptionKey={(c) => c.id}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              disableCloseOnSelect
              filterSelectedOptions
              disabled={save.isPending}
              onChange={(_, v) => setClosed(v.map((c) => c.id))}
              noOptionsText={t('Kategori yok')}
              renderInput={(params) => <TextField {...params} label={t('Burada satılmayan kategoriler')} helperText={t('Seçilen kategori ve altındakiler bu merkezin adisyonuna eklenemez. Boş: menünün tamamı satılır.')} />}
            />
          )}
          {!!taxRates && !!categories?.length && (
            <Box role="group" aria-label={t('KDV oranları')}>
              <Typography variant="subtitle2">{t('KDV oranları')}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {t('Bu merkezde farklı oranla satılan kategorileri ekleyin; altındakiler de aynı oranı alır. Satış fiyatı değişmez.')}
              </Typography>
              <Stack spacing={1.5}>
                {taxes.map((x) => {
                  const category = categories.find((c) => c.id === x.categoryId);
                  if (!category) return null;
                  const label = centerCategoryName(category, categories);
                  return (
                    <Stack key={x.categoryId} direction="row" spacing={1} alignItems="center">
                      <TextField
                        select
                        size="small"
                        fullWidth
                        label={label}
                        value={x.rateBp ?? ''}
                        disabled={save.isPending}
                        onChange={(e) => setTaxes((p) => p.map((y) => (y.categoryId === x.categoryId ? { ...y, rateBp: Number(e.target.value) } : y)))}
                      >
                        {[...new Set([...taxRates, ...(x.rateBp === null ? [] : [x.rateBp])])].sort((a, b) => a - b).map((rate) => (
                          <MenuItem key={rate} value={rate}>
                            {fmtPct(rate / 100, 2)}
                          </MenuItem>
                        ))}
                      </TextField>
                      <IconButton aria-label={t('{ad}: kaldır', { ad: label })} disabled={save.isPending} onClick={() => setTaxes((p) => p.filter((y) => y.categoryId !== x.categoryId))} sx={{ width: 44, height: 44 }}>
                        <DeleteOutlineIcon />
                      </IconButton>
                    </Stack>
                  );
                })}
                <Autocomplete
                  key={taxes.length}
                  options={categories.filter((c) => !taxes.some((x) => x.categoryId === c.id))}
                  value={null}
                  getOptionLabel={(c) => centerCategoryName(c, categories)}
                  getOptionKey={(c) => c.id}
                  disabled={save.isPending}
                  onChange={(_, c) => c && setTaxes((p) => [...p, { categoryId: c.id, rateBp: null }])}
                  noOptionsText={t('Kategori yok')}
                  renderInput={(params) => <TextField {...params} size="small" label={t('Kategori ekle')} />}
                />
              </Stack>
            </Box>
          )}
          {!!ruleList.length && (
            <Box role="group" aria-label={t('Adisyon kuralları')}>
              <Typography variant="subtitle2">{t('Adisyon kuralları')}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {t('Seçilen kural bu merkezin adisyonlarında kasa ayarının yerine geçer.')}
              </Typography>
              <Stack spacing={1.5}>
                {ruleList.map((r) => (
                  <TextField
                    key={r.key}
                    select
                    size="small"
                    fullWidth
                    label={t(r.label)}
                    value={rules[r.key] === undefined ? '' : rules[r.key] ? 'on' : 'off'}
                    disabled={save.isPending}
                    onChange={(e) => setRules(({ [r.key]: _old, ...rest }) => (e.target.value ? { ...rest, [r.key]: e.target.value === 'on' } : rest))}
                    slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
                  >
                    <MenuItem value="">{t('Kasa ayarı')}</MenuItem>
                    <MenuItem value="on">{t('Evet')}</MenuItem>
                    <MenuItem value="off">{t('Hayır')}</MenuItem>
                  </TextField>
                ))}
              </Stack>
            </Box>
          )}
          {!!currencies?.length && (
            <Box role="group" aria-label={t('Kabul edilen dövizler')}>
              <Typography variant="subtitle2">{t('Kabul edilen dövizler')}</Typography>
              {currencies.map((code) => (
                <FormControlLabel
                  key={code}
                  sx={{ minHeight: 44 }}
                  control={<Checkbox checked={!refused.includes(code)} disabled={save.isPending} onChange={(e) => setRefused((p) => (e.target.checked ? p.filter((x) => x !== code) : [...p, code]))} />}
                  label={code}
                />
              ))}
              <Typography variant="body2" color="text.secondary">
                {t('Seçimi kaldırılan dövizle bu merkezin adisyonunda ödeme alınmaz.')}
              </Typography>
            </Box>
          )}
          {!!stations && stations.length > 1 && (
            <Box role="group" aria-label={t('Hazırlık yerleri')}>
              <Typography variant="subtitle2">{t('Hazırlık yerleri')}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {t('Bu merkezin siparişi başka bir yerde hazırlanıyorsa seçin; mutfak ekranı ve fiş oraya gider.')}
              </Typography>
              <Stack spacing={1.5}>
                {stations.map((s) => (
                  <TextField
                    key={s.id}
                    select
                    size="small"
                    fullWidth
                    label={t('{yer} yerine', { yer: s.name })}
                    value={swaps[s.id] ?? ''}
                    disabled={save.isPending}
                    onChange={(e) => setSwaps(({ [s.id]: _old, ...rest }) => (e.target.value ? { ...rest, [s.id]: e.target.value } : rest))}
                    slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
                  >
                    <MenuItem value="">{t('Değişmez')}</MenuItem>
                    {stations.filter((x) => x.id !== s.id).map((x) => (
                      <MenuItem key={x.id} value={x.id}>
                        {x.name}
                      </MenuItem>
                    ))}
                  </TextField>
                ))}
              </Stack>
            </Box>
          )}
          {people && (
            <Autocomplete
              multiple
              options={staff}
              value={staff.filter((p) => memberIds.includes(p.id))}
              getOptionLabel={(p) => p.name}
              getOptionKey={(p) => p.id}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              disableCloseOnSelect
              filterSelectedOptions
              disabled={save.isPending}
              onChange={(_, v) => setMemberIds(v.map((p) => p.id))}
              noOptionsText={t('Kişi yok')}
              renderInput={(params) => <TextField {...params} label={t('Burada çalışan kişiler')} helperText={t('Bağlanan kişi kasada yalnız bu merkezin bölümlerini görür. Boş: herkes bütün bölümlerde çalışır.')} />}
            />
          )}
          <Typography variant="body2" color="text.secondary">
            {t('Değişiklik yalnız yeni adisyonları etkiler; geçmiş raporlar aynı kalır.')}
          </Typography>
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={save.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" onClick={() => save.mutate(undefined, { onSuccess: onClose })} disabled={save.isPending || !name.trim() || taxes.some((x) => x.rateBp === null)}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
