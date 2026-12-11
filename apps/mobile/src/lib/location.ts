import * as Location from 'expo-location';

export interface Position {
  latitude: number;
  longitude: number;
  accuracyM: number;
}

export type PositionResult = { ok: true; position: Position } | { ok: false; reason: 'denied' | 'unavailable' };

/**
 * Konumu bir kez okur (giriş-çıkış için). Yalnızca uygulama açıkken
 * kullanılır; arka planda konum izlenmez.
 */
export async function getPosition(timeoutMs = 10_000): Promise<PositionResult> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { ok: false, reason: 'denied' };
    const read = Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const p = await Promise.race([read, timeout]).finally(() => clearTimeout(timer));
    if (!p) return { ok: false, reason: 'unavailable' };
    return {
      ok: true,
      position: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy ?? 0) },
    };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}
