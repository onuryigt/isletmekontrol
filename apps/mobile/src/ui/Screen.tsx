import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';

import { colors, space } from './theme';

/** Kaydırılabilir ekran gövdesi; aşağı çekince yenilenir. */
export function Screen({ children, refreshing, onRefresh }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  return (
    <ScrollView
      testID="screen-scroll"
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: space(2), paddingBottom: space(5) }}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl colors={[colors.primary]} tintColor={colors.primary} refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
    >
      <View style={{ width: '100%', maxWidth: 560, alignSelf: 'center' }}>{children}</View>
    </ScrollView>
  );
}
