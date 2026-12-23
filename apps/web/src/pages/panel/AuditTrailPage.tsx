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
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { filterRowSx } from '../../components/ui';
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
import { useBranches } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { t as translate, tx } from '../../i18n';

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

export function AuditTrailPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => auditFiltersFromSearch(params), [params]);
  const facets = useAuditFacets();
  const branches = useBranches();
  const { api } = useSession();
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

  const exportFile = useMutation({
    mutationFn: async (format: 'xlsx' | 'csv') => {
      const { blob, filename } = await api.download(`/audit-trail/export${auditQuery(filters, { format })}`, `islem-gecmisi.${format}`);
      saveBlob(blob, filename);
    },
  });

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
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} flexWrap="wrap" useFlexGap sx={filterRowSx}>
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
          <TextField select size="small" label={translate('Kayıt türü')} value={filters.entityType ?? ''} onChange={(e) => setFilter('entityType', e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">{translate('Hepsi')}</MenuItem>
            {(facets.data?.entityTypes ?? []).map((t) => (
              <MenuItem key={t.entityType} value={t.entityType}>
                {t.entityType}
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
        </Stack>
      </Card>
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
            {cursors.map((before, i) => (
              <Chunk key={`${key}|${before ?? ''}`} filters={filters} before={before} last={i === cursors.length - 1} onMore={(next) => setCursors((c) => [...c, next])} />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

function Chunk({ filters, before, last, onMore }: { filters: AuditFilters; before?: string; last: boolean; onMore(next: string): void }) {
  const q = useAuditTrail(filters, before);
  if (q.isPending) {
    return (
      <TableRow>
        <TableCell colSpan={5}>
          <Loading rows={2} />
        </TableCell>
      </TableRow>
    );
  }
  if (q.error) {
    return (
      <TableRow>
        <TableCell colSpan={5}>
          <ErrorAlert error={q.error} />
        </TableCell>
      </TableRow>
    );
  }
  const items = q.data?.items ?? [];
  return (
    <>
      {items.length === 0 && !before && (
        <TableRow>
          <TableCell colSpan={5}>
            <EmptyState title={translate('Kayıt yok')} text={translate('Bu süzgeçlere uyan işlem bulunamadı.')} />
          </TableCell>
        </TableRow>
      )}
      {items.map((it) => {
        const link = auditEntityLink(it.entityType, it.entityId);
        const subject = auditSubject(it);
        return (
          <TableRow key={it.id} hover>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(it.createdAt)}</TableCell>
            <TableCell>{it.actor?.fullName ?? translate('Sistem')}</TableCell>
            <TableCell>{it.label}</TableCell>
            <TableCell>
              {link ? (
                <Link component={RouterLink} to={link}>
                  {subject ?? it.entityType}
                </Link>
              ) : (
                <Typography variant="body2" color={subject ? 'text.primary' : 'text.secondary'}>
                  {subject ?? it.entityType ?? '-'}
                </Typography>
              )}
            </TableCell>
            <TableCell>{it.branch?.name ?? '-'}</TableCell>
          </TableRow>
        );
      })}
      {last && q.data?.nextBefore && (
        <TableRow>
          <TableCell colSpan={5} align="center">
            <Button onClick={() => onMore(q.data!.nextBefore!)}>{translate('Daha eski kayıtlar')}</Button>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
