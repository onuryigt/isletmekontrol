import { View } from 'react-native';
import { brandColors } from './theme';

/** Web simgesiyle aynı 32 birimlik geometri. Metin yanındaki simge dekoratiftir. */
export function BrandMark({ size = 32 }: { size?: number }) {
  const scale = size / 32;
  const part = (x: number, y: number, w: number, h: number, r: number) => ({
    position: 'absolute' as const,
    left: x * scale,
    top: y * scale,
    width: w * scale,
    height: h * scale,
    borderRadius: r * scale,
    backgroundColor: brandColors.ink,
  });
  return (
    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: 9 * scale, backgroundColor: brandColors.mint }}>
      <View style={part(7, 7, 5, 5, 2)} />
      <View style={part(7, 14, 5, 11, 2.5)} />
      <View style={[part(16, 7, 6, 18, 3), { transform: [{ rotate: '30deg' }] }]} />
      <View style={part(20, 19, 6, 6, 3)} />
    </View>
  );
}
