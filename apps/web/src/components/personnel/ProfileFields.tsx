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

import type { SensitiveValue } from '../../api/types';
import { COUNTRIES, type ProfileFieldDef, type ProfileForm, PROFILE_SECTIONS } from '../../lib/personnel';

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

function FieldInput({ def, props }: { def: ProfileFieldDef; props: ProfileFieldsProps }) {
  const value = props.form[def.field] ?? '';
  const set = (v: string) => props.onChange(def.field, v);
  const common = { label: def.label, value, fullWidth: true, size: props.dense ? ('small' as const) : undefined };

  if (def.sensitive) {
    const stored = props.current?.[def.field];
    const clearing = props.clear?.includes(def.field) ?? false;
    return (
      <Box>
        <TextField
          {...common}
          value={clearing ? '' : value}
          disabled={clearing}
          onChange={(e) => set(e.target.value)}
          autoComplete="off"
          placeholder={stored?.set ? 'Değiştirmek için yenisini yazın' : undefined}
          helperText={clearing ? 'Kaydedince silinecek.' : stored?.set ? `Kayıtlı: ${stored.masked ?? 'var'}. ${def.helper ?? ''}` : def.helper}
          slotProps={stored?.set ? { inputLabel: { shrink: true } } : undefined}
        />
        {stored?.set && props.onClearToggle && (
          <Button size="small" color={clearing ? 'primary' : 'error'} onClick={() => props.onClearToggle!(def.field)} sx={{ mt: 0.5 }}>
            {clearing ? 'Silmekten vazgeç' : `Kayıtlı ${def.label.toLocaleLowerCase('tr')} bilgisini sil`}
          </Button>
        )}
      </Box>
    );
  }
  if (def.kind === 'select') {
    return (
      <TextField {...common} select onChange={(e) => set(e.target.value)}>
        <MenuItem value="">Belirtilmedi</MenuItem>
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
        <MenuItem value="">Belirtilmedi</MenuItem>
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
}

export function ProfileFields(props: ProfileFieldsProps) {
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
                  <FieldInput def={f} props={props} />
                </Box>
              ))}
            </Box>
          </Box>
        );
      })}
    </Stack>
  );
}
