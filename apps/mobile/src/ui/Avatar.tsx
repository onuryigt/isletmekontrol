import { useState } from 'react';
import { Image, Text, View } from 'react-native';

import { initials } from '../lib/manager';
import { useSession } from '../lib/session';
import { colors } from './theme';

/**
 * Kişinin profil fotoğrafı (53. aşama); fotoğraf yoksa ya da açılamazsa
 * baş harfleri. `path` yetki isteyen adrestir (oturum başlıklarıyla açılır).
 */
export function Avatar({ name, path, size = 40 }: { name: string; path: string | null; size?: number }) {
  const { api } = useSession();
  const [failed, setFailed] = useState<string | null>(null);
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (path && failed !== path) {
    return <Image key={path} accessibilityLabel={`${name} fotoğrafı`} source={api.imageSource(path)} onError={() => setFailed(path)} style={[box, { backgroundColor: colors.border }]} />;
  }
  return (
    <View accessibilityLabel={`${name} baş harfleri`} style={[box, { backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' }]}>
      <Text style={{ color: colors.text, fontWeight: '700', fontSize: Math.round(size * 0.38) }}>{initials(name)}</Text>
    </View>
  );
}
