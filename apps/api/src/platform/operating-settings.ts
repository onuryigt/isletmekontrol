/** Synchronous consumers (including email templates and JWT signing) see
 * one frozen snapshot. Explicit env arguments always bypass this override. */
export interface OperatingSettings {
  appName: string;
  issuer: string;
  sessionMinutes: number;
  apiPerMinute: number;
  supportFileMb: number;
  slideVideoMb: number;
}

let current: Readonly<OperatingSettings> | undefined;

export function operatingSettings() {
  return current;
}

export function applyOperatingSettings(snapshot?: OperatingSettings) {
  current = snapshot ? Object.freeze({ ...snapshot }) : undefined;
}
