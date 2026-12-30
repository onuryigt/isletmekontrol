/**
 * İşlem geçmişi (54. aşama): hesapta kimin neyi ne zaman yaptığı. Kişi,
 * eylem, kayıt türü, şube ve tarih süzgeçleri adreste tutulur (bağlantı
 * paylaşılınca aynı liste açılır); kayda tıklayınca ilgili ekran açılır.
 * Excel ve CSV olarak indirilir. Hesap sahibine ve "İşlem geçmişini görme"
 * izni olan yöneticilere açıktır.
 */
import DownloadIcon from '@mui/icons-material/Download';
import {
  Box,
  Button,
  Card,
  Link,
  ListSubheader,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { FilterRow } from '../../components/ui';
import type { AuditTrailItem } from '../../api/phase54';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { saveBlob } from '../../lib/download';
import { fmtDateTime } from '../../lib/format';
import {
  auditEntityLink,
  type AuditFilters,
  auditFiltersFromSearch,
  auditFiltersToSearch,
  auditQuery,
  useAuditFacets,
  useAuditTrail,
} from '../../lib/phase54';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { t as translate, tx } from '../../i18n';
import { useNarrowScreen } from '../../components/ResponsiveTable';
import { AuditChanges } from './auditChanges';

/** Eylem grubu adları (eylem adının nokta öncesi). */
const GROUP_LABEL: Record<string, string> = {
  'account.': tx('Hesap'),
  'business.': tx('İşletme'),
  'branch.': tx('Şube'),
  'member.': tx('Kişiler'),
  'role.': tx('Roller'),
  'invitation.': tx('Davetler'),
  'shift.': tx('Vardiya'),
  'attendance.': tx('Giriş-çıkış'),
  'leave.': tx('İzin'),
  'task.': tx('Görev'),
  'sales.': tx('Satış'),
  'finance.': tx('Finans'),
  'stock.': tx('Stok'),
  'support.': tx('Destek'),
  'audit.': tx('İşlem geçmişi'),
  'hr_score.': tx('İK karnesi'),
  'module.': tx('Modüller'),
  'billing.': tx('Abonelik'),
};

export function groupLabel(prefix: string): string {
  return GROUP_LABEL[prefix] ? translate(GROUP_LABEL[prefix]) : prefix.replace(/\.$/, '');
}

/** Kaydın kısa anlatımı: ayrıntıda ad ya da başlık varsa o. */
export function auditSubject(item: AuditTrailItem): string | null {
  const m = item.meta ?? {};
  for (const k of ['name', 'title', 'personName', 'fullName', 'email', 'number']) {
    const v = m[k];
    if (typeof v === 'string' && v.trim()) return v;
    if (typeof v === 'number') return k === 'number' ? `#${v}` : String(v);
  }
  return null;
}

type CurrencyOf = (branchId: string | null | undefined) => string | null;

export function AuditTrailPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => auditFiltersFromSearch(params), [params]);
  const facets = useAuditFacets();
  const branches = useBranches();
  const { api } = useSession();
  const businesses = useBusinesses();
  const narrow = useNarrowScreen();
  const currencies = [...new Set((businesses.data ?? []).map((b) => b.currency))];
  // Kayıtta para birimi yok; şubesi belli değilse ve işletmeler farklı birim kullanıyorsa tutar birimsiz yazılır.
  const currencyOf: CurrencyOf = (branchId) => {
    const business = branches.data?.find((b) => b.id === branchId)?.businessId;
    return businesses.data?.find((b) => b.id === business)?.currency ?? (currencies.length === 1 ? currencies[0] : null);
  };
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const key = auditFiltersToSearch(filters).toString();
  const [lastKey, setLastKey] = useState(key);
  if (lastKey !== key) {
    setLastKey(key);
    setCursors([undefined]);
  }

  const setFilter = (k: keyof AuditFilters, v: string) => {
    const next = { ...filters, [k]: v || undefined };
    setParams(auditFiltersToSearch(next), { replace: true });
  };
  const anyFilter = Object.values(filters).some(Boolean);
  // Adresteki tür, listedeki seçeneğin yazımlarından yalnız biri olabilir ("Task" ile "TASK,Task").
  const typeCodes = (v: string) => v.toLowerCase().split(',');
  const typeValue =
    (filters.entityType && facets.data?.entityTypes.find((x) => typeCodes(filters.entityType!).every((c) => typeCodes(x.entityType).includes(c)))?.entityType) ||
    (filters.entityType ?? '');

  const exportFile = useMutation({
    mutationFn: async (format: 'xlsx' | 'csv') => {
      const { blob, filename } = await api.download(`/audit-trail/export${auditQuery(filters, { format })}`, `islem-gecmisi.${format}`);
      saveBlob(blob, filename);
    },
  });

  const chunks = cursors.map((before, i) => (
    <Chunk key={`${key}|${before ?? ''}`} filters={filters} before={before} last={i === cursors.length - 1} narrow={narrow} currencyOf={currencyOf} onMore={(next) => setCursors((c) => [...c, next])} />
  ));

  return (
    <Box>
      <PageHeader
        title={translate('İşlem geçmişi')}
        subtitle={translate('Hesapta kimin neyi ne zaman değiştirdiği. Süzgeçler adreste kalır; bağlantıyı paylaşabilirsiniz.')}
        action={
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => exportFile.mutate('xlsx')} disabled={exportFile.isPending}>
              {translate('Excel')}
            </Button>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => exportFile.mutate('csv')} disabled={exportFile.isPending}>
              {translate('CSV')}
            </Button>
          </Stack>
        }
      />
      <ErrorAlert error={exportFile.error} />
      <ErrorAlert error={facets.error} />
      <Card sx={{ p: 2, mb: 2 }} data-tour="c-islem-gecmisi-suzgec">
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={1.5} flexWrap="wrap" useFlexGap>
          <TextField select size="small" label={translate('Kişi')} value={filters.actorUserId ?? ''} onChange={(e) => setFilter('actorUserId', e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">{translate('Herkes')}</MenuItem>
            {(facets.data?.actors ?? []).map((a) => (
              <MenuItem key={a.id} value={a.id}>
                {a.fullName}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={translate('Eylem')} value={filters.action ?? ''} onChange={(e) => setFilter('action', e.target.value)} sx={{ minWidth: 220 }}>
            <MenuItem value="">{translate('Bütün eylemler')}</MenuItem>
            <ListSubheader>{translate('Gruplar')}</ListSubheader>
            {(facets.data?.actionGroups ?? []).map((g) => (
              <MenuItem key={g} value={g}>
                {translate('{grup} (hepsi)', { grup: groupLabel(g) })}
              </MenuItem>
            ))}
            <ListSubheader>{translate('Eylemler')}</ListSubheader>
            {(facets.data?.actions ?? []).map((a) => (
              <MenuItem key={a.action} value={a.action}>
                {a.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={translate('Kayıt türü')} value={typeValue} onChange={(e) => setFilter('entityType', e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">{translate('Hepsi')}</MenuItem>
            {(facets.data?.entityTypes ?? []).map((t) => (
              <MenuItem key={t.entityType} value={t.entityType}>
                {t.label ?? t.entityType}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={translate('Şube')} value={filters.branchId ?? ''} onChange={(e) => setFilter('branchId', e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
            {(branches.data ?? []).map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" type="date" label={translate('Başlangıç')} value={filters.from ?? ''} onChange={(e) => setFilter('from', e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" type="date" label={translate('Bitiş')} value={filters.to ?? ''} onChange={(e) => setFilter('to', e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" label={translate('Ara (ad, başlık)')} value={filters.q ?? ''} onChange={(e) => setFilter('q', e.target.value)} sx={{ minWidth: 180 }} />
          {anyFilter && (
            <Button onClick={() => setParams(new URLSearchParams(), { replace: true })} sx={{ alignSelf: 'center' }}>
              {translate('Süzgeçleri temizle')}
            </Button>
          )}
        </FilterRow>
      </Card>
      {narrow ? (
        <Stack spacing={1} role="list" aria-label={translate('İşlem geçmişi')}>
          {chunks}
        </Stack>
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('İşlem geçmişi')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Zaman')}</TableCell>
                <TableCell>{translate('Kişi')}</TableCell>
                <TableCell>{translate('Eylem')}</TableCell>
                <TableCell>{translate('Kayıt')}</TableCell>
                <TableCell>{translate('Şube')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {chunks}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  );
}

function Chunk({ filters, before, last, narrow, currencyOf, onMore }: { filters: AuditFilters; before?: string; last: boolean; narrow: boolean; currencyOf: CurrencyOf; onMore(next: string): void }) {
  const q = useAuditTrail(filters, before);
  const full = (node: ReactNode) =>
    narrow ? (
      <Box role="listitem">{node}</Box>
    ) : (
      <TableRow>
        <TableCell colSpan={5}>{node}</TableCell>
      </TableRow>
    );
  if (q.isPending) return full(<Loading rows={2} />);
  if (q.error) return full(<ErrorAlert error={q.error} />);
  const items = q.data?.items ?? [];
  const next = q.data?.nextBefore;
  return (
    <>
      {items.length === 0 && !before && full(<EmptyState title={translate('Kayıt yok')} text={translate('Bu süzgeçlere uyan işlem bulunamadı.')} />)}
      {items.map((it) => (narrow ? <TrailCard key={it.id} it={it} currencyOf={currencyOf} /> : <TrailRow key={it.id} it={it} currencyOf={currencyOf} />))}
      {last &&
        next &&
        full(
          <Box sx={{ textAlign: 'center' }}>
            <Button sx={{ minHeight: 44 }} onClick={() => onMore(next)}>
              {translate('Daha eski kayıtlar')}
            </Button>
          </Box>,
        )}
    </>
  );
}

function Subject({ it }: { it: AuditTrailItem }) {
  const link = auditEntityLink(it.entityType, it.entityId);
  const subject = auditSubject(it);
  return link ? (
    <Link component={RouterLink} to={link}>
      {subject ?? it.entityTypeLabel ?? it.entityType}
    </Link>
  ) : (
    <Typography component="span" variant="body2" color={subject ? 'text.primary' : 'text.secondary'}>
      {subject ?? it.entityTypeLabel ?? it.entityType ?? '-'}
    </Typography>
  );
}

function TrailRow({ it, currencyOf }: { it: AuditTrailItem; currencyOf: CurrencyOf }) {
  return (
    <TableRow hover sx={{ verticalAlign: 'top' }}>
      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(it.createdAt)}</TableCell>
      <TableCell>{it.actor?.fullName ?? translate('Sistem')}</TableCell>
      <TableCell>{it.label}</TableCell>
      <TableCell>
        <Subject it={it} />
        <AuditChanges item={it} currencyOf={currencyOf} />
      </TableCell>
      <TableCell>{it.branch?.name ?? '-'}</TableCell>
    </TableRow>
  );
}

function TrailCard({ it, currencyOf }: { it: AuditTrailItem; currencyOf: CurrencyOf }) {
  return (
    <Card role="listitem" variant="outlined" sx={{ p: 1.5, overflowWrap: 'anywhere' }}>
      <Typography variant="subtitle2" component="h3">
        {it.label}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {[fmtDateTime(it.createdAt), it.actor?.fullName ?? translate('Sistem'), it.branch?.name].filter(Boolean).join(' · ')}
      </Typography>
      <Subject it={it} />
      <AuditChanges item={it} currencyOf={currencyOf} />
    </Card>
  );
}
