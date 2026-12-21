import type { ReactNode } from 'react';

/**
 * Bağlantılı ya da kalın parçalı cümleler tek anahtarla çevrilsin diye kullanılan
 * yer tutucu değeri. Cümle `t('… {baglanti} …', { baglanti: LINK_MARK })` ile
 * çevrilir, sonra `withLink` işaretin yerine öğeyi koyar.
 */
export const LINK_MARK = '\u0001';

export function withLink(sentence: string, node: ReactNode) {
  const [before, after = ''] = sentence.split(LINK_MARK);
  return (
    <>
      {before}
      {node}
      {after}
    </>
  );
}
