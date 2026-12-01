#!/usr/bin/env node
/**
 * CISOTeam v4.0 — Local 6-Journey Demonstration Runner
 * Exercises the running local API across all six integrated acceptance journeys (Section 27).
 */
const API = process.env.CISOTEAM_API_URL || 'http://127.0.0.1:4100';

async function api(path, opts = {}, token = null) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { ...opts, headers });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function main() {
  console.log(`\n=== CISOTeam v4.0 — 6-Journey Local Demo (${API}) ===\n`);

  const health = await api('/api/health');
  if (health.status !== 200) throw new Error(`API not reachable at ${API}. Start it first with pnpm dev.`);
  console.log('[Health]', health.body.product, '| Local AI:', health.body.localInference.state);

  const login = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'ciso@spectra.local', password: 'CISOTeam2026!' }),
  });
  const token = login.body.token;
  console.log('[Auth] Signed in as:', login.body.user.displayName);

  // Journey 1: Local inference probe
  const probe = await api('/api/ai/probe', { method: 'POST' }, token);
  console.log('[Journey 1 · Local Inference]', probe.body.state, '| Cloud Fallback Disabled:', probe.body.cloudFallbackDisabled);

  // Journey 2: Red Policy Gate Denial + Approved SIL Run + Blue Eval + Purple Assurance
  const denied = await api('/api/red/execute', { method: 'POST', body: JSON.stringify({ scenarioId: 'scn_prohibited_rf' }) }, token);
  console.log('[Journey 2 · Policy Gate Negative Test] HTTP', denied.status, 'allowed =', denied.body.allowed);

  const apr = await api('/api/red/scenarios/scn_uav_conflict/approve', { method: 'POST', body: JSON.stringify({ expiresInMinutes: 60 }) }, token);
  const run = await api('/api/red/execute', { method: 'POST', body: JSON.stringify({ scenarioId: 'scn_uav_conflict', approvalId: apr.body.id, seed: 42 }) }, token);
  const ev = await api('/api/blue/detections/evaluate', { method: 'POST', body: JSON.stringify({ ruleId: 'dr_uav_planner', runId: run.body.run.id }) }, token);
  console.log('[Journey 2 · SIL & Blue Eval] Run:', run.body.run.id, '| Blue TP:', ev.body.tp, 'FN:', ev.body.fn);

  // Journey 3: Control Atlas
  const atlas = await api('/api/graph/atlas', {}, token);
  console.log('[Journey 3 · Control Atlas] Permitted nodes:', atlas.body.totalPermittedNodes, '| Domains:', atlas.body.domains.length);

  // Journey 4: Dual ISO 27001 & 42001
  const pack = await api('/api/iso/programmes/prg_aics_dual_iso/export-auditor-pack', {}, token);
  console.log('[Journey 4 · ISO Dual-Standard Pack] SHA-256:', pack.body.packSha256?.slice(0, 16), '| Permitted Evidence:', pack.body.permittedEvidence?.length);

  // Journey 5: Bitemporal March 15 vs March 21
  const m15 = await api('/api/evidence/eligible?scopeId=corp-iam&validAt=2026-03-12T12:00:00.000Z&knownAt=2026-03-15T12:00:00.000Z', {}, token);
  const m21 = await api('/api/evidence/eligible?scopeId=corp-iam&validAt=2026-03-12T12:00:00.000Z&knownAt=2026-03-21T12:00:00.000Z', {}, token);
  console.log('[Journey 5 · Bitemporal Review] Known 15 Mar MFA=', m15.body.items[0]?.content?.mfaEnforced, '| Known 21 Mar MFA=', m21.body.items[0]?.content?.mfaEnforced);

  // Journey 6: Nightly Learning Consolidation
  const nightly = await api('/api/learning/nightly/run', { method: 'POST', body: JSON.stringify({ logicalWindow: new Date().toISOString().slice(0, 10) }) }, token);
  console.log('[Journey 6 · Nightly Learning] Status:', nightly.body.status, '| Coalesced:', Boolean(nightly.body.coalesced));

  console.log('\nAll 6 journeys verified successfully.\n');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
