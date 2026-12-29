/** Seçilen satırlarda açma, kapama ya da süre değişikliği: onay, ilerleme ve satır satır sonuç. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { t, tx } from '../../../../i18n';
import { applyPlatformChange, platformLabel, type PlatformResult, type PlatformRow, PLATFORMS_KEY } from '../../../../lib/deliveryPlatforms';
import { useSession } from '../../../../lib/session';

export type PlatformAction = 'open' | 'close' | 'minutes';

const TITLE: Record<PlatformAction, string> = { open: tx('Platformları aç'), close: tx('Platformları kapat'), minutes: tx('Hazırlama süresini değiştir') };
const GROUPS: { status: PlatformResult['status']; title: string; severity: 'error' | 'warning' | 'info' }[] = [
  { status: 'FAILED', title: tx('Yapılamadı'), severity: 'error' },
  { status: 'UNKNOWN', title: tx('Sonucu bilinmiyor; listeden durumuna bakın'), severity: 'warning' },
  { status: 'NOT_SENT', title: tx('Gönderilmedi'), severity: 'warning' },
  { status: 'SKIPPED', title: tx('Atlandı'), severity: 'info' },
];

export function PlatformChangeDialog({ kind, targets, prepMinutes, maxRows, branchText, onDone }: {
  kind: PlatformAction;
  targets: PlatformRow[];
  prepMinutes: number[];
  maxRows: number;
  branchText(branchId: string): string;
  /** `left`: değişmeyen satırlar; hiçbir şey gönderilmediyse boş. */
  onDone(left?: string[]): void;
}) {
  const { api } = useSession();
  const qc = useQueryClient();
  const [minutes, setMinutes] = useState<number | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [results, setResults] = useState<PlatformResult[] | null>(null);
  const started = useRef(false);
  const running = done !== null && !results;
  const run = async () => {
    if (started.current) return;
    started.current = true;
    setDone(0);
    const res = await applyPlatformChange(api, targets, kind === 'minutes' ? { minutes: minutes! } : { enabled: kind === 'open' }, maxRows, setDone);
    setResults(res);
    void qc.invalidateQueries({ queryKey: [PLATFORMS_KEY] });
  };
  const close = () => onDone(results?.filter((r) => ['FAILED', 'UNKNOWN', 'NOT_SENT'].includes(r.status)).map((r) => r.key));
  const count = (s: PlatformResult['status']) => results?.filter((r) => r.status === s).length ?? 0;
  const name = (r: { branchId: string; platform: string }) => `${branchText(r.branchId)} · ${platformLabel(r.platform)}`;
  return (
    <Dialog open onClose={running ? undefined : close} maxWidth="sm" fullWidth aria-labelledby="platform-degisiklik">
      <DialogTitle id="platform-degisiklik">{t(TITLE[kind])}</DialogTitle>
      <DialogContent>
        {results ? (
          <Stack spacing={1.5} role="status">
            <Alert severity={count('CHANGED') + count('UNCHANGED') === results.length ? 'success' : 'info'}>
              {t('Değişen: {n}', { n: count('CHANGED') })}
              {count('UNCHANGED') > 0 && ` · ${t('Zaten böyle olan: {n}', { n: count('UNCHANGED') })}`}
            </Alert>
            {GROUPS.filter((g) => count(g.status)).map((g) => (
              <Alert key={g.status} severity={g.severity}>
                <Typography variant="subtitle2">{t(g.title)}</Typography>
                <Box component="ul" sx={{ m: 0, paddingInlineStart: 2.5 }}>
                  {results
                    .filter((r) => r.status === g.status)
                    .map((r) => (
                      <li key={r.key}>
                        {name(r)}
                        {r.message && `: ${r.message}`}
                      </li>
                    ))}
                </Box>
              </Alert>
            ))}
          </Stack>
        ) : (
          <Stack spacing={2}>
            <Typography>{t('Seçili satır: {n}', { n: targets.length })}</Typography>
            <Box component="ul" sx={{ m: 0, paddingInlineStart: 2.5, maxHeight: 200, overflowY: 'auto' }}>
              {targets.map((r) => (
                <li key={r.key}>{name(r)}</li>
              ))}
            </Box>
            {kind === 'close' && <Alert severity="warning">{t('Kapalı platformun yeni siparişleri kasaya alınmaz. Platformdaki mağazanız buradan kapanmaz; orada da kapatın.')}</Alert>}
            {kind === 'open' && <Alert severity="info">{t('Açarken her bağlantı sınanır, biraz sürebilir. Kasa kapalıyken sunucudan takip kapalı kalır; gerekirse şube ayarından açın.')}</Alert>}
            {kind === 'minutes' && (
              <Box>
                <ToggleButtonGroup exclusive value={minutes} disabled={running} onChange={(_, v: number | null) => v && setMinutes(v)} aria-label={t('Hazırlama süresi')}>
                  {prepMinutes.map((m) => (
                    <ToggleButton key={m} value={m} sx={{ minHeight: 48, minWidth: 64 }}>
                      {t('{n} dk', { n: m })}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                  {t('Bundan sonra onaylanan siparişlerde geçer.')}
                </Typography>
              </Box>
            )}
            {running && (
              <Box role="status">
                <LinearProgress variant="determinate" value={(done / targets.length) * 100} aria-label={t('İlerleme')} />
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  {t('Tamamlanan: {n} / {toplam}. Pencereyi kapatmayın.', { n: done, toplam: targets.length })}
                </Typography>
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {results ? (
          <Button variant="contained" sx={{ minHeight: 48 }} onClick={close}>
            {t('Tamam')}
          </Button>
        ) : (
          <>
            <Button sx={{ minHeight: 48 }} disabled={running} onClick={close}>
              {t('Vazgeç')}
            </Button>
            <Button variant="contained" color={kind === 'close' ? 'error' : 'primary'} sx={{ minHeight: 48 }} disabled={running || (kind === 'minutes' && !minutes)} onClick={() => void run()}>
              {kind === 'open' ? t('Aç|platform') : kind === 'close' ? t('Kapat|platform') : t('Kaydet')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
