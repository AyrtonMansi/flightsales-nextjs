import { mailEnabled, sendEmail } from './email';

const events = new Set(['submitted', 'approved', 'rejected', 'reconfirm', 'transferred']);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const receipt = /^[a-zA-Z0-9_-]{1,128}$/;

export { mailEnabled };

export async function deliveryRpc(db, name, args = {}) {
  const { data, error } = await db.rpc(name, args).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error('Delivery database unavailable');
  return data;
}

export async function recipient(db, ownerId, programme) {
  const email = await deliveryRpc(db, 'fs_delivery_recipient', { owner_id: ownerId, programme });
  if (email === null) return null;
  if (!validEmail(email)) throw new Error('Invalid recipient');
  return email;
}

function validEmail(email) {
  return typeof email === 'string' && email.length <= 254 &&
    /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email);
}

async function dispatch(db, job) {
  if (job.state !== 'leased' || !uuid.test(job.id) || !uuid.test(job.lease) ||
      !uuid.test(job.item) || !events.has(job.event) || !validEmail(job.recipient)) {
    throw new Error('Invalid delivery claim');
  }
  // A dropped response can mean a successful hand-off. Always reuse this
  // job's key, including after a lease expires or a receipt write fails.
  const result = await sendEmail({
    to: job.recipient,
    template: 'launch.' + job.event,
    vars: { reference: job.item },
    deliveryKey: 'launch-' + job.id,
  });
  const providerId = result?.ok === true && typeof result.id === 'string' && receipt.test(result.id)
    ? result.id : null;
  const recorded = await deliveryRpc(db, 'fs_finish_launch_delivery', {
    job_id: job.id, lease_id: job.lease, receipt: providerId,
  });
  return recorded === true && providerId !== null;
}

export async function runLaunchDelivery(db, now, stats) {
  if (!mailEnabled('LAUNCH_EMAILS_ENABLED')) return { disabled: true };
  const deadline = now.getTime() + 30000;
  let available = 32;
  let stopped = false;
  let skipped = 0;
  let held = 0;
  async function worker() {
    while (!stopped && available > 0 && Date.now() < deadline) {
      available--;
      try {
        const job = await deliveryRpc(db, 'fs_claim_launch_delivery');
        if (job === null) { stopped = true; return; }
        stats.walked++;
        if (job.state === 'skipped') { skipped++; continue; }
        if (job.state === 'held') { held++; stats.failed++; continue; }
        if (await dispatch(db, job)) stats.sent++;
        else stats.failed++;
        if (stats.failed - held >= 3) stopped = true;
        // Limit simultaneous pressure on the shared sender.
        if (!stopped && available > 0) await new Promise(resolve => setTimeout(resolve, 1000));
      } catch {
        // The outstanding lease remains recoverable. Drain the other worker
        // before responding and do not put provider or database errors in logs.
        stats.failed++;
        stopped = true;
      }
    }
  }
  await Promise.all([worker(), worker()]);
  return { skipped, held, limitReached: !stopped && (available === 0 || Date.now() >= deadline) };
}
