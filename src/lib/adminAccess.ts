export const BOOTSTRAP_ADMIN_UID = 'GPKoi6Urg4gAHDsqyH4ohwrtgCn1';
export const BOOTSTRAP_ADMIN_EMAIL = 'akashrana1736@gmail.com';

export interface AdminAccessConfig {
  isCustomConfigured: boolean;
  primaryAdminEmail: string;
  primaryAdminUid: string;
  previousAdminEmail: string;
  previousAdminUid: string;
  updatedAtMs: number;
}

export const DEFAULT_ADMIN_ACCESS: AdminAccessConfig = {
  isCustomConfigured: false,
  primaryAdminEmail: BOOTSTRAP_ADMIN_EMAIL,
  primaryAdminUid: BOOTSTRAP_ADMIN_UID,
  previousAdminEmail: '',
  previousAdminUid: '',
  updatedAtMs: 0,
};

function toMs(val: any): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  return 0;
}

export function sanitizeAdminAccess(raw: any): AdminAccessConfig {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_ADMIN_ACCESS;
  }

  const primaryAdminEmail =
    typeof raw.primaryAdminEmail === 'string' ? raw.primaryAdminEmail.trim().toLowerCase() : '';
  const primaryAdminUid =
    typeof raw.primaryAdminUid === 'string' ? raw.primaryAdminUid.trim() : '';
  const previousAdminEmail =
    typeof raw.previousAdminEmail === 'string' ? raw.previousAdminEmail.trim().toLowerCase() : '';
  const previousAdminUid =
    typeof raw.previousAdminUid === 'string' ? raw.previousAdminUid.trim() : '';

  const hasCustomFields =
    raw.isCustomConfigured === true || Boolean(primaryAdminEmail) || Boolean(primaryAdminUid);

  if (!hasCustomFields) {
    return DEFAULT_ADMIN_ACCESS;
  }

  return {
    isCustomConfigured: true,
    primaryAdminEmail,
    primaryAdminUid,
    previousAdminEmail,
    previousAdminUid,
    updatedAtMs: toMs(raw.updatedAtMs) || toMs(raw.updatedAt),
  };
}

export function isOwnerAdminIdentity(params: {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  adminAccess?: AdminAccessConfig | null;
}): boolean {
  const cleanUid = String(params.uid || '').trim();
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const cfg = params.adminAccess;

  if (!cleanUid && !cleanEmail) return false;

  if (cfg?.isCustomConfigured) {
    const targetEmail = (cfg.primaryAdminEmail || '').trim().toLowerCase();
    const targetUid = (cfg.primaryAdminUid || '').trim();

    if (targetEmail) {
      if (!cleanEmail || cleanEmail !== targetEmail) {
        return false;
      }
      if (targetUid) {
        return !cleanUid || cleanUid === targetUid;
      }
      return true;
    }

    return Boolean(targetUid && cleanUid === targetUid);
  }

  return Boolean(
    (cleanUid && cleanUid === BOOTSTRAP_ADMIN_UID) ||
      (Boolean(params.emailVerified) && cleanEmail === BOOTSTRAP_ADMIN_EMAIL)
  );
}
