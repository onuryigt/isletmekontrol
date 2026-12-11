export interface Position {
  latitude: number;
  longitude: number;
  accuracyM: number;
}

/**
 * Cihazın konumunu bir kez okur. İzin verilmezse, cihaz desteklemezse ya da
 * süre dolarsa null döner; hata ayrıntısı arayüzde gerekmez.
 */
export function getPosition(timeoutMs = 10_000): Promise<Position | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}
