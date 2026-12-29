// Dev-only: make the macOS *dev* run show the real app name and icon instead of
// "Electron". In dev mode the app is launched from
// node_modules/electron/dist/Electron.app, and macOS reads the menu-bar title
// (CFBundleName/CFBundleDisplayName) and the Dock/minimize icon
// (CFBundleIconFile -> Resources/electron.icns) from THAT bundle's Info.plist,
// not from app.setName()/app.dock.setIcon(). So we patch the bundle in place.
//
// The minimize / Mission-Control icon and the "app name" the OS shows for the
// running process are resolved by LaunchServices, which keys them on
// CFBundleIdentifier. The stock bundle ships as "com.github.Electron" — a
// shared identifier used by every Electron app on the machine — so LaunchServices
// keeps serving the generic "Electron" icon/name no matter what we rename in the
// plist. Giving the dev bundle its own CFBundleIdentifier makes LaunchServices
// build a distinct entry (with our icns), so minimize and the OS-level name
// match the real app.
//
// It only edits node_modules/ (never committed) and only applies to the local
// Electron.app, so it's safe to run on every `npm run dev`. Non-macOS systems
// have no such bundle and the script is a no-op.

import { existsSync, copyFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const APP_NAME = 'Remote Working Desktop'
// Keep the dev identifier distinct from the production app id
// (io.remoteworking.desktop in electron-builder.yml) so the two never fight over
// the same LaunchServices entry / single-instance lock while developing.
const BUNDLE_ID = 'io.remoteworking.desktop.dev'

if (process.platform !== 'darwin') {
    console.log('[dev-bundle] not macOS; skipping')
    process.exit(0)
}

const bundle = join(__dirname, 'node_modules', 'electron', 'dist', 'Electron.app')
const plist = join(bundle, 'Contents', 'Info.plist')
const iconSrc = join(__dirname, 'build', 'icon.icns')
const iconDst = join(bundle, 'Contents', 'Resources', 'electron.icns')

if (!existsSync(plist)) {
    console.log('[dev-bundle] no Electron.app bundle found; nothing to patch')
    process.exit(0)
}

// 1) Point the bundle at our icon, rename it, and give it a unique identifier
//    so LaunchServices stops treating it as the generic "Electron" app.
copyFileSync(iconSrc, iconDst)
for (const [key, value] of [
    ['CFBundleName', APP_NAME],
    ['CFBundleDisplayName', APP_NAME],
    ['CFBundleIdentifier', BUNDLE_ID],
]) {
    execSync(`/usr/libexec/PlistBuddy -c "Set :${key} '${value}'" "${plist}"`)
}

// 1b) The launched executable itself stays named "Electron" (CFBundleExecutable
//     unchanged). Renaming it was tried and reverted: macOS then treats the dev
//     run as *packaged* (app.isPackaged flips to true), which breaks the dev
//     drizzle-migrations path. The Dock running-tile label resolves from
//     CFBundleName/CFBundleIdentifier above, not from the executable name.

// 2) Re-register the changed bundle with LaunchServices and nudge it to re-read
//    the plist + icns, so the new identifier/name/icon are used on the next launch.
const lsregister =
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
try {
    execSync(`"${lsregister}" -f "${bundle}"`)
} catch {
    // lsregister is best-effort; a fresh app launch will still re-read the bundle.
}
execSync(`touch "${bundle}"`)

console.log(`[dev-bundle] patched ${plist} → "${APP_NAME}" (${BUNDLE_ID}) + icon`)
