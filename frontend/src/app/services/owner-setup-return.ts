/** Presentation context only. Server ownership and connection proof remain authoritative. */
export function ownerSetupReturn(owner: string | null | undefined): boolean {
  if (!owner) return false;
  try {
    const marker = JSON.parse(sessionStorage.getItem('keepintax.setup.return') || 'null');
    return marker?.owner === owner && typeof marker.business === 'string' &&
      typeof marker.path === 'string' && /^\/(?!\/)/.test(marker.path) &&
      !/[\\\r\n]/.test(marker.path) && !marker.path.startsWith('/billing');
  } catch { return false; }
}
