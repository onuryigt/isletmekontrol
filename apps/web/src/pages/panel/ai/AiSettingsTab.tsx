/**
 * Yapay zekâ ayarları: sağlayıcılar, model bilgisi ve sırası, özellik
 * anahtarları, kişi başı sınır ve uyarı eşiği. Yalnızca AI_MANAGE.
 */
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CloseIcon from '@mui/icons-material/Close';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { Meter, SectionCard, StatusBadge } from '../../../components/ui';
import { AI_INVALIDATE, type AiEffort, type AiModel, type AiModelRow, type AiSettings, EFFORT_LABEL, effortsOf, fmtCredits, MODEL_TASK_LABEL, MODEL_TRIES, type ModelTask, modelsByProvider, multiplierLabel, recommendedOrder, speedLabel, useAiOverview } from '../../../lib/ai';
import { useAccountMutation } from '../../../lib/queries';
import { CreditStateNote } from './CreditState';
import { OwnKeysCard } from './OwnKeysCard';
import { t as translate, tx } from '../../../i18n';

type Switches = Pick<AiSettings, 'assistantEnabled' | 'freeTextEnabled' | 'documentEnabled' | 'shiftExplainEnabled' | 'invoiceReadEnabled' | 'connectionsEnabled'>;

const SWITCHES: { key: keyof Switches; label: string; help: string; needsProvider?: boolean }[] = [
  { key: 'assistantEnabled', label: tx('Asistan'), help: tx('Panelin sağından açılan asistan ve hazır sorular (kredi harcamaz).') },
  { key: 'freeTextEnabled', label: tx('Serbest soru'), help: tx('Hazır sorulara uymayan sorular sağlayıcıya gider ve kredi harcar. Yanıt için gereken ciro, kâr, gider ve stok gibi raporların toplamları da gönderilir; kişinin yetkisi dışındaki veri ve personel adları gönderilmez. Kendi anahtarınızda bir soru iki istek sayılır.'), needsProvider: true },
  { key: 'documentEnabled', label: tx('Belge okuma'), help: tx('Konuşmaya eklenen metin belgesini özetler, kredi harcar.'), needsProvider: true },
  { key: 'shiftExplainEnabled', label: tx('Vardiya önerisi açıklaması'), help: tx('Kural tabanlı öneriyi düz Türkçeyle açıklar, kredi harcar.'), needsProvider: true },
  { key: 'invoiceReadEnabled', label: tx('Fatura okuma'), help: tx('Fatura fotoğrafından satırları okur (fatura okuyucu hazır olduğunda), kredi harcar.'), needsProvider: true },
  { key: 'connectionsEnabled', label: tx('Dış asistan bağlantısı'), help: tx('ChatGPT, Claude gibi asistanların salt okunur anahtarla bağlanması.') },
];

/** `task` doluysa o işin kendi sırasıdır: model eklenir, çıkarılır; boş sıra genel sırayı izler. */
function ModelOrderDialog({ task, models, order, rows: saved, onClose, onSave, busy, error }: { task: ModelTask | null; models: AiModel[]; order: string[]; /** Yoksa sunucu satır adı ve derinliği saklamıyor. */ rows?: Record<string, AiModelRow>; busy: boolean; error: unknown; onClose(): void; onSave(next: string[], rows: Record<string, AiModelRow>): void }) {
  const known = order.filter((k) => models.some((m) => m.key === k));
  const [list, setList] = useState<string[]>(() => (task ? known : known.concat(models.map((m) => m.key).filter((k) => !known.includes(k)))));
  const [rows, setRows] = useState<Record<string, AiModelRow>>(saved ?? {});
  const setRow = (key: string, next: AiModelRow) => setRows((all) => ({ ...all, [key]: { ...all[key], ...next } }));
  const move = (i: number, d: -1 | 1) => {
    const next = [...list];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    setList(next);
  };
  const best = recommendedOrder(models).slice(0, task ? MODEL_TRIES : undefined);
  const rest = models.filter((m) => !list.includes(m.key));
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{task ? translate('{is} sırası', { is: translate(MODEL_TASK_LABEL[task].label) }) : translate('Model sırasını yönet')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} />
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Önce ilk model denenir; yanıt veremezse sıradaki dener, en çok {n} model. Kredi yalnız yanıt verenden bir kez düşer.', { n: MODEL_TRIES })}
        </Typography>
        <Button variant="outlined" sx={{ mb: 2, minHeight: 44 }} disabled={busy || best.join() === list.join()} onClick={() => setList(best)}>
          {translate('Önerilen sırayı uygula')}
        </Button>
        {!list.length && <Typography variant="body2">{translate('Bu iş genel sırayı izler.')}</Typography>}
        <Stack spacing={1} component="ol" sx={{ p: 0, m: 0, listStyle: 'none' }} aria-label={translate('Model sırası')}>
          {list.map((k, i) => {
            const m = models.find((x) => x.key === k)!;
            return (
              <Stack key={k} component="li" direction="row" alignItems="center" useFlexGap flexWrap="wrap" columnGap={0.5} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, pl: 1.5, minHeight: 48 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2">
                    {i + 1}. {m.label}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {m.providerLabel} · {multiplierLabel(m.creditMultiplier)}
                  </Typography>
                </Box>
                <IconButton sx={{ width: 44, height: 44 }} aria-label={translate('{model} yukarı', { model: m.label })} disabled={busy || i === 0} onClick={() => move(i, -1)}>
                  <ArrowUpwardIcon fontSize="small" />
                </IconButton>
                <IconButton sx={{ width: 44, height: 44 }} aria-label={translate('{model} aşağı', { model: m.label })} disabled={busy || i === list.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDownwardIcon fontSize="small" />
                </IconButton>
                {task && (
                  <IconButton sx={{ width: 44, height: 44 }} aria-label={translate('{model} modelini çıkar', { model: m.label })} disabled={busy} onClick={() => setList(list.filter((x) => x !== k))}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                )}
                {saved && (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ flexBasis: '100%', pr: 1.5, pt: 0.5, pb: 1.5 }}>
                    <TextField size="small" fullWidth label={translate('Satır adı (isteğe bağlı)')} value={rows[k]?.name ?? ''} disabled={busy} onChange={(e) => setRow(k, { name: e.target.value })} slotProps={{ htmlInput: { maxLength: 60, 'aria-label': translate('{model} satır adı', { model: m.label }) } }} />
                    <TextField select size="small" fullWidth label={translate('Düşünme derinliği')} value={rows[k]?.effort ?? ''} disabled={busy} onChange={(e) => setRow(k, { effort: (e.target.value || undefined) as AiEffort | undefined })}
                      slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-labelledby': undefined, 'aria-label': translate('{model} düşünme derinliği', { model: m.label }) } }, inputLabel: { shrink: true } }}>
                      <MenuItem value="">{translate('Varsayılan')}</MenuItem>
                      {effortsOf(m).map((e) => <MenuItem key={e} value={e}>{translate(EFFORT_LABEL[e])}</MenuItem>)}
                    </TextField>
                  </Stack>
                )}
              </Stack>
            );
          })}
        </Stack>
        {task && rest.length > 0 && (
          <TextField select size="small" fullWidth sx={{ mt: 2 }} label={translate('Sıraya model ekle')} value="" disabled={busy} onChange={(e) => setList([...list, e.target.value])}>
            {rest.map((m) => (
              <MenuItem key={m.key} value={m.key}>
                {m.label} · {m.providerLabel} · {multiplierLabel(m.creditMultiplier)}
              </MenuItem>
            ))}
          </TextField>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={busy} onClick={() => onSave(list, Object.fromEntries(list.flatMap((k) => { const name = rows[k]?.name?.trim(); const effort = rows[k]?.effort; return name || effort ? [[k, { ...(name ? { name } : {}), ...(effort ? { effort } : {}) }]] : []; })))}>
          {translate('Sırayı kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Sırada görünen metin: verilen ad ya da model adı, seçildiyse derinliğiyle. */
const rowText = (m: AiModel, row: AiModelRow | undefined) => `${row?.name ?? m.label}${row?.effort ? ` (${translate(EFFORT_LABEL[row.effort])})` : ''}`;

export function AiSettingsTab() {
  const overview = useAiOverview();
  const save = useAccountMutation((api, body: Partial<AiSettings>) => api.put<AiSettings>('/ai/settings', body), AI_INVALIDATE);
  const [limit, setLimit] = useState('');
  const [warn, setWarn] = useState('20');
  /** Açık sıra penceresi: `null` kapalı, `GENERAL` genel sıra. */
  const [ordering, setOrdering] = useState<ModelTask | 'GENERAL' | null>(null);
  const openOrder = (which: ModelTask | 'GENERAL') => {
    save.reset();
    setOrdering(which);
  };
  const s = overview.data?.settings;
  useEffect(() => {
    if (!s) return;
    setLimit(s.perUserMonthlyLimit ? String(s.perUserMonthlyLimit) : '');
    setWarn(String(s.warnPercent));
  }, [s]);

  if (overview.isPending) return <Loading rows={4} />;
  if (overview.error) return <ErrorAlert error={overview.error} onRetry={() => overview.refetch()} />;
  const o = overview.data!;
  if (!s) return <Alert severity="info">{translate('Yapay zekâ ayarlarını yalnızca yapay zekâ yöneticisi değiştirebilir.')}</Alert>;

  const groups = modelsByProvider(o.models);
  const limitNum = limit.trim() ? Number(limit) : null;
  const warnNum = Number(warn);
  const limitBad = limitNum !== null && (!Number.isInteger(limitNum) || limitNum < 1 || limitNum > 100_000);
  const warnBad = !Number.isInteger(warnNum) || warnNum < 0 || warnNum > 90;
  const limitsDirty = limitNum !== s.perUserMonthlyLimit || warnNum !== s.warnPercent;

  return (
    <Stack spacing={3}>
      <ErrorAlert error={ordering ? null : save.error} />
      <OwnKeysCard />

      <SectionCard title={translate('Sağlayıcılar')} subtitle={translate('Kendi anahtarınız kullanılmadığında serbest soru, belge okuma ve açıklamalar platformun sağlayıcısından geçer ve yapay zekâ kredisi düşer.')}>
        {groups.length === 0 ? (
          <Alert severity="info">
            {translate('Bu kurulumda tanımlı yapay zekâ sağlayıcısı yok. Asistan hazır soruları kredi harcamadan yanıtlamaya devam eder; serbest soru ve belge okuma sağlayıcı tanımlanınca açılır.')}
          </Alert>
        ) : (
          <Grid container spacing={2}>
            {groups.map((g) => (
              <Grid key={g.provider} size={{ xs: 12, sm: 6, md: 4 }}>
                <Card variant="outlined" sx={{ p: 2, height: '100%' }} component="section" aria-label={g.label}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography fontWeight={600}>{g.label}</Typography>
                    <StatusBadge status="ahead" label={translate('Bağlı')} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                    {translate('{n} model · en düşük çarpan {carpan}', { n: g.models.length, carpan: multiplierLabel(Math.min(...g.models.map((m) => m.creditMultiplier))) })}
                  </Typography>
                </Card>
              </Grid>
            ))}
          </Grid>
        )}
      </SectionCard>

      {o.models.length > 0 && (
        <SectionCard
          title={translate('Modeller')}
          subtitle={translate('Her yanıt, modelin kredi çarpanıyla hesaplanır. Hazır sorular hiçbir modelde kredi harcamaz.')}
          action={
            o.ownKey ? undefined : (
              <Button variant="outlined" onClick={() => openOrder('GENERAL')}>
                {translate('Model sırasını yönet')}
              </Button>
            )
          }
        >
          <TableContainer>
            <Table size="small" aria-label={translate('Model bilgisi')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Sıra')}</TableCell>
                  <TableCell>{translate('Model')}</TableCell>
                  <TableCell>{translate('Sağlayıcı')}</TableCell>
                  <TableCell>{translate('Hız')}</TableCell>
                  <TableCell align="right">{translate('Kredi çarpanı')}</TableCell>
                  <TableCell>{translate('Açıklama')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {o.models.map((m, i) => (
                  <TableRow key={m.key}>
                    <TableCell>{i + 1}</TableCell>
                    <TableCell>
                      {m.label} {m.recommended && <StatusBadge status="info" label={translate('Önerilen')} />}
                    </TableCell>
                    <TableCell>{m.providerLabel}</TableCell>
                    <TableCell>{speedLabel(m.speed)}</TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {multiplierLabel(m.creditMultiplier)}
                    </TableCell>
                    <TableCell>{m.description}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </SectionCard>
      )}

      {o.models.length > 0 && !o.ownKey && (
        <SectionCard title={translate('Görev başına model')} subtitle={translate('Her iş için ayrı model seçebilirsiniz; örneğin fatura okumada daha dikkatli, asistanda daha hızlı bir model. Seçilmeyen iş genel sırayı izler.')}>
          <Stack component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }} aria-label={translate('Görev başına model')}>
            {(Object.keys(MODEL_TASK_LABEL) as ModelTask[]).map((t) => {
              const own = (s.taskModelOrder?.[t] ?? []).flatMap((k) => { const m = o.models.find((x) => x.key === k); return m ? [rowText(m, s.modelRows?.[t]?.[k])] : []; });
              const label = translate(MODEL_TASK_LABEL[t].label);
              return (
                <Stack key={t} component="li" direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1} sx={{ py: 1.5, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600}>{label}</Typography>
                    <Typography variant="caption" color="text.secondary" component="p">{translate(MODEL_TASK_LABEL[t].help)}</Typography>
                    <Typography variant="body2" sx={{ mt: 0.5 }}>
                      {own.length ? own.map((name, i) => `${i + 1}. ${name}`).join(' · ') : translate('Genel sırayı izle ({model})', { model: o.models[0]?.label ?? '' })}
                    </Typography>
                  </Box>
                  <Button variant="outlined" sx={{ minHeight: 44, alignSelf: { xs: 'flex-start', sm: 'center' } }} aria-label={translate('{is} sırasını düzenle', { is: label })} disabled={save.isPending} onClick={() => openOrder(t)}>
                    {translate('Sırayı düzenle')}
                  </Button>
                </Stack>
              );
            })}
          </Stack>
        </SectionCard>
      )}

      <SectionCard title={translate('Özellikler')} subtitle={translate('Kapatılan özellik asistanda ve bağlantılarda hemen kapanır; geçmiş silinmez.')}>
        <Stack spacing={1}>
          {SWITCHES.map((sw) => (
            <Box key={sw.key}>
              <FormControlLabel
                control={
                  <Switch
                    checked={s[sw.key]}
                    disabled={save.isPending}
                    onChange={(e) => save.mutate({ [sw.key]: e.target.checked })}
                    slotProps={{ input: { 'aria-label': translate(sw.label) } }}
                  />
                }
                label={translate(sw.label)}
              />
              <Typography variant="caption" color="text.secondary" component="div" sx={{ ml: 6, mt: -0.5 }}>
                {translate(sw.help)}
                {sw.needsProvider && !o.providerAvailable ? translate(' Sağlayıcı tanımlanana kadar çalışmaz.') : ''}
              </Typography>
            </Box>
          ))}
        </Stack>
      </SectionCard>

      {o.ratings && (
        <SectionCard title={translate('Yanıt puanları')} subtitle={translate('Son 30 günde kişilerin asistan yanıtlarına verdiği puanlar. Beğenilmeyen yanıtı çok olan modeli sıradan çıkarabilirsiniz.')}>
          {o.ratings.up + o.ratings.down === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {translate('Henüz puanlanan yanıt yok.')}
            </Typography>
          ) : (
            <Stack spacing={0.5}>
              <Typography variant="body2">
                {translate('{yararli} yararlı · {degil} yararlı değil', { yararli: o.ratings.up, degil: o.ratings.down })}
              </Typography>
              {o.ratings.byModel.map((r) => (
                <Typography key={r.model} variant="caption" color="text.secondary">
                  {o.models.find((m) => m.key === r.model)?.label ?? r.model}: {translate('{yararli} yararlı, {degil} yararlı değil', { yararli: r.up, degil: r.down })}
                </Typography>
              ))}
            </Stack>
          )}
        </SectionCard>
      )}

      <SectionCard title={translate('Kredi sınırları')} subtitle={translate('Hesabın aylık kredisi {kredi}. Kullanılmayan aylık kredi ay sonunda düşer.', { kredi: fmtCredits(o.monthlyCredits) })}>
        <Stack spacing={2} sx={{ maxWidth: 520 }}>
          <CreditStateNote overview={o} />
          <Box>
            <Stack direction="row" justifyContent="space-between">
              <Typography variant="body2">{translate('Bu ay kullanılan')}</Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {fmtCredits(o.balance.monthly.used)} / {fmtCredits(o.balance.monthly.granted)}
              </Typography>
            </Stack>
            <Meter value={o.balance.monthly.used} max={Math.max(1, o.balance.monthly.granted)} label={translate('Aylık kredi kullanımı')} />
          </Box>
          <TextField
            label={translate('Kişi başı aylık sınır')}
            value={limit}
            onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))}
            helperText={limitBad ? translate('1 ile 100.000 arasında olmalı.') : translate('Boş bırakılırsa sınır yok. Sınırı aşan kişi o ay serbest soru soramaz.')}
            error={limitBad}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <TextField
            label={translate('Uyarı eşiği (kalan yüzde)')}
            value={warn}
            onChange={(e) => setWarn(e.target.value.replace(/\D/g, ''))}
            helperText={warnBad ? translate('0 ile 90 arasında olmalı.') : translate('Kalan kredi bu yüzdenin altına inince yapay zekâ yöneticilerine bildirim gider. 0: uyarı yok.')}
            error={warnBad}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <Box>
            <Button variant="contained" disabled={!limitsDirty || limitBad || warnBad || save.isPending} onClick={() => save.mutate({ perUserMonthlyLimit: limitNum, warnPercent: warnNum })}>
              {translate('Sınırları kaydet')}
            </Button>
          </Box>
        </Stack>
      </SectionCard>

      {ordering && (
        <ModelOrderDialog
          key={ordering}
          task={ordering === 'GENERAL' ? null : ordering}
          models={o.models}
          rows={s.modelRows && (s.modelRows[ordering] ?? {})}
          order={ordering === 'GENERAL' ? s.modelOrder : (s.taskModelOrder?.[ordering] ?? [])}
          busy={save.isPending}
          error={save.error}
          onClose={() => {
            save.reset();
            setOrdering(null);
          }}
          onSave={(next, rows) => save.mutate({ ...(ordering === 'GENERAL' ? { modelOrder: next } : { taskModelOrder: { [ordering]: next } }), ...(s.modelRows ? { modelRows: { [ordering]: rows } } : {}) }, { onSuccess: () => setOrdering(null) })}
        />
      )}
    </Stack>
  );
}
