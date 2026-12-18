import { useEffect, useMemo, useRef, useState } from 'react';
import { listAppActivity, type AppActivityEvent } from '../api/deviceActivity';
import { fetchIcons } from '../api/deviceApps';

/** Compact session length: "<1 min", "3 min", "1h 20m". */
function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return '<1 min';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m} min`;
}

/** Last segment of a package as a readable-ish label (com.whatsapp → whatsapp). */
function appLabel(pkg: string): string {
  const parts = pkg.split('.');
  return parts[parts.length - 1] || pkg;
}

function dayKey(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

function Logo({ icon, label }: { icon?: string; label: string }) {
  const [broken, setBroken] = useState(false);
  if (icon && !broken) {
    return <img className="act-logo" src={icon} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  return <span className="act-logo act-logo-fallback" aria-hidden="true">{(label.trim()[0] ?? '?').toUpperCase()}</span>;
}

/**
 * Per-device app-activity timeline — a reverse-chronological feed of completed app-foreground
 * sessions (app, time, duration) grouped by day, with real app logos pulled from the device.
 */
export function AppActivityPanel({ device }: { device: { number: string } }) {
  const [events, setEvents] = useState<AppActivityEvent[] | null>(null);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const iconAbort = useRef<AbortController | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const evs = await listAppActivity(device.number);
      setEvents(evs);
      // Pull real logos for the packages on screen, best-effort (needs the device online).
      const pkgs = [...new Set(evs.map((e) => e.packageName))].filter((p) => !icons[p]);
      if (pkgs.length) {
        iconAbort.current?.abort();
        const ctrl = new AbortController();
        iconAbort.current = ctrl;
        void fetchIcons(device.number, pkgs, (batch) => setIcons((m) => ({ ...m, ...batch })), ctrl.signal).catch(
          () => undefined,
        );
      }
    } catch {
      setError('Could not load the activity timeline.');
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    return () => iconAbort.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device.number]);

  // Group newest-first events into day sections (already sorted DESC by the server).
  const days = useMemo(() => {
    const out: { key: string; items: AppActivityEvent[] }[] = [];
    for (const e of events ?? []) {
      const k = dayKey(e.startedAt);
      const last = out[out.length - 1];
      if (last && last.key === k) last.items.push(e);
      else out.push({ key: k, items: [e] });
    }
    return out;
  }, [events]);

  return (
    <div className="panel panel-embedded">
      <div className="panel-head">
        <h2 className="panel-title">Timeline</h2>
        <button className="btn btn-sm" disabled={loading} onClick={() => void load()}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {loading && events == null ? (
        <div className="empty"><span className="spin" /> Loading…</div>
      ) : error ? (
        <div className="empty"><span className="label">Error</span>{error}</div>
      ) : (events?.length ?? 0) === 0 ? (
        <div className="empty">
          <span className="label">No activity yet</span>
          Once this device runs an agent that reports app sessions (and <strong>Usage access</strong> is
          granted), each app it opens appears here with the time and how long it was used.
        </div>
      ) : (
        <div className="act-feed">
          {days.map((d) => (
            <section key={d.key} className="act-day">
              <h3 className="act-day-h">{d.key}</h3>
              {d.items.map((e) => {
                const label = e.appName || appLabel(e.packageName);
                return (
                  <div key={e.id ?? `${e.packageName}-${e.startedAt}`} className="act-row">
                    <Logo icon={icons[e.packageName]} label={label} />
                    <div className="act-meta">
                      <span className="act-time">
                        {new Date(e.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                      </span>
                      <span className="act-name">{label}</span>
                      <span className="act-pkg mono">{e.packageName}</span>
                    </div>
                    <span className="act-dur">{fmtDuration(e.foregroundMs)}</span>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
