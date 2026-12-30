/**
 * Arka planda hazırlanan yanıtın parçaları: adım, hata ve yeniden deneme,
 * yanıtın ayrıntısı, okunan raporlar.
 */
import InfoIcon from '@mui/icons-material/InfoOutlined';
import ReplayIcon from '@mui/icons-material/Replay';
import { Alert, Box, Button, CircularProgress, IconButton, Link, Menu, MenuItem, Popover, Stack, Tooltip, Typography } from '@mui/material';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { numberFormat, t as translate } from '../../i18n';
import { type AiConversation, type AiMessage, type AiModel, type AiRun, EFFORT_LABEL, fmtCredits, fmtSeconds, PROVIDER_LABEL } from '../../lib/ai';
import { fmtDateTime } from '../../lib/format';
import { isPanelSource } from './AnswerSources';

/** Yeniden denemenin işe yaramayacağı hatalar: ayar, izin, kredi ya da soruya ait. */
const NO_RETRY = /^AI_(CREDITS_EXHAUSTED|USER_LIMIT|FEATURE_OFF|ACCESS_CHANGED|ATTACHMENT_REQUIRED|PRICE_CHANGED|FILE_LIMIT)$|_(CONTEXT_LIMIT|UNSUPPORTED_DOCUMENT)$/;

/** Geçen süre ekranda sayar; ekran okuyucuya her saniye okunmaz. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.floor((now - Date.parse(since)) / 1000);
  // Cihazın saati sunucudan geri olabilir.
  return seconds > 0 ? <Typography component="span" variant="caption" color="text.secondary" aria-hidden>{fmtSeconds(seconds * 1000)}</Typography> : null;
}

export function RunProgress({ run }: { run: AiRun }) {
  const step = run.step === 'READING' && run.reading
    ? translate('Rapor okunuyor: {ad}', { ad: run.reading.label })
    : run.step === 'THINKING' ? translate('Yanıt yazılıyor…') : translate('Hazırlanıyor…');
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center">
        <CircularProgress size={16} aria-hidden />
        <Typography variant="body2" role="status">{step}</Typography>
        {run.startedAt && <Elapsed since={run.startedAt} />}
      </Stack>
      <Typography variant="caption" color="text.secondary">{translate('Sayfayı kapatabilirsiniz. Yanıt bu konuşmaya kaydedilir.')}</Typography>
    </Box>
  );
}

/** Dosyalı soruda dosya yeniden seçilip yeni tutar onaylanınca denenebilir. */
const FILE_RETRY = /^AI_(ATTACHMENT_REQUIRED|PRICE_CHANGED)$/;

export function RunFailed({ run, disabled, file, fileCount = 1, onRetry, onFresh }: { run: AiRun; disabled: boolean; /** Dosyayla sorulduysa dosyanın hâlâ elde olup olmadığı. */ file?: 'kept' | 'missing'; /** Soruya eklenen dosya sayısı. */ fileCount?: number; onRetry?(): void; onFresh(): void }) {
  const code = run.errorCode ?? '';
  const retry = NO_RETRY.test(code) && !(file && FILE_RETRY.test(code)) ? undefined : onRetry;
  const [detail, setDetail] = useState(false);
  const detailId = useId();
  const tooLong = code.endsWith('_CONTEXT_LIMIT');
  return (
    <Alert severity="error" sx={{ '& .MuiAlert-message': { minWidth: 0, overflowWrap: 'anywhere' } }}>
      <Typography variant="body2">{run.error ?? translate('Yanıt hazırlanamadı.')}</Typography>
      {retry && <Button color="inherit" startIcon={<ReplayIcon />} sx={{ minHeight: 44 }} disabled={disabled} onClick={() => retry()}>{file === 'missing' ? (fileCount > 1 ? translate('Aynı {n} dosyayı seçip yeniden dene', { n: fileCount }) : translate('Dosyayı seçip yeniden dene')) : translate('Yeniden dene')}</Button>}
      {tooLong && <Button color="inherit" sx={{ minHeight: 44 }} disabled={disabled} onClick={onFresh}>{translate('Yeni konuşma aç')}</Button>}
      <Button color="inherit" sx={{ minHeight: 44 }} aria-expanded={detail} aria-controls={detail ? detailId : undefined} onClick={() => setDetail(!detail)}>{translate('Teknik ayrıntı')}</Button>
      {/* Sağlayıcının ham iletisi burada da gösterilmez: anahtar ya da soru metni taşıyabilir. */}
      {detail && (
        <Box component="dl" id={detailId} aria-label={translate('Hatanın teknik ayrıntısı')} sx={{ m: 0, mt: 0.5, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 1.5 }}>
          {([
            [translate('Hata kodu'), code || '–'],
            [translate('İşlem no'), run.id],
            [translate('Zaman'), fmtDateTime(run.finishedAt ?? run.createdAt)],
            [translate('Deneme sayısı'), run.attempts],
          ] as const).map(([label, value]) => (
            <Box key={label} sx={{ display: 'contents' }}>
              <Typography component="dt" variant="caption">{label}</Typography>
              <Typography component="dd" variant="caption" sx={{ m: 0, overflowWrap: 'anywhere' }}>{value}</Typography>
            </Box>
          ))}
        </Box>
      )}
    </Alert>
  );
}

/** Hazır yanıtı aynı ya da başka modelle yeniden hazırlatır; soru ikinci kez yazılmaz, eski yanıt kalır. */
export function RetryAnswer({ answer, models, disabled, onRetry }: { answer: AiMessage; models: AiModel[]; disabled: boolean; onRetry(model?: string): void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const others = answer.model ? models.filter((m) => m.key !== answer.model) : [];
  return (
    <>
      <Tooltip title={answer.model ? translate('Önceki yanıt korunur. Tekrar göndermek kredi harcayabilir.') : translate('Hazır sorular kredi harcamaz.')}>
        <span><Button startIcon={<ReplayIcon />} sx={{ minHeight: 44 }} disabled={disabled} onClick={() => onRetry()}>{translate('Yeniden dene')}</Button></span>
      </Tooltip>
      {others.length > 0 && (
        <>
          <Button sx={{ minHeight: 44 }} disabled={disabled} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => setAnchor(e.currentTarget)}>{translate('Başka modelle dene')}</Button>
          <Menu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
            {others.map((m) => (
              <MenuItem key={m.key} sx={{ minHeight: 44 }} onClick={() => { setAnchor(null); onRetry(m.key); }}>{m.providerLabel} · {m.label}</MenuItem>
            ))}
          </Menu>
        </>
      )}
    </>
  );
}

/** Sorunun altındaki satır: son yanıtın süresi ve bütün denemelerin kredisi. */
export function TurnCost({ answer }: { answer: AiMessage }) {
  const parts = [
    // Hazır soru anında yanıtlanır; "0 sn" yazılmaz.
    (answer.durationMs ?? 0) >= 50 && fmtSeconds(answer.durationMs!),
    (answer.attempts ?? 1) > 1 && translate('{n} deneme', { n: answer.attempts! }),
    !!answer.totalCredits && fmtCredits(answer.totalCredits),
  ].filter(Boolean);
  return parts.length ? <Typography variant="caption" color="text.secondary" component="div" sx={{ textAlign: 'end' }}>{parts.join(' · ')}</Typography> : null;
}

/** Son yanıtta bu kadar birim gönderildiyse her yeni soru geçmişle birlikte pahalılaşır. */
const LONG_CHAT = 20_000;

/** Konuşmanın toplam birimi; uzadıysa yeni konuşma önerisi. */
export function ChatUsage({ messages, older, disabled, onFresh }: { messages: AiMessage[]; older?: AiConversation['older']; disabled: boolean; onFresh(): void }) {
  const answers = messages.filter((m) => m.role === 'ASSISTANT' && m.inputTokens != null);
  if (!answers.length) return null;
  const sum = (key: 'inputTokens' | 'outputTokens') => answers.reduce((n, m) => n + (m[key] ?? 0), older?.[key] ?? 0);
  const [giren, cikan] = [sum('inputTokens'), sum('outputTokens')];
  const n = numberFormat();
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {translate('Bu konuşmada {toplam} birim kullanıldı ({giren} giren, {cikan} çıkan). Yapay zekâ hata yapabilir.', { toplam: n.format(giren + cikan), giren: n.format(giren), cikan: n.format(cikan) })}
      </Typography>
      {answers.at(-1)!.inputTokens! >= LONG_CHAT && (
        <Alert severity="info" sx={{ mt: 0.5 }}>
          {translate('Konuşma uzadı. Her soru önceki mesajlarla birlikte gönderilir; yeni konuda yeni konuşma açmak daha az kredi harcar.')}
          <Button color="inherit" sx={{ minHeight: 44, display: 'flex' }} disabled={disabled} onClick={onFresh}>{translate('Yeni konuşma aç')}</Button>
        </Alert>
      )}
    </Box>
  );
}

export function AnswerInfo({ m, models }: { m: AiMessage; models: AiModel[] }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const units = numberFormat();
  const rows: [string, ReactNode][] = [
    [translate('Model'), m.model && (models.find((x) => x.key === m.model)?.label ?? m.model)],
    [translate('Sağlayıcı'), m.provider && (PROVIDER_LABEL[m.provider] ?? m.provider)],
    [translate('Giren birim'), m.inputTokens != null && units.format(m.inputTokens)],
    [translate('Çıkan birim'), m.outputTokens != null && units.format(m.outputTokens)],
    [translate('Yanıt ayrıntısı'), m.effort && translate(EFFORT_LABEL[m.effort] ?? m.effort)],
    [translate('Süre'), m.durationMs != null && fmtSeconds(m.durationMs)],
  ];
  // Hazır soru ve eski yanıtta gösterilecek bir şey yoktur.
  if (!m.provider) return null;
  const title = translate('Yanıt bilgisi');
  return (
    <>
      <Tooltip title={title}>
        <IconButton size="small" aria-label={title} aria-haspopup="dialog" onClick={(e) => setAnchor(e.currentTarget)}><InfoIcon fontSize="inherit" /></IconButton>
      </Tooltip>
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { role: 'dialog', 'aria-label': title } }}>
        <Box component="dl" sx={{ m: 0, p: 2, display: 'grid', gridTemplateColumns: 'auto auto', columnGap: 2, rowGap: 0.5 }}>
          {rows.filter(([, v]) => v).map(([label, value]) => (
            <Box key={label} sx={{ display: 'contents' }}>
              <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
            </Box>
          ))}
        </Box>
      </Popover>
    </>
  );
}

export function ReportsRead({ reports }: { reports: NonNullable<AiMessage['reports']> }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <Box sx={{ width: '100%' }}>
      <Button size="small" sx={{ minHeight: 44 }} aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>{translate('Okunan raporlar ({n})', { n: reports.length })}</Button>
      {open && (
        <Box component="ul" id={id} aria-label={translate('Okunan raporlar')} sx={{ m: 0, pl: 2.5 }}>
          {reports.map((r, i) => (
            <Typography key={i} component="li" variant="caption" color="text.secondary">
              {r.path && isPanelSource(r.path) ? <Link component={RouterLink} to={r.path}>{r.label}</Link> : r.label}
              {' · '}{r.ok ? fmtSeconds(r.durationMs) : translate('okunamadı')}
              {r.partial && ` · ${r.partial.of === null
                ? translate('kısmi görünüm: ilk {n} satır', { n: r.partial.rows })
                : translate('kısmi görünüm: {toplam} satırın ilk {n} satırı', { toplam: numberFormat().format(r.partial.of), n: r.partial.rows })}`}
            </Typography>
          ))}
        </Box>
      )}
    </Box>
  );
}
