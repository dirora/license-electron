// Minimal Electron app using @dirora/license-electron.
//   npx electron example/main.mjs
import * as electron from "electron";
import { createLicensing } from "@dirora/license-electron";
import { fileURLToPath } from "node:url";

const { app, BrowserWindow } = electron;
const licensing = createLicensing(electron, {
  tenant: "your-shop",
  publicKeyHex: "<your shop's public key>",
  productId: "<your product id>",
  buildDate: new Date("2026-11-01T00:00:00Z"),
});

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 520, height: 420,
    webPreferences: { preload: fileURLToPath(new URL("./preload.mjs", import.meta.url)), contextIsolation: true, sandbox: false },
  });
  await licensing.check();
  win.loadFile(fileURLToPath(new URL("./index.html", import.meta.url)));
});
