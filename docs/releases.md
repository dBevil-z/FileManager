# Updates and releases

[English](releases.md) · [简体中文](releases.zh-CN.md)

Official repository: [dBevil-z/FileManager](https://github.com/dBevil-z/FileManager). Download packages and notes from [GitHub Releases](https://github.com/dBevil-z/FileManager/releases/latest).

## Updating in the app

The main window checks the official stable channel once at startup without blocking browsing. Offline or failed checks stay quiet. A newer release opens a prompt with **Download and install**, **Remind me later**, and **Skip this version** choices. If you close the prompt or choose **Remind me later**, click **New version** above **Settings** in the sidebar to reopen it. The prompt also returns at the next launch. Skipping or installing that version hides the sidebar notice. The standalone Drop Shelf window never checks.

Disable **Check for updates on startup**, or check manually, in **Settings → About and updates → Software updates** or **About FileManager**. Manual checks also show skipped versions. Downloads, installation and restart require explicit actions. You can close the prompt during a download and return to the update panel to see progress or restart.

**Update route** applies to both the update manifest and the package download.

- **Automatic (direct first)** (`auto`, default) tries GitHub first, then `gh-proxy.org` if the connection fails.
- **GitHub only** (`github`) never uses the proxy.
- **Proxy first** (`accelerated`) tries `gh-proxy.org` first, then GitHub if the connection fails or the proxy reports no newer version.

The third-party proxy can see your IP address and public download requests. FileManager hides unsigned release notes and dates from proxied manifests. Read them on [GitHub Releases](https://github.com/dBevil-z/FileManager/releases).

All routes use HTTPS. Before installation, the embedded public key verifies the package signature and the signed version. Invalid signatures, failed downloads and active background jobs prevent installation. Choose **Restart now** when ready. The app saves the browsing session and checks background jobs again.

The proxy route only adds the fixed `https://gh-proxy.org/` prefix to official FileManager release URLs. Editing the GitHub display URL leaves the verification key and the following feed unchanged.

```text
https://github.com/dBevil-z/FileManager/releases/latest/download/latest.json
```

| Installation                | Update behavior                                                                                                                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User-install script         | Download the signed `.bin`, verify it, write a temporary file in the owned installation directory and replace atomically. Keep `filemanager.previous` for manual rollback. No sudo.                                   |
| AppImage                    | Tauri verifies and replaces the current AppImage. Its directory must be writable.                                                                                                                                     |
| deb                         | Download the signed deb, then let `pkexec /usr/bin/dpkg -i` request system authorization. The app never collects a password. Cancellation or missing pkexec produces an error; manual installation remains available. |
| Source build / unknown path | Check versions, then install manually from Releases or rebuild.                                                                                                                                                       |

RPM is not published. Its update adapter is reserved for future packaging; RPM compatibility is not claimed.

Version 0.2.3 and earlier only opened a web page. Install 0.2.4 or later once to enable the updater. Use one installation method to avoid duplicate launchers or an older tray process. Save edits and finish transfers before upgrading. Workspaces, settings, sessions and operation history are retained.

**Restore GNOME or KDE settings first.** If desktop integration is enabled, select **Settings → Default file manager → Restore previous settings** before uninstalling, moving the executable or downgrading. GNOME integration requires 0.3.2 or later and KDE integration requires 0.3.1 or later. Finish screen sharing and close file dialogs before switching because it restarts the portal.

If the app cannot start, fully exit FileManager. In the same GNOME or KDE user session, open a trusted source checkout matching the version used to enable integration. Run the command below as your normal user, substituting the original executable path if needed. Keep the recovery record intact.

```bash
/usr/bin/python3 -I scripts/desktop-integration.py disable "$HOME/.local/bin/filemanager"
```

To refresh an already enabled chooser backend after upgrading, restore previous settings and then select **Use FileManager** again.

The user-install directory is `$XDG_DATA_HOME/filemanager-desktop/bin`, or `~/.local/share/filemanager-desktop/bin` by default. To roll back, fully exit the app, copy `filemanager.previous` to `filemanager`, then launch again. For deb/AppImage, install the matching older Release. With only the current version published, a successful check correctly reports **You are up to date**.

## Maintainer publication

1. Update the versions in `package.json`, `src-tauri/tauri.conf.json`, both crate manifests, lockfiles and desktop metadata. Refresh the in-app changelog, both READMEs, native screenshots and changelogs. Add bilingual `docs/releases/vVERSION.md` notes.
2. Run frontend, Rust/native and release-script tests plus formatting. Run `python3 scripts/release.py check-version --tag vVERSION`.
3. Push source, create an annotated stable tag, then push it; for example `git tag -a v0.3.3 -m 'FileManager 0.3.3'` and `git push origin v0.3.3`.
4. The [release workflow](../.github/workflows/release.yml) runs checks, builds deb/AppImage/user assets, then generates version-bound signatures, `latest.json` and `SHA256SUMS`. It publishes only after all assets are available.
5. Download and validate the published packages and native startup. Run the [Linux workflow](../.github/workflows/linux.yml) with `verify_public_update` enabled, or set `FILEMANAGER_UPDATE_BASELINE` to an executable from an earlier version and run `cargo test -p filemanager published_release_can_upgrade_an_isolated_user_install --locked -- --ignored --nocapture`. This checks the public feed, signed download, isolated installation and current-version response.

Manual workflow dispatch accepts an existing stable tag. Public assets are immutable: publish a new version for corrections. Regular source pushes and PRs run checks without publishing. Repository builds use official dependency sources, not a maintainer's private mirror.

## Signing-key custody

Actions uses two encrypted repository secrets: `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. The public key is in Tauri configuration. Never put private signing material in Git, screenshots, logs or Release assets.

The initial local key is outside the repository at `~/.local/share/filemanager-signing/`, with a 0700 directory and 0600 private-key/password files. The maintainer should keep an offline backup. GitHub cannot return configured Actions secrets. **Losing the key prevents installed clients from trusting future updates signed by a new key**; changing the embedded public key alone requires a manual client migration.

For local builds, pass signing credentials through a protected environment or private-key path; keep passwords out of shell history. `python3 scripts/release.py prepare --tag vVERSION` stages already-built artifacts. `verify` checks assets, hashes, manifest versions and target matching; it is not a separate cryptographic verifier. Tauri verifies runtime update signatures.
