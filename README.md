# Remote Working Desktop

Desktop application for Remote Working - track your time on macOS, Windows and Linux. No account, no login, no server: log your hours against projects, tasks, clients and tags, all stored on your own machine.

Download the latest versions:

- macOS (Apple Silicon): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-arm64.dmg)
- macOS (Intel): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-x64.dmg)
- Windows (ARM): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-setup-arm64.exe)
- Windows (x64): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-setup-x64.exe)
- Linux (deb, ARM): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-arm64.deb)
- Linux (deb, x86): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-amd64.deb)
- Linux (RPM, ARM): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-aarch64.rpm)
- Linux (RPM, x86): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-x86_64.rpm)
- Linux (tar.gz, ARM): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-arm64.tar.gz)
- Linux (tar.gz, x86): [Download](https://github.com/Germangalia/remote-working-desktop/releases/latest/download/remoteworking-x64.tar.gz)

You can find the latest versions [here](https://github.com/Germangalia/remote-working-desktop/releases). On Linux a [Flatpak](https://flatpak.org/) is also built on every release - see [build/flatpak](./build/flatpak).

## First launch on macOS

The macOS builds are **not code-signed**. There is no Apple Developer account behind this project, and signing is a paid yearly subscription, so the choice was to publish the app here rather than not publish it at all. Two things follow, and both are worth knowing before you download anything.

**The first launch is blocked, on purpose, by macOS.** Because the app has no signature and was downloaded from the internet, Gatekeeper stops it:

> Apple cannot check "Remote Working" for malicious software

That alert is macOS doing its job on an unidentified app - it is not a report about this one. Approve the app once and it launches normally afterwards:

1.  Try to open the app, so macOS has something to complain about, and click **Done** on the alert.
2.  Open the Apple menu > **System Settings** > **Privacy & Security**, scroll to the **Security** section.
3.  Click **Open Anyway** next to the "Remote Working" entry, then **Open** on the warning that appears again. Enter your login password if asked.

macOS saves the app as an exception, so this is one click per downloaded version, not one per launch. The **Open Anyway** button only shows up for about an hour after you tried to open the app - if it is not there, try opening it again and look right after.

Apple's own walkthrough is [here](https://support.apple.com/guide/mac-help/open-an-unidentified-application-mac-h40616) ([and the alert itself](https://support.apple.com/en-us/102445)).

**Automatic updates are off on macOS, and Settings says so.** Squirrel.Mac - the updater Electron uses on macOS - will not install an update into an app that carries no real signature. Rather than fail in the middle of an update, the app inspects its own signature at startup and turns the updater off when it finds none.

The Updates section of Settings shows the current version and includes a "Check for update" button. When you click it, the app asks GitHub for the newest published release; if one is available, it shows the version and a direct download link for your platform. On Windows and Linux, automatic updates work as usual.

That is the whole cost of not paying Apple. Update by downloading the new `.dmg` here, like you did for the first version. The app also looks for a new release on its own every time it starts and every time you sign in, so a freshly published version is usually a "Check for update" click away.

## Setup

Nothing to configure. The app owns one account on your machine, created the first time it starts, and it answers its own API calls: the main process starts an HTTP server on `127.0.0.1` (a free port, chosen by the OS) and hands its base URL to every window it opens. There is no login screen, no token, no third-party service and no credential anywhere in the repository - requests never leave the computer.

- **Where the data lives** - a SQLite file in the app's user data directory (`remoteworking.db`): `~/Library/Application Support/Remote Working Desktop` on macOS, `%APPDATA%\Remote Working Desktop` on Windows, `~/.config/Remote Working Desktop` on Linux (in `npm run dev` the directory is the package name, `remoteworking`). Back that file up and the whole app is backed up.
- **Crash reporting** - off unless you set `SENTRY_DSN` (plus `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` if you also want sourcemap uploads). With no DSN set nothing is reported, and the upstream project's DSN is deliberately not shipped.

## Development Setup

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

The UI, API client and timer composables come from the published `@solidtime/*` npm packages, which keep their own name. To develop against a local checkout of those packages instead of the published ones, set `SOLIDTIME_DIR` and use the `dev:local` script:

```bash
$ SOLIDTIME_DIR=../solidtime npm run dev:local
```

### Tests

```bash
# Unit tests
$ npm run test:unit

# End-to-end tests (launches the real Electron app; it builds first, because
# the tests run the bundled app from out/, not the sources)
$ npm run test:e2e
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```

## Contributing

Please open an issue or start a discussion and wait for approval before submitting a pull request. This does not apply to tiny fixes or changes however, please keep in mind that we might not merge PRs for various reasons.

**If you submit an AI slop pull request without following the above-mentioned procedure, you will be banned from future contributions to Remote Working.**

To keep that manageable, pull requests from authors who are not vouched are closed automatically, unless they change 50 lines or fewer. To get vouched, open an issue or discussion first and explain how you intend to implement the change. Once we have agreed on the approach, we vouch for you. The list lives in [.github/VOUCHED.td](./.github/VOUCHED.td).

## Security

Looking to report a vulnerability? Please refer our [SECURITY.md](./SECURITY.md) file.

## License

This project is open-source and available under the GNU Affero General Public License v3.0 (AGPL v3). Please see the [license file](LICENSE.md) for more information.
