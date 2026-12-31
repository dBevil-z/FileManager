# Roadmap

[English](ROADMAP.md) · [简体中文](ROADMAP.zh-CN.md)

FileManager focuses on Linux desktop workflows. Items below distinguish implemented features from future compatibility work. An AppImage alone is not evidence of support for every Linux distribution.

## 0.2 — Foundations available now

- [x] Signed stable Release feed, AppImage/deb/user-install updates, version-bound signatures, explicit restart, checksums and bilingual release notes (0.2.4).
- [x] Per-menu browsing positions, directory/view controls, bounded scroll/session restoration, and remote Bucket/page resume (0.2.3).
- [x] Tauri/Rust desktop application with persistent file operations and recovery.
- [x] Icons, list, columns, dual panes, and restored folder tabs.
- [x] Bounded thumbnail/detail caches, image concurrency, task results, and idle resource lifetimes.
- [x] Six light/dark skins, custom accents, folder styles, and reduced motion.
- [x] Plugin API v1: permission review, local installation, updates, enable/disable, removal, and context-menu integration.
- [x] Checksums, file inventory, text inspection, and directory-space plugins.
- [x] [Remote storage](docs/remote-storage.md): manage connections, browse folders, and transfer files over S3, OSS, SFTP, and FTP/FTPS.
- [x] Remote cursor pagination, batch file/directory transfers, and directory sync previews (0.2.1).
- [x] About, GitHub links, changelog, shortcuts, diagnostics, and bilingual project documentation.
- [x] Local core/frontend/native tests and deb/AppImage smoke checks.
- [ ] Broader long-running workload and desktop validation.
- [x] Reuse and restore directory tabs, create blank Office documents and customize the global window shortcut (0.2.9).
- [x] Improve large-folder scrolling, preview refresh, filename editing, GPU selection and local diagnostics (0.2.10).
- [x] [Desktop-style Advanced Search](docs/advanced-search.md), local name and path search, index suggestions, history controls and recent visits (0.2.11).
- [x] [NAS and remote files](docs/remote-storage.md), SMB 2/3, accounts and parity on the local Docker NAS, expandable folders, usage and previews (0.2.12).
- [ ] Investigate WebKit memory retention. Compare folder switching on the same build and retest the ≤10 MiB PSS increase goal after 30 cycles and 60 seconds idle.
- [ ] Test large indexes, device disconnection and search across more desktop environments.

## 0.3 — Desktop workflows, Linux compatibility and distribution

- [x] [File browsing](docs/file-tools.md#file-browser) with tab reordering, multi-file preview and an expanded Ctrl+K quick switcher (0.3.0).
- [x] [Advanced Search](docs/file-tools.md#advanced-search) shortcuts and result filters, workspace layouts that follow relocated folders and [pinned remote folders](docs/remote-storage.md#connections-and-pinned-folders) (0.3.0).
- [x] [APT dependency details and selective package export](docs/file-tools.md#packages), grouped duplicate review in Smart Clean, task details and a list of files and folders to review before emptying Trash (0.3.0).
- [x] Opt-in [KDE file manager and chooser](docs/file-tools.md#kde-default-file-manager) with rollback, three picker views and persistent sizing (0.3.1).
- [x] [Expiring LAN links](docs/lan-transfer.en.md), [cloud drives and WebDAV](docs/remote-storage.md), removable devices, Smart Clean quick scans, Russian and Korean (0.3.1).

- [ ] Establish and document the minimum glibc/WebKitGTK build baseline.
- [ ] Expand Ubuntu/Debian package and AppImage installation checks.
- [ ] Build and verify RPM packages on Fedora/openSUSE, including dependencies, SELinux, and portals.
- [ ] Provide a PKGBUILD and validate Arch's rolling-library environment.
- [ ] Validate GNOME/KDE Wayland on Ubuntu 26.04 KVM: file drag-and-drop, clipboard, portals, global shortcuts, Shelf, scaling, and multiple monitors.
- [x] Prepare GitHub CI, issue templates, and pull-request guidance.
- [ ] Expand CI into installation/desktop/resource regressions across distributions.
- [x] Select and document the MIT source license.
- [ ] Complete third-party distribution notices.
- [x] Publish versioned release notes, checksums, installation instructions, and recoverable updates (0.2.4).
- [ ] Evaluate ARM64 and Flatpak after the x86_64/glibc baseline is stable.

## 0.4 — Plugin and theme ecosystem

- [ ] Signed online catalog with categories, search, compatibility ranges, source links, release notes, and update notices.
- [ ] Publisher identity, permission-change review, revocation, and rollback.
- [ ] SDK type declarations, packaging/validation CLI, fixtures, and compatibility policy.
- [x] Importable color theme packs with contrast validation, light/dark previews and export (0.2.8).
- [ ] More declarative inputs/results and individually reviewed host capabilities.

The current SDK intentionally exposes scoped file operations rather than arbitrary commands, unrestricted filesystem access, or resident background processes.

## 0.5 — More everyday workflows

- [x] Recent folders with privacy controls, new-file templates, and work data backup with relationship-preserving merge (0.2.8).

Prefer plugins where the capability model fits:

- [x] ZIP/TAR/TAR.GZ compression and extraction: context menu, safe path/link handling, numbered names, background jobs, cancellation, and undo.
- [x] Archive browsing, selected extraction, 7z, password-protected ZIP/7z, and extraction naming choices (0.2.7).
- [ ] Additional archive codecs and extraction merging.
- [x] Local and remote directory comparison with explicit direction and selected source-only file transfers (0.2.7).
- [x] Saved searches and smart folders based on location, type, size, time and supported text contents (0.2.7).
- [ ] Tag-based search.
- [x] Batch image conversion, PDF merge/split, regular-expression rename presets and saved organization rules (0.2.7).
- [x] SHA256SUMS/SHA512SUMS verification, per-file outcomes and cancellable background jobs (0.2.8).
- [x] Large-directory name snapshots, bounded pagination caches and a 100000-file benchmark (0.2.8); extend long-load budgets next.
- [x] Static English interface coverage and a missing-key check (0.2.8); continue expanding other languages.
- [ ] Keyboard, accessibility, high-contrast, and display-scaling acceptance checks.

## Platform boundaries

Linux is the only current implementation target. Core operations, storage, plugin manifests, and interface logic retain clear boundaries from OS-specific Trash, permissions, portals, clipboard, desktop integration, and packaging. Windows and macOS are possible future adaptations, not current releases or support claims.
