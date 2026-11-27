/**
 * Dirora licensing for Electron — preload script.
 *
 *   import "@dirora/license-electron/preload";
 *
 * exposes `window.diroraLicense` to the renderer (context isolation on):
 * calls go to the main process, which holds the key, the sign-in secret
 * and the network. The renderer never sees either.
 */
import { contextBridge, ipcRenderer } from "electron";
import { CH, type LicenceResult, type LicenceView } from "./channels.js";

const api = {
  state: (): Promise<LicenceView> => ipcRenderer.invoke(CH.state),
  check: (): Promise<LicenceView> => ipcRenderer.invoke(CH.check),
  activate: (key: string, activationCode?: string): Promise<LicenceResult<LicenceView>> => ipcRenderer.invoke(CH.activate, key, activationCode),
  startTrial: (email?: string): Promise<LicenceResult<LicenceView>> => ipcRenderer.invoke(CH.startTrial, email),
  /** Opens the shop's sign-in page and resolves once the person approves. */
  signIn: (): Promise<LicenceResult<LicenceView>> => ipcRenderer.invoke(CH.signIn),
  cancelSignIn: (): Promise<void> => ipcRenderer.invoke(CH.cancelSignIn),
  deactivate: (): Promise<LicenceResult<LicenceView>> => ipcRenderer.invoke(CH.deactivate),
  checkForUpdate: (channel?: "stable" | "beta") => ipcRenderer.invoke(CH.checkForUpdate, channel),
  downloadUpdate: (release: { file_id?: string }): Promise<LicenceResult<string>> => ipcRenderer.invoke(CH.downloadUpdate, release),
  reportUsage: (meter: string, amount?: number, idempotencyKey?: string) => ipcRenderer.invoke(CH.reportUsage, meter, amount, idempotencyKey),
  saveOfflineRequest: (licenseKey: string): Promise<LicenceResult<boolean>> => ipcRenderer.invoke(CH.saveOfflineRequest, licenseKey),
  importOfflineLicence: (): Promise<LicenceResult<LicenceView>> => ipcRenderer.invoke(CH.importOfflineLicence),
  onChange: (fn: (v: LicenceView) => void): (() => void) => {
    const h = (_e: unknown, v: LicenceView) => fn(v);
    ipcRenderer.on(CH.changed, h);
    return () => ipcRenderer.removeListener(CH.changed, h);
  },
  onSignInCode: (fn: (c: { userCode: string; verificationUrl: string }) => void): (() => void) => {
    const h = (_e: unknown, c: { userCode: string; verificationUrl: string }) => fn(c);
    ipcRenderer.on(CH.signInCode, h);
    return () => ipcRenderer.removeListener(CH.signInCode, h);
  },
};

export type DiroraLicenseApi = typeof api;

contextBridge.exposeInMainWorld("diroraLicense", api);
