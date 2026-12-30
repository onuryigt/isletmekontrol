import { Pressable, Text, View } from 'react-native';

import { colors, space } from './theme';

/** Seçenekler arasında tek seçim (şube, sayım, gün, depo). */
export function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  if (options.length < 2) return null;
  return (
    <View style={{ marginBottom: space(2) }}>
      <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {options.map((o) => {
          const active = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              onPress={() => onChange(o.value)}
              style={{
                minHeight: 48,
                justifyContent: 'center',
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: active ? colors.primary : colors.border,
                backgroundColor: active ? colors.primary : '#fff',
                marginRight: 8,
                marginBottom: 8,
              }}
            >
              <Text style={{ color: active ? '#fff' : colors.text }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
