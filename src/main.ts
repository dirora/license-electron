/**
 * Dirora licensing for Electron — main process.
 *
 * ```ts
 * import * as electron from "electron";
 * import { createLicensing } from "@dirora/license-electron";
 *
 * const licensing = createLicensing(electron, {
 *   tenant: "your-shop",
 *   publicKeyHex: "79b5…",
 *   productId: "…",                       // trials and sign-in
 *   // or sku: "…" — sign-in by SKU (stays the same when the product is renamed)
 *   buildDate: new Date("2026-11-01T00:00:00Z"),
 * });
 * app.whenReady().then(async () => {
 *   const state = await licensing.check();
 *   if (!state.canRun) showLicenceWindow();
 * });
 * ```
 * In the preload script: `import "@dirora/license-electron/preload";`
 * The renderer then uses `window.diroraLicense`.
 */
import { join } from "node:path";
import { tmpdir } from "node:os";
import { writeFileSync, readFileSync, renameSync } from "node:fs";
import { APIError, Client, type Config, type ManifestRelease, type State, type Token, type UpdateInfo, type Usage } from "@dirora/license";
import { CH, type LicenceResult, type LicenceView } from "./channels.js";

export { CH } from "./channels.js";
export type { LicenceView, LicenceResult } from "./channels.js";

/** The parts of the electron module this package uses. */
export interface ElectronLike {
  app: {
    getPath(name: "userData"): string;
    getVersion(): string;
    on(event: "before-quit", listener: (e: { preventDefault(): void }) => void): unknown;
    quit(): void;
  };
  ipcMain: {
    handle(channel: string, listener: (event: unknown, ...args: any[]) => unknown): void;
  };
  shell: { openExternal(url: string): Promise<void> };
  dialog: {
    showSaveDialog(opts: { defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }): Promise<{ canceled: boolean; filePath?: string }>;
    showOpenDialog(opts: { properties?: string[]; filters?: Array<{ name: string; extensions: string[] }> }): Promise<{ canceled: boolean; filePaths: string[] }>;
  };
  BrowserWindow: { getAllWindows(): Array<{ webContents: { send(channel: string, ...args: unknown[]): void } }> };
}

export interface LicensingOptions extends Omit<Config, "appVersion" | "cachePath"> {
  /** Default: app.getVersion(). */
  appVersion?: string;
  /** Default: <userData>/dirora-licence.json. */
  cachePath?: string;
  /** Open the sign-in page in the browser automatically (default true). */
  openSignInPage?: boolean;
}

export interface Licensing {
  client: Client;
  /** Start-up check; also renews a floating seat. */
  check(): Promise<LicenceView>;
  /** The last known state (no network). */
  view(): LicenceView;
  /** Free a floating seat (done automatically on quit). */
  release(): Promise<void>;
  /** Stop timers and handlers' background work (tests, app shutdown). */
  dispose(): void;
}

function viewOf(state: State | null, client: Client, errorCode: string | null = null): LicenceView {
  const p = state?.token?.payload;
  return {
    canRun: state?.canRun ?? false,
    online: state?.online ?? false,
    status: p?.status ?? null,
    reason: p?.reason ?? null,
    licenseType: p?.license_type ?? null,
    licenseModel: p?.license_model ?? null,
    auth: p?.auth ?? null,
    sku: p?.sku ?? null,
    features: p?.features ?? [],
    updatesUntil: p?.updates_until ?? null,
    supportUntil: p?.support_until ?? null,
    expiresAt: p?.expires_at ?? null,
    trialDaysLeft: state?.token ? state.token.trialDaysLeft(new Date()) : 0,
    offline: p?.offline ?? false,
    signedIn: client.signedIn,
    hasLicence: client.signedIn || client.licenseKey !== "" || !!p,
    errorCode: errorCode ?? (state?.error instanceof APIError ? state.error.code : state?.error ? "network" : null),
  };
}

async function result<T>(fn: () => Promise<T>): Promise<LicenceResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, errorCode: e instanceof APIError ? e.code : "error", error: e instanceof Error ? e.message : String(e) };
  }
}

/** Sets up licensing in the main process and its IPC handlers. */
export function createLicensing(electron: ElectronLike, opts: LicensingOptions): Licensing {
  const { app, ipcMain, shell, dialog, BrowserWindow } = electron;
  const client = new Client({
    ...opts,
    appVersion: opts.appVersion ?? app.getVersion(),
    cachePath: opts.cachePath ?? join(app.getPath("userData"), "dirora-licence.json"),
  });
  let state: State | null = null;
  let renewTimer: ReturnType<typeof setTimeout> | null = null;
  let signInAbort: AbortController | null = null;
  let released = false;

  const broadcast = () => {
    const v = viewOf(state, client);
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send(CH.changed, v);
    return v;
  };

  // A floating seat (or any answer) is renewed when its check-in falls due.
  const schedule = () => {
    if (renewTimer) clearTimeout(renewTimer);
    renewTimer = null;
    const p = state?.token?.payload;
    if (!p || p.offline || !state?.canRun) return;
    const due = Date.parse(p.checkin_after) - Date.now();
    if (Number.isNaN(due)) return;
    renewTimer = setTimeout(() => { void check(); }, Math.max(due, 30_000));
    renewTimer.unref?.();
  };

  const adopt = (tok: Token) => {
    state = { token: tok, canRun: tok.canRun(client.fingerprint, opts.buildDate, new Date()), online: true };
    schedule();
    return broadcast();
  };

  const check = async (): Promise<LicenceView> => {
    state = await client.check();
    schedule();
    return broadcast();
  };

  const release = async () => {
    if (released || state?.token?.payload.license_model !== "floating") return;
    released = true;
    try { await client.release(); } catch { /* the lease expires by itself */ }
  };

  // Free a floating seat before the app quits (once).
  app.on("before-quit", (e) => {
    if (released || state?.token?.payload.license_model !== "floating") return;
    e.preventDefault();
    release().finally(() => app.quit());
  });

  ipcMain.handle(CH.state, () => viewOf(state, client));
  ipcMain.handle(CH.check, () => check());
  ipcMain.handle(CH.activate, (_e, key: string, code?: string) => result(async () => adopt(await client.activate(String(key), code ? String(code) : ""))));
  ipcMain.handle(CH.startTrial, (_e, email?: string) => result(async () => adopt(await client.startTrial(email ? String(email) : ""))));
  ipcMain.handle(CH.signIn, () => result(async () => {
    signInAbort?.abort();
    signInAbort = new AbortController();
    const s = await client.startSignIn();
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send(CH.signInCode, { userCode: s.userCode, verificationUrl: s.verificationUrl });
    if (opts.openSignInPage !== false) await shell.openExternal(s.verificationUrl);
    return adopt(await client.waitForSignIn(s, signInAbort.signal));
  }));
  ipcMain.handle(CH.cancelSignIn, () => { signInAbort?.abort(); signInAbort = null; });
  ipcMain.handle(CH.deactivate, () => result(async () => {
    await client.deactivate();
    state = null;
    schedule();
    return broadcast();
  }));
  // Releases from verified manifests, by file id: the renderer names one,
  // but its checksum always comes from the signed manifest.
  const verifiedReleases = new Map<string, ManifestRelease>();
  ipcMain.handle(CH.checkForUpdate, (_e, channel?: string) => result<UpdateInfo>(async () => {
    const info = await client.checkForUpdate(channel === "beta" ? "beta" : "stable");
    if (info.latest?.file_id) verifiedReleases.set(info.latest.file_id, info.latest);
    return info;
  }));
  // Downloads a release from the signed manifest into a temporary file and
  // returns its path once the SHA-256 matches; installing is up to the app.
  ipcMain.handle(CH.downloadUpdate, (_e, requested: { file_id?: string } | null) => result(async () => {
    const release = verifiedReleases.get(String(requested?.file_id ?? ""));
    if (!release) throw new APIError(0, "release_not_found", "check for updates first");
    const buf = await client.download(release);
    const name = (release.file_name || `update-${release.version}`).replace(/[\\/:*?"<>|]/g, "_");
    const path = join(tmpdir(), name);
    writeFileSync(path + ".part", buf);
    renameSync(path + ".part", path);
    return path;
  }));
  ipcMain.handle(CH.reportUsage, (_e, meter: string, amount?: number, key?: string) =>
    result<Usage>(() => client.reportUsage(String(meter), Number(amount ?? 1), key ? String(key) : "")));
  ipcMain.handle(CH.saveOfflineRequest, (_e, licenseKey: string) => result(async () => {
    const text = client.offlineRequest(String(licenseKey));
    const r = await dialog.showSaveDialog({ defaultPath: "activation-request.req", filters: [{ name: "Activation request", extensions: ["req"] }] });
    if (r.canceled || !r.filePath) return false;
    writeFileSync(r.filePath, text);
    return true;
  }));
  ipcMain.handle(CH.importOfflineLicence, () => result(async () => {
    const r = await dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: "Licence file", extensions: ["lic", "json"] }] });
    if (r.canceled || r.filePaths.length === 0) return viewOf(state, client);
    const tok = client.importOfflineLicence(readFileSync(r.filePaths[0]));
    state = { token: tok, canRun: tok.canRun(client.fingerprint, opts.buildDate, new Date()), online: false };
    schedule();
    return broadcast();
  }));

  return {
    client,
    check,
    view: () => viewOf(state, client),
    release,
    dispose: () => {
      if (renewTimer) clearTimeout(renewTimer);
      signInAbort?.abort();
    },
  };
}
