import type { AppUsageReport } from '../api/telemetry';

/** Pretty time from milliseconds: "2h 15m", "45m", "30s", "0m". */
function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

/** Last segment of a package name as a readable-ish label (com.whatsapp → whatsapp). */
function appLabel(pkg: string): string {
  const parts = pkg.split('.');
  return parts[parts.length - 1] || pkg;
}

/**
 * Per-app screen time ("Digital Wellbeing") for a device — read from the device's latest telemetry
 * (UsageStatsManager). Shows today's foreground time per app with a bar, highest first.
 */
export function UsagePanel({ usage }: { usage?: AppUsageReport | null }) {
  if (!usage || usage.apps.length === 0) {
    return (
      <div className="panel panel-embedded">
        <div className="empty">
          <span className="label">No usage data</span>
          The device hasn't reported app usage yet. Grant <strong>Usage access</strong> to the V-MDM
          agent on the device (Settings → Special app access → Usage access), then it reports on the
          next check-in.
        </div>
      </div>
    );
  }

  const total = usage.apps.reduce((sum, a) => sum + a.foregroundMs, 0);
  const max = Math.max(...usage.apps.map((a) => a.foregroundMs), 1);
  const since = new Date(usage.windowStart).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric',
  });

  return (
    <div className="panel panel-embedded">
      <div className="panel-head">
        <h2 className="panel-title">App usage · {since}</h2>
        <span style={{ color: 'var(--muted, #8a93a6)', fontSize: 13 }}>
          Total screen time: <strong style={{ color: 'var(--text)' }}>{fmtDuration(total)}</strong>
        </span>
      </div>

      <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
        {usage.apps.map((a) => (
          <div key={a.packageName} style={{ display: 'grid', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
              <span title={a.packageName} style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {a.appName || appLabel(a.packageName)}
                <span style={{ color: 'var(--muted, #8a93a6)', fontWeight: 400, fontSize: 12 }}> · {a.packageName}</span>
              </span>
              <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{fmtDuration(a.foregroundMs)}</span>
            </div>
            <div style={{ height: 6, borderRadius: 999, background: 'var(--panel-2, rgba(255,255,255,0.06))', overflow: 'hidden' }}>
              <div style={{ width: `${Math.max(2, (a.foregroundMs / max) * 100)}%`, height: '100%', background: 'var(--ok, #2bb979)', borderRadius: 999 }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
