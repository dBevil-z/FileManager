<p align="center">
  <img src="packaging/icon.svg" width="80" height="80" alt="FileManager icon" />
</p>
<h1 align="center">FileManager</h1>
<p align="center">A desktop file manager for Linux, built with Tauri and Rust.</p>
<p align="center">
  <a href="README.md"><strong>English</strong></a> · <a href="README.zh-CN.md">简体中文</a>
</p>
<p align="center">
  <a href="https://github.com/dBevil-z/FileManager/actions/workflows/linux.yml"><img src="https://github.com/dBevil-z/FileManager/actions/workflows/linux.yml/badge.svg" alt="Linux checks" /></a>
  <img src="https://img.shields.io/badge/platform-Linux-8b73ef" alt="Platform: Linux" />
  <a href="https://github.com/dBevil-z/FileManager/releases/latest"><img src="https://img.shields.io/github/v/release/dBevil-z/FileManager?color=6b8fcc" alt="Latest release" /></a>
</p>

Reopen a recent document, search across a project and organize files in two panes. FileManager brings tabs, workspaces, live previews and on-demand plugins together in one Linux desktop window.

![File browsing with glass folders and a live preview](docs/screenshots/filemanager-main.png)

<p align="center"><em>Native 0.2.11 screenshots use sample names, paths and files modeled on a real desktop.</em></p>

[Advanced Search](#advanced-search) · [Features](#features) · [Get started](#get-started) · [Plugins](#plugins) · [Technology](#technology) · [Roadmap](ROADMAP.md) · [Contribute](CONTRIBUTING.md)

## Advanced Search

Open **Advanced Search** in the sidebar and type a filename or path. If you remember opening the file but have forgotten its name, repeat a recent search or pick a recently opened item. Each list has its own history controls.

![Dark search home with recent searches and recently opened items](docs/screenshots/filemanager-search.png)

**Narrow a search to one project.** Type `Atlas` and choose the Design studio workspace to bring together documents, illustrations and spreadsheets from different directories. Use the arrow keys to select an item and Enter to open it, or reveal its parent folder. Save useful filters as a smart folder for one-click access from the sidebar.

![Atlas smart folder showing cross-directory matches in light mode](docs/screenshots/filemanager-results.png)

Search can use an existing `plocate` index. Press Enter to scan directories even without an index. FileManager adds no resident indexing service. Select a scope for content searches. The results flag incomplete scans, and Esc stops a running search. [User guide](docs/file-tools.md#advanced-search) · [Design and measurements](docs/advanced-search.md)

## Features

| Area                 | What you can do                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File browsing        | Switch between icons, list, and columns. Restore folder tabs and use dual panes, breadcrumbs, path completion, filtering, and virtualized rows. Expand folders in place in list and icon views. The footer shows disk usage and loaded file sizes, with an option to include subfolders. |
| Advanced Search | Find local names and paths, search text within a scope, filter by type, size and date, and manage history and smart folders. |
| File operations      | Copy, move, duplicate, batch rename and regex presets, links, conflict review, cancellation, persistent undo, and Trash. Browse ZIP/7z/TAR/TAR.GZ archives, extract selected members and create password-protected ZIP/7z. |
| Preview and writing  | Inspect images, PDF pages, media, text, and supported office documents. Edit Markdown with split preview, local images, and unsaved-change protection.                              |
| Project organization | Group files, folders, and links into reference-based workspaces. Manage bookmarks, collections, tags, and favourites.                                                               |
| Storage tools        | Review downloads, organize by category, inspect duplicates and large files, and browse installed packages. Cleanup remains a reviewed action.                                       |
| Remote storage       | Browse, preview and transfer files over NAS (SMB), MinIO, S3-compatible storage, Alibaba Cloud OSS, SFTP, FTP, and explicit FTPS. Inspect volumes and manage parity and accounts on the local Docker NAS. See the [connection guide](docs/remote-storage.md). |
| Developer tools      | Inspect Git status, open terminals and editors, manage local AI project/MCP configuration, review supported usage logs, and inspect local services.                                 |
| Personalization      | Choose six light/dark skins, folder colours and symbols, a system theme, shortcuts, and reduced motion.                                                                             |
| Desktop integration  | Use Drop Shelf, the system tray, optional login startup, CLI/deep links, and KDE KRunner/D-Bus integration.                                                                         |
| Extensions           | Install, review, enable, update, or remove local plugins. Launch tools from the plugin center or a file's context menu.                                                             |

The installable **LAN Transfer** plugin generates a QR code before choosing files. Add or remove shared files on the desktop at any time; connected browsers automatically sync only that explicit list without rescanning. Download selected files as a ZIP or upload into the chosen receive folder. See [LAN transfer](docs/lan-transfer.md).

Workspaces can restore tabs and split-pane layouts, and Drop Shelf supports multi-selection. Task Center provides per-file remote reports and failure retries. Local and remote directory comparisons can copy selected source-only files. The context menu also provides batch image conversion and PDF merge/split, while download organization supports saved rules.

See the [feature matrix](docs/features.md) for implementation evidence and platform limits.

### Write and preview Markdown

Open a note from search, edit on the left and check formatting and local images on the right. Go back to continue with the same search criteria.

![Markdown split editor with an inline local illustration](docs/screenshots/filemanager-markdown.png)

### Continue where you left off

Opening a directory reuses a tab at the same path, including Places, favourites, quick access, recent folders, folder navigation, and external requests. Sidebar directory links open a new tab if needed, preserving the original directory, filters, selection, and scroll position. The + button and Ctrl+T can still deliberately create a duplicate tab. Right-click a tab to close it, other tabs, tabs to either side, or all tabs. Closing all leaves a fresh Home tab; Ctrl+Shift+T restores closed directories one at a time. Other menus restore their last detail page, filters, view controls, selection, and scroll position. Remote storage remembers the connection, Bucket, directory, and page. These positions also survive a restart; completed scan results remain available only while the backend retains them during the current run.

Use **Settings → Browsing and restore** to disable this behavior or reset menu positions. Inactive pages release their previews. Durable UI snapshots are limited to 256 KiB / 256 entries; remote list metadata is cached for at most four minutes, four locations, and 2 MiB. Credentials and server cursors are never written into UI snapshots.

### Make it yours

Six coordinated skins: **Iris, Graphite, Ocean, Forest, Sand, and Rose**. Each supports light and dark mode, with custom accents and folder styles.

![Six skins and appearance controls](docs/screenshots/filemanager-settings.png)

### Plugins that run when you need them

The plugin center ships a local catalog. Script tools run in a fresh QuickJS runtime and return results through the application UI. The LAN Transfer plugin opens a host-managed transfer panel.

![Plugin center with permissions and install controls](docs/screenshots/filemanager-plugins.png)

| Included plugin | Purpose                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| File checksums  | Stream SHA-256/SHA-512 hashes, compare an expected digest, and export checksum lists.                |
| File inventory  | Export selected entries or a directory listing as CSV, Markdown, or JSON.                            |
| Text inspection | Inspect UTF-8 text, line endings, BOMs, trailing spaces, and long lines.                             |
| Directory space | Count logical file sizes and list the largest files without following links or crossing filesystems. |
| LAN transfer    | Scan a QR code to download shared files, select ZIP downloads, or upload to the computer. |

[Recent folders, file templates, work data backup, theme packages, checksum verification and directory pagination](docs/file-tools.md) are available. A signed online marketplace remains [planned](ROADMAP.md). The current catalog and local `.fmp` installation work without an online marketplace.

## Get started

**Current validation:** Linux x86_64 on Ubuntu 24.04 with KDE/X11. Other distributions, Wayland, ARM64, and older system-library baselines are being evaluated. Windows and macOS are outside the current implementation scope.

### Download a release

[**Download FileManager for Linux**](https://github.com/dBevil-z/FileManager/releases/latest) · [Release notes](https://github.com/dBevil-z/FileManager/releases) · [Update guide](docs/releases.md)

- On **Ubuntu/Debian**, download the `.deb` and install it with `sudo apt install ./FileManager_0.2.12_amd64.deb`.
- To run the **AppImage**, download it and mark it executable. If FUSE is unavailable, run `./FileManager_0.2.12_amd64.AppImage --appimage-extract-and-run`.
- Startup checks notify you of newer stable releases, with installation, remind-later and skip-version choices. Disable startup checks or check manually in **Settings / About → Software updates**. Downloads are signed; installation and restart remain explicit. Versions before 0.2.4 need a one-time manual upgrade.

Packages are built on Ubuntu 24.04. AppImage does not remove the host glibc baseline or guarantee every Linux distribution. `SHA256SUMS` and version-bound updater signatures accompany each release.

### Build from source

Install Rust 1.93 or newer, Node.js 24.15 or newer in the 24.x line, and pnpm 10.34.9. Versions are declared in `.nvmrc` and `packageManager`; with nvm, first run `nvm install && nvm use`. On Ubuntu/Debian, install the development libraries:

```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf

git clone https://github.com/dBevil-z/FileManager.git
cd FileManager
pnpm install --frozen-lockfile
pnpm desktop
```

Optional integrations use **Poppler** for PDF previews, **FFmpeg** for media information/thumbnails, **LibreOffice** for office previews, and **KDE Connect** for sending files. Missing tools are reported in the relevant feature.

### Package and install

```bash
pnpm tauri build --no-sign

# Install for the current user; leaves the system default file manager unchanged.
./scripts/install-user.sh

# Alternatively, install the Debian package:
sudo apt install ./target/release/bundle/deb/FileManager_0.2.12_amd64.deb

# Or run the generated AppImage:
chmod +x target/release/bundle/appimage/FileManager_0.2.12_amd64.AppImage
./target/release/bundle/appimage/FileManager_0.2.12_amd64.AppImage
```

Local source builds use `--no-sign` and do not require the maintainer signing key. Official releases are signed by the publishing workflow.

Choose one installation method to avoid duplicate launchers. Search for **FileManager** in your application menu after installing. Stable version tags trigger the signed Release workflow after checks pass. Ordinary source pushes run checks without publishing. See the [maintainer guide](docs/releases.md).

### Everyday shortcuts

| Shortcut            | Action                    | Shortcut         | Action          |
| ------------------- | ------------------------- | ---------------- | --------------- |
| `Ctrl+T` / `Ctrl+W` | Open / close a folder tab | `Ctrl+Tab`       | Next folder tab |
| `Ctrl+Shift+T` | Reopen the last closed folder tab | | |
| `Ctrl+K`            | Quick switcher            | `Ctrl+L`         | Enter a path    |
| `Space`             | Quick preview             | `F2`             | Rename          |
| `F5` / `F6`         | Copy / move between panes | `Ctrl+Alt+Space` | Drop Shelf      |

Shortcuts can be customized in Settings. `Control+Alt+E` shows the main window while the app is running in the background; login startup is available in Settings. Win+E is commonly owned by Dolphin and is not taken over. Conflicts are shown as inactive in Settings, where you can choose another combination. On Wayland, bind `filemanager` in system shortcuts; a system binding can also launch the app when it is not running. Global shortcuts and drag-and-drop depend on the desktop session.

## Plugins

A plugin is a ZIP-based `.fmp` containing `manifest.json` and `main.js`. Start from the template:

```bash
cp -r plugins/template /tmp/my-filemanager-plugin
# Edit the manifest and script.
python3 scripts/pack-plugin.py /tmp/my-filemanager-plugin /tmp/hello-1.0.0.fmp
```

Import it through **Plugin Center → Import package**, review its permissions, and run it without rebuilding the application.

```js
function main(context, api) {
  return {
    title: "Selected files",
    columns: ["Name", "Bytes"],
    rows: context.selection.map((file) => [file.name, file.size]),
  };
}
```

API v1 provides bounded metadata access, selected-file reads/hashing, directory statistics, and reports. The host handles rendering, export locations, conflict protection, and undo. Each invocation has a **32 MiB JavaScript heap** and a **30-second task deadline**. See the [SDK and capability model](docs/plugins.md) for exact limits.

## Technology

| Layer         | Stack                        | Responsibility                                                                    |
| ------------- | ---------------------------- | --------------------------------------------------------------------------------- |
| Desktop shell | Tauri 2, GTK, WebKitGTK 4.1  | Native windows, clipboard, tray, shortcuts, and desktop integration.              |
| Core          | Rust                         | File operations, metadata, previews, background work, cancellation, and recovery. |
| Interface     | React 19, TypeScript, Vite   | Browsers, tools, virtualized lists, theme tokens, and plugin result views.        |
| Persistence   | SQLite                       | Catalogs, settings, sessions, observed files, and undo journals.                  |
| Plugins       | QuickJS through `rquickjs`   | A fresh, capability-limited JavaScript runtime for each tool invocation.          |
| Presentation  | CSS variables, Lucide, Inter | Shared visual tokens, icons, typography, and six skins.                           |

```text
src/                       React interface, themes, and feature screens
src-tauri/                 Linux desktop integration and Tauri commands
crates/filemanager-core/    Filesystem, jobs, storage, previews, and plugin host
plugins/official/          Included plugin sources
plugins/template/          Minimal plugin example
scripts/                   User installation and plugin packaging
```

## Performance and local data

In a local test, the application process tree used 203 MiB PSS in a folder and peaked at 219 MiB during a machine-wide search. After 60 cycles and a minute back in the folder it still used 249 MiB. Long-session memory retention needs further work. See the [workload and measurements](docs/advanced-search.md#local-workload) and [historical validation record](docs/verification.md).

Choose Automatic, a specific GPU or software rendering in **Settings → Appearance → Rendering GPU**, then restart FileManager. Automatic prefers available NVIDIA graphics, then other available devices. Systems with only an integrated GPU use that GPU by default. On systems with Intel `8086:A788` on i915, Automatic uses software rendering. Acceleration on this Intel GPU is disabled. Manually selecting a discrete GPU can still cause scrolling to freeze. If the visible main window misses six polling checks and WebKit reports it as unresponsive, FileManager switches its GPU preference to software rendering for the next launch, preserving any newer selection. It never forces a restart. Choices use PCI slots and fall back automatically if a GPU disappears. A discrete GPU may increase power use.

The selection targets FileManager’s WebKit renderer and leaves the desktop GPU unchanged. Recent logs show the launch target. Actual acceleration depends on the driver. Existing `WEBKIT_WEB_RENDER_DEVICE_FILE`, `WEBKIT_DISABLE_COMPOSITING_MODE` or `WEBKIT_FORCE_COMPOSITING_MODE` overrides take precedence. If the window fails to render, quit fully and run `WEBKIT_DISABLE_COMPOSITING_MODE=1 filemanager` for a software-rendered session. The default is one GPU painting worker unless `WEBKIT_SKIA_GPU_PAINTING_THREADS` is set. Thumbnails outside the viewport are released and restored from the bounded preview cache when scrolling back.

New installations store data under `${XDG_DATA_HOME:-~/.local/share}/filemanager`. An existing `fileos/fileos.sqlite` is reused in place so catalogs and absolute undo backup paths remain valid. `FILEMANAGER_DATA_DIR` overrides storage; `FILEMANAGER_TEST_HOME` isolates test home/Trash paths.

FileManager has no account system or telemetry. Bookmark metadata, remote images, and explicitly opened external links can contact their respective websites. Cross-filesystem moves retain originals in the source filesystem's Trash for recovery; keep those backups until you no longer need undo.

## Project status and contributing

This is an **early preview**. Media codecs and desktop integrations depend on system tools; some new interface strings and plugin metadata are currently Chinese. Broad Linux compatibility, complete cross-application drag-and-drop testing, and a signed online marketplace remain on the [roadmap](ROADMAP.md). Signed application updates are available from 0.2.4.

Read [CONTRIBUTING](CONTRIBUTING.md), browse [Issues](https://github.com/dBevil-z/FileManager/issues), or propose a plugin. Visual inspiration comes from [FileOS for Mac](https://fileosmac.com/); Linux implementation and the extension architecture live in this repository.

A project license has not yet been selected. No MIT/Apache/GPL license is currently declared for this repository; dependencies retain their respective licenses.
