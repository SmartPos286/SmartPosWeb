export interface EnabledLicenseEntry {
  id: string;
  key: string;
  planName: string;
  licenseType: 'PRO_LIFETIME' | 'STANDARD';
  description: string;
  patternHint: string;
}

/**
 * Las licencias se validan exclusivamente contra Firestore (`account_licenses`).
 * No se permiten claves ni patrones fijos en el cliente.
 */
export const ENABLED_SUBSCRIPTION_KEYS: EnabledLicenseEntry[] = [];

export function validateSubscriptionKey(rawKey: string): {
  valid: boolean;
  licenseType: 'PRO_LIFETIME' | 'STANDARD' | null;
  normalizedKey: string;
} {
  return {
    valid: false,
    licenseType: null,
    normalizedKey: rawKey.trim(),
  };
}
