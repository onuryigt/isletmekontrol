/**
 * Promosyon düzenleyicisi (POS-4): Kapsam, Koşul, Zaman, Etki ve Öncelik
 * bölümleri. Gövde her kayıtta tam gönderilir (PUT tam nesne ister).
 */
import { Alert, Autocomplete, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, FormGroup, InputAdornment, MenuItem, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { type FormEvent, type ReactNode, useId, useMemo, useState } from 'react';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { useDs } from '../../../design/ds';
import type { MenuAdmin } from '../../../lib/pos';
import { ORDER_TYPE_TEXT, ORDER_TYPES } from '../../../lib/posOps';
import { EFFECT_LABEL, type PromoDraft, type PromoEffect, promoBody, type PromoScope, POS_PROMOS_INVALIDATE, SCOPE_LABEL, WEEKDAYS } from '../../../lib/posPromos';
import { useAccountMutation } from '../../../lib/queries';
import { useNarrow } from './common';

type Opt = { id: string; name: string; group?: string };

function MultiPicker({ label, options, value, onChange, helperText, disabled }: { label: string; options: Opt[]; value: string[]; onChange(ids: string[]): void; helperText?: string; disabled?: boolean }) {
  const chosen = options.filter((o) => value.includes(o.id));
  return (
    <Autocomplete
      multiple
      size="small"
      options={options}
      value={chosen}
      disabled={disabled}
      groupBy={options.some((o) => o.group) ? (o) => o.group ?? '' : undefined}
      getOptionLabel={(o) => o.name}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      disableCloseOnSelect
      filterSelectedOptions
      onChange={(_, v) => onChange(v.map((o) => o.id))}
      noOptionsText="Eşleşen yok"
      renderInput={(params) => <TextField {...params} label={label} helperText={helperText} slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': label } }} />}
    />
  );
}

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  const ds = useDs();
  const id = useId();
  return (
    <Box component="section" aria-labelledby={id} sx={{ border: `1px solid ${ds.line}`, borderRadius: 3, p: 2 }}>
      <Typography id={id} component="h3" sx={{ fontWeight: 700, fontSize: 15 }}>
        {title}
      </Typography>
      {hint && <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: 0.25, mb: 1.5 }}>{hint}</Typography>}
      <Stack spacing={2} sx={{ mt: hint ? 0 : 1.5 }}>
        {children}
      </Stack>
    </Box>
  );
}

export function PromotionDialog({
  menu,
  businessId,
  timezone,
  promotionId,
  initial,
  title,
  onClose,
}: {
  menu: MenuAdmin;
  businessId: string;
  timezone: string;
  /** Düzenlenen promosyon; yoksa yeni. */
  promotionId: string | null;
  initial: PromoDraft;
  title: string;
  onClose(): void;
}) {
  const ds = useDs();
  const narrow = useNarrow();
  const [d, setD] = useState<PromoDraft>(initial);
  const [tried, setTried] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const save = useAccountMutation(
    (api, body: object) => (promotionId ? api.put(`/pos/ops/promotions/${promotionId}`, body) : api.post('/pos/ops/promotions', { businessId, ...body })),
    POS_PROMOS_INVALIDATE,
  );
  const set = (patch: Partial<PromoDraft>) => setD((x) => ({ ...x, ...patch }));
  const result = promoBody(d);
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);

  const categories = useMemo<Opt[]>(() => menu.categories.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name })), [menu]);
  const items = useMemo<Opt[]>(() => {
    const cat = new Map(menu.categories.map((c) => [c.id, c.name]));
    return menu.items.filter((i) => !i.archived).map((i) => ({ id: i.id, name: i.name, group: i.menuCategoryId ? (cat.get(i.menuCategoryId) ?? 'Kategorisiz') : 'Kategorisiz' })).sort((a, b) => a.group.localeCompare(b.group, 'tr') || a.name.localeCompare(b.name, 'tr'));
  }, [menu]);
  const branches = menu.branches.map((b) => ({ id: b.id, name: b.name }));
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ticketOnlyEffects = d.effectType === 'FIXED_PRICE' || d.effectType === 'BUY_X_PAY_Y';
  const crossesMidnight = !!d.dailyStart && !!d.dailyEnd && d.dailyEnd < d.dailyStart;

  const close = () => (dirty && !save.isPending ? setConfirmClose(true) : onClose());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!result.body) return;
    save.mutate(result.body, { onSuccess: onClose });
  };

  return (
    <Dialog open onClose={close} maxWidth="md" fullWidth fullScreen={narrow} scroll="paper" aria-labelledby="pos-promo-title">
      <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
        <DialogTitle id="pos-promo-title">{title}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField autoFocus label="Ad" required value={d.name} onChange={(e) => set({ name: e.target.value })} helperText="Satış ekranında kalemin yanında ve fişte görünür." slotProps={{ htmlInput: { maxLength: 80 } }} sx={{ flex: 1 }} />
              <TextField label="Açıklama" value={d.description} onChange={(e) => set({ description: e.target.value })} helperText="İsteğe bağlı; personel için not." slotProps={{ htmlInput: { maxLength: 300 } }} sx={{ flex: 1.4 }} />
            </Stack>

            <Section title="Kapsam" hint="İndirimin uygulanacağı ürünler. Kategori ya da ürün seçmezseniz bütün ürünlere uygulanır. Şube ve sipariş türü boşsa hepsinde geçerlidir.">
              <MultiPicker label="Kategoriler" options={categories} value={d.categoryIds} onChange={(v) => set({ categoryIds: v })} />
              <MultiPicker label="Ürünler" options={items} value={d.itemIds} onChange={(v) => set({ itemIds: v })} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                {branches.length > 1 && (
                  <Box sx={{ flex: 1 }}>
                    <MultiPicker label="Şubeler" options={branches} value={d.branchIds} onChange={(v) => set({ branchIds: v })} helperText="Boş: bütün şubeler" />
                  </Box>
                )}
                <FormGroup row aria-label="Sipariş türleri" sx={{ flex: 1 }}>
                  {ORDER_TYPES.map((o) => (
                    <FormControlLabel
                      key={o}
                      control={<Checkbox checked={d.orderTypes.includes(o)} onChange={(e) => set({ orderTypes: ORDER_TYPES.filter((x) => (x === o ? e.target.checked : d.orderTypes.includes(x))) })} />}
                      label={ORDER_TYPE_TEXT[o]}
                    />
                  ))}
                </FormGroup>
              </Stack>
              {d.orderTypes.length === 0 && <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: '-8px !important' }}>Sipariş türü seçilmedi: masada, gel-al ve paket serviste geçerli.</Typography>}
            </Section>

            <Section title="Koşul" hint={'Promosyonun geçerli olması için adisyonda bulunması gerekenler. Tetikleyen ürün ("birincil ürün"): ör. burger alana içecek %50 — burger tetikleyen, içecek kapsamdaki üründür.'}>
              <MultiPicker label="Tetikleyen kategoriler" options={categories} value={d.triggerCategoryIds} onChange={(v) => set({ triggerCategoryIds: v })} />
              <MultiPicker label="Tetikleyen ürünler" options={items} value={d.triggerItemIds} onChange={(v) => set({ triggerItemIds: v })} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
                <TextField
                  label="Tetikleyenden en az"
                  value={d.triggerQty}
                  disabled={!d.triggerItemIds.length && !d.triggerCategoryIds.length}
                  onChange={(e) => set({ triggerQty: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                  slotProps={{ htmlInput: { inputMode: 'numeric' }, input: { endAdornment: <InputAdornment position="end">adet</InputAdornment> } }}
                  sx={{ width: { xs: '100%', sm: 200 } }}
                />
                <TextField
                  label="En az sepet tutarı"
                  value={d.minSubtotal}
                  onChange={(e) => set({ minSubtotal: e.target.value })}
                  helperText="Boş: tutar şartı yok"
                  slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12 }, input: { endAdornment: <InputAdornment position="end">₺</InputAdornment> } }}
                  sx={{ width: { xs: '100%', sm: 200 } }}
                />
              </Stack>
              <FormControlLabel control={<Switch checked={d.requireCustomer} onChange={(e) => set({ requireCustomer: e.target.checked })} />} label="Yalnız müşteri (sadakat) tanımlı adisyonda" />
            </Section>

            <Section
              title="Zaman"
              hint={`Kalem promosyonu her kalemin sipariş saatine, adisyon promosyonu o anki saate göre değerlendirilir. Saatler işletmenin saat diliminde (${timezone}).`}
            >
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField type="datetime-local" label="Başlangıç" value={d.startsAt} onChange={(e) => set({ startsAt: e.target.value })} helperText="Boş: hemen" slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: 1 }} />
                <TextField type="datetime-local" label="Bitiş" value={d.endsAt} onChange={(e) => set({ endsAt: e.target.value })} helperText="Boş: süresiz" slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: 1 }} />
              </Stack>
              {localTz && timezone && localTz !== timezone && (d.startsAt || d.endsAt) && (
                <Alert severity="info">Başlangıç ve bitiş bu cihazın saatiyle ({localTz}) yorumlanır; işletmenin saat dilimi {timezone}.</Alert>
              )}
              <Box>
                <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }} id="pos-promo-days">
                  Günler
                </Typography>
                <ToggleButtonGroup
                  size="small"
                  value={d.weekdays}
                  onChange={(_, v: number[]) => set({ weekdays: [...v].sort((a, b) => a - b) })}
                  aria-labelledby="pos-promo-days"
                  sx={{ flexWrap: 'wrap' }}
                >
                  {WEEKDAYS.map((w) => (
                    <ToggleButton key={w.n} value={w.n} aria-label={w.long} sx={{ minWidth: 48 }}>
                      {w.short}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
                <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: 0.5 }}>{d.weekdays.length === 0 ? 'Gün seçilmedi: her gün geçerli.' : `${d.weekdays.length} gün seçili.`}</Typography>
              </Box>
              <Stack direction="row" spacing={2} alignItems="flex-start">
                <TextField type="time" label="Saat başlangıcı" value={d.dailyStart} onChange={(e) => set({ dailyStart: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: 1, maxWidth: 200 }} />
                <TextField type="time" label="Saat bitişi" value={d.dailyEnd} onChange={(e) => set({ dailyEnd: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: 1, maxWidth: 200 }} />
                {(d.dailyStart || d.dailyEnd) && (
                  <Button size="small" onClick={() => set({ dailyStart: '', dailyEnd: '' })} sx={{ mt: 1 }}>
                    Saati kaldır
                  </Button>
                )}
              </Stack>
              <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: '-8px !important' }}>
                {crossesMidnight
                  ? `Gece yarısını aşıyor: ${d.dailyStart}–${d.dailyEnd} aralığının gece yarısından sonraki kısmı bir önceki günün sayılır (ör. Cuma ${d.dailyStart}–${d.dailyEnd}, Cumartesi sabahını da kapsar).`
                  : 'Boş: gün boyu. Bitiş saati dahil değildir.'}
              </Typography>
            </Section>

            <Section title="Etki" hint="Otomatik uygulanır; yönetici onayı istemez. Elle indirim ya da ikram yapılmış kaleme promosyon uygulanmaz.">
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
                <TextField
                  select
                  label="Etki"
                  value={d.effectType}
                  onChange={(e) => {
                    const t = e.target.value as PromoEffect;
                    set({ effectType: t, effectValue: '', scope: t === 'FIXED_PRICE' || t === 'BUY_X_PAY_Y' ? 'LINE' : d.scope });
                  }}
                  sx={{ minWidth: 200 }}
                >
                  {(Object.keys(EFFECT_LABEL) as PromoEffect[]).map((k) => (
                    <MenuItem key={k} value={k}>
                      {EFFECT_LABEL[k]}
                    </MenuItem>
                  ))}
                </TextField>
                {d.effectType === 'BUY_X_PAY_Y' ? (
                  <>
                    <TextField label="Al (X)" value={d.buyQty} onChange={(e) => set({ buyQty: e.target.value.replace(/\D/g, '').slice(0, 2) })} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: 110 }} />
                    <TextField label="Öde (Y)" value={d.payQty} onChange={(e) => set({ payQty: e.target.value.replace(/\D/g, '').slice(0, 2) })} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: 110 }} />
                  </>
                ) : (
                  <TextField
                    label={d.effectType === 'PERCENT' ? 'Oran' : d.effectType === 'FIXED_PRICE' ? 'Birim fiyat' : d.scope === 'TICKET' ? 'Adisyondan indirim' : 'Adet başı indirim'}
                    value={d.effectValue}
                    onChange={(e) => set({ effectValue: e.target.value })}
                    slotProps={{
                      htmlInput: { inputMode: 'decimal', maxLength: 12 },
                      input: d.effectType === 'PERCENT' ? { startAdornment: <InputAdornment position="start">%</InputAdornment> } : { endAdornment: <InputAdornment position="end">₺</InputAdornment> },
                    }}
                    sx={{ width: { xs: '100%', sm: 200 } }}
                  />
                )}
                <TextField select label="Uygulandığı yer" value={d.scope} onChange={(e) => set({ scope: e.target.value as PromoScope })} sx={{ minWidth: 220 }} helperText={ticketOnlyEffects ? 'Sabit fiyat ve X al Y öde yalnız kalemlere uygulanır.' : undefined}>
                  {(Object.keys(SCOPE_LABEL) as PromoScope[]).map((k) => (
                    <MenuItem key={k} value={k} disabled={k === 'TICKET' && ticketOnlyEffects}>
                      {SCOPE_LABEL[k]}
                    </MenuItem>
                  ))}
                </TextField>
              </Stack>
              <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>
                {d.effectType === 'BUY_X_PAY_Y'
                  ? 'Kapsamdaki adetler fiyatına göre sıralanır; her X adette en ucuz (X − Y) adet bedava olur.'
                  : d.effectType === 'FIXED_PRICE'
                    ? 'Kapsamdaki ürünlerin birim fiyatı bu tutara iner (fiyatı zaten düşükse değişmez).'
                    : d.scope === 'TICKET'
                      ? 'Kapsamdaki kalemlerin toplamından düşülür; kalem promosyonu almış kalemler hesaba katılmaz.'
                      : 'Kapsamdaki her kaleme ayrı uygulanır.'}
              </Typography>
            </Section>

            <Section
              title="Öncelik"
              hint="Promosyonlar yüksek öncelikten düşüğe değerlendirilir. Birleştirilemeyen promosyon, başka promosyon almış kaleme uygulanmaz; birleştirilemeyen bir promosyon almış kaleme de başka promosyon eklenmez."
            >
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                <TextField label="Öncelik" value={d.priority} onChange={(e) => set({ priority: e.target.value.replace(/[^\d-]/g, '').slice(0, 5) })} helperText="-1000 ile 1000 arası; büyük olan önce" slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: { xs: '100%', sm: 200 } }} />
                <FormControlLabel control={<Switch checked={d.stackable} onChange={(e) => set({ stackable: e.target.checked })} />} label="Diğer promosyonlarla birleştirilebilir" />
                <FormControlLabel control={<Switch checked={d.active} onChange={(e) => set({ active: e.target.checked })} />} label="Etkin" />
              </Stack>
            </Section>

            {tried && result.problem && (
              <Alert severity="error" role="alert">
                {result.problem}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {promotionId ? 'Kaydet' : 'Promosyonu ekle'}
          </Button>
        </DialogActions>
      </form>
      <ConfirmDialog
        open={confirmClose}
        title="Kaydedilmemiş değişiklikler"
        text="Promosyonda kaydedilmemiş değişiklikler var. Kapatırsanız kaybolur."
        confirmLabel="Değişiklikleri at"
        danger
        onClose={() => setConfirmClose(false)}
        onConfirm={onClose}
      />
    </Dialog>
  );
}
