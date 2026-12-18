import { useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from './theme';
import { UpdateBanner } from '../components/UpdateBanner';
import { ReloadPrompt } from '../components/ReloadPrompt';
import { listApprovals } from '../api/approvals';
import { listExceptions } from '../api/exceptions';
import {
  IconDashboard,
  IconDevices,
  IconBuckets,
  IconApps,
  IconGroupPolicy,
  IconApproval,
  IconException,
  IconEnroll,
  IconSettings,
  IconSignOut,
  IconMenu,
  IconSun,
  IconMoon,
} from './icons';

interface NavEntry {
  to: string;
  label: string;
  Icon: (p: { className?: string }) => ReactNode;
  /** Only shown to super-admins / users with the "settings" permission. */
  adminOnly?: boolean;
}

const NAV: NavEntry[] = [
  { to: '/dashboard', label: 'Overview', Icon: IconDashboard },
  { to: '/devices', label: 'Devices', Icon: IconDevices },
  { to: '/buckets', label: 'Departments', Icon: IconBuckets, adminOnly: true },
  // Fleet-level management — hidden from restricted sub-admins (they operate devices, not the fleet).
  { to: '/apps', label: 'Apps', Icon: IconApps, adminOnly: true },
  { to: '/group-policies', label: 'Group Policies', Icon: IconGroupPolicy, adminOnly: true },
  { to: '/approvals', label: 'Approvals', Icon: IconApproval },
  { to: '/exceptions', label: 'Exceptions', Icon: IconException },
  { to: '/enroll', label: 'Enroll', Icon: IconEnroll },
  { to: '/settings', label: 'Settings', Icon: IconSettings },
];

/** Live count of pending app-install approvals, fleet-wide — self-polling like EventTimeline,
 *  so the nav badge stays current no matter which page the admin is looking at. */
function usePendingApprovalCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let on = true;
    let t: ReturnType<typeof setTimeout>;
    const load = async () => {
      await listApprovals()
        .then((rows) => { if (on) setCount(rows.filter((r) => r.status === 'pending').length); })
        .catch(() => undefined);
      if (!on) return;
      t = setTimeout(() => void load(), 5000);
    };
    void load();
    return () => { on = false; clearTimeout(t); };
  }, []);
  return count;
}

/** Live count of exceptions awaiting approval (pending), fleet-wide — drives the Exceptions nav badge. */
function usePendingExceptionCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let on = true;
    let t: ReturnType<typeof setTimeout>;
    const load = async () => {
      await listExceptions('pending')
        .then((rows) => { if (on) setCount(rows.length); })
        .catch(() => undefined);
      if (!on) return;
      t = setTimeout(() => void load(), 5000);
    };
    void load();
    return () => { on = false; clearTimeout(t); };
  }, []);
  return count;
}

export function AppShell({
  title,
  children,
}: {
  /** Page label, shown only in the mobile top bar. */
  title?: string;
  children: ReactNode;
}) {
  const { user, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const pendingApprovals = usePendingApprovalCount();
  const pendingExceptions = usePendingExceptionCount();

  // Admin-only nav items are hidden from restricted sub-admins — EXCEPT "Departments", which a
  // sub-admin needs to reach their own department hub. A sub-admin is a non-super user who can edit
  // devices (the Sub-Admin role grants edit_devices); a pure view-only user has neither.
  const canManage =
    !!user?.superAdmin ||
    !!user?.userRole?.permissions?.some((p) => p.name === 'settings');
  const isSubAdmin =
    !canManage &&
    !!user?.userRole?.permissions?.some((p) => p.name === 'edit_devices');
  const navItems = NAV.filter((n) => {
    if (!n.adminOnly) return true;
    if (n.to === '/buckets') return canManage || isSubAdmin;
    return canManage;
  });

  return (
    <div className="shell">
      <div
        className={`scrim ${open ? 'show' : ''}`}
        onClick={close}
        aria-hidden="true"
      />
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <span className="wordmark" aria-label="V-MDM">
            <span className="bullet" aria-hidden="true" />
            <span>
              <span className="esh">V-</span>
              <span className="mdm">MDM</span>
            </span>
          </span>
        </div>
        <nav className="nav">
          {navItems.map(({ to, label, Icon }) => {
            const badge =
              to === '/approvals' ? pendingApprovals :
              to === '/exceptions' ? pendingExceptions : 0;
            return (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={close}
            >
              <Icon className="ico" />
              <span>{label}</span>
              {badge > 0 && (
                <span
                  style={{
                    marginLeft: 'auto',
                    background: 'var(--danger, #e5484d)',
                    color: '#fff',
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 700,
                    lineHeight: 1,
                    padding: '3px 6px',
                    minWidth: 16,
                    textAlign: 'center',
                  }}
                >
                  {badge}
                </span>
              )}
            </NavLink>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <div className="sidebar-user">
            <span className="who">
              {user?.login || user?.name || 'admin@localhost'}
            </span>
          </div>
          <button
            className="btn btn-ghost"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <IconSun className="ico" /> : <IconMoon className="ico" />}
            <span style={{ marginLeft: 8 }}>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <button className="btn btn-ghost" onClick={() => void signOut()}>
            <IconSignOut className="ico" />
            <span style={{ marginLeft: 8 }}>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="main">
        <div className="rail-mobilebar">
          <button
            className="btn btn-ghost menu-btn"
            onClick={() => setOpen((v) => !v)}
            aria-label="Toggle navigation"
          >
            <IconMenu />
          </button>
          <span style={{ fontWeight: 600 }}>{title ?? 'V-MDM'}</span>
        </div>
        <main className="content route-enter"><ReloadPrompt /><UpdateBanner />{children}</main>
      </div>
    </div>
  );
}
