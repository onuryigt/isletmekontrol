import { colors } from './theme';
import { Image } from 'react-native';

const onLight = require('../../assets/isaret.png');
const onDark = require('../../assets/isaret-beyaz.png');

/** Web'deki `BrandMark` ile aynı işaret: çatı ve altında fiş. Ürün adının yanında dekoratiftir. */
export function BrandMark({ size = 32, dark = false }: { size?: number; dark?: boolean }) {
  return (
    <Image source={dark ? onDark : onLight} style={{ width: size, height: size, tintColor: dark ? colors.card : colors.text }} resizeMode="contain"
      accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
  );
}
