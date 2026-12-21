/**
 * Özlük bilgileri formu (39. aşama). Üç yerde kullanılır: yöneticinin kartı
 * düzenlemesi, çalışanın kendi dosyasından düzeltme göndermesi ve davet
 * kabul edilirken isteğe bağlı bilgi girişi.
 *
 * Hassas alanlar (kimlik numarası, IBAN, hesap numarası) forma hiç
 * doldurulmaz: kayıtlı değer yalnızca maskeli olarak ipucunda görünür,
 * değiştirmek için yenisi yazılır.
 */
import { Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { memo, useCallback, useRef } from 'react';

import type { SensitiveValue } from '../../api/types';
import { COUNTRIES, type ProfileFieldDef, type ProfileForm, PROFILE_SECTIONS } from '../../lib/personnel';
import { t } from '../../i18n';

export interface ProfileFieldsProps {
  form: ProfileForm;
  onChange(field: string, value: string): void;
  /** Yalnızca bu bölümler (verilmezse hepsi). */
  sections?: string[];
  /** Hassas alanlar gösterilsin mi? */
  sensitive: boolean;
  /** Kayıtlı hassas değerlerin maskeli hali. */
  current?: Partial<Record<string, SensitiveValue>>;
  /** Silinmesi istenen hassas alanlar. */
  clear?: string[];
  onClearToggle?(field: string): void;
  dense?: boolean;
}

interface FieldInputProps {
  def: ProfileFieldDef;
  value: string;
  dense?: boolean;
  stored?: SensitiveValue;
  clearing: boolean;
  onChange(field: string, value: string): void;
  onClearToggle?(field: string): void;
}

/**
 * Tek alan. Yalnızca kendi değeri değişince yeniden çizilir: form yirmiden
 * fazla alan içerir, her tuşta hepsini çizmek yazmayı ağırlaştırır.
 */
const FieldInput = memo(function FieldInput({ def, value, dense, stored, clearing, onChange, onClearToggle }: FieldInputProps) {
  const set = (v: string) => onChange(def.field, v);
  const common = { label: def.label, value, fullWidth: true, size: dense ? ('small' as const) : undefined };

  if (def.sensitive) {
    return (
      <Box>
        <TextField
          {...common}
          value={clearing ? '' : value}
          disabled={clearing}
          onChange={(e) => set(e.target.value)}
          autoComplete="off"
          placeholder={stored?.set ? t('Değiştirmek için yenisini yazın') : undefined}
          helperText={clearing ? t('Kaydedince silinecek.') : stored?.set ? t('Kayıtlı: {v}. {v2}', { v: stored.masked ?? 'var', v2: def.helper ?? '' }) : def.helper}
          slotProps={stored?.set ? { inputLabel: { shrink: true } } : undefined}
        />
        {stored?.set && onClearToggle && (
          <Button size="small" color={clearing ? 'primary' : 'error'} onClick={() => onClearToggle(def.field)} sx={{ mt: 0.5 }}>
            {clearing ? t('Silmekten vazgeç') : t('Kayıtlı {toLocaleLowerCase} bilgisini sil', { toLocaleLowerCase: def.label.toLocaleLowerCase('tr') })}
          </Button>
        )}
      </Box>
    );
  }
  if (def.kind === 'select') {
    return (
      <TextField {...common} select onChange={(e) => set(e.target.value)}>
        <MenuItem value="">{t('Belirtilmedi')}</MenuItem>
        {Object.entries(def.options ?? {}).map(([k, label]) => (
          <MenuItem key={k} value={k}>
            {label}
          </MenuItem>
        ))}
      </TextField>
    );
  }
  if (def.kind === 'country') {
    const known = COUNTRIES.some((c) => c.code === value);
    return (
      <TextField {...common} select onChange={(e) => set(e.target.value)}>
        <MenuItem value="">{t('Belirtilmedi')}</MenuItem>
        {!known && value && <MenuItem value={value}>{value}</MenuItem>}
        {COUNTRIES.map((c) => (
          <MenuItem key={c.code} value={c.code}>
            {c.name}
          </MenuItem>
        ))}
      </TextField>
    );
  }
  if (def.kind === 'date') {
    return <TextField {...common} type="date" onChange={(e) => set(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />;
  }
  if (def.kind === 'number') {
    return <TextField {...common} onChange={(e) => set(e.target.value.replace(/[^\d]/g, ''))} helperText={def.helper} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />;
  }
  if (def.kind === 'phone') {
    return <TextField {...common} type="tel" onChange={(e) => set(e.target.value)} autoComplete="off" />;
  }
  if (def.kind === 'multiline') {
    return <TextField {...common} multiline minRows={2} onChange={(e) => set(e.target.value)} />;
  }
  return <TextField {...common} onChange={(e) => set(e.target.value)} helperText={def.helper} />;
});

export function ProfileFields(props: ProfileFieldsProps) {
  // Üst bileşen her çizimde yeni işlev verir; alanların gereksiz çizilmemesi için sabit sarmalayıcı.
  const handlers = useRef({ onChange: props.onChange, onClearToggle: props.onClearToggle });
  handlers.current = { onChange: props.onChange, onClearToggle: props.onClearToggle };
  const change = useCallback((field: string, value: string) => handlers.current.onChange(field, value), []);
  const toggleClear = useCallback((field: string) => handlers.current.onClearToggle?.(field), []);
  const sections = PROFILE_SECTIONS.filter((s) => !props.sections || props.sections.includes(s.key));
  return (
    <Stack spacing={3}>
      {sections.map((s) => {
        const fields = s.fields.filter((f) => props.sensitive || !f.sensitive);
        return (
          <Box key={s.key} component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
            <Typography component="legend" variant="subtitle2" sx={{ p: 0, mb: s.hint ? 0.25 : 1.5 }}>
              {s.title}
            </Typography>
            {s.hint && (
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {s.hint}
              </Typography>
            )}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
              {fields.map((f) => (
                <Box key={f.field} sx={f.kind === 'multiline' ? { gridColumn: { sm: '1 / -1' } } : undefined}>
                  <FieldInput
                    def={f}
                    value={props.form[f.field] ?? ''}
                    dense={props.dense}
                    stored={f.sensitive ? props.current?.[f.field] : undefined}
                    clearing={f.sensitive ? (props.clear?.includes(f.field) ?? false) : false}
                    onChange={change}
                    onClearToggle={props.onClearToggle ? toggleClear : undefined}
                  />
                </Box>
              ))}
            </Box>
          </Box>
        );
      })}
    </Stack>
  );
}
