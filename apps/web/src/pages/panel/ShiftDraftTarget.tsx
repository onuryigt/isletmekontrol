/**
 * "Plan öner" ve şablon/hafta kopyalama pencerelerinde ortak: yazılacak
 * vardiyalar taslağa mı gitsin, hemen mi yayınlansın; taslağa yazıldıysa
 * kaç satır yazıldı, hangileri neden atlandı.
 */
import { Alert, Box, FormControlLabel, Radio, RadioGroup, Typography } from '@mui/material';

import { fmtDay, timeOf } from '../../lib/format';
import { t } from '../../i18n';

export type WriteTarget = 'draft' | 'publish';

export function WriteTargetChoice({ value, onChange, draftHint }: { value: WriteTarget; onChange(v: WriteTarget): void; draftHint?: string }) {
  return (
    <Box>
      <RadioGroup row aria-label={t('Nereye yazılsın')} value={value} onChange={(e) => onChange(e.target.value as WriteTarget)}>
        <FormControlLabel value="draft" control={<Radio />} label={t('Taslağa yaz (önerilen)')} />
        <FormControlLabel value="publish" control={<Radio />} label={t('Hemen yayınla')} />
      </RadioGroup>
      <Typography variant="caption" color="text.secondary">
        {value === 'draft'
          ? (draftHint ?? t('Taslak personele görünmez, bildirim gitmez. Plandaki taslakları gözden geçirip "Tümünü onayla" ile yayınlarsınız.'))
          : t('Vardiyalar hemen yayınlanır ve personelin planında görünür.')}
      </Typography>
    </Box>
  );
}

export interface DraftSkip {
  personName: string | null;
  startsAt: string;
  endsAt: string;
  reason: string;
}

/** Taslağa yazma sonucu: yazılan ve atlanan satır sayısı, atlananların nedenleri. */
export function DraftOutcome({
  created,
  skipped,
  skippedCount,
  warnings,
  unassigned,
}: {
  created: number;
  skipped: DraftSkip[];
  skippedCount?: number;
  warnings?: number;
  /** Yazılanlardan kişisi atanmamış olanlar (onayda açık vardiya olur). */
  unassigned?: number;
}) {
  const total = skippedCount ?? skipped.length;
  return (
    <Box>
      <Alert severity={created ? 'success' : 'warning'}>
        {created ? t('{created} vardiya taslağa yazıldı.', { created }) : t('Hiçbir satır taslağa yazılamadı.')}
        {unassigned ? t(' {unassigned} tanesi atanmamış: kişi atayabilir ya da onayda açık vardiya olarak yayınlayabilirsiniz.', { unassigned }) : ''}
        {total ? t(' {total} satır atlandı.', { total }) : ''}
        {warnings ? t(' {warnings} planlama uyarısı var; onaylamadan önce taslaklara bakın.', { warnings }) : ''}{' '}{t('Kimseye bildirim gitmedi.')}
      </Alert>
      {skipped.length > 0 && (
        <Box component="ul" aria-label={t('Atlanan satırlar')} sx={{ m: 0, mt: 1, pl: 2 }}>
          {skipped.map((s, i) => (
            <li key={i}>
              <Typography variant="body2">
                {s.personName || t('Kişisiz satır')}, {fmtDay(s.startsAt)} {timeOf(s.startsAt)}–{timeOf(s.endsAt)}: {s.reason}
              </Typography>
            </li>
          ))}
          {total > skipped.length && (
            <li>
              <Typography variant="body2">{t('ve {n} satır daha', { n: total - skipped.length })}</Typography>
            </li>
          )}
        </Box>
      )}
    </Box>
  );
}
