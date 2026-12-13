/**
 * Ürün penceresindeki POS-2 bölümleri: ürünün seçim grupları ve menü
 * ürününün bölümleri (sıralı; alternatif grup adıyla). Değişiklik pencere
 * kaydedilince gönderilir.
 */
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Autocomplete, Box, Card, IconButton, Link, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import type { OptionGroupAdmin, SetSlotAdmin } from '../../../lib/pos';
import { GROUP_TAB_LABEL, groupTab, lonelyAlternatives, POS_PATHS, selectionText, usePosOptionGroups, usePosSetSlots } from '../../../lib/posPanel';
import { draggingSx, useSortable } from './Sortable';

export type SlotLink = { slotId: string; alternativeGroup: string | null };

function SectionHead({ title, to, linkText, id }: { title: string; to: string; linkText: string; id: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.75 }}>
      <Typography fontWeight={600} id={id}>
        {title}
      </Typography>
      <Link component={RouterLink} to={to} variant="body2">
        {linkText}
      </Link>
    </Stack>
  );
}

/** Ürünün seçim grupları: satış ekranında bu sırayla sorulur. */
export function OptionGroupLinks({ businessId, value, onChange }: { businessId: string; value: string[]; onChange(ids: string[]): void }) {
  const q = usePosOptionGroups(businessId);
  const [picker, setPicker] = useState(0);
  const groups = q.data?.groups ?? [];
  const byId = new Map(groups.map((g) => [g.id, g]));
  const linked = value.map((id) => byId.get(id) ?? ({ id, name: 'Bilinmeyen grup', archived: true } as OptionGroupAdmin));
  const candidates = groups.filter((g) => !g.archived && !value.includes(g.id));
  const sort = useSortable<OptionGroupAdmin>({ items: linked, getId: (g) => g.id, getLabel: (g) => g.name, onReorder: onChange });
  return (
    <Box>
      <SectionHead id="pos-item-groups" title="Seçim grupları" to={POS_PATHS.options} linkText="Grupları yönet →" />
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading rows={1} />
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Ürün satılırken bu sırayla sorulur. Zorunlu grup seçilmeden ürün adisyona eklenmez.
          </Typography>
          {sort.live}
          {linked.length > 0 && (
            <Stack component="ol" spacing={0.75} aria-labelledby="pos-item-groups" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1 }}>
              {sort.ordered.map((g) => (
                <Card key={g.id} component="li" variant="outlined" {...sort.rowProps(g)} aria-label={g.name} sx={{ px: 1, py: 0.5, ...draggingSx }}>
                  <Stack direction="row" alignItems="center" spacing={1}>
                    {sort.handle(g)}
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={600} noWrap>
                        {g.name}
                        {g.archived ? ' (arşivde)' : ''}
                      </Typography>
                      {g.options && (
                        <Typography variant="caption" color="text.secondary" noWrap component="p" sx={{ m: 0 }}>
                          {selectionText(g)} · {g.options.map((o) => o.name).join(', ')}
                        </Typography>
                      )}
                    </Box>
                    {g.kind && <StatusBadge status={groupTab(g) === 'portion' ? 'info' : groupTab(g) === 'required' ? 'behind' : 'ontrack'} label={GROUP_TAB_LABEL[groupTab(g)]} />}
                    <IconButton size="small" aria-label={`${g.name} grubunu üründen kaldır`} onClick={() => onChange(value.filter((id) => id !== g.id))}>
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
          {groups.length === 0 ? (
            <Alert severity="info">
              Henüz seçim grubu yok.{' '}
              <Link component={RouterLink} to={POS_PATHS.options}>
                Seçenekler
              </Link>{' '}
              sayfasından Boy, Süt ya da Ekstralar gibi gruplar kurun.
            </Alert>
          ) : (
            <Autocomplete
              key={picker}
              size="small"
              options={candidates}
              getOptionLabel={(g) => g.name}
              onChange={(_, g) => {
                if (!g) return;
                onChange([...value, g.id]);
                setPicker((n) => n + 1);
              }}
              renderOption={(props, g) => {
                const { key, ...rest } = props as typeof props & { key: string };
                return (
                  <li key={key} {...rest}>
                    <Box>
                      <Typography variant="body2">{g.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {GROUP_TAB_LABEL[groupTab(g)]} · {selectionText(g)} · {g.options.length} seçenek
                      </Typography>
                    </Box>
                  </li>
                );
              }}
              noOptionsText="Eklenecek grup kalmadı"
              renderInput={(params) => <TextField {...params} label="Seçim grubu ekle" placeholder="Grup ara" />}
              sx={{ maxWidth: 420 }}
            />
          )}
        </>
      )}
    </Box>
  );
}

/** Menü ürününün bölümleri; aynı alternatif grup adını taşıyan bölümlerden biri doldurulur. */
export function SetSlotLinks({ businessId, value, onChange, tried }: { businessId: string; value: SlotLink[]; onChange(v: SlotLink[]): void; tried: boolean }) {
  const q = usePosSetSlots(businessId);
  const [picker, setPicker] = useState(0);
  const slots = q.data?.slots ?? [];
  const byId = new Map(slots.map((s) => [s.id, s]));
  const lonely = new Set(lonelyAlternatives(value));
  const altNames = [...new Set(value.map((v) => v.alternativeGroup?.trim()).filter((x): x is string => !!x))];
  const candidates = slots.filter((s) => !s.archived && !value.some((v) => v.slotId === s.id));
  const rows = value.map((v) => ({ ...v, slot: byId.get(v.slotId) }));
  type Row = (typeof rows)[number];
  const sort = useSortable<Row>({ items: rows, getId: (r) => r.slotId, getLabel: (r) => r.slot?.name ?? 'Bölüm', onReorder: (ids) => onChange(ids.map((id) => value.find((v) => v.slotId === id)!)) });
  const summary = (s: SetSlotAdmin) => (s.sourceCategoryId ? 'kategoriden' : `${s.items.length} ürün`) + ` · ${s.minSelect === s.maxSelect ? `${s.minSelect} seçim` : `${s.minSelect}–${s.maxSelect} seçim`}`;
  return (
    <Box>
      <SectionHead id="pos-item-slots" title="Menü bölümleri" to={`${POS_PATHS.options}?sekme=bolumler`} linkText="Bölümleri yönet →" />
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading rows={1} />
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Satışta bu sırayla sorulur. İki ya da daha çok bölüme aynı alternatif grup adını verirseniz (ör. “Yan ürün”) müşteri bunlardan birini doldurur.
          </Typography>
          {sort.live}
          {value.length > 0 && (
            <Stack component="ol" spacing={0.75} aria-labelledby="pos-item-slots" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1 }}>
              {sort.ordered.map((r) => {
                const alt = r.alternativeGroup?.trim() ?? '';
                const bad = !!alt && lonely.has(alt);
                const name = r.slot?.name ?? 'Bilinmeyen bölüm';
                return (
                  <Card key={r.slotId} component="li" variant="outlined" {...sort.rowProps(r)} aria-label={name} sx={{ px: 1, py: 0.75, ...draggingSx }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1}>
                      <Stack direction="row" alignItems="center" spacing={1} sx={{ flex: 1, minWidth: 0 }}>
                        {sort.handle(r)}
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={600} noWrap>
                            {name}
                            {r.slot?.archived ? ' (arşivde)' : ''}
                          </Typography>
                          {r.slot && (
                            <Typography variant="caption" color="text.secondary">
                              {summary(r.slot)}
                            </Typography>
                          )}
                        </Box>
                      </Stack>
                      <Stack direction="row" alignItems="flex-start" spacing={0.5}>
                        <TextField
                          size="small"
                          label="Alternatif grup"
                          value={r.alternativeGroup ?? ''}
                          onChange={(e) => onChange(value.map((v) => (v.slotId === r.slotId ? { ...v, alternativeGroup: e.target.value || null } : v)))}
                          error={bad && tried}
                          helperText={bad ? 'En az iki bölüm aynı adı taşımalı' : 'Boş: her zaman sorulur'}
                          slotProps={{ htmlInput: { maxLength: 40, list: 'pos-alt-groups', 'aria-label': `${name} alternatif grubu` } }}
                          sx={{ width: { xs: '100%', sm: 220 } }}
                        />
                        <IconButton size="small" aria-label={`${name} bölümünü menüden kaldır`} onClick={() => onChange(value.filter((v) => v.slotId !== r.slotId))} sx={{ mt: 0.5 }}>
                          <CloseIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    </Stack>
                  </Card>
                );
              })}
            </Stack>
          )}
          <datalist id="pos-alt-groups">
            {altNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          {slots.length === 0 ? (
            <Alert severity="info">
              Henüz menü bölümü yok.{' '}
              <Link component={RouterLink} to={`${POS_PATHS.options}?sekme=bolumler`}>
                Seçenekler › Menü bölümleri
              </Link>{' '}
              sayfasından Ana yemek, Yan ürün, İçecek gibi bölümler kurun.
            </Alert>
          ) : (
            <Autocomplete
              key={picker}
              size="small"
              options={candidates}
              getOptionLabel={(s) => s.name}
              onChange={(_, s) => {
                if (!s) return;
                onChange([...value, { slotId: s.id, alternativeGroup: null }]);
                setPicker((n) => n + 1);
              }}
              renderOption={(props, s) => {
                const { key, ...rest } = props as typeof props & { key: string };
                return (
                  <li key={key} {...rest}>
                    <Box>
                      <Typography variant="body2">{s.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {summary(s)}
                      </Typography>
                    </Box>
                  </li>
                );
              }}
              noOptionsText="Eklenecek bölüm kalmadı"
              renderInput={(params) => <TextField {...params} label="Bölüm ekle" placeholder="Bölüm ara" />}
              sx={{ maxWidth: 420 }}
            />
          )}
        </>
      )}
    </Box>
  );
}
