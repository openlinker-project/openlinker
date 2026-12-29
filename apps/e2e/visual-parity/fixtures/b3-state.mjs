/** Stateful /v1 fixtures for a b3 entry: the documents answer changes after the size-change POST, like the real API. */
import { benchFixtures } from './bench.mjs';
import { b3Documents, b3Parcel } from './b3.mjs';
import { works } from './mock-data.mjs';
import { scene } from './bench-b1.mjs';

export function b3Fixtures(role, sim, state = {}) {
  const f = benchFixtures({ role, kind: 'closed' });
  // The queue, packers and counters come from slice b1's fixtures, which already match the mock's queue.
  const q = scene(role);
  for (const k of ['/bench/work', '/users/packers', '/bench/metrics', '/bench/work/packed-today', '/bench/unlabelled-parcels', '/connections']) f[k] = q[k];
  const st = { replaced: false, voided: null };
  const merged = { ...sim, ...state };
  f.__labelImage = () => (st.replaced ? 'inpost-a.png' : 'inpost-b.png');
  f['/bench/work/1/parcel'] = () => b3Parcel(merged);
  f['/bench/work/1/documents'] = () => {
    const d = b3Documents(merged, role);
    if (st.replaced) {
      d.label = { ...d.label, trackingNumber: '602222486611042019177606', parcel: { ...(d.label.parcel ?? {}), template: 'small' } };
    }
    if (st.voided) d.label = { ...d.label, state: 'voided', voidState: st.voided, trackingNumber: null };
    return d;
  };
  if (state.replace) {
    const refusal = { handedOver: 'already-handed-over', cannotCancel: 'cannot-cancel', adapterUnresolved: 'adapter-unresolved', recipientUnavailable: 'recipient-unavailable', replaceInProgress: 'replace-in-progress', parcelCompleted: 'parcel-completed', sizeUnknown: 'parcel-size-unknown', unknown: 'unknown' }[state.replace];
    f['POST /bench/work/1/label/replace'] = async () => {
      await new Promise((r) => setTimeout(r, 1500));
      if (refusal) return { __status: 409, __body: { reason: refusal, message: 'refused' } };
      if (state.replace === 'sizeUnknown' && false) return {};
      if (state.replace === 'voided') { st.voided = 'confirmed'; return { outcome: 'cancelled-not-replaced', voidState: 'confirmed', keptTemplate: null, reason: null }; }
      if (state.replace === 'doubt') { st.voided = 'in-doubt'; return { outcome: 'cancelled-not-replaced', voidState: 'in-doubt', keptTemplate: null, reason: null }; }
      st.replaced = true;
      return { outcome: 'replaced', voidState: 'confirmed', keptTemplate: 'small', reason: null };
    };
  }
  if (merged.receipt === 'linkWait') f['/bench/work/1/documents/receipt'] = () => new Promise(() => {});
  if (merged.receipt === 'linkFail') f['/bench/work/1/documents/receipt'] = () => ({ __status: 500 });
  void works;
  return f;
}
