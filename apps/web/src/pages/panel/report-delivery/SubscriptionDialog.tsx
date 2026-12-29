/** Rapor aboneliği penceresi: içerik, eklenen satış raporu, sıklık, kapsam ve alıcılar (`docs/sozlesme/rapor-aboneligi.md`). */
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  FormLabel,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { PAPER_COLORS } from '../../../design/tokens';
import { currentLocale, t as translate } from '../../../i18n';
import { fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccountMutation, useBranches, useBusinesses } from '../../../lib/queries';
import {
  type DigestPreview,
  fmtBytes,
  parseEmails,
  type RecipientOption,
  REPORT_SUBS_KEY,
  type ReportSubscription,
  type SubscriptionCatalog,
  type SubscriptionDraft,
  useRecipientOptions,
  useSubscriptionCatalog,
} from '../../../lib/reportDelivery';
import { useAccess } from '../../../lib/session';
import { ReportFields } from './ReportFields';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const MONTH_DAYS = Array.from({ length: 31 }, (_, d) => d + 1);
const pad = (n: number) => String(n).padStart(2, '0');

function toDraft(s: ReportSubscription | null, preset?: Partial<SubscriptionDraft>): SubscriptionDraft {
  return s
    ? { name: s.name, sections: s.sections, frequency: s.frequency, weekday: s.weekday, monthDay: s.monthDay ?? null, sendHour: s.sendHour, timeZone: s.timeZone, businessId: s.businessId, branchId: s.branchId, memberIds: s.memberIds, emails: s.emails, active: s.active, attachXlsx: s.attachXlsx ?? true, report: s.report ? { slug: s.report.slug, format: s.report.format, params: s.report.params } : null }
    : { name: 'Günlük satış özeti', sections: ['totals', 'branches', 'products', 'payments'], frequency: 'DAILY', weekday: 1, monthDay: 1, sendHour: 8, businessId: null, branchId: null, memberIds: [], emails: [], active: true, attachXlsx: true, report: null, ...preset };
}

/** Stok bölümleri satış izni istemez; yalnız stok gören kişi de alabilir. */
const isStock = (section: string) => section === 'stockCritical' || section === 'stockOnHand';

export function SubscriptionDialog({ initial, preset, onSaved, onClose }: { initial: ReportSubscription | null; preset?: Partial<SubscriptionDraft>; onSaved?(): void; onClose(): void }) {
  const access = useAccess();
  const catalog = useSubscriptionCatalog();
  const recipients = useRecipientOptions();
  const branches = useBranches();
  const businesses = useBusinesses();
  const [draft, setDraft] = useState<SubscriptionDraft>(() => toDraft(initial, preset));
  const [emailText, setEmailText] = useState(() => draft.emails.join(', '));
  const canExternal = !!access.data && (access.data.role.isOwner || can(access.data, 'SALES_MANAGE'));
  const parsed = useMemo(() => parseEmails(emailText), [emailText]);
  // Eski sunucu aylık gönderimi ve raporu tanımaz; alanları hiç gönderilmez.
  const reports = catalog.data?.reports;
  const { monthDay, report, ...common } = draft;
  const body = {
    ...common,
    weekday: draft.frequency === 'WEEKLY' ? draft.weekday : null,
    emails: canExternal ? parsed.valid : [],
    ...(reports ? { monthDay: draft.frequency === 'MONTHLY' ? monthDay : null, report } : {}),
  };
  const save = useAccountMutation((a, b: typeof body) => (initial ? a.put(`/report-subscriptions/${initial.id}`, b) : a.post('/report-subscriptions', b)), [REPORT_SUBS_KEY]);
  const previewMut = useAccountMutation((a, b: typeof body) => a.post<DigestPreview>('/report-subscriptions/preview', b), []);
  // Eski şubenin geç gelen sonucu yeni taslağa taşınmamalı.
  const sameDraft = !!previewMut.variables && JSON.stringify(previewMut.variables) === JSON.stringify(body);
  const scopeError = branches.error ?? businesses.error ?? recipients.error;
  const scopeBlocked = !catalog.data || !!scopeError || recipients.isPending || recipients.isFetching || branches.isPending || businesses.isPending || branches.isFetching || businesses.isFetching;

  const scopeValue = draft.branchId ? `br:${draft.branchId}` : draft.businessId ? `bz:${draft.businessId}` : '';
  const setScope = (v: string) => setDraft((d) => ({ ...d, businessId: v.startsWith('bz:') ? v.slice(3) : null, branchId: v.startsWith('br:') ? v.slice(3) : null }));
  const originalScope = initial?.branchId === draft.branchId && initial.businessId === draft.businessId;
  const members = (recipients.data ?? []).filter((r) => !r.savedOnly || initial?.memberIds.includes(r.id));
  const selectedMembers = members.filter((r) => draft.memberIds.includes(r.id));
  const incompatible = originalScope ? [] : selectedMembers.filter((r) => r.savedOnly);

  // Değişmeyen rapor gönderilmez, sunucudaki kalır: düzenleyenin o raporu görme izni olmayabilir.
  const sameReport = !!initial?.report && !!report && JSON.stringify([initial.report.slug, initial.report.format, initial.report.params]) === JSON.stringify([report.slug, report.format, report.params]);
  const stockOnly = !draft.report && draft.sections.length > 0 && draft.sections.every(isStock);
  const canReceive = (r: RecipientOption) => (r.canSeeSales && !stockOnly) || (!!r.canSeeStock && draft.sections.some(isStock));
  const receiveNote = (r: RecipientOption) => (canReceive(r) ? (r.canSeeSales ? null : translate('yalnız stok bölümlerini alır')) : stockOnly ? translate('stoğu göremez') : translate('satışları göremez'));
  const recipientCount = draft.memberIds.length + body.emails.length;
  const errors = [
    incompatible.length > 0 && translate('Şube kapsamını değiştirmek için şu alıcıları kaldırın: {names}', { names: incompatible.map((r) => r.name).join(', ') }),
    !draft.name.trim() && translate('Abonelik adını yazın.'),
    draft.sections.length === 0 && !draft.report && (reports ? translate('En az bir bölüm ya da rapor seçin.') : translate('En az bir bölüm seçin.')),
    recipientCount === 0 && translate('En az bir alıcı seçin.'),
    parsed.invalid.length > 0 && translate('Geçersiz e-posta: {join}', { join: parsed.invalid.join(', ') }),
  ].filter(Boolean) as string[];

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth scroll="paper">
      <DialogTitle>{initial ? translate('Aboneliği düzenle') : translate('Yeni e-posta aboneliği')}</DialogTitle>
      <DialogContent dividers inert={save.isPending}>
        <Stack spacing={2}>
          {catalog.data?.mailEnabled === false && <Alert severity="info">{translate('E-posta gönderimi kapalı. Rapor yine hazırlanır, dosyaları panelden indirilir.')}</Alert>}
          <ErrorAlert error={catalog.error} onRetry={() => void catalog.refetch()} />
          <ErrorAlert error={scopeError} onRetry={() => {
            if (recipients.error && !recipients.isFetching) void recipients.refetch();
            if (branches.error && !branches.isFetching) void branches.refetch();
            if (businesses.error && !businesses.isFetching) void businesses.refetch();
          }} />
          {initial && (
            <Typography variant="body2" color="text.secondary">
              {translate('Kaydeden kişi aboneliğin sahibi olur; özet onun yetkisindeki şubelerle hesaplanır. Şu anki sahibi: {kisi}.', { kisi: initial.ownerName })}
            </Typography>
          )}
          <TextField label={translate('Abonelik adı')} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <Box>
            <FormLabel component="legend" sx={{ fontSize: 14, mb: 0.5 }}>
              {translate('E-postadaki bölümler')}
            </FormLabel>
            <FormGroup>
              {(catalog.data?.sections ?? []).map((s) => (
                <FormControlLabel
                  key={s.key}
                  control={
                    <Checkbox
                      checked={draft.sections.includes(s.key)}
                      onChange={(e) => setDraft((d) => ({ ...d, sections: e.target.checked ? [...d.sections, s.key] : d.sections.filter((k) => k !== s.key) }))}
                    />
                  }
                  label={
                    <Box>
                      <Typography component="span">{s.label}</Typography>
                      <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                        {s.description}
                      </Typography>
                    </Box>
                  }
                  sx={{ alignItems: 'flex-start', mb: 0.5, '& .MuiCheckbox-root': { pt: 0.5 } }}
                />
              ))}
            </FormGroup>
          </Box>
          {reports && <ReportFields value={draft.report} reports={reports} formats={catalog.data?.reportFormats} onChange={(next) => setDraft((d) => ({ ...d, report: next }))} />}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField select label={translate('Sıklık')} value={draft.frequency} onChange={(e) => setDraft({ ...draft, frequency: e.target.value as SubscriptionDraft['frequency'], weekday: draft.weekday ?? 1, monthDay: draft.monthDay ?? 1 })} sx={{ minWidth: 140 }}>
              <MenuItem value="DAILY">{translate('Günlük (dünün özeti)')}</MenuItem>
              <MenuItem value="WEEKLY">{translate('Haftalık (son 7 gün)')}</MenuItem>
              {(reports || draft.frequency === 'MONTHLY') && <MenuItem value="MONTHLY">{translate('Aylık (önceki ay)')}</MenuItem>}
            </TextField>
            {draft.frequency === 'WEEKLY' && (
              <TextField select label={translate('Gün')} value={draft.weekday ?? 1} onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) })} sx={{ minWidth: 140 }}>
                {(catalog.data?.weekdays ?? []).map((w) => (
                  <MenuItem key={w.value} value={w.value}>
                    {w.label}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {draft.frequency === 'MONTHLY' && (
              <TextField select label={translate('Ayın günü')} value={draft.monthDay ?? 1} onChange={(e) => setDraft({ ...draft, monthDay: Number(e.target.value) })} helperText={(draft.monthDay ?? 1) > 28 ? translate('Ay kısaysa son gün gönderilir.') : undefined} sx={{ minWidth: 140 }}>
                {MONTH_DAYS.map((d) => (
                  <MenuItem key={d} value={d}>
                    {d === 31 ? translate('Son gün|ay') : d}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField select label={translate('Saat')} value={draft.sendHour} onChange={(e) => setDraft({ ...draft, sendHour: Number(e.target.value) })} sx={{ minWidth: 110 }}>
              {HOURS.map((h) => (
                <MenuItem key={h} value={h}>
                  {pad(h)}:00
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <TextField select label={translate('Şube kapsamı')} disabled={scopeBlocked} value={scopeValue} onChange={(e) => setScope(e.target.value)} helperText={translate('Yalnız satışlarını görebildiğiniz şubeler özetlenir.')}>
            <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
            {(businesses.data ?? []).map((bz) => [
              <MenuItem key={`bz:${bz.id}`} value={`bz:${bz.id}`}>
                {translate('{isletme} (bütün şubeler)', { isletme: bz.name })}
              </MenuItem>,
              ...(branches.data ?? [])
                .filter((br) => br.businessId === bz.id)
                .map((br) => (
                  <MenuItem key={`br:${br.id}`} value={`br:${br.id}`} sx={{ pl: 4 }}>
                    {br.name}
                  </MenuItem>
                )),
            ])}
          </TextField>
          <Autocomplete
            multiple
            options={originalScope ? members : members.filter((r) => !r.savedOnly)}
            disabled={!!recipients.error || recipients.isPending}
            loading={recipients.isLoading}
            value={selectedMembers}
            onChange={(_, v) => setDraft({ ...draft, memberIds: v.map((r) => r.id) })}
            getOptionLabel={(o) => `${o.name} · ${o.email}`}
            getOptionDisabled={(o) => !canReceive(o)}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderOption={(props, o) => (
              <li {...props} key={o.id}>
                <Box>
                  <Typography>{o.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {o.email}{o.role && ' · ' + o.role}
                    {receiveNote(o) && ' · ' + receiveNote(o)}
                  </Typography>
                </Box>
              </li>
            )}
            renderInput={(p) => <TextField {...p} label={translate('İşletme kullanıcıları')} helperText={draft.sections.some(isStock) ? translate('Satışları ya da stoğu görebilen kişiler seçilebilir; herkes yalnız görebildiği bölümü alır.') : translate('Yalnız satış raporlarını görebilen kişiler seçilebilir.')} />}
          />
          {canExternal ? (
            <TextField
              label={translate('Diğer e-posta adresleri')}
              value={emailText}
              onChange={(e) => setEmailText(e.target.value)}
              multiline
              minRows={2}
              placeholder={translate('muhasebe@ornek.com, ortak@ornek.com')}
              error={parsed.invalid.length > 0}
              helperText={parsed.invalid.length ? translate('Geçersiz: {join}', { join: parsed.invalid.join(', ') }) : translate('Virgülle ayırın. Hesap dışı kişilere satış özeti gider; dikkatli ekleyin.')}
            />
          ) : (
            <Typography variant="body2" color="text.secondary">
              {translate('Hesap dışı e-posta adresi eklemek için hesap sahibi ya da satış yönetim izni gerekir.')}
            </Typography>
          )}
          <FormControlLabel control={<Switch checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />} label={translate('Etkin')} />
          <FormControlLabel
            control={<Switch checked={draft.attachXlsx !== false} onChange={(e) => setDraft({ ...draft, attachXlsx: e.target.checked })} />}
            label={translate('Özeti Excel (XLSX) eki olarak da gönder')}
          />
          {errors.length > 0 && <Alert severity="info">{errors.join(' ')}</Alert>}
          <ErrorAlert error={save.error} onRetry={() => save.reset()} />
          {sameDraft && <ErrorAlert error={previewMut.error} onRetry={() => previewMut.reset()} />}
          {!scopeBlocked && sameDraft && previewMut.data && !previewMut.error && <PreviewBody preview={previewMut.data} sections={catalog.data?.sections} />}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button startIcon={<VisibilityOutlinedIcon />} disabled={scopeBlocked || errors.length > 0 || previewMut.isPending || save.isPending} onClick={() => previewMut.mutate(body)}>
          {previewMut.isPending ? translate('Hazırlanıyor') : translate('Önizle')}
        </Button>
        <Button variant="contained" disabled={scopeBlocked || errors.length > 0 || save.isPending || previewMut.isPending} onClick={() => save.mutate(sameReport ? { ...body, report: undefined } : body, { onSuccess: () => (onSaved?.(), onClose()) })}>
          {save.isPending ? translate('Kaydediliyor') : translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function PreviewBody({ preview, sections }: { preview: DigestPreview; sections?: SubscriptionCatalog['sections'] }) {
  const [mode, setMode] = useState<'html' | 'text'>('html');
  const list = Array.isArray(preview.recipients) ? preview.recipients : null;
  const hidden = (preview.hiddenSections ?? []).map((k) => sections?.find((s) => s.key === k)?.label ?? k);
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">
        {translate('Konu')}
      </Typography>
      <Typography sx={{ fontWeight: 600, mb: 1, overflowWrap: 'anywhere' }}>{preview.subject}</Typography>
      {preview.attachment && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
          {translate('Ek:')}{' '}{preview.attachment.filename} ({translate('{n} KB', { n: Math.max(1, Math.round(preview.attachment.bytes / 1024)) })})
        </Typography>
      )}
      {preview.report && (
        preview.report.error ? (
          <Alert severity="warning" sx={{ mb: 1 }}>{translate('{rapor} hazırlanamadı: {neden}', { rapor: preview.report.title, neden: preview.report.error })}</Alert>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5, overflowWrap: 'anywhere' }}>
            {preview.report.attached ? translate('Ek:') : translate('Panelden inecek:')}{' '}
            {[preview.report.filename ?? preview.report.title, preview.report.bytes !== null && fmtBytes(preview.report.bytes), preview.report.rows !== null && translate('{n} satır', { n: preview.report.rows.toLocaleString(currentLocale()) })].filter(Boolean).join(' · ')}
            {!preview.report.attached && ' · ' + translate('dosya e-postaya sığmıyor')}
          </Typography>
        )
      )}
      {hidden.length > 0 && (
        <Alert severity="info" sx={{ mb: 1 }}>{translate('Görme izniniz olmadığı için size gösterilmeyen bölümler: {liste}. Her alıcı kendi izniyle görebildiğini alır.', { liste: hidden.join(', ') })}</Alert>
      )}
      {preview.chart && (
        <Box sx={{ mb: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
            {translate('Ek:')}{' '}{preview.chart.filename} ({translate('{n} KB', { n: Math.max(1, Math.round(preview.chart.bytes / 1024)) })})
          </Typography>
          <Box component="img" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.chart.svg)}`} alt={translate('E-postaya eklenen satış grafiği')}
            sx={{ display: 'block', width: '100%', maxWidth: 720, height: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }} />
        </Box>
      )}
      {preview.sendAt && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {translate('Gönderim:')}{' '}{fmtDateTime(preview.sendAt)}
        </Typography>
      )}
      {list && (
        <Box sx={{ mb: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {translate('Alıcılar')}
          </Typography>
          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
            {list.map((r) => (
              <Tooltip key={r.email} title={r.skip ?? ''}>
                <Chip size="small" label={r.name ? `${r.name} · ${r.email}` : r.email} color={r.skip ? 'warning' : 'default'} variant={r.skip ? 'filled' : 'outlined'} />
              </Tooltip>
            ))}
          </Stack>
          {list.some((r) => r.skip) && (
            <Typography variant="body2" color="warning.main" sx={{ mt: 0.5 }}>
              {translate('Sarı işaretli alıcılara gönderilmeyecek:')}{' '}{list.filter((r) => r.skip).map((r) => `${r.name ?? r.email} (${r.skip})`).join('; ')}
            </Typography>
          )}
        </Box>
      )}
      <Tabs value={mode} onChange={(_, v: 'html' | 'text') => setMode(v)} sx={{ minHeight: 36, mb: 1 }}>
        <Tab value="html" label={translate('Görünüm|liste')} sx={{ minHeight: 36 }} />
        <Tab value="text" label={translate('Düz metin')} sx={{ minHeight: 36 }} />
      </Tabs>
      {mode === 'html' ? (
        <Box component="iframe" title={translate('E-posta önizlemesi')} sandbox="" srcDoc={preview.html} sx={{ width: '100%', height: 420, border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: PAPER_COLORS.paper }} />
      ) : (
        <Box component="pre" sx={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 14, m: 0, p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 420, overflow: 'auto' }}>
          {preview.text}
        </Box>
      )}
    </Box>
  );
}
