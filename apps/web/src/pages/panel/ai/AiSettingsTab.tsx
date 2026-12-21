/**
 * Yapay zekâ ayarları: sağlayıcılar, model bilgisi ve sırası, özellik
 * anahtarları, kişi başı sınır ve uyarı eşiği. Yalnızca AI_MANAGE.
 */
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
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
import { AI_INVALIDATE, type AiModel, type AiSettings, fmtCredits, MODEL_TASK_LABEL, type ModelTask, modelsByProvider, multiplierLabel, speedLabel, taskModel, useAiOverview } from '../../../lib/ai';
import { useAccountMutation } from '../../../lib/queries';
import { OwnKeysCard } from './OwnKeysCard';
import { t as translate, tx } from '../../../i18n';

type Switches = Pick<AiSettings, 'assistantEnabled' | 'freeTextEnabled' | 'documentEnabled' | 'shiftExplainEnabled' | 'invoiceReadEnabled' | 'connectionsEnabled'>;

const SWITCHES: { key: keyof Switches; label: string; help: string; needsProvider?: boolean }[] = [
  { key: 'assistantEnabled', label: tx('Asistan'), help: tx('Panelin sağından açılan asistan ve hazır sorular (kredi harcamaz).') },
  { key: 'freeTextEnabled', label: tx('Serbest soru'), help: tx('Hazır sorulara uymayan sorular sağlayıcıya gider ve kredi harcar.'), needsProvider: true },
  { key: 'documentEnabled', label: tx('Belge okuma'), help: tx('Konuşmaya eklenen metin belgesini özetler, yüklenen dosya hakkındaki soruyu yanıtlar; kredi harcar.'), needsProvider: true },
  { key: 'shiftExplainEnabled', label: tx('Vardiya önerisi açıklaması'), help: tx('Kural tabanlı öneriyi düz Türkçeyle açıklar, kredi harcar.'), needsProvider: true },
  { key: 'invoiceReadEnabled', label: tx('Fatura okuma'), help: tx('Fatura fotoğrafından satırları okur (fatura okuyucu hazır olduğunda), kredi harcar.'), needsProvider: true },
  { key: 'connectionsEnabled', label: tx('Dış asistan bağlantısı'), help: tx('ChatGPT, Claude gibi asistanların salt okunur anahtarla bağlanması.') },
];

function ModelOrderDialog({ open, models, order, onClose, onSave, busy }: { open: boolean; models: AiModel[]; order: string[]; busy: boolean; onClose(): void; onSave(next: string[]): void }) {
  const [list, setList] = useState<string[]>(order);
  useEffect(() => {
    if (open) setList(order.length ? order.filter((k) => models.some((m) => m.key === k)).concat(models.map((m) => m.key).filter((k) => !order.includes(k))) : models.map((m) => m.key));
  }, [open, order, models]);
  const move = (i: number, d: -1 | 1) => {
    const next = [...list];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    setList(next);
  };
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Model sırasını yönet')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('"Otomatik" seçildiğinde listenin başındaki model kullanılır; asistandaki model listesi de bu sırayla görünür.')}
        </Typography>
        <Stack spacing={1} component="ol" sx={{ p: 0, m: 0, listStyle: 'none' }} aria-label={translate('Model sırası')}>
          {list.map((k, i) => {
            const m = models.find((x) => x.key === k)!;
            return (
              <Stack key={k} component="li" direction="row" alignItems="center" spacing={1} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, pl: 1.5 }}>
                <Typography variant="body2" sx={{ flex: 1 }}>
                  {i + 1}. {m.label} <Typography component="span" variant="caption" color="text.secondary">({m.providerLabel})</Typography>
                </Typography>
                <IconButton aria-label={translate('{model} yukarı', { model: m.label })} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUpwardIcon fontSize="small" />
                </IconButton>
                <IconButton aria-label={translate('{model} aşağı', { model: m.label })} disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDownwardIcon fontSize="small" />
                </IconButton>
              </Stack>
            );
          })}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={busy} onClick={() => onSave(list)}>
          {translate('Sırayı kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function AiSettingsTab() {
  const overview = useAiOverview();
  const save = useAccountMutation((api, body: Partial<AiSettings>) => api.put<AiSettings>('/ai/settings', body), AI_INVALIDATE);
  const [limit, setLimit] = useState('');
  const [warn, setWarn] = useState('20');
  const [ordering, setOrdering] = useState(false);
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
      <ErrorAlert error={save.error} />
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
              <Button variant="outlined" onClick={() => setOrdering(true)}>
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
          <Stack spacing={2} sx={{ maxWidth: 560 }}>
            {(Object.keys(MODEL_TASK_LABEL) as ModelTask[]).map((t) => {
              const cur = taskModel(s, o.models, t);
              return (
                <TextField
                  key={t}
                  select
                  size="small"
                  label={translate(MODEL_TASK_LABEL[t].label)}
                  helperText={translate(MODEL_TASK_LABEL[t].help)}
                  value={cur.custom && cur.key ? cur.key : ''}
                  disabled={save.isPending}
                  onChange={(e) => save.mutate({ taskModelOrder: { [t]: e.target.value ? [e.target.value] : [] } })}
                  slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                >
                  <MenuItem value="">{translate('Genel sırayı izle ({model})', { model: o.models[0]?.label ?? '' })}</MenuItem>
                  {o.models.map((m) => (
                    <MenuItem key={m.key} value={m.key}>
                      {m.label} · {m.providerLabel} · {multiplierLabel(m.creditMultiplier)}
                    </MenuItem>
                  ))}
                </TextField>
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

      <ModelOrderDialog
        open={ordering}
        models={o.models}
        order={s.modelOrder}
        busy={save.isPending}
        onClose={() => setOrdering(false)}
        onSave={(next) => save.mutate({ modelOrder: next }, { onSuccess: () => setOrdering(false) })}
      />
    </Stack>
  );
}
