import { createHash, createHmac } from 'node:crypto';
import { deliveryRpc, mailEnabled } from './launchDelivery';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');

function openingMessage(id) {
  // Only the digest reaches the ledger. Retry the exact same withdrawal link
  // for a job even when the first provider response never reached us.
  const token = createHmac('sha256', process.env.BUYER_OPENING_LINK_KEY)
    .update('buyer-opening-v1/' + id).digest('base64url');
  const link = 'https://flightsales.com.au/api/buyer-alerts?manage=1#unsubscribe=' + token;
  const message = {
    from: process.env.EMAIL_FROM,
    reply_to: process.env.EMAIL_REPLY_TO,
    subject: 'The FlightSales aircraft marketplace is open',
    text: [
      'FlightSales Australia', '',
      'The FlightSales marketplace is open. Browse aircraft for sale and contact sellers directly.',
      'https://flightsales.com.au/buy', '',
      'You confirmed a request for this one opening email. You haven’t been added to a mailing list.',
      'Unsubscribe or block future requests for this alert at any time.',
      link, '',
      'For help or to unsubscribe by email, reply to this message.',
      'FlightSales · flightsales.com.au',
    ].join('\n'),
  };
  return { message, withdrawal: sha256(token), payload_hash: sha256(JSON.stringify(message)) };
}

// Keep opening recipients out of the general email_log. There is one network
// attempt per lease. A retry always rechecks current approval and suppression.
async function handOff(id, message, recipient) {
  if (typeof recipient !== 'string' || recipient.length > 254 ||
      !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient)) return null;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6000),
      headers: {
        'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Idempotency-Key': 'buyer-opening-' + id,
      },
      body: JSON.stringify({ ...message, to: [recipient] }),
    });
    if (!response.ok) return null;
    const receipt = (await response.json())?.id;
    return typeof receipt === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(receipt) ? receipt : null;
  } catch {
    return null;
  }
}

export async function runBuyerOpening(db, now, stats) {
  if (!mailEnabled('BUYER_OPENING_ENABLED')) return { disabled: true };
  const build_sha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (!/^[0-9a-f]{40}$/.test(build_sha || '') ||
      !/^[a-zA-Z0-9_-]{43}$/.test(process.env.BUYER_OPENING_LINK_KEY || '')) {
    throw new Error('Buyer delivery unavailable');
  }
  const totals = { skipped: 0, held: 0 };
  while (stats.walked < 20 && Date.now() - now.getTime() < 35000) {
    const job = await deliveryRpc(db, 'fs_claim_buyer_opening', { build_sha });
    if (job === null) return totals;
    if (job.state === 'blocked') { stats.failed++; return { ...totals, blocked: true }; }
    stats.walked++;
    if (job.state === 'held') { totals.held++; stats.failed++; continue; }
    if (job.state !== 'leased' || !uuid.test(job.id) || !uuid.test(job.lease)) throw new Error('Invalid claim');
    const lease = { job_id: job.id, lease_id: job.lease };
    const { message, withdrawal, payload_hash } = openingMessage(job.id);
    const ready = await deliveryRpc(db, 'fs_prepare_buyer_opening', {
      ...lease, build_sha, withdrawal, payload_hash,
    });
    if (ready.state === 'skipped') { totals.skipped++; continue; }
    if (ready.state === 'held') { totals.held++; stats.failed++; return totals; }
    if (ready.state !== 'ready') { stats.failed++; return { ...totals, blocked: true }; }
    const receipt = await handOff(job.id, message, ready.recipient);
    const recorded = await deliveryRpc(db, 'fs_finish_buyer_opening', { ...lease, receipt });
    if (!receipt || recorded !== true) { stats.failed++; return totals; }
    stats.sent++;
    if (stats.walked < 20) await new Promise(resolve => setTimeout(resolve, 1000));
  }
  return { ...totals, limitReached: true };
}
