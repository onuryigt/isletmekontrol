import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef } from 'react';
import { Linking, Text, View } from 'react-native';

import { Button, Card, Loading } from './components';
import { colors, radius, space } from './theme';

/** Ürün barkodu okuyan kamera. Bir okutma yalnız bir kez bildirilir; yenisi için bileşen yeniden açılır. */
export function BarcodeCamera({ onCode }: { onCode: (code: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const handled = useRef(false);
  if (!permission) return <Loading />;
  if (!permission.granted) {
    return (
      <Card style={{ marginBottom: space(1.5) }}>
        <Text style={{ color: colors.text, marginBottom: space(2) }}>Barkod okutmak için kamera izni gerekiyor. Kamera yalnızca bu ekran açıkken kullanılır.</Text>
        {permission.canAskAgain ? (
          <Button title="Kameraya izin ver" onPress={() => void requestPermission()} />
        ) : (
          <Button title="Ayarları aç" onPress={() => void Linking.openSettings()} />
        )}
      </Card>
    );
  }
  return (
    <View style={{ aspectRatio: 1.6, borderRadius: radius.card, overflow: 'hidden', backgroundColor: colors.text, marginBottom: space(1.5) }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'itf14', 'qr'] }}
        onBarcodeScanned={({ data }) => {
          if (handled.current || !data.trim()) return;
          handled.current = true;
          onCode(data);
        }}
        accessibilityLabel="Kamera görüntüsü"
      />
    </View>
  );
}
