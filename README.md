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

Find a recent document, organize files side by side and save the tabs and panes in a workspace. Reopen the project to pick up where you left off.

[**Download 0.3.4**](https://github.com/dBevil-z/FileManager/releases/tag/v0.3.4) · [What’s new](docs/releases/v0.3.4.md) · [Changelog](CHANGELOG.md) · [Upgrade guide](docs/releases.md)

![Folder tabs, breadcrumbs, illustrations and a live preview in the file browser](docs/screenshots/filemanager-main.png)

<p align="center"><em>FileManager 0.3.4 main window with sample files and paths.</em></p>

[File browser](#file-browser) · [File picker](#pick-files-in-other-apps) · [LAN sharing](#share-files-on-your-lan) · [Advanced Search](#advanced-search) · [Features](#features) · [Get started](#get-started) · [Plugins](#plugins) · [Technology](#technology) · [Roadmap](ROADMAP.md) · [Contribute](CONTRIBUTING.md) · [License](LICENSE)

## File browser

- **Navigate** — Press `Ctrl+L` to enter a path and Tab to complete a folder. Enter a file path to reveal the file. Drag tabs to reorder them and use `Ctrl+Shift+T` to reopen a closed tab.
- **Select and preview** — Filter the current folder with `Ctrl+F` and invert the selection with `Ctrl+I`. The preview pane summarizes types and known sizes and lets you step through selected files. Press `Shift+F10` for the context menu.
- **Organize across folders** — In dual panes, F5 copies and F6 moves. Drag files to a highlighted folder tab, breadcrumb or sidebar folder to move them. Hold Ctrl when you start dragging to copy.
- **Switch projects** — Press `Ctrl+K` to find workspaces, favorites, bookmarks or files. Use `Ctrl+Enter` to take the query into Advanced Search.

A workspace groups folders and links while keeping the files in place. Save the layout to restore tabs and the right pane together. When a folder moves, relink it to update the saved layout.

![Design studio workspace with project folders and a saved split layout](docs/screenshots/filemanager-workspace.png)

Right-click the list header to show extensions, creation and access times, permissions, hard links, inode and allocated space. Drag a maximized window from the gap between the path bar and tools. The sidebar and Locations separate local drives, removable storage and MTP phones. Drive actions use udisks2. Unlock your phone and enable USB file transfer before mounting it with go-mtpfs and FUSE.

## Pick files in other apps

On GNOME or KDE, select **Settings → Default file manager → Use FileManager**. Apps that use the desktop portal can now open FileManager when you attach a document or save a file. Click any folder in the path, or press `Alt+←` and `Alt+→` to go back and forward. Drag an edge to resize. The picker remembers its size and view after a restart.

![The picker showing folder breadcrumbs, navigation controls and an icon grid](docs/screenshots/filemanager-picker.png)

Choose **Use system file chooser** for a single request or **Restore previous settings** in Settings to switch back. Finish screen sharing first because switching restarts the portal. Apps with private dialogs keep using them. See setup and recovery for [GNOME](docs/file-tools.md#gnome-default-file-manager) or [KDE](docs/file-tools.md#kde-default-file-manager).

## Share files on your LAN

Right-click files or folders and choose **Create LAN sharing link…**. Review the plugin permissions on first use. Scan the QR code or copy the link. Links default to downloads only and expire after 30 minutes. Set a temporary password, change the expiry or allow uploads to a chosen folder. Folders download as ZIP archives. The browser page previews images, PDFs, text, media, and the first page of common Word, Excel, and PowerPoint documents. The desktop Task Center keeps the session visible in the background with progress, details, and a stop action. Minimize the panel to keep sharing or close the main window to stop. HTTP is unencrypted, so use a trusted LAN only. [Sharing and uploads](docs/lan-transfer.en.md)

![Browser transfer page in Chinese, with shared downloads on the left and a drop zone for uploads on the right](docs/screenshots/lan-browser.png)

## Advanced Search

Open **Advanced Search** in the sidebar and type a filename or path. If you remember opening the file but have forgotten its name, repeat a recent search or pick a recently opened item. Each list has its own history controls.

![Dark search home with recent searches and recently opened items](docs/screenshots/filemanager-search.png)

**Narrow a search to one project.** Type `Atlas` and choose the Design studio workspace to bring together documents, illustrations and spreadsheets from different directories. Use the arrow keys to select an item and Enter to open it, or reveal its parent folder. Save useful filters as a smart folder for one-click access from Advanced Search.

![Atlas smart folder showing cross-directory matches in light mode](docs/screenshots/filemanager-results.png)

Start with files changed in the last 24 hours or files of at least 100 MiB. Filter by type and sort existing results without rescanning. Send files to Holding on the Drop Shelf to keep them handy without moving them.

Search can use an existing `plocate` index. Press Enter to scan directories even without an index. FileManager adds no resident indexing service. Select a scope for content searches. The results flag incomplete scans, and Esc stops a running search. [User guide](docs/file-tools.md#advanced-search) · [Design and measurements](docs/advanced-search.md)

## Features

| Area                 | What you can do                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File browsing        | Switch between icons, list, and columns. Restore folder tabs and use dual panes, breadcrumbs, path completion, filtering, and virtualized rows. Expand folders in place in list and icon views. The footer shows disk usage and loaded file sizes, with an option to include subfolders. |
| Advanced Search | Find local names and paths, search text within a scope, filter by type, size and date, and manage history and smart folders. |
| File operations      | Copy, move, duplicate, batch rename and regex presets, links, conflict review, cancellation, persistent undo, and Trash. Browse ZIP/7z/TAR/TAR.GZ archives, extract selected members and create password-protected ZIP/7z. |
| Preview and writing  | Inspect images, PDF pages, media, text, and supported office documents. Edit Markdown with split preview, local images, and unsaved-change protection.                              |
| Project organization | Group files, folders, and links into reference-based workspaces. Manage bookmarks, collections, tags, and favourites.                                                               |
| Storage tools | Browse internal drives, removable drives and MTP phones separately. Smart Clean previews large files, old downloads, installers, recordings and known caches before manual review. |
| Remote storage       | Connect Aliyun Drive through a local CloudDrive2 installation. With an approved developer app, sign in directly to Aliyun Drive or Baidu Netdisk by QR for read-only access. WebDAV supports Nutstore, Nextcloud and OpenList. Browse, preview and transfer files over NAS (SMB), MinIO, S3-compatible storage, Alibaba Cloud OSS, SFTP, FTP, and explicit FTPS. Inspect volumes and manage parity and accounts on the local Docker NAS. See the [connection guide](docs/remote-storage.md). |
| Developer tools      | Inspect Git status, open terminals and editors, manage local AI project/MCP configuration, review supported usage logs, and inspect local services.                                 |
| Personalization      | Choose ten light/dark skins, four low-saturation built-in backgrounds or a local PNG, JPEG or WebP image. Apply a background to the current theme or all themes, preview it, adjust blur, and choose from six folder styles alongside folder colours and symbols, a system theme, shortcuts, and reduced motion. |
| Desktop integration  | Opt into the GNOME or KDE default file manager and file chooser, tray, login startup, CLI, KRunner and D-Bus. New profiles leave automatic Drop Shelf triggers off.                                                                         |
| Extensions           | Install, review, enable, update, or remove local plugins. Launch tools from the plugin center or a file's context menu.                                                             |

The context menu also supports batch image conversion and PDF merging and splitting. Save rules to organize downloads. See the [feature matrix](docs/features.md) and [file tools guide](docs/file-tools.md).

### Choose which copies to keep

Smart Clean checks common folders and caches when you open it. Review up to three of the largest files in each category. Select a file to locate it or a category for a closer look.

![Quick scan showing the space used by each category](docs/screenshots/filemanager-overview.png)

In Smart Clean, select folders and scan for duplicates by content. In each group, choose **Keep instead** to change the retained copy. After confirmation, FileManager checks the files again before moving the selected copies to Trash.

![Smart Clean groups matching files and marks the copy to keep](docs/screenshots/filemanager-clean.png)

Moving files to Trash does not immediately free up space. Review results and operation history in Task Center, or search Trash by original path and restore a batch to another folder. Check the list before emptying Trash. Permanent deletion cannot be undone.

### Remote files and packages

Use the same icons, list and columns controls in local folders, the file picker, cloud drives and remote storage such as MinIO. Remote icons indicate file types without downloading thumbnails. If you already use CloudDrive2 for Aliyun Drive or Baidu Netdisk, connect with its WebDAV address and credentials.

![Remote storage options for cloud drives, object storage, NAS and file servers](docs/screenshots/filemanager-remote.png)

- **Remote storage** — Pin connections, save remote folders and jump to a relative path. Select uploads across folders. Folder comparisons flag selections outside the current page. Review per-file reports and retry failed transfers in Task Center. [Connection guide](docs/remote-storage.md)
- **Packages** — Filter by source, version or size. Inspect upgrade candidates in the local APT index, dependencies and installed files. Export a CSV or an installation script for manual review and execution. [Export rules](docs/file-tools.md#packages)

### Write and preview Markdown

Open a note from search, jump to a heading or press `Ctrl+F` to find text in the source. Edit on the left and preview formatting and local images on the right. Go back to resume the search.

![Markdown split editor with an inline local illustration](docs/screenshots/filemanager-markdown.png)

### Continue where you left off

Opening a folder reuses its tab. A new folder opened from the sidebar gets its own tab, preserving the current filters, selection and scroll position. Use `Ctrl+T` to open the same folder twice.

With navigation memory enabled, page positions and filters survive restarts. Remote storage also remembers the connection, bucket, folder and page. Cleanup results are available only while the backend retains the report in the current session.

Use **Settings → Browsing and restore** to disable this behavior or reset menu positions. Inactive pages release their previews. Durable UI snapshots are limited to 256 KiB / 256 entries; remote list metadata is cached for at most four minutes, four locations, and 2 MiB. Credentials and server cursors are never written into UI snapshots.

### Make it yours

Choose **Settings → Appearance → Interface language** to switch between Simplified Chinese, English, Japanese, German, French, Spanish, Russian and Korean. The change takes effect immediately and is saved for the next launch.

Ten coordinated skins: **Iris, Graphite, Ocean, Forest, Sand, Rose, Morning Mist, Paper, Tundra, and Night Sea**. Four include low-saturation backgrounds, and local PNG, JPEG or WebP images are supported. Each supports light and dark mode, with custom accents and folder styles.

![Appearance controls](docs/screenshots/filemanager-settings.png)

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

- On **Ubuntu/Debian**, download the `.deb` and install it with `sudo apt install ./FileManager_0.3.4_amd64.deb`.
- To run the **AppImage**, download it and mark it executable. If FUSE is unavailable, run `./FileManager_0.3.4_amd64.AppImage --appimage-extract-and-run`.
- Startup checks notify you of newer stable releases, with installation, remind-later and skip-version choices. Disable startup checks or check manually in **Settings / About → Software updates**. Downloads are signed. Installation and restart remain explicit. Versions before 0.2.4 need a one-time manual upgrade.
- By default, update checks and downloads try GitHub first, then the third-party proxy `gh-proxy.org` if the connection fails. Choose **GitHub only** or **Proxy first** under [**Update route**](docs/releases.md#updating-in-the-app).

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
sudo apt install ./target/release/bundle/deb/FileManager_0.3.4_amd64.deb

# Or run the generated AppImage:
chmod +x target/release/bundle/appimage/FileManager_0.3.4_amd64.AppImage
./target/release/bundle/appimage/FileManager_0.3.4_amd64.AppImage
```

On [GNOME](docs/file-tools.md#gnome-default-file-manager) or [KDE](docs/file-tools.md#kde-default-file-manager), select **Settings → Default file manager → Use FileManager** after installation. This sets up folders, **Show in folder**, `Win+E` and the portal file chooser for your account. Select **Restore previous settings** before uninstalling.

After building, run `pnpm clean:build` to preview disk usage and `pnpm clean:build --apply` to remove intermediate files. The release executable and installers are preserved. [Cleanup details](CONTRIBUTING.md#clean-local-builds)

Local source builds use `--no-sign` and do not require the maintainer signing key. Official releases are signed by the publishing workflow.

Choose one installation method to avoid duplicate launchers. Search for **FileManager** in your application menu after installing. Stable version tags trigger the signed Release workflow after checks pass. Ordinary source pushes run checks without publishing. See the [maintainer guide](docs/releases.md).

### Everyday shortcuts

| Shortcut            | Action                    | Shortcut         | Action          |
| ------------------- | ------------------------- | ---------------- | --------------- |
| `Ctrl+T` / `Ctrl+W` | Open / close a folder tab | `Ctrl+Tab`       | Next folder tab |
| `Ctrl+Shift+T` | Reopen the last closed folder tab | `Ctrl+Alt+E` | Show the window |
| `Ctrl+K`            | Quick switcher            | `Ctrl+L`         | Enter a path    |
| `Ctrl+F` / `Ctrl+I` | Filter folder / invert selection | `Shift+F10` | Context menu |
| `Space`             | Quick preview             | `F2`             | Rename          |
| `F5` / `F6`         | Copy / move between panes | `Ctrl+Alt+Space` | Drop Shelf      |

Some shortcuts can be customized in Settings. Conflicting shortcuts appear as inactive there, so you can choose another combination. `Ctrl+Alt+E` shows the main window while the app is running in the background. Login startup is available in Settings. On Wayland, you can bind `filemanager` in system shortcuts to launch it even when closed. Global shortcuts and drag-and-drop depend on the desktop session.

When you enable desktop integration, GNOME adds `Win+E` to the home folder shortcuts if free. KDE transfers it only from Dolphin. Other bindings stay in place.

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
| Presentation  | CSS variables, Lucide, Inter | Shared visual tokens, icons, typography, and ten skins with image backgrounds.    |

```text
src/                       React interface, themes, and feature screens
src-tauri/                 Linux desktop integration and Tauri commands
crates/filemanager-core/    Filesystem, jobs, storage, previews, and plugin host
plugins/official/          Included plugin sources
plugins/template/          Minimal plugin example
scripts/                   User installation and plugin packaging
```

## Performance and local data

In a local test of 0.2.11, the application process tree used 203 MiB PSS in a folder and peaked at 219 MiB during a machine-wide search. After 60 cycles and a minute back in the folder it still used 249 MiB. Long-session memory retention needs further work. See the [workload and measurements](docs/advanced-search.md#local-workload) and [historical validation record](docs/verification.md).

Choose Automatic, a specific GPU or software rendering in **Settings → Appearance → Rendering GPU**, then restart FileManager. Automatic prefers available NVIDIA graphics, then other available devices. Systems with only an integrated GPU use that GPU by default. On systems with Intel `8086:A788` on i915, Automatic uses software rendering. Acceleration on this Intel GPU is disabled. Manually selecting a discrete GPU can still cause scrolling to freeze. If the visible main window misses six polling checks and WebKit reports it as unresponsive, FileManager switches its GPU preference to software rendering for the next launch, preserving any newer selection. It never forces a restart. Choices use PCI slots and fall back automatically if a GPU disappears. A discrete GPU may increase power use.

The selection targets FileManager’s WebKit renderer and leaves the desktop GPU unchanged. Recent logs show the launch target. Actual acceleration depends on the driver. Existing `WEBKIT_WEB_RENDER_DEVICE_FILE`, `WEBKIT_DISABLE_COMPOSITING_MODE` or `WEBKIT_FORCE_COMPOSITING_MODE` overrides take precedence. If the window fails to render, quit fully and run `WEBKIT_DISABLE_COMPOSITING_MODE=1 filemanager` for a software-rendered session. The default is one GPU painting worker unless `WEBKIT_SKIA_GPU_PAINTING_THREADS` is set. Thumbnails outside the viewport are released and restored from the bounded preview cache when scrolling back.

When the selected VirtIO GPU reports that VirGL 3D acceleration is off, FileManager disables WebKit's DMA-BUF renderer to prevent a blank window. An explicit `WEBKIT_DISABLE_DMABUF_RENDERER` setting takes precedence.

New installations store data under `${XDG_DATA_HOME:-~/.local/share}/filemanager`. An existing `fileos/fileos.sqlite` is reused in place so catalogs and absolute undo backup paths remain valid. `FILEMANAGER_DATA_DIR` overrides storage; `FILEMANAGER_TEST_HOME` isolates test home/Trash paths.

FileManager has no account system or telemetry. Bookmark metadata, remote images, and explicitly opened external links can contact their respective websites. When used for updates, `gh-proxy.org` sees your IP address and public download requests. Select **GitHub only** to disable the proxy. Cross-filesystem moves retain originals in the source filesystem's Trash for recovery. Keep those backups until you no longer need undo.

## Project status and contributing

The **0.3 series** is still an early preview. Media codecs and desktop integrations depend on system tools. Broad Linux compatibility, complete cross-application drag-and-drop testing, and a signed online marketplace remain on the [roadmap](ROADMAP.md). Signed application updates are available from 0.2.4.

Read [CONTRIBUTING](CONTRIBUTING.md), browse [Issues](https://github.com/dBevil-z/FileManager/issues), or propose a plugin. Visual inspiration comes from [FileOS for Mac](https://fileosmac.com/); Linux implementation and the extension architecture live in this repository.

FileManager source code is licensed under the [MIT License](LICENSE). Third-party dependencies retain their respective licenses.
