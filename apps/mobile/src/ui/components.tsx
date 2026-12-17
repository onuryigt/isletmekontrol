import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from 'react-native';

import { banners, buttonColors, colors, radius, space, touchTarget } from './theme';

export function Card({ children, style, accessibilityLabel }: { children: ReactNode; style?: ViewStyle; accessibilityLabel?: string }) {
  return (
    <View style={[styles.card, style]} accessibilityLabel={accessibilityLabel}>
      {children}
    </View>
  );
}

type ButtonTone = Exclude<keyof typeof buttonColors, 'disabled'>;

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
  const { bg, fg, pressed: active } = buttonColors[disabled && !loading ? 'disabled' : tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled || !!loading, busy: !!loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        large && styles.buttonLarge,
        { backgroundColor: pressed ? active : bg },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, large && styles.buttonTextLarge, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field({ label, error, style, onFocus, onBlur, ...props }: TextInputProps & { label: string; error?: string | null }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ marginBottom: space(2) }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={error || undefined}
        placeholderTextColor={colors.muted}
        selectionColor={colors.primary}
        {...props}
        onFocus={event => { setFocused(true); onFocus?.(event); }}
        onBlur={event => { setFocused(false); onBlur?.(event); }}
        style={[styles.input, style, focused && { borderColor: colors.primary }, error ? { borderColor: colors.danger } : null]}
      />
      {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.fieldError}>{error}</Text> : null}
    </View>
  );
}

type BannerTone = keyof typeof banners;

export function Banner({ tone, children }: { tone: BannerTone; children: ReactNode }) {
  return (
    <View accessibilityRole={tone === 'error' ? 'alert' : undefined} style={[styles.banner, { backgroundColor: banners[tone].bg }]}>
      <Text style={{ color: banners[tone].fg }}>{children}</Text>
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
  return <Text accessibilityRole="header" style={styles.sectionTitle}>{children}</Text>;
}

export const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: space(2),
    borderWidth: 1,
    borderColor: colors.border,
  },
  button: {
    minHeight: touchTarget,
    borderRadius: radius.control,
    paddingVertical: 12,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonLarge: { minHeight: 56, paddingVertical: 16, paddingHorizontal: 24 },
  buttonText: { fontWeight: '600', fontSize: 16, textAlign: 'center' },
  buttonTextLarge: { fontSize: 17 },
  label: { color: colors.muted, marginBottom: 4, fontSize: 13 },
  input: {
    minHeight: touchTarget,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radius.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.card,
  },
  fieldError: { color: colors.danger, marginTop: 4, fontSize: 13 },
  banner: { borderRadius: radius.control, padding: space(1.5), marginBottom: space(1.5) },
  chip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' },
  chipText: { color: colors.card, fontSize: 12, fontWeight: '600' },
  sectionTitle: { fontWeight: '700', fontSize: 16, color: colors.text, marginTop: space(3), marginBottom: space(1) },
  title: { fontSize: 16, fontWeight: '700', color: colors.text },
  muted: { color: colors.muted },
});
