import { Redirect } from 'expo-router';
import { useEffect } from 'react';

import { useSession } from '../src/lib/session';
import { Loading } from '../src/ui/components';

/** Açılış: oturuma göre giriş, işyeri seçimi ya da ana ekran. */
export default function Index() {
  const { ready, token, accountId, accounts, loading, selectAccount } = useSession();
  const single = !accountId && accounts.length === 1 ? accounts[0].id : null;
  useEffect(() => {
    if (single) selectAccount(single);
  }, [single, selectAccount]);

  if (!ready || loading || single) return <Loading />;
  if (!token) return <Redirect href="/giris" />;
  if (!accountId) return <Redirect href="/hesaplar" />;
  return <Redirect href="/ana" />;
}
