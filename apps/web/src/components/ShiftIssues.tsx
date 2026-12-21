import BlockIcon from '@mui/icons-material/Block';
import WarningIcon from '@mui/icons-material/WarningAmber';
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useId } from 'react';

import type { ShiftAlternative } from '../api/types';
import { useDs } from '../design/ds';
import { hoursText, issueLabel, type ShownIssue } from '../lib/shiftIssues';
import { ErrorAlert } from './common';
import { t } from '../i18n';

/**
 * Engel ya da uyarı kutusu: başlık, altında her sorun kendi satırında
 * (türü kalın, ardından sunucunun açıklaması).
 */
export function ShiftIssueBox({ tone, title, issues }: { tone: 'block' | 'warn'; title: string; issues: ShownIssue[] }) {
  const ds = useDs();
  const titleId = useId();
  if (!issues.length) return null;
  const color = tone === 'block' ? ds.crit : ds.warn;
  const Icon = tone === 'block' ? BlockIcon : WarningIcon;
  return (
    <Box
      role={tone === 'block' ? 'alert' : 'status'}
      aria-labelledby={titleId}
      sx={{ border: 1, borderColor: color, bgcolor: tone === 'block' ? ds.critSoft : ds.warnSoft, borderRadius: 1.5, px: 1.5, py: 1.25 }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', color }}>
        <Icon fontSize="small" aria-hidden />
        <Typography id={titleId} variant="subtitle2" sx={{ color }}>
          {title}
        </Typography>
      </Stack>
      <Stack component="ul" spacing={0.75} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {issues.map((issue, i) => {
          const label = issueLabel(issue);
          return (
            <Typography component="li" variant="body2" key={`${issue.kind ?? 'x'}-${i}`} sx={{ color: ds.ink }}>
              {label && (
                <>
                  <Box component="span" sx={{ fontWeight: 600 }}>
                    {label}:
                  </Box>{' '}
                </>
              )}
              {issue.message}
            </Typography>
          );
        })}
      </Stack>
    </Box>
  );
}

/** O saatte engeli olmayan kişiler: tıklayınca formdaki kişi değişir. */
export function ShiftAlternatives({ title, people, onPick }: { title: string; people: ShiftAlternative[]; onPick(membershipId: string): void }) {
  if (!people.length) return null;
  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.75 }}>
        {title}
      </Typography>
      <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>
        {people.map((p) => {
          const week = p.weekMinutes ? t('bu hafta {saat}', { saat: hoursText(p.weekMinutes) }) : t('bu hafta vardiyası yok');
          const note = p.warnings.length ? t('{length} uyarı', { length: p.warnings.length }) : null;
          return (
            <Chip
              key={p.membershipId}
              clickable
              variant="outlined"
              color={p.warnings.length ? 'warning' : 'default'}
              label={`${p.personName} · ${note ?? week}`}
              title={[p.roleName, week, ...p.warnings.map((w) => w.message)].join('\n')}
              aria-label={t('{personName} kişisine ver ({join})', { personName: p.personName, join: [p.roleName, week, note].filter(Boolean).join(', ') })}
              onClick={() => onPick(p.membershipId)}
            />
          );
        })}
      </Stack>
    </Box>
  );
}

/**
 * Sunucu vardiyayı uyarı yüzünden geri çevirdi (409 `SHIFT_WARNING`).
 * Yönetici onaylarsa istek `allowWarnings: true` ile yinelenir.
 */
export function ShiftWarningDialog(props: { issues: ShownIssue[] | null; busy?: boolean; error?: unknown; onConfirm(): void; onClose(): void }) {
  return (
    <Dialog open={!!props.issues} onClose={props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Bu vardiyada uyarı var')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={props.error} />
        <ShiftIssueBox tone="warn" title={t('Kaydetmeden önce bakın')} issues={props.issues ?? []} />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          {t('Yine de kaydederseniz vardiya bu haliyle yazılır.')}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={props.onConfirm} disabled={props.busy}>
          {t('Yine de kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
