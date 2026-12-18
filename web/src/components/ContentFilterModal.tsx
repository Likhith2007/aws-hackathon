import { useState, type CSSProperties } from 'react';
import { useToast } from '../ui/toast';
import type { Bucket } from '../api/groups';
import {
  saveContentFilter,
  removeContentFilter,
  DEFAULT_DNS_HOST,
  type ContentFilterPolicy,
} from '../api/contentFilter';

/**
 * Configure a department's content filter: ON/OFF (kill switch), resolver, Chrome-DoH lock and
 * ADB block. Shared by the Departments list and the Department detail hub. Saving pushes to every
 * device in the department immediately (server-side asserter).
 */
export function ContentFilterModal({
  bucket,
  existing,
  deviceCount,
  onClose,
  onSaved,
}: {
  bucket: Bucket;
  existing: ContentFilterPolicy | null;
  deviceCount: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [dnsHost, setDnsHost] = useState(existing?.dnsHost ?? DEFAULT_DNS_HOST);
  const [chromeDohOff, setChromeDohOff] = useState(existing?.chromeDohOff ?? true);
  const [blockDebugging, setBlockDebugging] = useState(existing?.blockDebugging ?? false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!dnsHost.trim()) {
      toast.push('err', 'Resolver required', 'Enter the DNS resolver host.');
      return;
    }
    setBusy(true);
    try {
      await saveContentFilter({
        groupId: bucket.id!,
        enabled,
        dnsHost: dnsHost.trim(),
        chromeDohOff,
        blockDebugging,
      });
      toast.push(
        'ok',
        enabled ? 'Vscalar applied' : 'Vscalar disabled (kill switch)',
        enabled
          ? `Pushing to ${deviceCount} device(s) in "${bucket.name}".`
          : `Un-filtering ${deviceCount} device(s) in "${bucket.name}".`,
      );
      onSaved();
    } catch (e) {
      toast.push('err', 'Save failed', (e as Error).message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove Vscalar from "${bucket.name}"? Devices will be un-filtered.`)) return;
    setBusy(true);
    try {
      await removeContentFilter(bucket.id!);
      toast.push('ok', 'Vscalar removed', bucket.name);
      onSaved();
    } catch (e) {
      toast.push('err', 'Remove failed', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
        <h2>Vscalar — {bucket.name}</h2>

        <div className="field">
          <label>Status</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className={enabled ? 'btn btn-success' : 'btn btn-ghost'} style={{ flex: 1 }}
                    onClick={() => setEnabled(true)} type="button">● ON — filter active</button>
            <button className={!enabled ? 'btn btn-danger' : 'btn btn-ghost'} style={{ flex: 1 }}
                    onClick={() => setEnabled(false)} type="button">○ OFF — kill switch</button>
          </div>
          <p style={{ fontSize: 12, color: 'var(--muted, #8a93a6)', margin: '6px 0 0' }}>
            OFF instantly un-filters every device in this department (Private DNS back to automatic,
            restrictions cleared). Use it to recover a phone or during troubleshooting.
          </p>
        </div>

        <div className="field">
          <label>DNS resolver (host)</label>
          <input className="input" value={dnsHost} onChange={(e) => setDnsHost(e.target.value)}
                 placeholder={DEFAULT_DNS_HOST} disabled={!enabled} />
          <p style={{ fontSize: 12, color: 'var(--muted, #8a93a6)', margin: '4px 0 0' }}>
            Default is your AdGuard Home + HaGeZi resolver. Change it to point the department at a
            different filtering DNS.
          </p>
        </div>

        <label style={cfCheck}>
          <input type="checkbox" checked={chromeDohOff} disabled={!enabled}
                 onChange={(e) => setChromeDohOff(e.target.checked)} />
          <span>
            <strong>Lock Chrome Secure DNS off</strong>
            <br /><span style={{ fontSize: 12, color: 'var(--muted, #8a93a6)' }}>
              Stops Chrome tunnelling DNS past the filter. Required — without it porn sites leak in Chrome.
            </span>
          </span>
        </label>

        <label style={cfCheck}>
          <input type="checkbox" checked={blockDebugging} disabled={!enabled}
                 onChange={(e) => setBlockDebugging(e.target.checked)} />
          <span>
            <strong>Block ADB / developer options</strong>
            <br /><span style={{ fontSize: 12, color: '#e5a23d' }}>
              Apply last — this also cuts off your own USB-debugging access to these phones.
            </span>
          </span>
        </label>

        {enabled && (
          <div style={cfNote}>
            Turning ON also <strong>locks Private DNS</strong> (users can't change it),
            <strong> blocks other browsers</strong> (Chrome only) and blocks VPN / safe-boot /
            add-user. Re-applied automatically every 30&nbsp;min and to new phones that join the department.
            SafeSearch &amp; YouTube Restricted Mode are enforced at the resolver for all departments.
          </div>
        )}

        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <span>
            {existing && (
              <button className="btn btn-danger btn-ghost" disabled={busy} onClick={() => void remove()}>
                Remove filter
              </button>
            )}
          </span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Applying…' : enabled ? `Save & apply to ${deviceCount} device(s)` : 'Save (kill switch)'}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}

const cfCheck: CSSProperties = {
  display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 0', cursor: 'pointer',
};
const cfNote: CSSProperties = {
  background: 'var(--panel-2, rgba(46,194,126,0.08))',
  border: '1px solid var(--border, #2a3242)',
  borderRadius: 8, padding: '10px 12px', fontSize: 12, lineHeight: 1.5,
  color: 'var(--muted, #8a93a6)', margin: '6px 0 2px',
};
