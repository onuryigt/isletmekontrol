import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from 'react-native';

import { colors, space } from './theme';

export function Card({ children, style, accessibilityLabel }: { children: ReactNode; style?: ViewStyle; accessibilityLabel?: string }) {
  return (
    <View style={[styles.card, style]} accessibilityLabel={accessibilityLabel}>
      {children}
    </View>
  );
}

type ButtonTone = 'primary' | 'success' | 'danger' | 'plain';

export function Button({
  title,
  onPress,
  disabled,
  tone = 'primary',
  loading,
  large,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: ButtonTone;
  loading?: boolean;
  large?: boolean;
}) {
  const bg = tone === 'success' ? colors.success : tone === 'danger' ? colors.danger : tone === 'plain' ? 'transparent' : colors.primary;
  const fg = tone === 'plain' ? colors.primary : '#fff';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        large && styles.buttonLarge,
        { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, large && styles.buttonTextLarge, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field({ label, error, ...props }: TextInputProps & { label: string; error?: string | null }) {
  return (
    <View style={{ marginBottom: space(2) }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} style={[styles.input, error ? { borderColor: colors.danger } : null]} {...props} />
      {error ? <Text style={styles.fieldError}>{error}</Text> : null}
    </View>
  );
}

type BannerTone = 'error' | 'success' | 'info' | 'warning';
const BANNER: Record<BannerTone, { bg: string; fg: string }> = {
  error: { bg: '#fdecec', fg: '#8a1f1f' },
  success: { bg: '#e8f6ef', fg: '#1d6b47' },
  info: { bg: '#e8f1fb', fg: '#1d4f7a' },
  warning: { bg: '#fdf3e6', fg: '#7a4a12' },
};

export function Banner({ tone, children }: { tone: BannerTone; children: ReactNode }) {
  return (
    <View accessibilityRole={tone === 'error' ? 'alert' : undefined} style={[styles.banner, { backgroundColor: BANNER[tone].bg }]}>
      <Text style={{ color: BANNER[tone].fg }}>{children}</Text>
    </View>
  );
}

export function ErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : 'Bir sorun oluştu.';
  return <Banner tone="error">{message}</Banner>;
}

export function Loading() {
  return (
    <View style={{ padding: space(4), alignItems: 'center' }} accessibilityLabel="Yükleniyor">
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

export function Empty({ title, text }: { title: string; text?: string }) {
  return (
    <View style={{ padding: space(4), alignItems: 'center' }}>
      <Text style={{ fontWeight: '700', color: colors.text, fontSize: 16 }}>{title}</Text>
      {text ? <Text style={{ color: colors.muted, marginTop: space(0.5), textAlign: 'center' }}>{text}</Text> : null}
    </View>
  );
}

export function Chip({ label, color }: { label: string; color: string }) {
  return (
    <View style={[styles.chip, { backgroundColor: color }]}>
      <Text style={styles.chipText}>{label}</Text>
    </View>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

export const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: space(2),
    borderWidth: 1,
    borderColor: colors.border,
  },
  button: {
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonLarge: { paddingVertical: 16, paddingHorizontal: 40 },
  buttonText: { fontWeight: '600', fontSize: 15 },
  buttonTextLarge: { fontSize: 17 },
  label: { color: colors.muted, marginBottom: 4, fontSize: 13 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.text,
    backgroundColor: '#fff',
  },
  fieldError: { color: colors.danger, marginTop: 4, fontSize: 13 },
  banner: { borderRadius: 10, padding: space(1.5), marginBottom: space(1.5) },
  chip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' },
  chipText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  sectionTitle: { fontWeight: '700', fontSize: 16, color: colors.text, marginTop: space(3), marginBottom: space(1) },
  title: { fontSize: 16, fontWeight: '700', color: colors.text },
  muted: { color: colors.muted },
});
