/**
 * Tasarım dilinin ortak parçaları (docs/tasarim-dili.md). Yeni ekranlar
 * kendi kartını, rozetini ya da ilerleme çubuğunu yazmaz; bunları kullanır.
 */
import { Box, Card, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { useDs } from '../../design/ds';
import { t as translate, tx } from '../../i18n';

export type Status = 'ahead' | 'ontrack' | 'behind' | 'critical' | 'info' | 'locked';

const STATUS_LABEL: Record<Status, string> = {
  ahead: tx('Önde'),
  ontrack: tx('Yolunda'),
  behind: tx('Geride'),
  critical: tx('Kritik'),
  info: tx('Bilgi'),
  locked: tx('Paket dışı'),
};

/** Durumun biçimi: renk tek başına anlam taşımasın (renk körlüğü, baskı). */
function StatusMark({ status }: { status: Status }) {
  const common = { width: 10, height: 10, viewBox: '0 0 10 10', 'aria-hidden': true as const, style: { flexShrink: 0 } };
  switch (status) {
    case 'ahead':
      return (
        <svg {...common}>
          <circle cx="5" cy="5" r="4" fill="currentColor" />
        </svg>
      );
    case 'ontrack':
      return (
        <svg {...common}>
          <circle cx="5" cy="5" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'behind':
      return (
        <svg {...common}>
          <path d="M5 1 L9.2 8.8 H0.8 Z" fill="currentColor" />
        </svg>
      );
    case 'critical':
      return (
        <svg {...common}>
          <rect x="1" y="1" width="8" height="8" rx="1.5" fill="currentColor" />
        </svg>
      );
    case 'info':
      return (
        <svg {...common}>
          <rect x="4" y="1" width="2" height="2" rx="1" fill="currentColor" />
          <rect x="4" y="4" width="2" height="5" rx="1" fill="currentColor" />
        </svg>
      );
    case 'locked':
      return (
        <svg {...common}>
          <rect x="1.5" y="4.5" width="7" height="5" rx="1" fill="currentColor" />
          <path d="M3 4.5 V3.2 a2 2 0 0 1 4 0 V4.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      );
  }
}

/** Durum: küçük işaret ve yazı; zemin, çerçeve ve hap yok. Anlam işaretin biçiminde ve yazıdadır. */
export function StatusBadge({ status, label }: { status: Status; label?: string }) {
  const ds = useDs();
  const tone = {
    ahead: { fg: ds.ink, mark: ds.ink },
    ontrack: { fg: ds.ink2, mark: ds.ink2 },
    behind: { fg: ds.ink, mark: ds.warn },
    critical: { fg: ds.crit, mark: ds.crit },
    info: { fg: ds.ink2, mark: ds.ink2 },
    locked: { fg: ds.ink2, mark: ds.ink2 },
  }[status];
  return (
    <Box
      component="span"
      data-status={status}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        minHeight: 24,
        fontSize: 14,
        fontWeight: 550,
        lineHeight: 1.2,
        whiteSpace: 'nowrap',
        color: tone.fg,
        '& svg': { color: tone.mark },
      }}
    >
      <StatusMark status={status} />
      {label ?? translate(STATUS_LABEL[status])}
    </Box>
  );
}

/**
 * Elle yazılan süzgeç satırı: bilgisayarda kutular kendi genişliğinde yan
 * yana, telefonda alt alta.
 */
export const filterRowSx = { '& > .MuiFormControl-root': { width: { xs: '100%', sm: 'auto' }, maxWidth: { xs: 'none', sm: 'var(--alan-en-cok, none)' }, minWidth: { sm: 170 } } } as const;

export type Trend = 'good' | 'bad' | 'neutral';

/** Etiket, büyük rakam ve isteğe bağlı fark satırı. */
export function StatTile({
  label,
  value,
  change,
  trend = 'neutral',
  note,
  size = 'md',
}: {
  label: string;
  value: ReactNode;
  /** "+%5,1" gibi fark. */
  change?: string;
  trend?: Trend;
  /** "geçen cumartesiye göre" gibi kısa açıklama. */
  note?: ReactNode;
  size?: 'md' | 'lg';
}) {
  const ds = useDs();
  const changeColor = trend === 'good' ? ds.good : trend === 'bad' ? ds.crit : ds.ink2;
  return (
    <Card component="section" aria-label={label} sx={{ p: size === 'lg' ? 2.5 : 2, height: '100%' }}>
      <Typography component="h3" sx={{ fontSize: 14, fontWeight: 500, color: 'text.secondary', m: 0 }}>
        {label}
      </Typography>
      <Typography
        component="p"
        sx={(t) => ({
          fontFamily: t.typography.h1.fontFamily,
          fontWeight: 650,
          fontSize: size === 'lg' ? { xs: 32, sm: 36 } : 20,
          lineHeight: 1.2,
          mt: 0.5,
          mb: 0,
        })}
      >
        {value}
      </Typography>
      {(change || note) && (
        <Stack direction="row" columnGap={0.75} flexWrap="wrap" alignItems="baseline" sx={{ mt: 0.5, fontSize: 14 }}>
          {change && (
            <Box component="span" sx={{ color: changeColor, fontWeight: 600 }}>
              {change}
            </Box>
          )}
          {note && (
            <Box component="span" sx={{ color: 'text.secondary' }}>
              {note}
            </Box>
          )}
        </Stack>
      )}
    </Card>
  );
}

/**
 * Hedefe ilerleme çubuğu. `expected` verilirse "bu saatte olması gereken"
 * yer ince bir işaretle gösterilir.
 */
export function Meter({
  value,
  max,
  expected,
  label,
  height = 8,
}: {
  value: number;
  max: number;
  /** 0–1 arası beklenen oran. */
  expected?: number;
  label: string;
  height?: number;
}) {
  const ds = useDs();
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const exp = expected === undefined ? undefined : Math.min(1, Math.max(0, expected));
  return (
    <Box
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      sx={{ position: 'relative', height, borderRadius: '4px', bgcolor: ds.accentSoft }}
    >
      <Box sx={{ position: 'absolute', inset: 0, width: `${ratio * 100}%`, borderRadius: '4px', bgcolor: ds.series1 }} />
      {exp !== undefined && (
        <Box
          data-testid="meter-expected"
          sx={{ position: 'absolute', top: -3, bottom: -3, left: `calc(${exp * 100}% - 1px)`, width: 2, bgcolor: ds.ink, boxShadow: `0 0 0 1px ${ds.surface}` }}
        />
      )}
    </Box>
  );
}

/** Başlıklı kart: ekranlardaki bölümlerin ortak kabı. */
export function SectionCard({
  title,
  subtitle,
  action,
  children,
  padding = 2.5,
}: {
  title?: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  padding?: number;
}) {
  return (
    <Card component="section" aria-label={title} sx={{ p: padding }}>
      {(title || action) && (
        <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={2} useFlexGap sx={{ mb: 2, flexWrap: 'wrap', ...(!padding && { px: 2.5, pt: 2 }) }}>
          <Box sx={{ flex: '1 1 160px', minWidth: 0 }}>
            {title && (
              <Typography variant="h6" component="h2">
                {title}
              </Typography>
            )}
            {subtitle && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                {subtitle}
              </Typography>
            )}
          </Box>
          {action}
        </Stack>
      )}
      {children}
    </Card>
  );
}
