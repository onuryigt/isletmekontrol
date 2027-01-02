import { Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { ConfirmDialog, ErrorAlert, Loading } from '../../../../components/common';
import { useRead, useSave } from '../KitchenPanel';
import { t as translate, tx, currentLocale } from '../../../../i18n';

export const categoryNames: Record<string, string> = { FOOD_SAFETY: tx('Gıda güvenliği'), PRODUCT: tx('Ürün'), SERVICE: tx('Hizmet'), WAITING: tx('Bekleme'), BILLING: tx('Hesap ve ödeme'), HYGIENE: tx('Temizlik'), OTHER: tx('Diğer') };
export const usages: Record<string, string> = { ANY: tx('Her yerde'), EXPLAIN: tx('Şube açıklaması'), REPLY: tx('Müşteriye dönüş') };

export interface Template { id: string; name: string; usage: string; category: string | null; body: string; scope: 'BRANCH' | 'BUSINESS'; usedCount: number; archived: boolean }
export interface Templates { canBusiness: boolean; placeholders: string[]; items: Template[] }
interface Person { membershipId: string; name: string; hq?: boolean }
interface Settings {
  model: string;
  staff: Person[];
  managers: Person[];
  settings: { responseHours: number; criticalHours: number | null; autoEscalate: boolean; escalateTo: 'HQ' | 'MEMBER'; escalateMemberId: string | null; defaultAssignees: Record<string, string> };
}

/** Yer tutucuları şikâyetin güvenli bilgileriyle doldurur (kişisel veri yer tutucusu yoktur). */
export function fillTemplate(body: string, v: { branch: string; business: string; number: number; date?: Date }) {
  const map: Record<string, string> = {
    'şube': v.branch, 'işletme': v.business, 'şikâyet no': '#' + v.number,
    tarih: (v.date ?? new Date()).toLocaleDateString(currentLocale()),
  };
  return body.replace(/\{([^{}]*)\}/g, (all, key: string) => map[key.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ')] ?? all);
}

// ---------------------------------------------------------------------------
// Ayarlar
// ---------------------------------------------------------------------------

export function ComplaintSettingsPanel({ branchId, dirty }: { branchId: string; dirty?(v: boolean): void }) {
  const q = useRead<Settings>('complaints/' + branchId + '/settings');
  const save = useSave();
  const [f, setF] = useState<Settings['settings'] | null>(null);
  useEffect(() => { if (q.data && !f) setF(q.data.settings); }, [q.data, f]);
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!q.data || !f) return <Loading />;
  const single = q.data.model === 'SINGLE';
  const set = (patch: Partial<Settings['settings']>) => { setF({ ...f, ...patch }); dirty?.(true); };
  const hours = (v: string) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : 0; };
  const invalid = f.responseHours < 1 || f.responseHours > 168 || (f.criticalHours != null && (f.criticalHours < 1 || f.criticalHours > f.responseHours))
    || (f.escalateTo === 'MEMBER' && !f.escalateMemberId);
  return <Card variant="outlined" component="section" aria-label={translate('Şikâyet ayarları')}>
    <CardContent>
      <Stack spacing={2}>
        <Typography component="h2" variant="h6">{translate('Süre ve devir')}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField type="number" label={translate('Açıklama süresi (saat)')} value={f.responseHours} onChange={e => set({ responseHours: hours(e.target.value) })}
            inputProps={{ min: 1, max: 168 }} helperText={translate('1–168 saat. Varsayılan 24.')} error={f.responseHours < 1 || f.responseHours > 168} />
          <TextField type="number" label={translate('Kritik ve gıda güvenliği (saat)')} value={f.criticalHours ?? ''} onChange={e => set({ criticalHours: e.target.value === '' ? null : hours(e.target.value) })}
            inputProps={{ min: 1, max: 168 }} error={f.criticalHours != null && (f.criticalHours < 1 || f.criticalHours > f.responseHours)}
            helperText={translate('Boş bırakılırsa genel süre geçerli. Genel süreden uzun olamaz.')} />
        </Stack>
        <FormControlLabel control={<Switch checked={f.autoEscalate} onChange={e => set({ autoEscalate: e.target.checked })} />}
          label={single ? translate('Süre dolunca işletme sahibine yükselt') : translate('Süre dolunca genel merkeze devret')} />
        {f.autoEscalate && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField select label={translate('Kime')} value={f.escalateTo} onChange={e => set({ escalateTo: e.target.value as 'HQ' | 'MEMBER', escalateMemberId: e.target.value === 'HQ' ? null : f.escalateMemberId })} sx={{ minWidth: 240 }}>
            <MenuItem value="HQ">{single ? translate('İşletme sahibi') : translate('Genel merkez (hesap yöneticileri ve sahip)')}</MenuItem>
            <MenuItem value="MEMBER">{translate('Belirli bir kişi')}</MenuItem>
          </TextField>
          {f.escalateTo === 'MEMBER' && <TextField select label={translate('Devredilecek kişi')} value={f.escalateMemberId ?? ''} onChange={e => set({ escalateMemberId: e.target.value || null })} sx={{ minWidth: 240 }}
            helperText={translate('Yalnız bu şubeyi yönetebilen kişiler listelenir.')}>
            {q.data.managers.map(m => <MenuItem key={m.membershipId} value={m.membershipId}>{m.name}</MenuItem>)}
          </TextField>}
        </Stack>}
        <Alert severity="info">{translate('Devredilen şikâyet zaman çizelgesine ve işlem geçmişine yazılır, alıcılara bildirim gider ve “{sekme}” sekmesinde görünür. Değişiklik yeni şikâyetlere uygulanır; açık şikâyetlerin süresi değişmez.', { sekme: single ? translate('Sahibe yükseltilen') : translate('Devredilen') })}</Alert>
        <Typography component="h2" variant="h6">{translate('Sınıfa göre varsayılan görevli')}</Typography>
        <Typography variant="body2" color="text.secondary">{translate('Şikâyet bu sınıfla kaydedildiğinde ya da sınıflandırıldığında görevli boşsa kendiliğinden atanır.')}</Typography>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          {Object.entries(categoryNames).map(([k, v]) => <TextField key={k} select size="small" label={translate(v)} value={f.defaultAssignees[k] ?? ''}
            onChange={e => { const next = { ...f.defaultAssignees }; if (e.target.value) next[k] = e.target.value; else delete next[k]; set({ defaultAssignees: next }); }}>
            <MenuItem value="">{translate('Atama yok')}</MenuItem>
            {q.data!.staff.map(m => <MenuItem key={m.membershipId} value={m.membershipId}>{m.name}</MenuItem>)}
          </TextField>)}
        </Box>
        {save.feedback}
        <Stack direction="row" spacing={1}>
          <Button variant="contained" disabled={save.busy || invalid} onClick={async () => {
            const r = await save.run(a => a.put<Settings>('/pos/complaints/' + branchId + '/settings', f), translate('Şikâyet ayarları kaydedildi.'));
            if (r) { setF(r.settings); dirty?.(false); }
          }}>{translate('Ayarları kaydet')}</Button>
        </Stack>
      </Stack>
    </CardContent>
  </Card>;
}

// ---------------------------------------------------------------------------
// Yanıt şablonları
// ---------------------------------------------------------------------------

export function ComplaintTemplatesPanel({ branchId }: { branchId: string }) {
  const q = useRead<Templates>('complaints/' + branchId + '/templates');
  const save = useSave();
  const [editing, edit] = useState<Template | 'new' | null>(null);
  const [removing, remove] = useState<Template | null>(null);
  const [archived, showArchived] = useState(false);
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!q.data) return <Loading />;
  const items = q.data.items.filter(t => archived || !t.archived);
  const archivedCount = q.data.items.filter(t => t.archived).length;
  const base = '/pos/complaints/' + branchId + '/templates';
  return <Stack spacing={2} component="section" aria-label={translate('Yanıt şablonları')}>
    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }} useFlexGap>
      <Typography sx={{ flex: 1, minWidth: 200 }} variant="body2" color="text.secondary">{translate('Sık yazılan açıklama ve dönüş metinlerini şablona çevirin; şikâyet ayrıntısında tek seçimle metne eklenir.')}</Typography>
      {archivedCount > 0 && <FormControlLabel control={<Switch checked={archived} onChange={e => showArchived(e.target.checked)} />} label={translate('Arşivdekiler ({archivedCount})', { archivedCount })} />}
      <Button variant="contained" onClick={() => edit('new')}>{translate('Yeni şablon')}</Button>
    </Stack>
    {save.feedback}
    {!items.length && <Alert severity="info">{translate('Henüz şablon yok. Örneğin “Bekleme süresi özrü” ya da “Gıda güvenliği inceleme bilgisi” gibi bir şablon ekleyin.')}</Alert>}
    <Stack spacing={1} component="ul" aria-label={translate('Şablon listesi')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
      {items.map(t => <Card component="li" key={t.id} variant="outlined" sx={{ opacity: t.archived ? 0.7 : 1 }}>
        <CardContent sx={{ '&:last-child': { pb: 2 } }}>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }} useFlexGap>
            <Typography component="h3" variant="subtitle2" sx={{ mr: 1 }}>{t.name}</Typography>
            <Chip size="small" label={translate(usages[t.usage])} variant="outlined" />
            <Chip size="small" label={t.category ? translate(categoryNames[t.category]) : translate('Bütün sınıflar')} />
            <Chip size="small" label={t.scope === 'BUSINESS' ? translate('İşletmenin bütün şubeleri') : translate('Yalnız bu şube')} variant="outlined" />
            {t.archived && <Chip size="small" color="warning" label={translate('Arşivde')} />}
          </Stack>
          <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{t.body}</Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', alignItems: 'center' }} useFlexGap>
            <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{t.usedCount ? translate('{usedCount} kez kullanıldı', { usedCount: t.usedCount }) : translate('Henüz kullanılmadı')}</Typography>
            {(t.scope === 'BRANCH' || q.data!.canBusiness) && <>
              <Button size="small" onClick={() => edit(t)} aria-label={translate('{name} şablonunu düzenle', { name: t.name })}>{translate('Düzenle')}</Button>
              <Button size="small" disabled={save.busy} aria-label={(t.archived ? translate('{sablon} şablonunu arşivden çıkar', { sablon: t.name }) : translate('{sablon} şablonunu arşivle', { sablon: t.name }))}
                onClick={() => save.run(a => a.patch(base + '/' + t.id, { archived: !t.archived }), t.archived ? translate('Şablon arşivden çıkarıldı.') : translate('Şablon arşivlendi.'))}>{t.archived ? translate('Arşivden çıkar') : translate('Arşivle')}</Button>
              <Button size="small" color="error" onClick={() => remove(t)} aria-label={translate('{name} şablonunu sil', { name: t.name })}>{translate('Sil')}</Button>
            </>}
          </Stack>
        </CardContent>
      </Card>)}
    </Stack>
    {editing && <TemplateDialog branchId={branchId} template={editing === 'new' ? null : editing} canBusiness={q.data.canBusiness} placeholders={q.data.placeholders} close={() => edit(null)} />}
    <ConfirmDialog open={!!removing} title={translate('Şablonu sil')} danger blocked={save.busy} confirmLabel={translate('Sil')}
      text={translate('“{sablon}” kalıcı olarak silinecek. Daha önce bu şablonla yazılmış açıklamalar değişmez. Yalnız gizlemek istiyorsanız arşivleyin.', { sablon: removing?.name ?? '' })}
      onClose={() => remove(null)} onConfirm={async () => { const t = removing; remove(null); if (t) await save.run(a => a.delete(base + '/' + t.id), translate('Şablon silindi.')); }} />
  </Stack>;
}

function TemplateDialog({ branchId, template, canBusiness, placeholders, close }: { branchId: string; template: Template | null; canBusiness: boolean; placeholders: string[]; close: () => void }) {
  const save = useSave();
  const [f, set] = useState({ name: template?.name ?? '', usage: template?.usage ?? 'ANY', category: template?.category ?? '', scope: template?.scope ?? 'BRANCH', body: template?.body ?? '' });
  const title = template ? translate('Şablonu düzenle') : translate('Yeni yanıt şablonu');
  return <Dialog open onClose={save.busy ? undefined : close} fullWidth maxWidth="sm" aria-labelledby="complaint-template">
    <DialogTitle id="complaint-template">{title}</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField required label={translate('Şablon adı')} value={f.name} onChange={e => set({ ...f, name: e.target.value })} inputProps={{ maxLength: 80 }} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField select fullWidth label={translate('Nerede kullanılır')} value={f.usage} onChange={e => set({ ...f, usage: e.target.value })}>
            {Object.entries(usages).map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
          </TextField>
          <TextField select fullWidth label={translate('Sınıf (isteğe bağlı)')} value={f.category} onChange={e => set({ ...f, category: e.target.value })}>
            <MenuItem value="">{translate('Bütün sınıflar')}</MenuItem>
            {Object.entries(categoryNames).map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
          </TextField>
        </Stack>
        <TextField select label={translate('Geçerli olduğu yer')} value={f.scope} onChange={e => set({ ...f, scope: e.target.value as 'BRANCH' | 'BUSINESS' })}
          helperText={canBusiness ? undefined : translate('İşletmenin bütün şubeleri için işletmeyi yönetme yetkisi gerekir.')}>
          <MenuItem value="BRANCH">{translate('Yalnız bu şube')}</MenuItem>
          <MenuItem value="BUSINESS" disabled={!canBusiness}>{translate('İşletmenin bütün şubeleri')}</MenuItem>
        </TextField>
        <TextField required multiline minRows={4} label={translate('Metin')} value={f.body} onChange={e => set({ ...f, body: e.target.value })} inputProps={{ maxLength: 2000 }}
          helperText={translate('Müşteri adı, telefon gibi kişisel bilgiler için yer tutucu yoktur; şablona kişisel bilgi yazmayın.')} />
        <Box>
          <Typography variant="caption" color="text.secondary">{translate('Yer tutucu ekle:')}</Typography>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', mt: 0.5 }} useFlexGap>
            {placeholders.map(p => <Chip key={p} size="small" label={'{' + p + '}'} onClick={() => set({ ...f, body: (f.body ? f.body + ' ' : '') + '{' + p + '}' })} aria-label={translate('{p} yer tutucusunu ekle', { p })} />)}
          </Stack>
        </Box>
        {save.feedback}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close} disabled={save.busy}>{translate('Vazgeç')}</Button>
      <Button variant="contained" disabled={save.busy || !f.name.trim() || !f.body.trim()} onClick={async () => {
        const body = { name: f.name, usage: f.usage, category: f.category || null, scope: f.scope, body: f.body };
        const base = '/pos/complaints/' + branchId + '/templates';
        const r = await save.run(a => template ? a.patch(base + '/' + template.id, body) : a.post(base, body), translate('Şablon kaydedildi.'));
        if (r) close();
      }}>{translate('Kaydet')}</Button>
    </DialogActions>
  </Dialog>;
}
