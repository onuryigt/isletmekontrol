import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';

import type { QrScanResult } from '../api/types';
import { timeOf } from '../lib/format';
import { extractQrToken, QR_NOT_ATTENDANCE } from '../lib/qr';
import { useAccountMutation } from '../lib/queries';
import { Banner, Button, Card, ErrorBanner, Loading } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

/**
 * Kiosk ekranındaki dönen QR ile giriş-çıkış. İçerideyse çıkış, değilse giriş
 * yapılır (karar sunucuda). Şube doğrulaması jetonla yapılır; konum istenmez.
 */
export function QrScanScreen() {
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const [result, setResult] = useState<QrScanResult | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(true);
  const handled = useRef(false);
  const scan = useAccountMutation((api, body: object) => api.post<QrScanResult>('/attendance/qr', body), ['attendance-me']);

  function onScanned(data: string) {
    if (handled.current) return;
    const token = extractQrToken(data);
    if (!token) {
      // Başka bir QR: kısa bir uyarı, kamera açık kalır.
      setLocalError(QR_NOT_ATTENDANCE);
      return;
    }
    handled.current = true;
    setScanning(false);
    setLocalError(null);
    scan.mutate({ token }, { onSuccess: (r) => setResult(r) });
  }

  function again() {
    handled.current = false;
    scan.reset();
    setLocalError(null);
    setResult(null);
    setScanning(true);
  }

  if (result) {
    const at = result.action === 'in' ? result.record.clockInAt : result.record.clockOutAt ?? result.record.clockInAt;
    return (
      <Screen>
        <Card style={{ alignItems: 'center', paddingVertical: space(4) }}>
          <Text style={{ fontSize: 26, fontWeight: '700', color: colors.success }}>{result.action === 'in' ? 'Giriş yapıldı' : 'Çıkış yapıldı'}</Text>
          <Text style={{ color: colors.muted, marginTop: space(1) }}>
            {result.record.branchName} · {timeOf(at)}
          </Text>
          <View style={{ marginTop: space(3), alignSelf: 'stretch' }}>
            <Button title="Tamam" onPress={() => router.back()} />
          </View>
        </Card>
      </Screen>
    );
  }

  if (!permission) return <Screen><Loading /></Screen>;

  if (!permission.granted) {
    return (
      <Screen>
        <Card>
          <Text style={{ color: colors.text, marginBottom: space(2) }}>
            Kiosk ekranındaki QR'ı okutmak için kamera izni gerekiyor. Kamera yalnızca bu ekran açıkken kullanılır.
          </Text>
          {permission.canAskAgain ? (
            <Button title="Kameraya izin ver" onPress={() => void requestPermission()} />
          ) : (
            <Button title="Ayarları aç" onPress={() => void Linking.openSettings()} />
          )}
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      {scan.isPending ? (
        <Card style={{ alignItems: 'center', paddingVertical: space(4) }}>
          <Loading />
          <Text style={{ color: colors.muted, marginTop: space(1) }}>Kaydediliyor…</Text>
        </Card>
      ) : scanning ? (
        <View>
          <View style={{ aspectRatio: 1, borderRadius: 16, overflow: 'hidden', backgroundColor: '#000' }}>
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => onScanned(data)}
              accessibilityLabel="Kamera görüntüsü"
            />
          </View>
          <Text style={{ color: colors.muted, textAlign: 'center', marginTop: space(2) }}>Şubedeki kiosk ekranında görünen QR'ı çerçeveye getirin.</Text>
          {localError ? (
            <View style={{ marginTop: space(2) }}>
              <Banner tone="error">{localError}</Banner>
            </View>
          ) : null}
        </View>
      ) : (
        <Card>
          <ErrorBanner error={scan.error} />
          <Button title="Tekrar okut" onPress={again} />
        </Card>
      )}
    </Screen>
  );
}
