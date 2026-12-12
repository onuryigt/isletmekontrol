import { useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';

import { registerPush, routeForNotification } from './push';
import { useSession } from './session';

/** Hesap seçilince telefonu o hesapta bildirim almak üzere kaydeder (bir kez). */
export function usePushRegistration() {
  const { api, accountId, token } = useSession();
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!token || !accountId) return;
    const key = `${token}:${accountId}`;
    if (done.current === key) return;
    done.current = key;
    registerPush(api, accountId).catch(() => {
      // Kayıt olmazsa uygulama yine çalışır; bir sonraki açılışta tekrar denenir.
      done.current = null;
    });
  }, [api, accountId, token]);
}

/** Bildirim gelince listeyi yeniler; bildirime dokunulunca ilgili ekranı açar. */
export function useNotificationHandling() {
  const router = useRouter();
  const qc = useQueryClient();
  const { accountId, accounts, selectAccount } = useSession();
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(() => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
    });
    return () => sub.remove();
  }, [qc]);

  useEffect(() => {
    if (!response) return;
    const id = response.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const data = (response.notification.request.content.data ?? {}) as { kind?: string; accountId?: string; entityId?: string };
    if (data.accountId && data.accountId !== accountId && accounts.some((a) => a.id === data.accountId)) selectAccount(data.accountId);
    router.push(routeForNotification(data.kind, data.entityId) as never);
  }, [response, accountId, accounts, selectAccount, router]);
}
