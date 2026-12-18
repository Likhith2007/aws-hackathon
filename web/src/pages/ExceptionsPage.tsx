import { useEffect, useMemo, useState } from 'react';
import { AppShell } from '../ui/AppShell';
import { useToast } from '../ui/toast';
import { useAuth } from '../auth/AuthContext';
import { fmtRelative } from '../ui/format';
import {
  listExceptions,
  createException,
  approveException,
  rejectException,
  cancelException,
  phaseOf,
  EXCEPTION_TYPE_LABEL,
  type PolicyException,
  type ExceptionScope,
  type ExceptionType,
  type NewException,
} from '../api/exceptions';
import { listGroups, type Bucket } from '../api/groups';
import { searchDevices, type DeviceView } from '../api/devices';

const POLL_MS = 5000;

type Phase = ReturnType<typeof phaseOf>;

const PHASE_META: Record<Phase, { label: string; cls: string }> = {
  active: { label: 'Active now', cls: 'exc-pill exc-active' },
  scheduled: { label: 'Scheduled', cls: 'exc-pill exc-scheduled' },
  pending: { label: 'Awaiting approval', cls: 'exc-pill exc-pending' },
  ended: { label: 'Ended', cls: 'exc-pill exc-ended' },
  rejected: { label: 'Rejected', cls: 'exc-pill exc-rejected' },
  cancelled: { label: 'Cancelled', cls: 'exc-pill exc-ended' },
};

// datetime-local <-> epoch millis (local time, no timezone suffix).
function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}
function fromLocalInput(v: string): number {
  return v ? new Date(v).getTime() : NaN;
}
function fmtWindow(startAt: number, endAt: number): string {
  const s = new Date(startAt);
  const e = new Date(endAt);
  const sameDay = s.toDateString() === e.toDateString();
  const d: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  const t: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
  if (sameDay) {
    return `${s.toLocaleDateString(undefined, d)}, ${s.toLocaleTimeString(undefined, t)} – ${e.toLocaleTimeString(undefined, t)}`;
  }
  return `${s.toLocaleDateString(undefined, d)} ${s.toLocaleTimeString(undefined, t)} → ${e.toLocaleDateString(undefined, d)} ${e.toLocaleTimeString(undefined, t)}`;
}

export function ExceptionsPage() {
  const toast = useToast();
  const { user } = useAuth();
  const canApprove =
    !!user?.superAdmin ||
    !!user?.userRole?.superAdmin ||
    !!user?.userRole?.permissions?.some((p) => p.name === 'settings');

  const [rows, setRows] = useState<PolicyException[] | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);

  // Self-scheduling poll (same pattern as Approvals) so active/pending states stay fresh.
  useEffect(() => {
    let on = true;
    let t: ReturnType<typeof setTimeout>;
    const load = async () => {
      await listExceptions()
        .then((r) => { if (on) setRows(r); })
        .catch(() => undefined);
      if (!on) return;
      t = setTimeout(() => void load(), POLL_MS);
    };
    void load();
    return () => { on = false; clearTimeout(t); };
  }, []);

  async function refresh() {
    try { setRows(await listExceptions()); } catch { /* keep old */ }
  }

  async function decide(row: PolicyException, action: 'approve' | 'reject' | 'cancel') {
    setBusyId(row.id);
    try {
      if (action === 'approve') await approveException(row.id);
      else if (action === 'reject') await rejectException(row.id);
      else await cancelException(row.id);
      toast.push('ok',
        action === 'approve' ? 'Approved' : action === 'reject' ? 'Rejected' : 'Cancelled',
        action === 'approve'
          ? 'The exception will apply during its window.'
          : 'The request was closed.');
      await refresh();
    } catch (e) {
      toast.push('err', 'Action failed', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusyId(null);
    }
  }

  const grouped = useMemo(() => {
    const all = rows ?? [];
    const withPhase = all.map((e) => ({ e, phase: phaseOf(e) }));
    const live = withPhase
      .filter((x) => x.phase === 'pending' || x.phase === 'active' || x.phase === 'scheduled')
      .sort((a, b) => {
        const order: Record<string, number> = { pending: 0, active: 1, scheduled: 2 };
        return (order[a.phase] - order[b.phase]) || a.e.startAt - b.e.startAt;
      });
    const history = withPhase
      .filter((x) => x.phase === 'ended' || x.phase === 'rejected' || x.phase === 'cancelled')
      .sort((a, b) => (b.e.resolvedAt ?? b.e.endAt) - (a.e.resolvedAt ?? a.e.endAt));
    return { live, history };
  }, [rows]);

  return (
    <AppShell title="Exceptions">
      <div className="crumb">Exceptions</div>
      <div className="page-head" style={{ display: 'flex', alignItems: 'baseline', gap: 16, flexWrap: 'wrap' }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, letterSpacing: '-0.02em', margin: '0 0 4px' }}>
          Policy exceptions
        </h1>
        <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Close' : '＋ New request'}
        </button>
      </div>
      <p className="note" style={{ margin: '0 0 16px', maxWidth: 760 }}>
        A <b>temporary, time-boxed</b> relaxation of a policy for a whole department or a single
        device — for example, allow internet during a festival from 6–11pm.{' '}
        {canApprove
          ? 'Sub-admins raise requests here; you approve or reject them. An approved exception applies only inside its window, then reverts automatically.'
          : 'Raise a request and a super-admin will approve it. Once approved, it applies only inside its window, then reverts automatically.'}
      </p>

      {showForm && (
        <RequestForm
          onClose={() => setShowForm(false)}
          onCreated={async () => { setShowForm(false); await refresh(); toast.push('ok', 'Request sent', 'Waiting for approval.'); }}
        />
      )}

      <h2 className="exc-h2">Active &amp; pending</h2>
      <section className="panel">
        {rows === null ? (
          <div className="empty">Loading…</div>
        ) : grouped.live.length === 0 ? (
          <div className="empty">Nothing active or pending. Use “New request” to create one.</div>
        ) : (
          <ul className="exc-list">
            {grouped.live.map(({ e, phase }) => (
              <ExceptionRow
                key={e.id}
                e={e}
                phase={phase}
                canApprove={canApprove}
                busy={busyId === e.id}
                onDecide={decide}
              />
            ))}
          </ul>
        )}
      </section>

      {grouped.history.length > 0 && (
        <>
          <h2 className="exc-h2" style={{ marginTop: 24 }}>History</h2>
          <section className="panel">
            <ul className="exc-list">
              {grouped.history.slice(0, 50).map(({ e, phase }) => (
                <ExceptionRow key={e.id} e={e} phase={phase} canApprove={canApprove} busy={false} onDecide={decide} history />
              ))}
            </ul>
          </section>
        </>
      )}
    </AppShell>
  );
}

function ExceptionRow({
  e, phase, canApprove, busy, onDecide, history,
}: {
  e: PolicyException;
  phase: Phase;
  canApprove: boolean;
  busy: boolean;
  onDecide: (e: PolicyException, a: 'approve' | 'reject' | 'cancel') => void;
  history?: boolean;
}) {
  const meta = PHASE_META[phase];
  return (
    <li className="exc-row">
      <div className="exc-main">
        <div className="exc-top">
          <span className={meta.cls}>{meta.label}</span>
          <span className="exc-type">{EXCEPTION_TYPE_LABEL[e.type]}</span>
          <span className="exc-scope">
            {e.scope === 'department' ? 'Department' : 'Device'}: <b>{e.targetName ?? e.targetId}</b>
          </span>
        </div>
        <div className="exc-when">{fmtWindow(e.startAt, e.endAt)}</div>
        {e.reason && <div className="exc-reason">“{e.reason}”</div>}
        <div className="exc-meta">
          {e.requestedBy ? <>Requested by {e.requestedBy} · {fmtRelative(e.requestedAt)}</> : fmtRelative(e.requestedAt)}
          {e.resolvedBy && <> · {phase === 'rejected' ? 'rejected' : 'decided'} by {e.resolvedBy}</>}
          {e.decisionNote && <> · “{e.decisionNote}”</>}
        </div>
      </div>
      {!history && (
        <div className="exc-actions">
          {phase === 'pending' && canApprove && (
            <>
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => onDecide(e, 'approve')}>
                {busy ? '…' : 'Approve'}
              </button>
              <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => onDecide(e, 'reject')}>
                {busy ? '…' : 'Reject'}
              </button>
            </>
          )}
          {(phase === 'pending' || phase === 'scheduled' || phase === 'active') && (
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDecide(e, 'cancel')}>
              {phase === 'active' ? 'End now' : 'Cancel'}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function RequestForm({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const [scope, setScope] = useState<ExceptionScope>('department');
  const [type, setType] = useState<ExceptionType>('internet');
  const [depts, setDepts] = useState<Bucket[]>([]);
  const [devices, setDevices] = useState<DeviceView[]>([]);
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const now = Date.now();
  const [start, setStart] = useState(toLocalInput(now + 5 * 60000));
  const [end, setEnd] = useState(toLocalInput(now + 3 * 3600000));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listGroups().then((g) => setDepts(g.filter((b) => b.id != null))).catch(() => undefined);
    searchDevices({ pageSize: 500 }).then((r) => setDevices(r.devices.items)).catch(() => undefined);
  }, []);

  // Reset the chosen target whenever the scope flips, so a dept id can't leak into device scope.
  useEffect(() => { setTargetId(''); }, [scope]);

  async function submit() {
    const startAt = fromLocalInput(start);
    const endAt = fromLocalInput(end);
    if (!targetId) { toast.push('err', 'Pick a target', `Choose a ${scope}.`); return; }
    if (!reason.trim()) { toast.push('err', 'Add a reason', 'Say why the exception is needed.'); return; }
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt) {
      toast.push('err', 'Check the window', 'The end must be after the start.'); return;
    }
    const body: NewException = { scope, targetId, type, reason: reason.trim(), startAt, endAt };
    setSaving(true);
    try {
      await createException(body);
      onCreated();
    } catch (err) {
      toast.push('err', 'Could not send request', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel exc-form">
      <div className="exc-form-grid">
        <label className="exc-field">
          <span>For</span>
          <div className="seg">
            <button className={scope === 'department' ? 'on' : ''} onClick={() => setScope('department')} type="button">Department</button>
            <button className={scope === 'device' ? 'on' : ''} onClick={() => setScope('device')} type="button">One device</button>
          </div>
        </label>

        <label className="exc-field">
          <span>{scope === 'department' ? 'Department' : 'Device'}</span>
          <select className="input" value={targetId} onChange={(ev) => setTargetId(ev.target.value)}>
            <option value="">Select…</option>
            {scope === 'department'
              ? depts.map((d) => <option key={d.id} value={String(d.id)}>{d.name}</option>)
              : devices.map((d) => (
                  <option key={d.id} value={d.number}>
                    {d.description ? `${d.description} (${d.number})` : d.number}
                  </option>
                ))}
          </select>
        </label>

        <label className="exc-field">
          <span>Exception</span>
          <select className="input" value={type} onChange={(ev) => setType(ev.target.value as ExceptionType)}>
            <option value="internet">Allow internet</option>
            <option value="apps">Unblock blocked apps</option>
            <option value="contentFilter">Relax content filter</option>
          </select>
        </label>

        <label className="exc-field">
          <span>From</span>
          <input className="input" type="datetime-local" value={start} onChange={(ev) => setStart(ev.target.value)} />
        </label>

        <label className="exc-field">
          <span>Until</span>
          <input className="input" type="datetime-local" value={end} onChange={(ev) => setEnd(ev.target.value)} />
        </label>

        <label className="exc-field exc-field-wide">
          <span>Reason</span>
          <input className="input" type="text" placeholder="e.g. Janmashtami celebration — calls to family" value={reason} onChange={(ev) => setReason(ev.target.value)} maxLength={200} />
        </label>
      </div>
      <div className="exc-form-actions">
        <button className="btn btn-ghost" type="button" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn btn-primary" type="button" onClick={submit} disabled={saving}>
          {saving ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </section>
  );
}
