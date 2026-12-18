import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppShell } from '../ui/AppShell';
import { useToast } from '../ui/toast';
import { useAuth } from '../auth/AuthContext';
import { listGroups, createSubDepartment, deleteGroup, setDevicesBucket, type Bucket } from '../api/groups';
import { searchDevices, type DeviceView } from '../api/devices';
import type { LookupItem } from '../api/users';
import { listContentFilters, type ContentFilterPolicy } from '../api/contentFilter';
import {
  listGroupPolicies,
  saveGroupPolicy,
  type GroupPolicyView,
  type PolicyType,
} from '../api/groupPolicies';
import {
  listScheduledLockdowns,
  saveScheduledLockdown,
  removeScheduledLockdown,
  type ScheduledLockdownPolicy,
} from '../api/scheduledLockdown';
import { listApprovals, type PendingApproval } from '../api/approvals';
import { getEvents, type DeviceEvent } from '../api/events';
import { listApplications, type Application } from '../api/applications';
import { statusMeta, isOnline } from '../ui/status';
import { fmtRelative, orDash } from '../ui/format';
import { ContentFilterModal } from '../components/ContentFilterModal';
import { AppPicker } from '../components/AppPicker';

/**
 * Department hub — one page that holds everything about a single department (device group):
 * its devices (enrolled phones), its group policy, its content filter, its scheduled lockdown and
 * its sub-departments.
 *
 * Roles: the OWNING SUB-ADMIN manages it (edits policy / filter / lockdown / sub-depts). A SUPER-ADMIN
 * only WATCHES here (read-only panels + a "recent actions & requests" feed) — they set up
 * departments, sub-admins and device membership on the Departments list page instead. Because
 * {@code listGroups} is scoped per user server-side, a sub-admin can only ever open their own
 * department; the content-filter / group-policy endpoints re-check group ownership on write.
 */
export function DepartmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const groupId = Number(id);
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  // Super-admin (settings) only watches here; the owning sub-admin edits.
  const isSuper =
    !!user?.superAdmin ||
    !!user?.userRole?.permissions?.some((p) => p.name === 'settings');
  const editable = !isSuper;

  const [dept, setDept] = useState<Bucket | null | undefined>(undefined);
  const [devices, setDevices] = useState<DeviceView[]>([]);
  const [allDevices, setAllDevices] = useState<DeviceView[]>([]);
  const [children, setChildren] = useState<Bucket[]>([]);
  const [parentName, setParentName] = useState<string | null>(null);
  const [filter, setFilter] = useState<ContentFilterPolicy | null>(null);
  const [policy, setPolicy] = useState<GroupPolicyView | null>(null);
  const [lockdown, setLockdown] = useState<ScheduledLockdownPolicy | null>(null);
  const [loading, setLoading] = useState(true);

  const [filterOpen, setFilterOpen] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [lockdownOpen, setLockdownOpen] = useState(false);
  const [subDeptOpen, setSubDeptOpen] = useState(false);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const load = async () => {
    setLoading(true);
    const [groups, devs, cfs, pols, locks] = await Promise.all([
      listGroups(),
      // All devices the caller can see (their whole dept tree), so we can count sub-dept membership.
      searchDevices({ pageSize: 100000 }).then((x) => x.devices.items).catch(() => [] as DeviceView[]),
      listContentFilters().catch(() => [] as ContentFilterPolicy[]),
      listGroupPolicies().catch(() => [] as GroupPolicyView[]),
      listScheduledLockdowns().catch(() => [] as ScheduledLockdownPolicy[]),
    ]);
    const thisDept = groups.find((g) => g.id === groupId) ?? null;
    setDept(thisDept);
    setAllDevices(devs);
    setDevices(devs.filter((d) => (d.groups ?? []).some((g) => g.id === groupId)));
    setChildren(groups.filter((g) => g.parentId === groupId));
    setParentName(thisDept?.parentId != null ? (groups.find((g) => g.id === thisDept.parentId)?.name ?? null) : null);
    setFilter(cfs.find((f) => f.groupId === groupId) ?? null);
    setPolicy(pols.find((p) => p.id === groupId) ?? null);
    setLockdown(locks.find((l) => l.groupId === groupId) ?? null);
    setLoading(false);
  };

  useEffect(() => {
    void load().catch(() => setDept(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  const deviceIds = useMemo(() => devices.map((d) => d.id), [devices]);
  const isTopLevel = dept != null && dept.parentId == null;
  const countByGroup = useMemo(() => {
    const m = new Map<number, number>();
    for (const d of allDevices) for (const g of d.groups ?? []) m.set(g.id, (m.get(g.id) ?? 0) + 1);
    return m;
  }, [allDevices]);
  // Devices in this department tree (the dept itself + its sub-depts) — the pool the organizer moves.
  const treeDevices = useMemo(() => {
    const ids = new Set<number>([groupId, ...children.map((c) => c.id!)]);
    return allDevices.filter((d) => (d.groups ?? []).some((g) => ids.has(g.id)));
  }, [allDevices, groupId, children]);

  const deleteChild = async (c: Bucket) => {
    if (!window.confirm(`Delete sub-department "${c.name}"?`)) return;
    try {
      await deleteGroup(c.id!);
      toast.push('ok', 'Sub-department deleted', c.name);
      await load();
    } catch (e) {
      toast.push('err', 'Delete failed', (e as Error).message);
    }
  };

  if (dept === null) {
    return (
      <AppShell title="Department">
        <div className="page-head"><h1>Department not found</h1></div>
        <div className="panel"><div className="empty">
          <span className="label">Not available</span>
          This department doesn't exist or isn't assigned to you.{' '}
          <button className="btn btn-sm btn-ghost" onClick={() => navigate('/buckets')}>Back to Departments</button>
        </div></div>
      </AppShell>
    );
  }

  const cfOn = !!filter?.enabled;

  return (
    <AppShell title={dept?.name ?? 'Department'}>
      <div style={{ marginBottom: 14 }}>
        {dept?.parentId != null
          ? <button className="btn btn-sm btn-ghost" onClick={() => navigate(`/buckets/${dept.parentId}`)}>← {parentName ?? 'Department'}</button>
          : <button className="btn btn-sm btn-ghost" onClick={() => navigate('/buckets')}>← Departments</button>}
      </div>

      {/* Header */}
      <div className="panel" style={{ padding: 18, borderRadius: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 22 }}>{dept?.name ?? '…'}</h1>
            <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 13 }}>
              {isSuper
                ? 'Watching this department. Setup (sub-admin, device membership) is on the Departments list.'
                : 'Your department — manage its policy, Vscalar and scheduled lockdown here.'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="chip" style={{ color: isSuper ? 'var(--muted)' : 'var(--online)' }}>
              {isSuper ? '👁 Watch' : '✎ Manage'}
            </span>
            <span className="chip">{devices.length} devices</span>
            <span className="chip" style={{ color: filter == null ? 'var(--muted)' : cfOn ? 'var(--online)' : '#e5a23d' }}>
              Vscalar: {filter == null ? 'none' : cfOn ? 'ON' : 'OFF'}
            </span>
          </div>
        </div>
      </div>

      {/* Sub-departments (top-level departments only) */}
      {isTopLevel && (
        <section className="panel" style={{ ...pad, marginTop: 14 }}>
          <div style={head}>
            <h2 style={h2}>Sub-departments <span style={count}>{children.length}</span></h2>
            {editable && <button className="btn btn-sm btn-primary" onClick={() => setSubDeptOpen(true)}>+ New sub-department</button>}
          </div>
          {children.length === 0 ? (
            <div className="empty"><span className="label">None</span>{editable ? 'Split this department into sub-departments (e.g. IT-Purchase, IT-Development) and divide its devices.' : 'No sub-departments.'}</div>
          ) : (
            <div style={subGrid}>
              {children.map((c) => (
                <div key={c.id} style={subCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <strong style={{ fontSize: 14, cursor: 'pointer' }} onClick={() => navigate(`/buckets/${c.id}`)}>{c.name}</strong>
                    <span className="chip">{countByGroup.get(c.id!) ?? 0} devices</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                    <button className="btn btn-sm btn-primary" onClick={() => navigate(`/buckets/${c.id}`)}>Open</button>
                    {editable && (countByGroup.get(c.id!) ?? 0) === 0 && (
                      <button className="btn btn-sm btn-danger" onClick={() => void deleteChild(c)}>Delete</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {editable && <p style={{ fontSize: 12, color: 'var(--muted)', margin: '12px 0 0' }}>
            Use <strong>Organize</strong> on the Devices panel to move phones into a sub-department or back to the department.
          </p>}
        </section>
      )}

      <div style={grid}>
        {/* Devices */}
        <section className="panel" style={pad}>
          <div style={head}>
            <h2 style={h2}>Devices <span style={count}>{devices.length}</span></h2>
            {editable && treeDevices.length > 0 && (
              <button className="btn btn-sm btn-primary" onClick={() => setOrganizeOpen(true)}>Organize</button>
            )}
          </div>
          {loading ? <div className="empty"><span className="spin" /> Loading…</div>
            : devices.length === 0 ? <div className="empty"><span className="label">No devices</span>{isSuper ? 'Assign phones to this department from the Departments list.' : 'No phones assigned to your department yet.'}</div>
            : (
              <table className="table">
                <thead><tr><th>Device</th><th>Status</th><th>Last seen</th></tr></thead>
                <tbody>
                  {devices.map((d) => {
                    const online = isOnline(d.lastUpdate, now);
                    const m = statusMeta(d.statusCode);
                    const color = !online ? 'var(--offline)' : m.tone === 'warn' ? 'var(--warn)' : 'var(--online)';
                    return (
                      <tr key={d.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/devices/${encodeURIComponent(d.number)}`)}>
                        <td>{d.description || orDash(d.number)}</td>
                        <td><span className="chip" style={{ color }}>{!online ? 'Offline' : m.tone === 'warn' ? 'Attention' : 'Online'}</span></td>
                        <td style={{ color: 'var(--muted)' }}>{fmtRelative(d.lastUpdate)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
        </section>

        {/* Group policy (this department's own policy) */}
        <section className="panel" style={pad}>
          <div style={head}>
            <h2 style={h2}>Group Policy</h2>
            {editable && <button className="btn btn-sm btn-primary" onClick={() => setPolicyOpen(true)}>Edit</button>}
          </div>
          {policy == null ? (
            <div className="empty"><span className="label">No policy</span>This department has no group policy row.</div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <Row label="Type" value={<span className="chip">{policyTypeLabel(policy.policyType)}</span>} />
              {policy.policyType === 'blockScheduled' && (
                <>
                  <Row label="Window" value={<code style={{ fontSize: 12 }}>{policy.startTime ?? '—'} – {policy.endTime ?? '—'}</code>} />
                  <Row label="State now" value={<span className="chip" style={{ color: policy.blockedNow ? 'var(--warn)' : 'var(--online)' }}>{policy.blockedNow ? 'Blocking' : 'Open'}</span>} />
                  <Row label="Blocked apps" value={<strong>{policy.packages.length}</strong>} />
                </>
              )}
              {policy.policyType === 'appDailyQuota' && (
                <>
                  <Row label="Daily limit" value={<strong>{policy.quotaMinutes ?? 0} min/day</strong>} />
                  <Row label="Allowed window" value={<code style={{ fontSize: 12 }}>{policy.startTime ? `${policy.startTime} – ${policy.endTime ?? '—'}` : 'Anytime'}</code>} />
                  <Row label="Limited apps" value={<strong>{policy.packages.length}</strong>} />
                </>
              )}
              <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>
                {policy.policyType === 'blockScheduled'
                  ? 'Listed apps are disabled on this department’s phones during the window.'
                  : policy.policyType === 'appDailyQuota'
                    ? 'Listed apps are usable for the daily limit, then suspended until tomorrow. Enforced on the phone.'
                    : 'All apps are allowed on this department’s phones.'}
              </p>
            </div>
          )}
        </section>

        {/* Content filter */}
        <section className="panel" style={pad}>
          <div style={head}>
            <h2 style={h2}>Vscalar</h2>
            {editable && (
              <button className={cfOn ? 'btn btn-sm btn-success' : 'btn btn-sm btn-primary'} onClick={() => setFilterOpen(true)}>
                {filter == null ? 'Set up' : 'Configure'}
              </button>
            )}
          </div>
          {filter == null ? (
            <div className="empty"><span className="label">Not set</span>{editable ? 'Set one up to block adult & unsafe sites.' : 'No Vscalar on this department.'}</div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <Row label="Status" value={<span className="chip" style={{ color: cfOn ? 'var(--online)' : '#e5a23d' }}>{cfOn ? '● ON' : '○ OFF (kill switch)'}</span>} />
              <Row label="DNS resolver" value={<code style={{ fontSize: 12 }}>{filter.dnsHost}</code>} />
              <Row label="Chrome Secure DNS" value={<span className="chip" style={{ color: filter.chromeDohOff ? 'var(--online)' : 'var(--muted)' }}>{filter.chromeDohOff ? 'Locked off' : 'Allowed'}</span>} />
              <Row label="Block ADB / dev options" value={<span className="chip" style={{ color: filter.blockDebugging ? 'var(--warn)' : 'var(--muted)' }}>{filter.blockDebugging ? 'Blocked' : 'Allowed'}</span>} />
            </div>
          )}
        </section>

        {/* Scheduled lockdown */}
        <section className="panel" style={pad}>
          <div style={head}>
            <h2 style={h2}>Scheduled Lockdown</h2>
            {editable && (
              <button className={lockdown?.enabled ? 'btn btn-sm btn-success' : 'btn btn-sm btn-primary'} onClick={() => setLockdownOpen(true)}>
                {lockdown == null ? 'Set up' : 'Configure'}
              </button>
            )}
          </div>
          {lockdown == null ? (
            <div className="empty"><span className="label">Not set</span>{editable ? 'Schedule hours to cut internet / Bluetooth / USB.' : 'No scheduled lockdown on this department.'}</div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <Row label="Status" value={
                <span className="chip" style={{ color: !lockdown.enabled ? 'var(--muted)' : lockdown.blockedNow ? 'var(--warn)' : 'var(--online)' }}>
                  {!lockdown.enabled ? '○ Off' : lockdown.blockedNow ? '● Active now' : '○ Idle (outside window)'}
                </span>} />
              <Row label="Window" value={<code style={{ fontSize: 12 }}>{lockdown.startTime ?? '—'} – {lockdown.endTime ?? '—'}</code>} />
              <Row label="Cuts" value={
                <span style={{ fontSize: 12 }}>
                  {[lockdown.blockInternet && 'Internet', lockdown.blockBluetooth && 'Bluetooth', lockdown.blockUsb && 'USB'].filter(Boolean).join(', ') || 'nothing selected'}
                </span>} />
              <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>
                During the window the selected features are cut on this department's phones, then restored. Internet is cut on Wi-Fi &amp; mobile data via an on-device VPN.
              </p>
            </div>
          )}
        </section>

        {/* Watch feed — super-admin only */}
        {isSuper && <WatchFeed devices={devices} />}
      </div>

      {filterOpen && dept && (
        <ContentFilterModal
          bucket={dept}
          existing={filter}
          deviceCount={devices.length}
          onClose={() => setFilterOpen(false)}
          onSaved={() => { setFilterOpen(false); void load(); }}
        />
      )}
      {policyOpen && dept && (
        <GroupPolicyModal
          dept={dept}
          policy={policy}
          deviceIds={deviceIds}
          onClose={() => setPolicyOpen(false)}
          onSaved={() => { setPolicyOpen(false); void load(); }}
        />
      )}
      {lockdownOpen && dept && (
        <LockdownModal
          dept={dept}
          existing={lockdown}
          onClose={() => setLockdownOpen(false)}
          onSaved={() => { setLockdownOpen(false); void load(); }}
        />
      )}
      {subDeptOpen && dept && (
        <SubDeptModal
          parent={dept}
          onClose={() => setSubDeptOpen(false)}
          onSaved={() => { setSubDeptOpen(false); void load(); }}
        />
      )}
      {organizeOpen && dept && (
        <OrganizeDevicesModal
          dept={dept}
          children={children}
          treeDevices={treeDevices}
          onClose={() => setOrganizeOpen(false)}
          onSaved={() => { setOrganizeOpen(false); void load(); }}
        />
      )}
    </AppShell>
  );
}

// ---------- new sub-department modal ----------

function SubDeptModal({ parent, onClose, onSaved }: { parent: Bucket; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await createSubDepartment(name.trim(), parent.id!);
      toast.push('ok', 'Sub-department created', name.trim());
      onSaved();
    } catch (e) {
      toast.push('err', 'Create failed', (e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>New sub-department in {parent.name}</h2>
        <div className="field">
          <label>Name</label>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                 placeholder={`e.g. ${parent.name}-Development`} />
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={() => void save()}>{busy ? 'Creating…' : 'Create'}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- organize devices across the department tree (clean partition: one group each) ----------

function OrganizeDevicesModal({ dept, children, treeDevices, onClose, onSaved }: {
  dept: Bucket; children: Bucket[]; treeDevices: DeviceView[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const treeIds = useMemo(() => new Set<number>([dept.id!, ...children.map((c) => c.id!)]), [dept, children]);
  // Current placement of each device: the (first) tree group it's in, or '' for "department (direct)".
  const initial = useMemo(() => {
    const m = new Map<number, number | ''>();
    for (const d of treeDevices) {
      const inChild = (d.groups ?? []).find((g) => g.id !== dept.id && treeIds.has(g.id));
      m.set(d.id, inChild ? inChild.id : '');
    }
    return m;
  }, [treeDevices, treeIds, dept.id]);
  const [choice, setChoice] = useState<Map<number, number | '' | 'remove'>>(() => new Map(initial));
  const [busy, setBusy] = useState(false);

  const set = (id: number, v: number | '' | 'remove') => setChoice((m) => new Map(m).set(id, v));

  const save = async () => {
    setBusy(true);
    try {
      // Clean partition: for each changed device, clear it from the whole tree, then set the target.
      const treeList: LookupItem[] = [dept.id!, ...children.map((c) => c.id!)].map((id) => ({ id, name: '' }));
      const byTarget = new Map<number | '' | 'remove', number[]>();
      for (const d of treeDevices) {
        const cur = initial.get(d.id);
        const next = choice.get(d.id);
        if (next === cur) continue;
        const arr = byTarget.get(next!) ?? [];
        arr.push(d.id);
        byTarget.set(next!, arr);
      }
      for (const [target, ids] of byTarget) {
        if (ids.length === 0) continue;
        if (target !== 'remove') {
          // Add the target FIRST, then clear the other tree groups — so the device never leaves the
          // sub-admin's owned-group scope mid-move (clearing its only owned group first would make the
          // server reject the follow-up calls).
          const targetId = target === '' ? dept.id! : (target as number);
          await setDevicesBucket(ids, { id: targetId, name: '' }, 'set');
          for (const g of treeList) {
            if (g.id !== targetId) await setDevicesBucket(ids, g, 'clear');
          }
        } else {
          // Remove from the department entirely: clear every tree group it sits in.
          for (const g of treeList) await setDevicesBucket(ids, g, 'clear');
        }
      }
      toast.push('ok', 'Devices organized', dept.name);
      onSaved();
    } catch (e) {
      toast.push('err', 'Update failed', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <h2>Organize devices — {dept.name}</h2>
        <p style={{ fontSize: 12, color: 'var(--muted)', margin: '0 0 10px' }}>
          Each phone lives in exactly one place: the department directly, or one sub-department. Its policies come from wherever it sits.
        </p>
        <div style={{ maxHeight: 360, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
          {treeDevices.length === 0 ? (
            <div className="empty" style={{ padding: 20 }}>No devices in this department.</div>
          ) : treeDevices.map((d) => (
            <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: '1px solid var(--line-soft)' }}>
              <span style={{ flex: 1 }}>{d.description || d.number}</span>
              <select className="input" style={{ maxWidth: 220 }} value={String(choice.get(d.id) ?? '')}
                      onChange={(e) => set(d.id, e.target.value === '' ? '' : e.target.value === 'remove' ? 'remove' : Number(e.target.value))}>
                <option value="">{dept.name} (directly)</option>
                {children.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                <option value="remove">— Remove from department —</option>
              </select>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- scheduled-lockdown edit modal ----------

function LockdownModal({ dept, existing, onClose, onSaved }: {
  dept: Bucket; existing: ScheduledLockdownPolicy | null; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [startTime, setStartTime] = useState(existing?.startTime ?? '22:00');
  const [endTime, setEndTime] = useState(existing?.endTime ?? '06:00');
  const [blockInternet, setBlockInternet] = useState(existing?.blockInternet ?? true);
  const [blockBluetooth, setBlockBluetooth] = useState(existing?.blockBluetooth ?? false);
  const [blockUsb, setBlockUsb] = useState(existing?.blockUsb ?? false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (enabled && !blockInternet && !blockBluetooth && !blockUsb) {
      toast.push('err', 'Pick what to cut', 'Select at least one of Internet / Bluetooth / USB.');
      return;
    }
    setBusy(true);
    try {
      await saveScheduledLockdown({ groupId: dept.id!, enabled, startTime, endTime, blockInternet, blockBluetooth, blockUsb });
      toast.push('ok', 'Scheduled lockdown saved', dept.name);
      onSaved();
    } catch (e) {
      toast.push('err', 'Save failed', (e as Error).message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove the scheduled lockdown from "${dept.name}"? Features will be restored.`)) return;
    setBusy(true);
    try {
      await removeScheduledLockdown(dept.id!);
      toast.push('ok', 'Scheduled lockdown removed', dept.name);
      onSaved();
    } catch (e) {
      toast.push('err', 'Remove failed', (e as Error).message);
      setBusy(false);
    }
  };

  const check = (label: string, desc: string, val: boolean, set: (v: boolean) => void) => (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 0', cursor: 'pointer' }}>
      <input type="checkbox" checked={val} disabled={!enabled} onChange={(e) => set(e.target.checked)} />
      <span><strong>{label}</strong><br /><span style={{ fontSize: 12, color: 'var(--muted)' }}>{desc}</span></span>
    </label>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
        <h2>Scheduled lockdown — {dept.name}</h2>
        <div className="field">
          <label>Schedule</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={{ flex: 1 }} className={enabled ? 'btn btn-success' : 'btn btn-ghost'} onClick={() => setEnabled(true)}>● On</button>
            <button type="button" style={{ flex: 1 }} className={!enabled ? 'btn btn-danger' : 'btn btn-ghost'} onClick={() => setEnabled(false)}>○ Off</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <div className="field" style={{ flex: 1 }}>
            <label>From</label>
            <input className="input" type="time" value={startTime} disabled={!enabled} onChange={(e) => setStartTime(e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Until</label>
            <input className="input" type="time" value={endTime} disabled={!enabled} onChange={(e) => setEndTime(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label>Cut these during the window</label>
          {check('Internet (Wi-Fi + mobile data)', 'Blocks all internet via an on-device VPN (needs the updated agent).', blockInternet, setBlockInternet)}
          {check('Bluetooth', 'Disables Bluetooth entirely.', blockBluetooth, setBlockBluetooth)}
          {check('USB data', 'Blocks USB file transfer / tethering.', blockUsb, setBlockUsb)}
        </div>
        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <span>{existing && <button className="btn btn-danger btn-ghost" disabled={busy} onClick={() => void remove()}>Remove</button>}</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
          </span>
        </div>
      </div>
    </div>
  );
}

// ---------- super-admin watch feed ----------

function WatchFeed({ devices }: { devices: DeviceView[] }) {
  const [approvals, setApprovals] = useState<PendingApproval[] | null>(null);
  const [events, setEvents] = useState<{ ev: DeviceEvent; device: DeviceView }[] | null>(null);

  const numbers = useMemo(() => new Set(devices.map((d) => d.number)), [devices]);

  useEffect(() => {
    let cancelled = false;
    void listApprovals()
      .then((rows) => { if (!cancelled) setApprovals(rows.filter((r) => r.status === 'pending' && numbers.has(r.deviceNumber))); })
      .catch(() => { if (!cancelled) setApprovals([]); });
    const top = [...devices].sort((a, b) => (b.lastUpdate ?? 0) - (a.lastUpdate ?? 0)).slice(0, 8);
    void Promise.allSettled(top.map((d) => getEvents(d.number).then((evs) => ({ d, evs }))))
      .then((res) => {
        if (cancelled) return;
        const items: { ev: DeviceEvent; device: DeviceView }[] = [];
        for (const r of res) if (r.status === 'fulfilled') for (const ev of r.value.evs ?? []) items.push({ ev, device: r.value.d });
        items.sort((a, b) => b.ev.ts - a.ev.ts);
        setEvents(items.slice(0, 8));
      });
    return () => { cancelled = true; };
  }, [devices, numbers]);

  return (
    <section className="panel" style={pad}>
      <div style={head}><h2 style={h2}>Actions &amp; Requests <span style={count}>watch</span></h2></div>

      <div style={{ fontSize: 12, color: 'var(--muted)', margin: '0 0 8px' }}>Pending requests</div>
      {approvals == null ? <div className="empty"><span className="spin" /> …</div>
        : approvals.length === 0 ? <div style={muted}>No pending app-install requests.</div>
        : approvals.map((a) => (
            <div key={a.id} style={feedRow}>
              <span className="chip" style={{ color: 'var(--warn)' }}>install</span>
              <span style={{ flex: 1 }}><code style={{ fontSize: 12 }}>{a.packageName}</code> on {orDash(a.deviceNumber)}</span>
              <span style={{ color: 'var(--faint)', fontSize: 12 }}>{fmtRelative(a.createdAt)}</span>
            </div>
          ))}

      <div style={{ fontSize: 12, color: 'var(--muted)', margin: '16px 0 8px' }}>Recent actions</div>
      {events == null ? <div className="empty"><span className="spin" /> …</div>
        : events.length === 0 ? <div style={muted}>No recent activity.</div>
        : events.map(({ ev, device }) => (
            <div key={`${device.id}-${ev.id}`} style={feedRow}>
              <span className="chip">{ev.type}</span>
              <span style={{ flex: 1 }}>{orDash(device.number)}{ev.detail ? ` · ${ev.detail}` : ''}</span>
              <span style={{ color: 'var(--faint)', fontSize: 12 }}>{fmtRelative(ev.ts)}</span>
            </div>
          ))}
    </section>
  );
}

// ---------- group policy edit modal (owner sub-admin) ----------

function GroupPolicyModal({ dept, policy, deviceIds, onClose, onSaved }: {
  dept: Bucket; policy: GroupPolicyView | null; deviceIds: number[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [policyType, setPolicyType] = useState<PolicyType>(policy?.policyType ?? 'allowAll');
  const [startTime, setStartTime] = useState(policy?.startTime ?? (policy?.policyType === 'appDailyQuota' ? '09:00' : '22:00'));
  const [endTime, setEndTime] = useState(policy?.endTime ?? (policy?.policyType === 'appDailyQuota' ? '18:00' : '06:00'));
  const [quotaMinutes, setQuotaMinutes] = useState(policy?.quotaMinutes ?? 60);
  // For a quota policy the window is OPTIONAL (unchecked = usable anytime in 24h).
  const [useWindow, setUseWindow] = useState(policy?.policyType === 'appDailyQuota' ? !!policy?.startTime : false);
  const [packages, setPackages] = useState<string[]>(policy?.packages ?? []);
  const [pkgInput, setPkgInput] = useState('');
  const [library, setLibrary] = useState<Application[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [busy, setBusy] = useState(false);

  // App library drives the clickable picker and the logos shown on the chips.
  useEffect(() => {
    listApplications().then(setLibrary).catch(() => undefined);
  }, []);
  const libByPkg = useMemo(() => {
    const m = new Map<string, Application>();
    for (const a of library) if (!m.has(a.pkg)) m.set(a.pkg, a);
    return m;
  }, [library]);

  const needsApps = policyType === 'blockScheduled' || policyType === 'appDailyQuota';
  const needsWindow = policyType === 'blockScheduled' || (policyType === 'appDailyQuota' && useWindow);

  const addPackages = (pkgs: string[]) =>
    setPackages((prev) => {
      const seen = new Set(prev);
      const next = [...prev];
      for (const p of pkgs) {
        const t = p.trim();
        if (t && !seen.has(t)) { seen.add(t); next.push(t); }
      }
      return next;
    });
  const addManual = () => {
    const parts = pkgInput.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length) addPackages(parts);
    setPkgInput('');
  };
  const removePackage = (pkg: string) => setPackages((p) => p.filter((x) => x !== pkg));

  // Already-picked library apps are hidden from the picker (manual packages aren't in it anyway).
  const pickedIds = useMemo(() => {
    const s = new Set<number>();
    for (const p of packages) { const a = libByPkg.get(p); if (a) s.add(a.id); }
    return s;
  }, [packages, libByPkg]);

  const pickSchedule = (s: string, e: string) => {
    setStartTime(s);
    setEndTime(e);
    if (policyType === 'appDailyQuota') setUseWindow(true);
  };

  const save = async () => {
    if (policyType === 'appDailyQuota' && (!quotaMinutes || quotaMinutes <= 0)) {
      toast.push('err', 'Set a daily limit', 'Enter how many minutes per day.');
      return;
    }
    if (needsApps && packages.length === 0) {
      toast.push('err', 'Add apps', 'List at least one app package to apply this to.');
      return;
    }
    setBusy(true);
    try {
      await saveGroupPolicy({
        id: dept.id!,
        name: dept.name,
        policyType,
        packages: needsApps ? packages : [],
        startTime: needsWindow ? startTime : null,
        endTime: needsWindow ? endTime : null,
        quotaMinutes: policyType === 'appDailyQuota' ? quotaMinutes : null,
        deviceIds,
      });
      toast.push('ok', 'Policy saved', dept.name);
      onSaved();
    } catch (e) {
      toast.push('err', 'Save failed', (e as Error).message);
      setBusy(false);
    }
  };

  const typeBtn = (t: PolicyType, label: string) => (
    <button type="button" style={{ flex: 1 }} className={policyType === t ? 'btn btn-primary' : 'btn btn-ghost'} onClick={() => setPolicyType(t)}>{label}</button>
  );

  const MINUTE_PRESETS = [15, 30, 60, 90, 120];
  const SCHEDULE_PRESETS: [string, string, string][] = [
    ['09:00', '18:00', '9–6'],
    ['10:00', '20:00', '10–8'],
    ['22:00', '06:00', 'Night 10–6'],
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 540 }}>
        <h2>Group policy — {dept.name}</h2>
        <div className="field">
          <label>Policy type</label>
          <div style={{ display: 'flex', gap: 8 }}>
            {typeBtn('allowAll', 'Allow all')}
            {typeBtn('blockScheduled', 'Scheduled block')}
            {typeBtn('appDailyQuota', 'Daily app limit')}
          </div>
        </div>

        {policyType === 'appDailyQuota' && (
          <>
            <div className="field">
              <label>Daily limit</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {MINUTE_PRESETS.map((m) => (
                  <button key={m} type="button"
                          className={quotaMinutes === m ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-ghost'}
                          onClick={() => setQuotaMinutes(m)}>
                    {m} min
                  </button>
                ))}
              </div>
              <input className="input" type="number" min={1} max={1440} value={quotaMinutes}
                     onChange={(e) => setQuotaMinutes(Number(e.target.value))} style={{ maxWidth: 160 }} />
              <p style={{ fontSize: 12, color: 'var(--muted)', margin: '4px 0 0' }}>
                The apps below can be used for this long each day; then they're suspended until tomorrow.
              </p>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', cursor: 'pointer' }}>
              <input type="checkbox" checked={useWindow} onChange={(e) => setUseWindow(e.target.checked)} />
              <span>Only allow the limit inside a time window (e.g. morning–evening)</span>
            </label>
          </>
        )}

        {needsWindow && (
          <div className="field">
            <label>Schedule</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              {SCHEDULE_PRESETS.map(([s, e, lbl]) => (
                <button key={lbl} type="button"
                        className={startTime === s && endTime === e ? 'btn btn-sm btn-primary' : 'btn btn-sm btn-ghost'}
                        onClick={() => pickSchedule(s, e)}>
                  {lbl}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)' }}>{policyType === 'blockScheduled' ? 'Block from' : 'Allowed from'}</label>
                <input className="input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 12, color: 'var(--muted)' }}>{policyType === 'blockScheduled' ? 'Until' : 'Allowed until'}</label>
                <input className="input" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              </div>
            </div>
          </div>
        )}

        {needsApps && (
          <div className="field">
            <label>Apps {packages.length > 0 && <span style={{ color: 'var(--muted)', fontWeight: 400 }}>· {packages.length}</span>}</label>
            {packages.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                {packages.map((pkg) => {
                  const a = libByPkg.get(pkg);
                  return (
                    <span className="chip" key={pkg} style={{ paddingLeft: a?.icon ? 4 : undefined }}>
                      {a?.icon && <img src={a.icon} alt="" style={{ width: 18, height: 18, borderRadius: 4, objectFit: 'contain' }} />}
                      <span style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a?.name ?? pkg}</span>
                      <button type="button" onClick={() => removePackage(pkg)} aria-label={`Remove ${a?.name ?? pkg}`}
                              style={{ border: 0, background: 'none', cursor: 'pointer', padding: 0, lineHeight: 1, color: 'inherit' }}>✕</button>
                    </span>
                  );
                })}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button type="button" className="btn btn-sm btn-ghost" style={{ flex: 'none' }} onClick={() => setShowPicker(true)}>
                ＋ Pick apps
              </button>
              <input className="input" value={pkgInput} onChange={(e) => setPkgInput(e.target.value)}
                     onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addManual(); } }}
                     onBlur={addManual}
                     placeholder="or type a package, e.g. com.instagram.android"
                     style={{ flex: 1, fontSize: 12 }} />
            </div>
            <p style={{ fontSize: 12, color: 'var(--muted)', margin: '6px 0 0' }}>
              Pick from the app library (with logos), or type a package name for an app that isn't listed.
            </p>
          </div>
        )}

        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save policy'}</button>
        </div>

        {showPicker && (
          <AppPicker
            apps={library}
            excludeIds={pickedIds}
            onAdd={(chosen) => addPackages(chosen.map((a) => a.pkg))}
            onClose={() => setShowPicker(false)}
          />
        )}
      </div>
    </div>
  );
}

function policyTypeLabel(t: PolicyType): string {
  return t === 'blockScheduled' ? 'Scheduled app block'
    : t === 'appDailyQuota' ? 'Daily app limit'
    : 'Allow all apps';
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 13 }}>
      <span style={{ color: 'var(--secondary)' }}>{label}</span>
      <span>{value}</span>
    </div>
  );
}

const grid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14, marginTop: 14 };
const subGrid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 };
const subCard: CSSProperties = { border: '1px solid var(--border)', borderRadius: 12, padding: 14, background: 'var(--surface)' };
const pad: CSSProperties = { padding: 18, borderRadius: 16 };
const head: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 };
const h2: CSSProperties = { margin: 0, fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 };
const count: CSSProperties = { fontSize: 12, color: 'var(--muted)', fontWeight: 400 };
const muted: CSSProperties = { fontSize: 13, color: 'var(--muted)' };
const feedRow: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--line-soft)', fontSize: 13 };
