// Plain-English labels for the device "Recent commands" timeline, so an admin sees
// "Device screen locked" instead of "device.lock" and the actual policy that was applied.
// Self-contained (takes just a command's type + JSON payload) so it has no other deps.

const POLICY_LABELS: Record<string, { on: string; off: string }> = {
  wifi: { on: 'Wi-Fi turned on', off: 'Wi-Fi turned off' },
  mobileData: { on: 'Mobile data turned on', off: 'Mobile data turned off' },
  bluetooth: { on: 'Bluetooth turned on', off: 'Bluetooth turned off' },
  gps: { on: 'Location (GPS) turned on', off: 'Location (GPS) turned off' },
  camera: { on: 'Camera allowed', off: 'Camera blocked' },
  usbStorage: { on: 'USB storage allowed', off: 'USB storage blocked' },
  usbDebug: { on: 'USB debugging allowed', off: 'USB debugging blocked' },
  factoryReset: { on: 'Factory reset allowed', off: 'Factory reset blocked' },
  unknownSources: { on: 'Unknown-source installs allowed', off: 'Unknown-source installs blocked' },
  preventUninstall: { on: 'App uninstalls blocked', off: 'App uninstalls allowed' },
  adminRemoval: { on: 'Admin removal allowed', off: 'Admin removal blocked' },
};

function describePolicy(payload?: string | null): string {
  if (!payload) return 'Policy applied';
  try {
    const p = JSON.parse(payload) as { policy?: string; value?: boolean; packageName?: string };
    const key = p.policy ?? '';
    if (key === 'appBlock') return `${p.value ? 'App blocked' : 'App unblocked'}: ${p.packageName ?? ''}`.trim();
    if (key === 'appHide') return `${p.value ? 'App hidden' : 'App shown'}: ${p.packageName ?? ''}`.trim();
    if (key === 'internetSchedule') return 'Internet schedule applied';
    const lbl = POLICY_LABELS[key];
    if (lbl) return p.value ? lbl.on : lbl.off;
    return key ? `Policy applied: ${key}` : 'Policy applied';
  } catch {
    return 'Policy applied';
  }
}

function describeMode(payload: string | null | undefined, map: Record<string, string>, fallback: string): string {
  if (!payload) return fallback;
  try {
    const mode = (JSON.parse(payload) as { mode?: string }).mode ?? '';
    return map[mode] ?? fallback;
  } catch {
    return fallback;
  }
}

/** Turn a raw command (type + payload) into a plain-English description for the admin. */
export function describeCommand(item: { type: string; payload?: string | null }): string {
  switch (item.type) {
    case 'device.lock': return 'Device screen locked';
    case 'device.ring': return 'Ring started — locate tone playing';
    case 'device.ringStop': return 'Ring stopped';
    case 'device.reboot': return 'Device rebooted';
    case 'device.wipe': return 'Factory reset (wipe) issued';
    case 'device.passcodeReset': return 'Passcode reset';
    case 'device.lockscreenMessage': return 'Lock-screen message set';
    case 'device.alert': return 'Alert shown on device';
    case 'device.powerMode':
      return describeMode(item.payload,
        { adaptive: 'Connectivity set to Battery-saver', alwaysOn: 'Connectivity set to Always-on' },
        'Connectivity mode changed');
    case 'device.locationMode':
      return describeMode(item.payload,
        { passive: 'Location set to Battery-saver', active: 'Location set to Accurate' },
        'Location mode changed');
    case 'app.install': return 'App installed';
    case 'app.uninstall': return 'App uninstalled';
    case 'app.approveInstall': return 'App install approved';
    case 'apps.scan': return 'App inventory scanned';
    case 'apps.icons': return 'App icons fetched';
    case 'config.sync': return 'Configuration synced';
    case 'kiosk.enter': return 'Kiosk mode entered';
    case 'kiosk.exit': return 'Kiosk mode exited';
    case 'policy.apply': return describePolicy(item.payload);
    default: return item.type;
  }
}
