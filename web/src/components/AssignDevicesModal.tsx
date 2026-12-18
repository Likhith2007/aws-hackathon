import { useMemo, useState, type CSSProperties } from 'react';
import { useToast } from '../ui/toast';
import { setDevicesBucket, type Bucket } from '../api/groups';
import type { LookupItem } from '../api/users';
import type { DeviceView } from '../api/devices';

/**
 * Add / remove devices for a department (device group). Shared by the Departments list and the
 * Department detail hub. `bucket` is a department; the picker pre-checks its current members.
 */
export function AssignDevicesModal({
  bucket,
  devices,
  onClose,
  onSaved,
}: {
  bucket: Bucket;
  devices: DeviceView[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const initiallyIn = useMemo(
    () => new Set(devices.filter((d) => (d.groups ?? []).some((g) => g.id === bucket.id)).map((d) => d.id)),
    [devices, bucket.id],
  );
  const [selected, setSelected] = useState<Set<number>>(() => new Set(initiallyIn));

  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });

  const shown = devices.filter((d) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return (d.description ?? '').toLowerCase().includes(q) || d.number.toLowerCase().includes(q);
  });

  const save = async () => {
    const toAdd = [...selected].filter((id) => !initiallyIn.has(id));
    const toRemove = [...initiallyIn].filter((id) => !selected.has(id));
    setBusy(true);
    try {
      const lk: LookupItem = { id: bucket.id!, name: bucket.name };
      if (toAdd.length) await setDevicesBucket(toAdd, lk, 'set');
      if (toRemove.length) await setDevicesBucket(toRemove, lk, 'clear');
      toast.push('ok', 'Department updated',
        `${toAdd.length} added, ${toRemove.length} removed in "${bucket.name}".`);
      onSaved();
    } catch (e) {
      toast.push('err', 'Update failed', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <h2>Assign devices — {bucket.name}</h2>
        <div className="field">
          <input className="input" placeholder="Filter devices…" value={filter}
                 onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div style={{ maxHeight: 340, overflow: 'auto', border: '1px solid var(--border, #2a3242)', borderRadius: 8 }}>
          {shown.length === 0 ? (
            <div className="empty" style={{ padding: 20 }}>No devices.</div>
          ) : (
            shown.map((d) => (
              <label key={d.id} style={deviceRow}>
                <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggle(d.id)} />
                <span style={{ flex: 1 }}>{d.description || d.number}</span>
                <span style={{ color: 'var(--muted, #8a93a6)', fontSize: 12 }}>{d.number}</span>
              </label>
            ))
          )}
        </div>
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

const deviceRow: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  padding: '8px 12px',
  borderBottom: '1px solid var(--border, #222a38)',
  cursor: 'pointer',
};
