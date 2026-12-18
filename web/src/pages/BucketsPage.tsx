import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppShell } from '../ui/AppShell';
import { useToast } from '../ui/toast';
import { useAuth } from '../auth/AuthContext';
import {
  listGroups,
  saveGroup,
  deleteGroup,
  type Bucket,
} from '../api/groups';
import {
  listUsers,
  listRoles,
  saveUser,
  deleteUser,
  SUB_ADMIN_ROLE_NAME,
  type ManagedUser,
  type UserRole,
  type LookupItem,
} from '../api/users';
import { searchDevices, type DeviceView } from '../api/devices';
import { hashPassword } from '../api/auth';
import { listContentFilters, type ContentFilterPolicy } from '../api/contentFilter';
import { AssignDevicesModal } from '../components/AssignDevicesModal';
import { ContentFilterModal } from '../components/ContentFilterModal';

/**
 * Departments & Sub-Admins — the super-admin hub for the delegated administration model.
 * A "department" is a device group (enrolled phones); a "sub-admin" is a restricted user limited
 * to the departments assigned to them, who runs that department's devices, group policies and
 * content filter. Only a super-admin / org-admin ("settings") may open this page; the backend
 * enforces the same.
 */
export function BucketsPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();

  const canManage =
    !!user?.superAdmin ||
    !!user?.userRole?.permissions?.some((p) => p.name === 'settings');

  const [buckets, setBuckets] = useState<Bucket[] | null>(null);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [roles, setRoles] = useState<UserRole[]>([]);
  const [devices, setDevices] = useState<DeviceView[]>([]);
  const [filters, setFilters] = useState<ContentFilterPolicy[]>([]);

  // Modal state
  const [bucketEdit, setBucketEdit] = useState<Bucket | 'new' | null>(null);
  const [assignFor, setAssignFor] = useState<Bucket | null>(null);
  const [subAdminEdit, setSubAdminEdit] = useState<ManagedUser | 'new' | null>(null);
  const [filterFor, setFilterFor] = useState<Bucket | null>(null);

  const load = async () => {
    const [g, u, r, d, cf] = await Promise.all([
      listGroups(),
      listUsers().catch(() => [] as ManagedUser[]),
      listRoles().catch(() => [] as UserRole[]),
      searchDevices({ pageSize: 100000 }).then((x) => x.devices.items).catch(() => [] as DeviceView[]),
      listContentFilters().catch(() => [] as ContentFilterPolicy[]),
    ]);
    setBuckets(g);
    setUsers(u);
    setRoles(r);
    setDevices(d);
    setFilters(cf);
  };

  useEffect(() => {
    if (canManage) void load().catch(() => setBuckets([]));
    else setBuckets([]);
  }, [canManage]);

  const subAdmins = useMemo(
    () => users.filter((u) => u.userRole?.name === SUB_ADMIN_ROLE_NAME),
    [users],
  );

  const deviceCountByBucket = useMemo(() => {
    const m = new Map<number, number>();
    for (const d of devices) {
      for (const g of d.groups ?? []) m.set(g.id, (m.get(g.id) ?? 0) + 1);
    }
    return m;
  }, [devices]);

  // One sub-admin per department (a sub-admin may still hold several). First wins on legacy data.
  const ownerByBucket = useMemo(() => {
    const m = new Map<number, ManagedUser>();
    for (const sa of subAdmins) {
      for (const g of sa.groups ?? []) {
        if (g.id > 0 && !m.has(g.id)) m.set(g.id, sa);
      }
    }
    return m;
  }, [subAdmins]);

  const assignedDeviceCount = useMemo(
    () => devices.filter((d) => (d.groups ?? []).some((g) => g.id > 0)).length,
    [devices],
  );

  const filterByBucket = useMemo(() => {
    const m = new Map<number, ContentFilterPolicy>();
    for (const f of filters) m.set(f.groupId, f);
    return m;
  }, [filters]);

  const filteredBucketCount = useMemo(
    () => filters.filter((f) => f.enabled).length,
    [filters],
  );

  const doDeleteBucket = async (b: Bucket) => {
    const n = deviceCountByBucket.get(b.id ?? -1) ?? 0;
    if (n > 0) {
      toast.push('err', 'Department not empty', `Remove its ${n} device(s) first, then delete.`);
      return;
    }
    if (!window.confirm(`Delete department "${b.name}"?`)) return;
    try {
      await deleteGroup(b.id!);
      toast.push('ok', 'Department deleted', b.name);
      await load();
    } catch (e) {
      toast.push('err', 'Delete failed', (e as Error).message);
    }
  };

  const subAdminPayload = (sa: ManagedUser, groups: LookupItem[]): ManagedUser => ({
    id: sa.id,
    login: sa.login,
    name: sa.name,
    email: sa.email,
    customerId: sa.customerId,
    userRole: sa.userRole,
    allDevicesAvailable: false,
    allConfigAvailable: sa.allConfigAvailable ?? true,
    groups,
  });

  // Assign (or clear) the single sub-admin for a department, enforcing one-owner-per-department.
  const assignBucketOwner = async (bucket: Bucket, newOwnerId: number | null) => {
    const bId = bucket.id!;
    try {
      for (const sa of subAdmins) {
        if (sa.id === newOwnerId) continue;
        if ((sa.groups ?? []).some((g) => g.id === bId)) {
          const groups = (sa.groups ?? [])
            .filter((g) => g.id !== bId)
            .map((g) => ({ id: g.id, name: g.name }));
          await saveUser(subAdminPayload(sa, groups));
        }
      }
      if (newOwnerId != null) {
        const owner = subAdmins.find((sa) => sa.id === newOwnerId);
        if (owner && !(owner.groups ?? []).some((g) => g.id === bId)) {
          const groups = [
            ...(owner.groups ?? []).map((g) => ({ id: g.id, name: g.name })),
            { id: bId, name: bucket.name },
          ];
          await saveUser(subAdminPayload(owner, groups));
        }
      }
      toast.push('ok', 'Department assigned',
        newOwnerId == null ? `${bucket.name} is now unassigned` : `${bucket.name} reassigned`);
      await load();
    } catch (e) {
      toast.push('err', 'Assign failed', (e as Error).message);
    }
  };

  const doDeleteSubAdmin = async (u: ManagedUser) => {
    if (!window.confirm(`Delete sub-admin "${u.login}"?`)) return;
    try {
      await deleteUser(u.id!);
      toast.push('ok', 'Sub-admin deleted', u.login);
      await load();
    } catch (e) {
      toast.push('err', 'Delete failed', (e as Error).message);
    }
  };

  // A sub-admin sees only their own department(s) (listGroups is scoped per user server-side) as a
  // simple launcher into each department hub, which is where they actually manage things.
  if (!canManage) {
    return <SubAdminDepartments />;
  }

  // The top-level list shows departments only; sub-departments are managed inside their parent's hub.
  // The "Sub-admins" department is pinned to the front (it holds the sub-admins' own phones).
  const bucketList = (buckets ?? [])
    .filter((b) => b.parentId == null)
    .sort((a, b) => {
      const pin = (n: string) => (n.trim().toLowerCase() === 'sub-admins' ? 0 : 1);
      return pin(a.name) - pin(b.name) || a.name.localeCompare(b.name);
    });

  return (
    <AppShell title="Departments">
      <div className="page-head">
        <div>
          <h1>Departments &amp; Sub-Admins</h1>
          <p style={{ margin: '4px 0 0', color: 'var(--muted, #8a93a6)' }}>
            A department is a group of enrolled phones, run by one sub-admin who sets its policies and Vscalar.
          </p>
        </div>
        <button className="btn btn-dark" onClick={() => setBucketEdit('new')}>
          + New department
        </button>
      </div>

      {/* Stat row */}
      <div style={statRow}>
        <StatCard label="Departments" value={bucketList.length} />
        <StatCard label="Sub-Admins" value={subAdmins.length} />
        <StatCard label="Managed Devices" value={devices.length} />
        <StatCard label="Assigned to a Dept." value={assignedDeviceCount} />
        <StatCard label="Vscalar On" value={filteredBucketCount} />
      </div>

      {/* Departments */}
      <div className="panel" style={{ marginTop: 18 }}>
        <div style={sectionHead}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Departments</h2>
            <span style={{ color: 'var(--muted, #8a93a6)', fontSize: 13 }}>
              Open a department to manage its devices, group policies and Vscalar in one place.
            </span>
          </div>
        </div>

        {buckets === null ? (
          <div className="empty"><span className="spin" /> Loading…</div>
        ) : bucketList.length === 0 ? (
          <div className="empty"><span className="label">No departments yet</span>Create one to start grouping devices.</div>
        ) : (
          <div style={bucketGrid}>
            {bucketList.map((b) => {
              const owner = ownerByBucket.get(b.id ?? -1) ?? null;
              const cf = filterByBucket.get(b.id ?? -1) ?? null;
              const cfOn = !!cf?.enabled;
              return (
                <div key={b.id} style={bucketCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <strong
                      style={{ fontSize: 15, cursor: 'pointer' }}
                      onClick={() => navigate(`/buckets/${b.id}`)}
                      title="Open department"
                    >{b.name}</strong>
                    <span className="chip">{deviceCountByBucket.get(b.id ?? -1) ?? 0} devices</span>
                  </div>
                  <div className="field" style={{ margin: '12px 0' }}>
                    <label style={{ fontSize: 12 }}>Sub-admin</label>
                    <select
                      className="input"
                      value={owner?.id ?? ''}
                      onChange={(e) => void assignBucketOwner(b, e.target.value ? Number(e.target.value) : null)}
                    >
                      <option value="">— Unassigned —</option>
                      {subAdmins.map((sa) => (
                        <option key={sa.id} value={sa.id}>{sa.name || sa.login}</option>
                      ))}
                    </select>
                  </div>
                  <div style={cfRow}>
                    <span style={{ fontSize: 12, color: 'var(--muted, #8a93a6)' }}>Vscalar</span>
                    <span className="chip" style={{ color: cf == null ? 'var(--muted, #8a93a6)' : cfOn ? '#2ec27e' : '#e5a23d' }}>
                      {cf == null ? '— none' : cfOn ? '● ON' : '○ OFF (kill switch)'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-sm btn-primary" onClick={() => navigate(`/buckets/${b.id}`)}>Open</button>
                    <button className="btn btn-sm btn-ghost" onClick={() => setAssignFor(b)}>Assign devices</button>
                    <button
                      className={cfOn ? 'btn btn-sm btn-success' : 'btn btn-sm btn-ghost'}
                      onClick={() => setFilterFor(b)}
                    >
                      {cfOn ? '🛡 Vscalar' : 'Vscalar'}
                    </button>
                    <button className="btn btn-sm btn-ghost" onClick={() => setBucketEdit(b)}>Rename</button>
                    <button className="btn btn-sm btn-danger" onClick={() => void doDeleteBucket(b)}>Delete</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sub-Admins */}
      <div className="panel" style={{ marginTop: 18 }}>
        <div style={sectionHead}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Sub-Admins</h2>
            <span style={{ color: 'var(--muted, #8a93a6)', fontSize: 13 }}>
              Restricted admins who can only operate the departments you assign.
            </span>
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => setSubAdminEdit('new')}>
            + Add sub-admin
          </button>
        </div>

        {subAdmins.length === 0 ? (
          <div className="empty"><span className="label">No sub-admins</span>Add one and assign them a department.</div>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Login</th><th>Email</th><th>Assigned departments</th><th></th></tr>
            </thead>
            <tbody>
              {subAdmins.map((u) => (
                <tr key={u.id}>
                  <td>{u.name || '—'}</td>
                  <td>{u.login}</td>
                  <td>{u.email || '—'}</td>
                  <td>
                    {(u.groups ?? []).filter((g) => g.id > 0).length === 0 ? (
                      <em style={{ color: 'var(--muted, #8a93a6)' }}>none</em>
                    ) : (
                      (u.groups ?? [])
                        .filter((g) => g.id > 0)
                        .map((g) => {
                          const name = g.name ?? bucketList.find((b) => b.id === g.id)?.name ?? `#${g.id}`;
                          return <span key={g.id} className="chip" style={{ marginRight: 4 }}>{name}</span>;
                        })
                    )}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="btn btn-sm btn-ghost" onClick={() => setSubAdminEdit(u)}>Edit</button>{' '}
                    <button className="btn btn-sm btn-danger" onClick={() => void doDeleteSubAdmin(u)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Permissions overview */}
      <div className="panel" style={{ marginTop: 18 }}>
        <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>Permissions overview</h2>
        <div style={{ display: 'grid', gap: 10 }}>
          <PermRow role="Super Admin" desc="Full control: departments, sub-admins, all devices and settings." allowed />
          <PermRow role="Sub-Admin" desc="Operate assigned departments only: devices, commands, policies, Vscalar, enroll/remove." allowed />
          <PermRow role="Restricted user" desc="View only — no management access." allowed={false} />
        </div>
      </div>

      {bucketEdit && (
        <BucketModal
          initial={bucketEdit === 'new' ? null : bucketEdit}
          onClose={() => setBucketEdit(null)}
          onSaved={() => { setBucketEdit(null); void load(); }}
        />
      )}
      {assignFor && (
        <AssignDevicesModal
          bucket={assignFor}
          devices={devices}
          onClose={() => setAssignFor(null)}
          onSaved={() => { setAssignFor(null); void load(); }}
        />
      )}
      {filterFor && (
        <ContentFilterModal
          bucket={filterFor}
          existing={filterByBucket.get(filterFor.id ?? -1) ?? null}
          deviceCount={deviceCountByBucket.get(filterFor.id ?? -1) ?? 0}
          onClose={() => setFilterFor(null)}
          onSaved={() => { setFilterFor(null); void load(); }}
        />
      )}
      {subAdminEdit && (
        <SubAdminModal
          initial={subAdminEdit === 'new' ? null : subAdminEdit}
          roles={roles}
          onClose={() => setSubAdminEdit(null)}
          onSaved={() => { setSubAdminEdit(null); void load(); }}
        />
      )}
    </AppShell>
  );
}

// ---- sub-admin view: just their departments, as a launcher into each hub ----

function SubAdminDepartments() {
  const navigate = useNavigate();
  const [depts, setDepts] = useState<Bucket[] | null>(null);
  const [counts, setCounts] = useState<Map<number, number>>(new Map());
  const [filters, setFilters] = useState<Map<number, ContentFilterPolicy>>(new Map());

  useEffect(() => {
    void (async () => {
      const [g, d, cf] = await Promise.all([
        listGroups().catch(() => [] as Bucket[]),
        searchDevices({ pageSize: 100000 }).then((x) => x.devices.items).catch(() => [] as DeviceView[]),
        listContentFilters().catch(() => [] as ContentFilterPolicy[]),
      ]);
      const c = new Map<number, number>();
      for (const dev of d) for (const grp of dev.groups ?? []) c.set(grp.id, (c.get(grp.id) ?? 0) + 1);
      const f = new Map<number, ContentFilterPolicy>();
      for (const p of cf) f.set(p.groupId, p);
      // Show only top-level departments here; sub-departments live inside their parent's hub.
      setDepts(g.filter((x) => x.parentId == null));
      setCounts(c);
      setFilters(f);
    })();
  }, []);

  return (
    <AppShell title="Departments">
      <div className="page-head">
        <div>
          <h1>My Departments</h1>
          <p style={{ margin: '4px 0 0', color: 'var(--muted, #8a93a6)' }}>
            Open a department to manage its devices, group policy and Vscalar.
          </p>
        </div>
      </div>
      {depts === null ? (
        <div className="panel"><div className="empty"><span className="spin" /> Loading…</div></div>
      ) : depts.length === 0 ? (
        <div className="panel"><div className="empty"><span className="label">No departments</span>
          No department is assigned to you yet. Ask a super-admin to assign one.</div></div>
      ) : (
        <div style={bucketGrid}>
          {depts.map((b) => {
            const cf = filters.get(b.id ?? -1) ?? null;
            const cfOn = !!cf?.enabled;
            return (
              <div key={b.id} style={bucketCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <strong style={{ fontSize: 15 }}>{b.name}</strong>
                  <span className="chip">{counts.get(b.id ?? -1) ?? 0} devices</span>
                </div>
                <div style={{ ...cfRow, marginTop: 12 }}>
                  <span style={{ fontSize: 12, color: 'var(--muted, #8a93a6)' }}>Content filter</span>
                  <span className="chip" style={{ color: cf == null ? 'var(--muted, #8a93a6)' : cfOn ? '#2ec27e' : '#e5a23d' }}>
                    {cf == null ? '— none' : cfOn ? '● ON' : '○ OFF'}
                  </span>
                </div>
                <button className="btn btn-sm btn-primary" onClick={() => navigate(`/buckets/${b.id}`)}>Open</button>
              </div>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}

// ---- small presentational helpers ----

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div style={bucketCard}>
      <div style={{ fontSize: 28, fontWeight: 700, lineHeight: 1 }}>{value}</div>
      <div style={{ marginTop: 6, color: 'var(--muted, #8a93a6)', fontSize: 13 }}>{label}</div>
    </div>
  );
}

function PermRow({ role, desc, allowed }: { role: string; desc: string; allowed: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <strong style={{ width: 130, flexShrink: 0 }}>{role}</strong>
      <span style={{ color: 'var(--muted, #8a93a6)', fontSize: 13, flex: 1 }}>{desc}</span>
      <span className="chip" style={{ color: allowed ? '#2ec27e' : '#e5484d' }}>
        {allowed ? '✓' : '—'}
      </span>
    </div>
  );
}

// ---- modals specific to this page ----

function BucketModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: Bucket | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(initial?.name ?? '');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await saveGroup({ id: initial?.id, name: name.trim(), customerId: initial?.customerId });
      toast.push('ok', initial ? 'Department renamed' : 'Department created', name.trim());
      onSaved();
    } catch (e) {
      toast.push('err', 'Save failed', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{initial ? 'Rename department' : 'New department'}</h2>
        <div className="field">
          <label>Department name</label>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                 placeholder="e.g. Sales" />
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

function SubAdminModal({
  initial,
  roles,
  onClose,
  onSaved,
}: {
  initial: ManagedUser | null;
  roles: UserRole[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [login, setLogin] = useState(initial?.login ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const subAdminRole = roles.find((r) => r.name === SUB_ADMIN_ROLE_NAME);

  const save = async () => {
    if (!login.trim()) { toast.push('err', 'Login required', 'Enter a login.'); return; }
    if (!initial && !password) { toast.push('err', 'Password required', 'Set a password for the new sub-admin.'); return; }
    if (!subAdminRole) { toast.push('err', 'Role missing', 'The Sub-Admin role was not found on the server.'); return; }

    const groups: LookupItem[] = (initial?.groups ?? [])
      .filter((g) => g.id > 0)
      .map((g) => ({ id: g.id, name: g.name }));

    const payload: ManagedUser = {
      id: initial?.id,
      login: login.trim(),
      name: name.trim(),
      email: email.trim(),
      customerId: initial?.customerId,
      userRole: subAdminRole,
      allDevicesAvailable: false,
      allConfigAvailable: true,
      groups,
    };
    if (password) payload.newPassword = hashPassword(password);

    setBusy(true);
    try {
      await saveUser(payload);
      toast.push('ok', initial ? 'Sub-admin updated' : 'Sub-admin created', login.trim());
      onSaved();
    } catch (e) {
      toast.push('err', 'Save failed', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
        <h2>{initial ? 'Edit sub-admin' : 'Add sub-admin'}</h2>
        <div className="field">
          <label>Login</label>
          <input className="input" value={login} disabled={!!initial}
                 onChange={(e) => setLogin(e.target.value)} placeholder="e.g. rahul" />
        </div>
        <div className="field">
          <label>Full name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Rahul Sharma" />
        </div>
        <div className="field">
          <label>Email</label>
          <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="rahul@example.com" />
        </div>
        <div className="field">
          <label>{initial ? 'New password (leave blank to keep)' : 'Password'}</label>
          <input className="input" type="password" value={password}
                 onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </div>
        <p style={{ fontSize: 12, color: 'var(--muted, #8a93a6)', margin: '4px 0 0' }}>
          Assign this sub-admin to departments from the department cards — each department has one sub-admin.
        </p>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- inline styles (kept local; the app's CSS vars drive the palette) ----

const statRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
  gap: 14,
};
const bucketGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
  gap: 14,
};
const bucketCard: React.CSSProperties = {
  background: 'var(--panel-2, rgba(255,255,255,0.03))',
  border: '1px solid var(--border, #2a3242)',
  borderRadius: 12,
  padding: 16,
};
const sectionHead: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  marginBottom: 14,
  gap: 12,
};
const cfRow: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  margin: '0 0 12px',
};
