/* Testlerde telefonun yerel modülleri yerine basit sahteleri kullanılır. */
import { configure } from '@testing-library/react-native';

// Yüklü makinede dosyanın ilk ekranı 1 saniyeyi aşabiliyor; web testleriyle aynı bekleme sınırı.
configure({ asyncUtilTimeout: process.env.CI === 'true' ? 10_000 : 5_000 });

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => (store.has(k) ? store.get(k)! : null)),
    setItemAsync: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
    }),
    deleteItemAsync: jest.fn(async (k: string) => {
      store.delete(k);
    }),
  };
});

jest.mock('expo-location', () => ({
  Accuracy: { High: 4, Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { latitude: 41.0, longitude: 29.0, accuracy: 10 } })),
}));

jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExponentPushToken[test-token-123]' })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  useLastNotificationResponse: jest.fn(() => null),
}));

jest.mock('expo-device', () => ({ isDevice: true }));

// Uygulama kilidi (53. aşama): testler `__auth` ile donanımı ve sonucu ayarlar.
jest.mock('expo-local-authentication', () => {
  const state = { hardware: true, enrolled: true, types: [1], success: true };
  return {
    __auth: state,
    AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
    hasHardwareAsync: jest.fn(async () => state.hardware),
    isEnrolledAsync: jest.fn(async () => state.enrolled),
    supportedAuthenticationTypesAsync: jest.fn(async () => state.types),
    authenticateAsync: jest.fn(async () => (state.success ? { success: true } : { success: false, error: 'user_cancel' })),
  };
});

// Profil fotoğrafı: testler `__picker.result` ile seçilen fotoğrafı ayarlar.
jest.mock('expo-image-picker', () => {
  const state: { result: unknown } = { result: { canceled: true, assets: null } };
  return {
    __picker: state,
    launchImageLibraryAsync: jest.fn(async () => state.result),
  };
});

// Kamera: testler `__camera.permission` ile izni ayarlar, `__camera.scan(veri)` ile okutma taklit eder.
jest.mock('expo-camera', () => {
  const React = require('react');
  const state: { permission: { granted: boolean; canAskAgain: boolean; status: string } | null; onScan: ((e: { data: string }) => void) | null } = {
    permission: { granted: true, canAskAgain: true, status: 'granted' },
    onScan: null,
  };
  const requestPermission = jest.fn(async () => state.permission);
  return {
    __camera: {
      state,
      requestPermission,
      scan: (data: string) => state.onScan?.({ data }),
    },
    useCameraPermissions: () => [state.permission, requestPermission, requestPermission],
    CameraView: React.forwardRef((props: { onBarcodeScanned?: (e: { data: string }) => void }, ref: unknown) => {
      state.onScan = props.onBarcodeScanned ?? null;
      React.useImperativeHandle(ref, () => ({ takePictureAsync: async () => ({ uri: 'file:///foto.jpg', width: 800, height: 600 }) }));
      return React.createElement('View', { accessibilityLabel: 'Kamera görüntüsü' });
    }),
  };
});

jest.mock('expo-router', () => {
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
  return {
    __router: router,
    useRouter: () => router,
    router,
    Redirect: () => null,
    Stack: Object.assign(() => null, { Screen: () => null }),
    Link: ({ children }: { children: unknown }) => children,
    useLocalSearchParams: jest.fn(() => ({})),
  };
});

beforeEach(() => {
  const cam = require('expo-camera').__camera;
  cam.state.permission = { granted: true, canAskAgain: true, status: 'granted' };
  cam.state.onScan = null;
  cam.requestPermission.mockClear();
  (require('expo-secure-store').__store as Map<string, string>).clear();
  Object.assign(require('expo-local-authentication').__auth, { hardware: true, enrolled: true, types: [1], success: true });
  require('expo-image-picker').__picker.result = { canceled: true, assets: null };
  const r = require('expo-router').__router;
  r.push.mockClear();
  r.replace.mockClear();
  r.back.mockClear();
});
