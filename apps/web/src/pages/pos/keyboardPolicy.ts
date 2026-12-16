// Use device signals, never viewport width alone. A split-screen iPad still
// needs the tablet keyboard, and a Windows touchscreen is still a register.
type Device = Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> & {
  userAgentData?: { platform?: string; mobile?: boolean };
};

export function isTablet(device: Device = navigator): boolean {
  const {userAgent, platform, maxTouchPoints, userAgentData} = device;
  if (/iPad/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)) return true;
  if (/Tablet|Kindle|Silk\//i.test(userAgent)) return true;
  return (/Android/i.test(userAgent) || userAgentData?.platform === 'Android') &&
    !/Mobile/i.test(userAgent) && !userAgentData?.mobile;
}

export function nativeKeyboardOnly(device: Device = navigator): boolean {
  return !isTablet(device) && (/Android|iPhone|iPod|Mobile|CrOS/i.test(device.userAgent) || !!device.userAgentData?.mobile);
}

export function touchKeyboardDevice(device: Device = navigator): boolean {
  return isTablet(device) || nativeKeyboardOnly(device);
}
