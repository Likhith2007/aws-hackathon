import { useEffect, useMemo, useRef, useState } from 'react';
import { getLatestScan, scanApps, fetchIcons, type AppInfo } from '../api/deviceApps';
import type { DeviceView } from '../api/devices';
import { useToast } from '../ui/toast';

/** An app chosen in the picker, carrying enough to display a logo chip later. */
export interface PickedApp {
  pkg: string;
  label: string;
  icon?: string;
}

/** Logo for a scanned app (falls back to the first letter until/unless an icon arrives). */
function ScanIcon({ label, icon }: { label: string; icon?: string }) {
  const [broken, setBroken] = useState(false);
  if (icon && !broken) {
    return <img className="picker-ic picker-ic-img" src={icon} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  return <span className="picker-ic" aria-hidden="true">{(label.trim()[0] ?? '?').toUpperCase()}</span>;
}

const isOnline = (d: DeviceView) => d.statusCode === 'green';

/**
 * Pick apps from a device's installed-app inventory (the same `apps.scan` the device Apps tab
 * uses). The admin chooses a device, its apps list loads instantly from the last saved scan
 * (or "Scan now" fetches a fresh one), real logos stream in from the device, and the chosen
 * packages come back via onAdd.
 */
export function DeviceAppPicker({
  devices,
  excludePkgs,
  onAdd,
  onClose,
}: {
  devices: DeviceView[];
  excludePkgs: Set<string>;
  onAdd: (apps: PickedApp[]) => void;
  onClose: () => void;
}) {
  const toast = useToast();

  // Online devices first, then by name — the admin usually wants a live device to browse/scan.
  const candidates = useMemo(
    () =>
      [...devices].sort((a, b) => {
        if (isOnline(a) !== isOnline(b)) return isOnline(a) ? -1 : 1;
        return (a.description ?? a.number).localeCompare(b.description ?? b.number);
      }),
    [devices],
  );

  const [deviceNumber, setDeviceNumber] = useState<string>(() => candidates[0]?.number ?? '');
  const [apps, setApps] = useState<AppInfo[] | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [launchableOnly, setLaunchableOnly] = useState(true);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const iconAbort = useRef<AbortController | null>(null);

  const selected = candidates.find((d) => d.number === deviceNumber);

  // Pull real logos from the device for the packages we're showing (launchable first), streaming
  // them in as each batch returns. Cheap no-op when the device is offline (it just stays letters).
  function loadIcons(list: AppInfo[]) {
    iconAbort.current?.abort();
    const ctrl = new AbortController();
    iconAbort.current = ctrl;
    const want = list
      .filter((a) => !icons[a.pkg])
      .sort((a, b) => Number(!!b.launchable) - Number(!!a.launchable))
      .map((a) => a.pkg);
    if (!want.length) return;
    void fetchIcons(deviceNumber, want, (batch) => setIcons((m) => ({ ...m, ...batch })), ctrl.signal).catch(
      () => undefined,
    );
  }

  // Load the device's last saved scan whenever the chosen device changes.
  useEffect(() => {
    if (!deviceNumber) {
      setApps(null);
      return;
    }
    let on = true;
    setLoading(true);
    setApps(null);
    setIcons({});
    iconAbort.current?.abort();
    getLatestScan(deviceNumber)
      .then((snap) => {
        if (!on) return;
        setApps(snap?.apps ?? null);
        if (snap?.apps?.length) loadIcons(snap.apps);
      })
      .catch(() => undefined)
      .finally(() => {
        if (on) setLoading(false);
      });
    return () => {
      on = false;
      iconAbort.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceNumber]);

  async function scan() {
    if (!deviceNumber) return;
    setScanning(true);
    try {
      const result = await scanApps(deviceNumber);
      setApps(result);
      if (result.length) loadIcons(result);
      toast.push('ok', 'Scan complete', `${result.length} app${result.length === 1 ? '' : 's'} found.`);
    } catch (e) {
      toast.push('err', 'Scan failed', e instanceof Error ? e.message : 'Is the device online?');
    } finally {
      setScanning(false);
    }
  }

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (apps ?? [])
      .filter((a) => !excludePkgs.has(a.pkg))
      .filter((a) => !launchableOnly || a.launchable)
      .filter((a) => !needle || `${a.label} ${a.pkg}`.toLowerCase().includes(needle))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [apps, excludePkgs, launchableOnly, q]);

  function toggle(pkg: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(pkg)) n.delete(pkg);
      else n.add(pkg);
      return n;
    });
  }

  function add() {
    const byPkg = new Map((apps ?? []).map((a) => [a.pkg, a]));
    const chosen: PickedApp[] = [...picked].map((pkg) => {
      const a = byPkg.get(pkg);
      return { pkg, label: a?.label ?? pkg, icon: icons[pkg] };
    });
    if (chosen.length) onAdd(chosen);
    onClose();
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal app-picker" onClick={(e) => e.stopPropagation()}>
        <h3>Pick apps from a device</h3>

        <div className="picker-top">
          <label className="note" style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
            Device
            <select
              className="input"
              value={deviceNumber}
              onChange={(e) => {
                setPicked(new Set());
                setDeviceNumber(e.target.value);
              }}
              style={{ flex: 1 }}
            >
              {candidates.length === 0 && <option value="">No devices</option>}
              {candidates.map((d) => (
                <option key={d.id} value={d.number}>
                  {isOnline(d) ? '● ' : '○ '}
                  {d.description || d.number}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-sm" disabled={scanning || !deviceNumber} onClick={() => void scan()}>
            {scanning ? 'Scanning…' : 'Scan now'}
          </button>
        </div>

        <div className="picker-top">
          <div className="dv-search" style={{ flex: 1 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4-4" />
            </svg>
            <input type="search" placeholder="Search apps" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          </div>
          <label className="note" style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={launchableOnly} onChange={(e) => setLaunchableOnly(e.target.checked)} />
            Launchable only
          </label>
        </div>

        <div className="picker-list">
          {loading ? (
            <div className="cfg-empty" style={{ padding: 20 }}>
              <span className="spin" /> Loading last scan…
            </div>
          ) : !deviceNumber ? (
            <div className="cfg-empty" style={{ padding: 20 }}>Add a device to this group first, then pick its apps.</div>
          ) : apps == null ? (
            <div className="cfg-empty" style={{ padding: 20 }}>
              {selected && isOnline(selected)
                ? 'This device was never scanned. Click "Scan now" to fetch its app list.'
                : 'This device was never scanned and is offline. Bring it online, then "Scan now".'}
            </div>
          ) : shown.length === 0 ? (
            <div className="cfg-empty" style={{ padding: 20 }}>
              {q ? `No apps match "${q}".` : launchableOnly ? 'No launchable apps — untick "Launchable only" to see all.' : 'No apps.'}
            </div>
          ) : (
            shown.map((a) => {
              const on = picked.has(a.pkg);
              return (
                <label key={a.pkg} className={`picker-row ${on ? 'on' : ''}`}>
                  <input type="checkbox" className="dev-check" checked={on} onChange={() => toggle(a.pkg)} />
                  <ScanIcon label={a.label} icon={icons[a.pkg]} />
                  <span className="picker-meta">
                    <span className="picker-nm">
                      {a.label}
                      {a.system && <span className="note" style={{ marginLeft: 6 }}>System</span>}
                    </span>
                    <span className="picker-pkg mono">{a.pkg}</span>
                  </span>
                  {a.versionName && <span className="picker-ver">v{a.versionName}</span>}
                </label>
              );
            })
          )}
        </div>

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={picked.size === 0} onClick={add}>
            Add {picked.size || ''}
          </button>
        </div>
      </div>
    </div>
  );
}
