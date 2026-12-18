import { useCallback, useEffect, useState } from 'react';
import {
  ACTION_TEMPLATES, type CommandTemplateExt, queueCommand, getDeviceState,
  listCommandHistory, forceSync, type DeviceState, type CommandHistoryItem,
} from '../api/commands';
import { describeCommand } from '../api/commandLabels';
import { useToast } from '../ui/toast';
import { KioskEnterModal } from './KioskEnterModal';

type Device = { number: string };

const GROUPS: Array<{ id: 'safe' | 'disruptive' | 'destructive'; title: string }> = [
  { id: 'safe', title: 'Actions' },
  { id: 'disruptive', title: 'Disruptive' },
  { id: 'destructive', title: 'Destructive' },
];

// Per-action record of the last command issued for it on a given device: the command id (to look
// its live status up in the device's command history) and the last status we saw. Remembered
// per-device so the buttons keep their state across reloads — a quick "what have I run on this
// device, and did it land?" cue. localStorage is a per-viewer convenience, so every access is guarded.
interface IssuedInfo {
  id: number | string;
  status: string; // pending | delivered | done | failed | unsupported | expired
}
type IssuedMap = Record<string, IssuedInfo>;

const opsKey = (deviceNumber: string) => `mdmesh.ops.${deviceNumber}`;

function loadIssued(deviceNumber: string): IssuedMap {
  try {
    const raw = localStorage.getItem(opsKey(deviceNumber));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    // Back-compat: an older build stored a bare string[] of issued keys (no status).
    if (Array.isArray(parsed)) {
      return Object.fromEntries((parsed as string[]).map((k) => [k, { id: '', status: 'done' }]));
    }
    return parsed as IssuedMap;
  } catch {
    return {};
  }
}

function saveIssued(deviceNumber: string, map: IssuedMap) {
  try {
    localStorage.setItem(opsKey(deviceNumber), JSON.stringify(map));
  } catch {
    /* storage may be unavailable; non-fatal */
  }
}

const TERMINAL_OK = 'done';
const TERMINAL_BAD = new Set(['failed', 'unsupported', 'expired']);

/** Visual class + prefix for an action button given its last command status (if any). */
function statusVisual(status: string | undefined, danger: boolean): { cls: string; mark: string } {
  if (status === TERMINAL_OK) return { cls: 'btn-success', mark: '✓ ' };
  if (status && TERMINAL_BAD.has(status)) return { cls: 'btn-danger', mark: '✕ ' };
  if (status) return { cls: 'btn-pending', mark: '⏳ ' }; // pending / delivered / accepted …
  return { cls: danger ? 'btn-danger' : '', mark: '' };
}

export function ActionConsole({ device }: { device: Device }) {
  const toast = useToast();
  const [state, setState] = useState<DeviceState | null>(null);
  const [history, setHistory] = useState<CommandHistoryItem[]>([]);
  const [active, setActive] = useState<CommandTemplateExt | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [kioskOpen, setKioskOpen] = useState(false);
  // Last command issued per action on THIS device → drives each button's live status colour.
  const [issued, setIssued] = useState<IssuedMap>(() => loadIssued(device.number));

  // Reload when switching to a different device.
  useEffect(() => { setIssued(loadIssued(device.number)); }, [device.number]);

  const clearIssued = useCallback(() => {
    setIssued({});
    try { localStorage.removeItem(opsKey(device.number)); } catch { /* non-fatal */ }
  }, [device.number]);

  const refresh = useCallback(async () => {
    const [st, hist] = await Promise.all([
      getDeviceState(device.number).catch(() => null),
      listCommandHistory(device.number).catch(() => []),
    ]);
    setState(st);
    setHistory(hist);
    // Reconcile each tracked action's status from the live command history (pending → done/failed).
    setIssued((prev) => {
      let changed = false;
      const next: IssuedMap = { ...prev };
      for (const [key, info] of Object.entries(prev)) {
        if (!info.id) continue;
        const h = hist.find((x) => String(x.id) === String(info.id));
        if (h && h.status && h.status !== info.status) {
          next[key] = { ...info, status: h.status };
          changed = true;
        }
      }
      if (changed) saveIssued(device.number, next);
      return changed ? next : prev;
    });
  }, [device.number]);

  useEffect(() => {
    let on = true;
    let t: ReturnType<typeof setTimeout>;
    // Light UI poll of server-side state — self-scheduling so slow responses can't overlap.
    const loop = async () => {
      await refresh();
      if (!on) return;
      t = setTimeout(() => void loop(), 5000);
    };
    void loop();
    return () => { on = false; clearTimeout(t); };
  }, [refresh]);

  function start(t: CommandTemplateExt) {
    setActive(t);
    setValues({});
    setConfirmText('');
  }

  async function send(t: CommandTemplateExt, values: Record<string, string>) {
    setBusy(true);
    try {
      const req = t.build ? t.build(values) : t.request;
      const res = await queueCommand(device.number, req);
      const id = (res?.id as number | string | undefined) ?? '';
      toast.push('ok', `${t.label} queued`, id ? `Command ${id}` : '');
      // Track this issuance so the button reflects the command's live status (pending → done/failed).
      setIssued((prev) => {
        const next: IssuedMap = {
          ...prev,
          [t.key]: { id, status: id ? 'pending' : 'done' },
        };
        saveIssued(device.number, next);
        return next;
      });
      await forceSync(device.number).catch(() => undefined); // nudge (no-op until MQTT lands)
      await refresh();
    } catch (e) {
      toast.push('err', `${t.label} failed`, e instanceof Error ? e.message : '');
    } finally {
      setBusy(false);
    }
  }

  const needsModal = (t: CommandTemplateExt) =>
    (t.params && t.params.length > 0) || !!t.confirm;

  async function onClick(t: CommandTemplateExt) {
    if (t.key === 'kiosk-enter') { setKioskOpen(true); return; }
    if (needsModal(t)) { start(t); return; }
    await send(t, {});
  }

  async function confirmAndSend() {
    if (!active) return;
    const t = active;
    setActive(null);
    await send(t, values);
  }

  const canSend =
    !active ? false
    : active.confirm === 'type-to-confirm' ? confirmText === 'WIPE'
    : active.params?.some((p) => p.required && !values[p.key]) ? false
    : true;

  return (
    <div className="panel panel-embedded">
      <div className="panel-head">
        <h2 className="panel-title">Device control</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            className="btn btn-ghost"
            disabled={busy || Object.keys(issued).length === 0}
            title="Reset the status colours for this device"
            onClick={clearIssued}
          >
            Clear
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() => { void forceSync(device.number).then(refresh).catch(() => undefined); }}
          >
            Sync now
          </button>
        </div>
      </div>

      <DeviceStatePanel state={state} />

      {GROUPS.map((g) => (
        <section key={g.id} className="action-group">
          <h3 className="action-group-title">{g.title}</h3>
          <div className="action-grid">
            {ACTION_TEMPLATES.filter((t) => (t.group ?? 'safe') === g.id).map((t) => {
              const info = issued[t.key];
              const { cls, mark } = statusVisual(info?.status, !!t.danger);
              const tip = info ? `${t.description} — last command: ${info.status}` : t.description;
              return (
                <button
                  key={t.key}
                  className={`btn ${cls}`}
                  disabled={busy}
                  title={tip}
                  onClick={() => { void onClick(t); }}
                >
                  {mark}{t.label}
                </button>
              );
            })}
          </div>
        </section>
      ))}

      <CommandTimeline items={history} />

      {kioskOpen && (
        <KioskEnterModal
          device={device}
          onClose={() => setKioskOpen(false)}
          onQueued={() => { void refresh(); }}
        />
      )}

      {active && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal">
            <h3>{active.label}</h3>
            <p className="muted">{active.description}</p>
            {active.params?.map((p) => (
              <label key={p.key} className="field">
                <span>{p.label}</span>
                <input
                  type={p.kind === 'password' ? 'password' : p.kind === 'number' ? 'number' : 'text'}
                  placeholder={p.placeholder}
                  value={values[p.key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [p.key]: e.target.value }))}
                />
              </label>
            ))}
            {active.confirm === 'type-to-confirm' && (
              <label className="field">
                <span>Type <strong>WIPE</strong> to confirm</span>
                <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
              </label>
            )}
            <div className="modal-actions">
              <button className="btn" disabled={busy} onClick={() => setActive(null)}>Cancel</button>
              <button
                className={`btn ${active.danger ? 'btn-danger' : 'btn-primary'}`}
                disabled={busy || !canSend}
                onClick={() => { void confirmAndSend(); }}
              >
                {active.danger ? 'Confirm' : 'Send'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function powerLabel(mode?: string | null): string {
  if (mode === 'alwaysOn') return 'Always-on';
  if (mode === 'adaptive') return 'Battery-saver';
  return '—';
}

function DeviceStatePanel({ state }: { state: DeviceState | null }) {
  if (!state) return <p className="muted">No state reported yet.</p>;
  const seen = state.updatedAt ? new Date(state.updatedAt).toLocaleTimeString() : '—';
  return (
    <dl className="state-grid">
      <div><dt>Battery</dt><dd>{state.battery < 0 ? '—' : `${state.battery}%`}{state.charging ? ' ⚡' : ''}</dd></div>
      <div><dt>Screen</dt><dd>{state.locked ? 'Locked' : 'Unlocked'}</dd></div>
      <div><dt>Kiosk</dt><dd>{state.kioskActive ? 'Active' : 'Off'}</dd></div>
      <div><dt>Android</dt><dd>{state.androidRelease || '—'}</dd></div>
      <div><dt>Agent</dt><dd>{state.agentVersion || '—'}</dd></div>
      <div><dt>Connectivity</dt><dd>{powerLabel(state.powerMode)}</dd></div>
      <div><dt>State as of</dt><dd>{seen}</dd></div>
    </dl>
  );
}

function CommandTimeline({ items }: { items: CommandHistoryItem[] }) {
  if (!items.length) return null;
  return (
    <section className="timeline">
      <h3 className="action-group-title">Recent commands</h3>
      <ul>
        {items.map((c) => (
          <li key={String(c.id)} className={`timeline-item status-${c.status}`}>
            <span className="t-type" title={c.type}>{describeCommand(c)}</span>
            <span className={`t-status status-${c.status}`}>{c.status}</span>
            {c.detail && <CommandDetail text={c.detail} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

const DETAIL_LIMIT = 160;

function CommandDetail({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= DETAIL_LIMIT) return <span className="t-detail">{text}</span>;
  return (
    <span className={`t-detail ${open ? 'open' : 'clamped'}`}>
      {open ? text : `${text.slice(0, DETAIL_LIMIT)}…`}
      <button type="button" className="t-more" onClick={() => setOpen((v) => !v)}>
        {open ? 'show less' : 'show more'}
      </button>
    </span>
  );
}
