// Standing consent may predate banking. Only a successfully queued Start click
// counts, for the exact Firebase UID, with no expiry or process-local fallback.
export const hasStartReceipt = (owner: 'agent_auto_preferences.owner_uid' | 'pref.owner_uid' | 's.userId') => `EXISTS (SELECT 1 FROM agent_auto_audit_events a
  WHERE a.owner_uid=${owner}
    AND BINARY a.owner_uid=BINARY ${owner}
    AND a.event='queued' AND a.outcome='owner_start')`;

export const ownerStarted = hasStartReceipt('agent_auto_preferences.owner_uid');
