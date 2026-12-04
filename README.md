# Dirora License for Electron

Licensing for Electron apps sold through a [Dirora](https://dirora.com) shop, built on [`@dirora/license`](https://github.com/dirora/license-node) (Node.js 18+, Electron 28+).

The licence lives in the **main process**: the key, the sign-in secret and the signed answers never reach a web page. The renderer gets a small, safe API (`window.diroraLicense`) through the preload script, with which it can:

- show whether the app may run, the licence's status, trial days left and features,
- **activate** a licence key, start a **free trial**, or **sign in** with the customer's shop account,
- take and give back a **floating seat** (given back automatically when the app quits),
- save an **offline activation request** and import the **licence file** for machines without internet,
- report **usage** against your shop's meters,
- **check for updates** through the signed manifest and **download** them, checked against the signed SHA-256.

## Before you start

You need three values from your shop's admin:

| Value | Where |
|---|---|
| **Tenant** | Your shop's subdomain (`your-shop` in `your-shop.dirora.com`) or its id. |
| **Public key** | The Licences page, *public key* panel: 64 hex characters. |
| **Product id** | The product's page; trials and sign-in need it. |
| **SKU** (optional) | Instead of the product id for sign-in: pass `sku`. It stays the same when the shop renames the product, and a licence on any plan of the product signs in. The licence view's `sku` says which plan the licence is on now. |

Put the public key in your app's source. Never download it at run time: the key is what proves an answer came from your shop.

## Install

```sh
npm install @dirora/license-electron
```

## Main process

```js
import * as electron from "electron";
import { createLicensing } from "@dirora/license-electron";

const licensing = createLicensing(electron, {
  tenant: "your-shop",
  publicKeyHex: "79b5…",
  productId: "…",
  buildDate: new Date("2026-11-01T00:00:00Z"), // release date of this build
});

electron.app.whenReady().then(async () => {
  const state = await licensing.check();        // on every start
  if (!state.canRun) { /* show your licence window */ }
});
```

`createLicensing` takes every option of the Node client (`extraPublicKeysHex` for key rotation, `disableHardwareInfo`, …). By default the app version comes from `app.getVersion()` and the cache is `<userData>/dirora-licence.json`. It registers the IPC handlers, re-checks the licence when a check-in is due (which also renews a floating seat), and frees a floating seat before the app quits.

## Preload script

```js
import "@dirora/license-electron/preload";
```

Keep **context isolation** on. The preload exposes `window.diroraLicense`.

## Renderer

```js
const lic = window.diroraLicense;

const view = await lic.state();                 // canRun, status, licenseType, trialDaysLeft, features…
lic.onChange((v) => render(v));                 // after every check, activation or sign-in

const r = await lic.activate("XXXXX-XXXXX-XXXXX-XXXXX-XXXXX");
if (!r.ok) showError(r.errorCode);              // stable API code: map it to your own text

await lic.startTrial();

lic.onSignInCode(({ userCode }) => showCode(userCode)); // the browser opens the approval page
await lic.signIn();                             // resolves once the customer approves

const up = await lic.checkForUpdate();
if (up.ok && up.value.update_available) {
  const file = await lic.downloadUpdate(up.value.latest); // path of the checked file
}
```

| Call | Does |
|---|---|
| `state()` / `check()` | The last known state / a fresh start-up check |
| `activate(key, activationCode?)` | Activates a key on this machine (or takes a floating seat) |
| `startTrial(email?)` | Starts or resumes this machine's trial |
| `signIn()` / `cancelSignIn()` | Signs the machine in with the customer's account |
| `deactivate()` | Frees this machine's place and forgets the licence |
| `checkForUpdate(channel?)` | The verified update manifest (`stable` or `beta`) |
| `downloadUpdate(release)` | Downloads a release from the last verified manifest to a temporary file |
| `reportUsage(meter, amount?, idempotencyKey?)` | Counts usage; the answer has `used`, `limit`, `remaining` |
| `saveOfflineRequest(key)` / `importOfflineLicence()` | Offline activation through save and open dialogs |
| `onChange(fn)` / `onSignInCode(fn)` | Subscribe; each returns an unsubscribe function |

Calls that can fail answer `{ ok, value?, errorCode?, error? }`. Show your own message per `errorCode`; `error` is English, for logs. The renderer never sees the licence key or the sign-in secret.

`downloadUpdate` only downloads a release named by a manifest the main process verified, and always checks the file against the manifest's signed SHA-256, whatever the renderer sends. Installing the file is up to your app (for example with your updater).

## How it works

Everything else (the start-up check and offline grace, the run gate and build date, trials, sign-in, floating seats, offline activation, usage meters, key rotation, hardware info and the error codes) is described in the [Node.js library's README](https://github.com/dirora/license-node#readme).

## Example

`example/` is a minimal app: `npx electron example/main.mjs` after filling in your tenant, key and product id.

## Tests

```sh
npm install
npm test
```

The tests drive the main process with a stand-in for the `electron` module against a fake licence API.

## Other languages

The same client for other languages: [Go](https://github.com/dirora/license-go) · [Python](https://github.com/dirora/license-python) · [Node.js](https://github.com/dirora/license-node) · [.NET](https://github.com/dirora/license-dotnet) · [PHP](https://github.com/dirora/license-php) · [Java](https://github.com/dirora/license-java) · [Rust](https://github.com/dirora/license-rust) · [Swift](https://github.com/dirora/license-swift) · [Qt](https://github.com/dirora/license-qt).

## Licence

MIT. See [LICENSE](LICENSE).
