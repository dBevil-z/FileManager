# Changelog

[English](CHANGELOG.md) · [简体中文](CHANGELOG.zh-CN.md)

## 0.3.4 — theme backgrounds and folder styles · 2027-01-01

- Apply a selected background to one theme or all themes, preview it, and adjust blur from 0 to 32 px. Legacy background settings migrate to the current theme automatically.
- Raise validated image backgrounds to 2 MiB and theme packages to 3 MiB, while preventing oversized settings from being saved.
- Add Paper and Card folder styles with light and dark theme variables.
- Use FileManager's internal picker for theme images to avoid the portal chooser loop.

## 0.3.3 — LAN task center, browser previews and desktop fixes · 2026-12-31

- Keep LAN sharing sessions visible in Task Center with progress, details, an open action and a stop action.
- Add browser previews for images, PDFs, text, media and the first page of common Word, Excel, PowerPoint and OpenDocument files.
- Fix LAN preview routing and token validation, default file manager takeover conflicts, ordinary-user Trash access on Debian and transient menu loading states.
- Adopt the MIT License for FileManager source code.

## 0.3.2 — GNOME integration, update mirrors and a VirtIO fix · 2026-12-30

- On GNOME, switch folder opening, Show in Folder, Win+E and the portal file chooser together. Restore your original settings at any time.
- Update checks and downloads now retry through a mirror when the direct connection to GitHub fails. You can also choose GitHub only or prefer the mirror.
- Fixed a blank window on startup when the selected VirtIO GPU has VirGL 3D acceleration disabled. If you switched to software rendering, you can now [switch back to Automatic](docs/releases/v0.3.2.md).

## 0.3.1 — KDE file chooser, LAN sharing and cloud drives · 2026-12-30

- Enable or restore KDE folder handling, Show in Folder, Win+E and the portal chooser in Settings. The resizable picker remembers its size and view and adds breadcrumbs and back and forward navigation.
- Share files and folders with expiring LAN links, optional passwords, ZIP downloads and browser uploads. Recreating a link keeps the current list. Failed downloads leave the transfer page open.
- Connect via CloudDrive2 or WebDAV, or use an approved developer app for read-only cloud access. Remote folders and MinIO share type icons and three views. Fixed preview range checking and token renewal during long scans and cancellation.
- Group drives and phones separately. Mount, unmount or safely remove supported devices. Both panes leave unmounted paths. Choose list fields and drag the window beside the path bar.
- Smart Clean previews large files and common caches on entry. Reduced preview and directory cache memory use. Automatic Drop Shelf triggers default to off. Added Russian and Korean and updated all eight interface languages.
- Restore KDE settings before downgrading or uninstalling. See [release notes](docs/releases/v0.3.1.md) and [recovery instructions](docs/releases.md).

## 0.3.0 — Desktop workflow update · 2026-12-29

- Updated the sidebar, toolbar, file list, preview and context menu. Expand wide dialogs and dismiss them one at a time with Esc. Switching previews stops the previous folder size scan.
- Reorder tabs, complete paths with Ctrl+L and Tab, preview multiple files and drop files onto folder tabs, sidebar folders or breadcrumbs.
- Find broken favourites, update saved layouts when relinking workspace folders and tag bookmarks in batches. Use Ctrl+K to find files and Ctrl+Enter to continue in Advanced Search.
- Pin remote connections and folders, select files across folders for upload and review selections hidden by filters before syncing.
- Choose scan folders and thresholds in Smart Clean, pick which duplicate to keep and undo a cleanup. Search Trash by original path and restore multiple items to another folder.
- Inspect APT updates and dependencies, export package lists, search Settings and filter tasks and operation history. See the [release notes](docs/releases/v0.3.0.md) for upgrade and bookmark compatibility.

## 0.2.12 — NAS and remote files · 2026-12-29

- Browse SMB 2/3 shares without a mount. Manage share accounts, volumes and SnapRAID parity on the optional local Docker NAS.
- Set up connections by protocol, expand subfolders, check usage and preview remote files, including multi-page documents.
- Fix column selection, paste and drag targets, case conflicts in SMB sync, and stale directory listings after background uploads.
- See the [release notes](docs/releases/v0.2.12.md) and [remote storage guide](docs/remote-storage.md).

## 0.2.11 — Advanced Search and recent activity · 2026-12-26

- Repeat searches and reopen files below a centered search field. Remove individual records, clear each list or pause recording.
- Search accessible local system folders, use an existing index for suggestions, select a drive, folder or workspace and optionally include hidden items.
- Navigate by keyboard, preview files, return from a revealed location and save smart folders. Changing queries or leaving the page cancels old work. Large result lists render visible rows on demand.
- Exclude content and path queries from search history. See the [release notes](docs/releases/v0.2.11.md) and [design](docs/advanced-search.md).

## 0.2.10 — Large folders, diagnostics and file creation · 2026-12-26

- Improve wheel scrolling, thumbnail loading and directory refreshes. Refresh previews after a file is replaced at the same path.
- Choose a rendering GPU for FileManager. Intel `8086:A788` systems with i915 default to software rendering.
- View and copy the latest 200 local log entries in Settings. Rotation limits the logs to 1 MiB.
- Show template icons in the New menu and Settings. Put the filename first, preserve its extension by default and prevent accidental extension-only hidden files.

## 0.2.9 — Directory tabs, Office templates and desktop refinements · 2026-12-19

- Reuse directory tabs across entry points, retain intentional duplicates, and add close-other/left/right/all tab actions with closed-tab recovery.
- Show full clickable breadcrumbs and improve current-folder context menus, nested New actions, keyboard navigation and edge placement.
- Create valid blank Word/Excel/PowerPoint documents with undo and existing-file protection; configure visible office/text/code templates in Settings.
- Add a configurable global main-window shortcut, minimized-window restoration and shortcut-conflict status, retaining system-owned keys and Wayland guidance.
- Resolve native desktop-entry icons without executing launchers, release offscreen thumbnails and reduce default WebKit GPU painting workers while preserving explicit configuration.

## 0.2.8 — Updates, recovery and system overview · 2026-12-18

- Redesign About This System with a device illustration, resource gauges and compact storage/details tabs; add hardware/session data and privacy-safe copyable summaries. Match verified Lenovo/Dell/Framework models to official images with a local illustration fallback; allow hiding the image area with a saved preference and omit image captions.
- Add persistent recent folders with search, favourites, removal, clearing and an opt-out.
- Create TXT/Markdown/JSON/CSV files from templates with existing-file protection and undo.
- Export work data and preview/merge JSON backups with duplicate detection and remapped relationships.
- Check stable releases at startup and offer installation, remind later or skip this version; allow disabling startup checks, keep skipped releases available manually, and keep offline launches quiet.
- Reopen closed folder tabs with `Ctrl+Shift+T` or the tab-bar button; retain up to 12 closed tabs during the current run.
- Checksum manifest verification, validated JSON theme import/preview/export, and directory snapshot pagination. See [file tools](docs/file-tools.md).
- Complete static English interface messages, add a missing-translation check, and declare the Node 24/pnpm development environment.

## 0.2.7 — Everyday file workflows · 2026-11-29

Advanced Search, Shelf multi-selection, archive browsing, saved layouts, Task Center, directory synchronization and batch tools. [Full release notes](docs/releases/v0.2.7.md)

## 0.2.6 — Archives and LAN sharing · 2026-11-28

- Right-click ZIP/TAR/TAR.GZ compression and ZIP/TAR/TAR.GZ/TGZ extraction, with destination selection, background cancellation, keep-both naming, and undo.
- Installable LAN Transfer host-tool plugin 1.2.0 with QR connection, multi-file ZIP downloads and uploads into a chosen receive folder.
- Generate the QR first, then add, remove or clear shared files on the desktop at any time. Connected devices automatically sync the current list without rescanning.
- Only explicitly shared files can be downloaded. Removing a file revokes its old download links and related ZIPs.
- Sessions stop after 30 minutes, when the panel or main window closes, or when the plugin is disabled, removed or updated. Received files are staged before publication, keep existing files and support undo.

## 0.2.5 — Drop Shelf and file picker refinements · 2026-11-15

- Resize the Drop Shelf window and restore its size when it reopens after idle cleanup within the same session.
- Wrap Shelf items across rows, show up to two lines of each filename, and reveal the remove button on keyboard focus.
- Fit the file picker to shorter windows, with scrolling for the folder list, file list and selected items.

## 0.2.4 — Signed releases and updates · 2026-11-14

- Publish Linux deb, AppImage and user-install artifacts with SHA-256 checksums, a GitHub update feed and signatures bound to the release version.
- Add on-demand version checks, release notes, download progress, signature verification, explicit installation/restart and atomic user-install rollback copies.
- Guard updates against active background jobs; await browsing-session persistence before restarting.
- Consolidate official repository, guide, roadmap, issue, author and Release links; migrate the legacy default profile URL.
- Add tagged Release automation, public signing-key configuration and bilingual publishing/recovery instructions. Private signing material stays outside Git.
- Includes the 0.2.3 navigation-restoration changes below in the first packaged public release.

## 0.2.3 — Resume browsing · 2026-11-14

- Remember each menu’s directory/detail page, filters, view controls, selection, and scroll position across menu switches and restarts.
- Restore remote connections, Buckets, directories, and pages with fresh cursors after restart.
- Reattach to retained cleanup scan results during the current run without starting a new scan on each visit.
- Add controls to disable navigation memory and reset saved positions. Keep UI snapshots bounded; release inactive previews and expire remote metadata caches.

## 0.2.2 — MinIO accounts and bucket browsing · 2026-11-14

- Dedicated MinIO username/password sign-in, verified before saving.
- Optional MinIO/S3 bucket and region, automatic region discovery, and permission-scoped bucket listing.
- Bucket pagination, entry/return navigation, and direct bucket opening; cursors, transfers, and sync previews retain the selected bucket scope.

## 0.2.1 — Remote storage · 2026-11-14

- Built-in S3/MinIO, native OSS V4, SFTP, FTP, and explicit FTPS with connection management, read-only profiles, and optional system keyring credentials.
- Remote cursor pagination, cross-page selection, batch file and recursive directory transfers, including empty folders.
- Existing-file protection, individual failure reports, cancellation, and staging cleanup.
- Directional directory sync previews with path, size, and modification-time comparisons, filters, missing items, and conflicts. Equal sizes remain content-unverified.
- Upgrades preserve existing workspaces, settings, sessions, and operation history.

## 0.2.0 — Preview · 2026-11-14

### Added

- Restored folder tabs, six light/dark skins, reduced motion, and a resource panel.
- A local plugin center with capability review, installation, enable/disable, updates, removal, and context-menu integration.
- Four plugins: checksums, file inventory, text inspection, and directory space.
- A QuickJS SDK, example plugin, and `.fmp` packaging script.
- GitHub/About integration, shortcut help, diagnostics, bilingual project documentation, and Linux CI/templates.

### Improved

- Separate thumbnail/detail requests, bounded text rendering and cache weight, and cancellation of obsolete queued previews.
- Bounded completed-job results and lightweight status polling.
- Large-image concurrency and allocation limits, WebKit cache policy, idle Shelf release, and converter process-group cleanup.
- Rename to FileManager while preserving existing catalogs, settings, sessions, and undo data.
- Keep grid filenames and metadata readable without vertical clipping.

### Validation scope

68 local automated tests and final deb/AppImage startup checks on Ubuntu 24.04 KDE/X11. Wayland and wider distribution coverage are tracked in the roadmap.

## 0.1 — Initial local prototype

Introduced the file browser, safe operations/undo, previews, Markdown, workspaces, bookmarks, cleanup, package inventory, AI/MCP tools, Shelf, and KDE integration.
