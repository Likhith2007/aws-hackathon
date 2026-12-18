import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppShell } from '../ui/AppShell';
import { useDevices } from '../data/useDevices';
import { statusMeta, isOnline } from '../ui/status';
import { fmtRelative, orDash } from '../ui/format';
import { listUsers, type ManagedUser } from '../api/users';
import { listContentFilters, type ContentFilterPolicy } from '../api/contentFilter';
import type { DeviceView } from '../api/devices';

type Health = 'online' | 'attention' | 'offline';

function healthOf(d: DeviceView, now: number): Health {
  if (!isOnline(d.lastUpdate, now)) return 'offline';
  return statusMeta(d.statusCode).tone === 'warn' ? 'attention' : 'online';
}

const C_ONLINE = 'var(--online)';
const C_WARN = 'var(--warn)';
const C_OFF = 'var(--offline)';

export function DashboardPage() {
  const navigate = useNavigate();
  const { devices, total, loading, error } = useDevices();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [filters, setFilters] = useState<ContentFilterPolicy[]>([]);

  // Decay the online/offline split as devices go quiet.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    void listUsers().then(setUsers).catch(() => setUsers([]));
    void listContentFilters().then(setFilters).catch(() => setFilters([]));
  }, []);

  const health = useMemo(() => {
    let online = 0, attention = 0, offline = 0;
    for (const d of devices) {
      const h = healthOf(d, now);
      if (h === 'online') online++;
      else if (h === 'attention') attention++;
      else offline++;
    }
    return { online, attention, offline };
  }, [devices, now]);

  // Protected = device belongs to a bucket whose content filter is ON.
  const protectedGroupIds = useMemo(
    () => new Set(filters.filter((f) => f.enabled).map((f) => f.groupId)),
    [filters],
  );
  const protectedCount = useMemo(
    () => devices.filter((d) => (d.groups ?? []).some((g) => protectedGroupIds.has(g.id))).length,
    [devices, protectedGroupIds],
  );

  const byBucket = useMemo(() => {
    const m = new Map<string, number>();
    let unassigned = 0;
    for (const d of devices) {
      const gs = (d.groups ?? []).filter((g) => g.id > 0);
      if (gs.length === 0) unassigned++;
      else for (const g of gs) m.set(g.name, (m.get(g.name) ?? 0) + 1);
    }
    const rows = [...m.entries()].sort((a, b) => b[1] - a[1]);
    if (unassigned > 0) rows.push(['Unassigned', unassigned]);
    return rows;
  }, [devices]);

  const recent = useMemo(
    () => [...devices].sort((a, b) => (b.lastUpdate ?? 0) - (a.lastUpdate ?? 0)).slice(0, 6),
    [devices],
  );

  const pctOnline = total ? Math.round((health.online / total) * 1000) / 10 : 0;
  const pctAttention = total ? Math.round(((health.attention + health.offline) / total) * 1000) / 10 : 0;
  const pctProtected = total ? Math.round((protectedCount / total) * 1000) / 10 : 0;

  return (
    <AppShell title="Overview">
      <div className="temple-bg">
      <div style={headerRow}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, letterSpacing: '-0.02em' }}>Mobile Device Management</h1>
          <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 13 }}>
            Secure · Deploy · Manage · Monitor
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => navigate('/enroll')}>+ Enroll a device</button>
      </div>

      {error && <div className="banner banner-alert" style={{ marginBottom: 14 }}>{error}</div>}

      {/* KPI cards */}
      <div style={kpiGrid}>
        <Kpi
          label="Total Devices" value={total} tone="#4c7dff"
          sub={loading ? 'Loading…' : `${devices.length} managed`}
          icon={<PhoneIcon />} onClick={() => navigate('/devices')}
        />
        <Kpi
          label="Online" value={health.online} tone="var(--online)"
          sub={`${pctOnline}% of fleet`} icon={<CheckIcon />}
          onClick={() => navigate('/devices')}
        />
        <Kpi
          label="Needs Attention" value={health.attention + health.offline} tone="var(--alert)"
          sub={`${pctAttention}% of fleet`} icon={<AlertIcon />}
          onClick={() => navigate('/devices')}
        />
        <Kpi
          label="Protected" value={protectedCount} tone="#8b5cf6"
          sub={`${pctProtected}% on Vscalar`} icon={<ShieldIcon />}
          onClick={() => navigate('/buckets')}
        />
      </div>

      {/* Middle row: health donut · by bucket · protection */}
      <div style={midGrid}>
        <section className="panel" style={panelPad}>
          <div style={panelHead}><h2 style={h2}>Device Health</h2></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
            <Donut
              total={total}
              segments={[
                { value: health.online, color: C_ONLINE },
                { value: health.attention, color: C_WARN },
                { value: health.offline, color: C_OFF },
              ]}
            />
            <div style={{ display: 'grid', gap: 10, flex: 1, minWidth: 150 }}>
              <LegendRow color={C_ONLINE} label="Online" value={health.online} total={total} />
              <LegendRow color={C_WARN} label="Needs attention" value={health.attention} total={total} />
              <LegendRow color={C_OFF} label="Offline" value={health.offline} total={total} />
            </div>
          </div>
        </section>

        <section className="panel" style={panelPad}>
          <div style={panelHead}><h2 style={h2}>Devices by Department</h2></div>
          {byBucket.length === 0 ? (
            <Empty label="No devices yet" />
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {byBucket.slice(0, 6).map(([name, n]) => (
                <Bar key={name} label={name} value={n} total={total || n} />
              ))}
            </div>
          )}
        </section>

        <section className="panel" style={panelPad}>
          <div style={panelHead}>
            <h2 style={h2}>Protection</h2>
            <button className="btn btn-sm btn-ghost" onClick={() => navigate('/buckets')}>Manage →</button>
          </div>
          <div style={{ display: 'grid', gap: 14 }}>
            <MetricRow label="Vscalar — devices protected" value={`${protectedCount} / ${total}`} />
            <div style={coverWrap}>
              <div style={{ ...coverFill, width: `${pctProtected}%` }} />
            </div>
            <MetricRow label="Buckets filtered" value={String(protectedGroupIds.size)} />
            <MetricRow label="SafeSearch + YouTube Restricted" value="Enforced" ok />
            <MetricRow label="Chrome Secure-DNS bypass" value="Locked off" ok />
          </div>
        </section>
      </div>

      {/* Bottom row: recent devices · quick actions */}
      <div style={botGrid}>
        <section className="panel" style={panelPad}>
          <div style={panelHead}>
            <h2 style={h2}>Recent Devices</h2>
            <button className="btn btn-sm btn-ghost" onClick={() => navigate('/devices')}>View all →</button>
          </div>
          {loading ? (
            <div className="empty"><span className="spin" /> Loading…</div>
          ) : recent.length === 0 ? (
            <Empty label="No devices enrolled yet" />
          ) : (
            <table className="table">
              <thead>
                <tr><th>Device</th><th>Bucket</th><th>Status</th><th>Last seen</th></tr>
              </thead>
              <tbody>
                {recent.map((d) => {
                  const h = healthOf(d, now);
                  const grp = (d.groups ?? []).filter((g) => g.id > 0)[0]?.name;
                  return (
                    <tr key={d.id} style={{ cursor: 'pointer' }}
                        onClick={() => navigate(`/devices/${encodeURIComponent(d.number)}`)}>
                      <td>{d.description || orDash(d.number)}</td>
                      <td>{grp ? <span className="chip">{grp}</span> : <span style={{ color: 'var(--faint)' }}>—</span>}</td>
                      <td><HealthPill h={h} /></td>
                      <td style={{ color: 'var(--muted)' }}>{fmtRelative(d.lastUpdate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel" style={panelPad}>
          <div style={panelHead}><h2 style={h2}>Quick Actions</h2></div>
          <div style={qaGrid}>
            <QuickAction title="Enroll a Device" desc="Start device enrollment"
              icon={<PhoneIcon />} onClick={() => navigate('/enroll')} />
            <QuickAction title="Deploy an App" desc="Install or update apps"
              icon={<AppsIcon />} onClick={() => navigate('/apps')} />
            <QuickAction title="Create a Policy" desc="Security & management rules"
              icon={<ShieldIcon />} onClick={() => navigate('/group-policies')} />
            <QuickAction title="Vscalar" desc="Block adult & unsafe sites"
              icon={<FilterIcon />} onClick={() => navigate('/buckets')} />
          </div>
          <div style={{ marginTop: 14, color: 'var(--muted)', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}>
            <span>Admin users</span><strong style={{ color: 'var(--text)' }}>{users.length}</strong>
          </div>
        </section>
      </div>
      </div>
    </AppShell>
  );
}

// ---------- presentational pieces ----------

function Kpi({ label, value, sub, tone, icon, onClick }: {
  label: string; value: number; sub: string; tone: string; icon: ReactNode; onClick?: () => void;
}) {
  return (
    <div className="panel" style={{ ...kpiCard, cursor: onClick ? 'pointer' : 'default' }} onClick={onClick}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <div style={{ color: 'var(--muted)', fontSize: 13 }}>{label}</div>
          <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.1, marginTop: 6 }}>
            {value.toLocaleString()}
          </div>
        </div>
        <span style={{ ...kpiIcon, background: tintOf(tone), color: tone }}>{icon}</span>
      </div>
      <div style={{ marginTop: 10, fontSize: 12, color: 'var(--muted)' }}>{sub}</div>
    </div>
  );
}

function Donut({ total, segments }: { total: number; segments: { value: number; color: string }[] }) {
  const r = 52, cx = 64, cy = 64, C = 2 * Math.PI * r;
  const sum = segments.reduce((a, s) => a + s.value, 0) || 1;
  let offset = 0;
  return (
    <svg width={128} height={128} viewBox="0 0 128 128" role="img" aria-label="Device health">
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--line-soft)" strokeWidth={16} />
      {segments.map((s, i) => {
        const len = (s.value / sum) * C;
        const el = (
          <circle key={i} cx={cx} cy={cy} r={r} fill="none" stroke={s.color} strokeWidth={16}
            strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset}
            transform={`rotate(-90 ${cx} ${cy})`} strokeLinecap="butt" />
        );
        offset += len;
        return el;
      })}
      <text x={cx} y={cy - 2} textAnchor="middle" fontSize={26} fontWeight={700} fill="var(--text)">{total}</text>
      <text x={cx} y={cy + 18} textAnchor="middle" fontSize={11} fill="var(--muted)">Devices</text>
    </svg>
  );
}

function LegendRow({ color, label, value, total }: { color: string; label: string; value: number; total: number }) {
  const pct = total ? Math.round((value / total) * 1000) / 10 : 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
      <i style={{ width: 10, height: 10, borderRadius: 3, background: color, flexShrink: 0 }} />
      <span style={{ flex: 1, color: 'var(--secondary)' }}>{label}</span>
      <strong>{value}</strong>
      <span style={{ color: 'var(--faint)', width: 46, textAlign: 'right' }}>{pct}%</span>
    </div>
  );
}

function Bar({ label, value, total }: { label: string; value: number; total: number }) {
  const pct = total ? (value / total) * 100 : 0;
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 5 }}>
        <span style={{ color: 'var(--secondary)' }}>{label}</span>
        <span><strong>{value}</strong> <span style={{ color: 'var(--faint)' }}>{Math.round(pct)}%</span></span>
      </div>
      <div style={barTrack}><div style={{ ...barFill, width: `${Math.max(pct, 2)}%` }} /></div>
    </div>
  );
}

function MetricRow({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 13 }}>
      <span style={{ color: 'var(--secondary)' }}>{label}</span>
      <span className="chip" style={ok ? { color: 'var(--online)' } : undefined}>{value}</span>
    </div>
  );
}

function HealthPill({ h }: { h: Health }) {
  const map: Record<Health, { label: string; color: string }> = {
    online: { label: 'Online', color: 'var(--online)' },
    attention: { label: 'Attention', color: 'var(--warn)' },
    offline: { label: 'Offline', color: 'var(--offline)' },
  };
  const m = map[h];
  return (
    <span className="chip" style={{ color: m.color, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <i style={{ width: 7, height: 7, borderRadius: 999, background: m.color }} />{m.label}
    </span>
  );
}

function QuickAction({ title, desc, icon, onClick }: { title: string; desc: string; icon: ReactNode; onClick: () => void }) {
  return (
    <button style={qaCard} onClick={onClick} type="button"
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = 'var(--border-hover)')}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = 'var(--border)')}>
      <span style={qaIcon}>{icon}</span>
      <span style={{ display: 'grid', textAlign: 'left' }}>
        <strong style={{ fontSize: 14 }}>{title}</strong>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>{desc}</span>
      </span>
      <span style={{ marginLeft: 'auto', color: 'var(--faint)' }}>›</span>
    </button>
  );
}

function Empty({ label }: { label: string }) {
  return <div className="empty"><span className="label">{label}</span></div>;
}

// ---------- icons ----------
const ico = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
const PhoneIcon = () => (<svg {...ico}><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></svg>);
const CheckIcon = () => (<svg {...ico}><path d="M20 6 9 17l-5-5" /></svg>);
const AlertIcon = () => (<svg {...ico}><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>);
const ShieldIcon = () => (<svg {...ico}><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z" /><path d="M9 12l2 2 4-4" /></svg>);
const AppsIcon = () => (<svg {...ico}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>);
const FilterIcon = () => (<svg {...ico}><path d="M3 5h18l-7 8v5l-4 2v-7L3 5Z" /></svg>);

// ---------- styles ----------
const headerRow: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, marginBottom: 18, flexWrap: 'wrap' };
const kpiGrid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 };
const kpiCard: CSSProperties = { padding: 18, borderRadius: 'var(--radius-lg)' };
const kpiIcon: CSSProperties = { width: 40, height: 40, borderRadius: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 };
const midGrid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, marginTop: 14 };
const botGrid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14, marginTop: 14 };
const panelPad: CSSProperties = { padding: 18, borderRadius: 'var(--radius-lg)' };
const panelHead: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 };
const h2: CSSProperties = { margin: 0, fontSize: 15, fontWeight: 600 };
const barTrack: CSSProperties = { height: 8, borderRadius: 999, background: 'var(--line-soft)', overflow: 'hidden' };
const barFill: CSSProperties = { height: '100%', borderRadius: 999, background: 'linear-gradient(90deg, #4c7dff, #6f9bff)' };
const coverWrap: CSSProperties = { height: 10, borderRadius: 999, background: 'var(--line-soft)', overflow: 'hidden' };
const coverFill: CSSProperties = { height: '100%', borderRadius: 999, background: 'var(--online)' };
const qaGrid: CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 };
const qaCard: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: 14, borderRadius: 'var(--radius)', border: '1px solid var(--border)', background: 'var(--surface)', cursor: 'pointer', transition: 'border-color .15s', color: 'var(--text)', font: 'inherit' };
const qaIcon: CSSProperties = { width: 34, height: 34, borderRadius: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'var(--signal-dim)', color: 'var(--ink)', flexShrink: 0 };

function tintOf(tone: string): string {
  // Map the few accent tones to a soft tinted background.
  if (tone.includes('online')) return 'rgba(26,167,102,0.12)';
  if (tone.includes('alert')) return 'rgba(214,69,69,0.12)';
  if (tone === '#8b5cf6') return 'rgba(139,92,246,0.12)';
  if (tone === '#4c7dff') return 'rgba(76,125,255,0.12)';
  return 'var(--signal-dim)';
}
