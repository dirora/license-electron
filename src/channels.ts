/** IPC channel names shared by the main process and the preload script. */
export const CH = {
  state: "dirora-license:state",
  check: "dirora-license:check",
  activate: "dirora-license:activate",
  startTrial: "dirora-license:start-trial",
  signIn: "dirora-license:sign-in",
  cancelSignIn: "dirora-license:cancel-sign-in",
  deactivate: "dirora-license:deactivate",
  checkForUpdate: "dirora-license:check-for-update",
  downloadUpdate: "dirora-license:download-update",
  reportUsage: "dirora-license:report-usage",
  saveOfflineRequest: "dirora-license:save-offline-request",
  importOfflineLicence: "dirora-license:import-offline-licence",
  changed: "dirora-license:changed",
  signInCode: "dirora-license:sign-in-code",
} as const;

/** What the renderer sees: never the key or the sign-in secret. */
export interface LicenceView {
  canRun: boolean;
  online: boolean;
  status: string | null; // valid | lapsed | blocked
  reason: string | null;
  licenseType: string | null; // perpetual | subscription | trial
  licenseModel: string | null; // node_locked | floating
  auth: string | null; // key | user
  /** SKU of the licence's current plan; null when the product has none. */
  sku: string | null;
  features: string[];
  updatesUntil: string | null;
  supportUntil: string | null;
  expiresAt: string | null;
  trialDaysLeft: number;
  offline: boolean;
  signedIn: boolean;
  hasLicence: boolean;
  /** The stable API error code of the last failure, if any. */
  errorCode: string | null;
}

/** A failed call as the renderer receives it. */
export interface LicenceResult<T> { ok: boolean; value?: T; errorCode?: string; error?: string }
