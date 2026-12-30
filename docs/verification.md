# Validation record

[English](verification.md) · [简体中文](verification.zh-CN.md)

## 0.3.2 virtual machines, GNOME and update routes · 2026-12-30

- On an Ubuntu 26.04 GNOME guest with VirtIO and no VirGL, the patched deb opened normally in Automatic mode. With a 0.3.2 test build, we opened a folder using `xdg-open`, opened Home with Win+E and selected a test file via Show in Folder after Nautilus exited. We cancelled an Open request, received the expected Save As path and restored the original desktop settings.
- With HTTPS requests and DNS bound to physical Ethernet and Wi-Fi interfaces, both GitHub and the mirror returned the official 0.3.1 feed and deb with matching checksums. The updater also verified a signed 0.3.1 user binary downloaded via the mirror. Separate tests covered fallback on network failure and rejection of altered files and incorrect versions.

## 0.3.1 desktop integration and sharing · 2026-12-30

Local checks passed 456 frontend, 229 Rust and 24 Python tests. Counts exclude duplicate child runs. The Python private bus test ran separately. Eight interface languages passed validation. The 100,000-file paging test also passed separately.

- On Ubuntu 24.04, KDE Plasma 5.27 and X11, we switched the folder handler, Win+E and the portal chooser, restored the previous configuration and enabled them again. FileManager took over Show in Folder after Dolphin exited. Open and Save As requests both opened FileManager windows and were cancelled. Temporary profiles and a private bus covered recovery, cancellation and missing backends.
- Chromium and WebKit used a local HTTP test server. A simulated source change left the browser transfer page and its selection intact after a failed download. The ZIP retry returned the expected bytes. Screenshots use sample data.
- Dual-pane navigation after unmount used simulated devices. Test services covered WebDAV ranges and cloud token renewal. Release checks did not access physical drives, phones or live cloud accounts, or retest live SMB, Docker NAS or Wayland.

## File picker and memory · 2026-12-30

With navigation memory off, the picker in an isolated X11 session changed from a 940×640 list to a 1056×712 icon grid. Both dimensions and view survived a full restart. After expanding and restarting again, the expanded picker restored to 1056×712. The toolbar and Alt+← and Alt+→ navigated the same history. Visiting a new folder after going back cleared the forward history.

Process-tree memory in MiB uses 1380×880 windows, temporary profiles, 12 round trips between directories of 1,600 and 8 text files and 12 seconds of idle time. FileManager used software rendering and file type icons. PSS apportions shared pages, while summed RSS can count them more than once. Dolphin used address bar navigation. Shared KDE services outside its process tree are excluded.

| Version | Empty PSS | Sampled peak PSS | Idle PSS | Idle RSS |
| --- | ---: | ---: | ---: | ---: |
| FileManager before | 212.7 | 270.1 | 246.0 | 525.2 |
| FileManager after | 168.4 | 194.2 | 189.2 | 462.8 |
| Dolphin | 52.6 | 57.5 | 53.5 | 147.1 |

After installation, a separate 30-round test went from 157.0 to 204.6 MiB PSS, peaked at 206.5 MiB and settled at 198.6 MiB after 60 seconds idle. The desktop now ran the new build too, changing the share of common pages. This run measures recovery within one session. WebKit retained some memory, and the test does not establish a long-term ceiling.

Lower memory use trades off CPU time. In a separate comparison with the other changes in place, disabling JIT reduced idle PSS from 210.3 to 192.7 MiB compared with baseline JIT and added about one second of CPU time over 12 rounds. Launch with `JSC_useJIT=true filemanager` after a full exit to re-enable JIT. These short local runs depend on window size, previews, session length and other running applications.

## 0.3.0 desktop workflows · 2026-12-29

Local checks passed 389 frontend tests, 196 Rust tests and nine release and cleanup script tests. The 100,000-file paging benchmark also passed separately. Signature and public upgrade checks run separately during release verification. The two integration tests requiring live SMB and Docker NAS services were not repeated for this release.

In an isolated Ubuntu 24.04 X11 session, the native 0.3.0 app revealed the 1,360th file in a paginated folder. In a separate temporary folder, eight files were moved to Trash and restored with Ctrl+Z. The restored contents matched byte for byte. All 1,360 files in the original folder remained in place.

The [English](../README.md) and [Chinese](../README.zh-CN.md) screenshots use isolated sample data. The remote storage screenshot shows protocol selection without a live server. Wayland and cross-application drag and drop still need verification.

## 0.2.12 NAS and remote files · 2026-12-29

Local checks passed 229 frontend tests, 170 Rust tests and six release-script tests, including the 100,000-file paging benchmark and four SMB tests. A local Docker NAS exercised account changes, read-only access, file transfers and sync conflicts. Disposable containers covered interrupted permission updates and parity damage.

An isolated Ubuntu 24.04 X11 session covered the native connection editor, NAS management, column selection, Ctrl-drag copy, cancelled drags and moves. Source and destination files were checked after each operation. Cross-application and Wayland drag workflows remain unverified. See the [remote storage guide](remote-storage.md) for setup and limits.

## 0.2.11 Advanced Search · 2026-12-26

Local checks passed 178 frontend tests, 150 Rust tests and six release-script tests. The default suite skips package signatures, public upgrade and the separate directory pagination benchmark. Isolated native WebKit and browser sessions covered fallback scans, a separate plocate index, workspace scope, return from reveal, history clearing and the 200,000-item traversal limit. [Measurements and remaining checks](advanced-search.md#local-workload)

## Historical test environment

Local validation date: **2026-11-14**. The tested environment is Linux x86_64, Ubuntu 24.04, KDE/X11. Ubuntu 26.04 Wayland/KVM and other distributions are planned validation targets, not current certifications. Repository CI status is available in [Actions](https://github.com/dBevil-z/FileManager/actions/workflows/linux.yml).

## 0.2.4 signed-update validation

The offline suite contains **46 frontend + 78 Rust/native + 6 release-script tests**. Updater coverage includes an actual local HTTP download with a version-bound signature, altered payload rejection, signed-version mismatch rejection, atomic replacement with a previous-binary backup, symlink rejection, concurrent-operation gating, UI check/progress/error/retry flows, and session persistence/job guards before restart. Two additional tests require release assets: cryptographic verification of all staged packages runs before publication, and a real-feed isolated upgrade runs after publication. Both are ignored by the offline suite.

The [v0.2.4 release](https://github.com/dBevil-z/FileManager/releases/tag/v0.2.4) was signed and published by [GitHub Actions](https://github.com/dBevil-z/FileManager/actions/runs/43592371487). All eight public assets were downloaded; their checksums and all three installers' version-bound signatures matched. The published deb executable and AppImage (extract-and-run) both started in isolated GTK/WebKit sessions and retained a nested directory and filter from the demonstration session.

The [online upgrade test](https://github.com/dBevil-z/FileManager/actions/runs/43595066982) read the public feed without authentication, downloaded and verified the user-install binary, replaced a temporary baseline, checked the previous-file backup and launched the result with `--version`. A check at the current version returned no update. The published native user installation also displayed **You are up to date** when checked through About. The first release with the updater is 0.2.4; earlier versions need a one-time manual installation. No system package was installed or upgraded during these isolated tests.

## Automated checks

| Scope         | Local result | Coverage                                                                                                                                                                                     |
| ------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust core     | 68 passing   | File conflicts, cross-volume work/undo, legacy databases, cleanup, AI/MCP, preview budgets, plugin boundaries, remote pagination, batch transfers, sync previews, and restart/job admission. |
| Tauri/GTK     | 10 passing   | Argument normalization, file URIs, non-UTF-8 paths, deep-link routing, clipboard selections, signed downloads, version binding, and safe installation.                                       |
| Frontend      | 46 passing   | Localization, tab restoration/navigation/closing, weighted caches, queued preview cancellation, theme contrast, and GitHub URLs.                                                             |
| Release tools | 6 passing    | Stable versions, required artifacts, manifests, and checksum consistency.                                                                                                                    |
| Static/build  | Passing      | TypeScript, Rustfmt, Prettier, whitespace checks, production frontend/native builds, and deb/AppImage packaging.                                                                             |

Total: **130 local automated tests** (78 Rust/native, 46 frontend, and 6 release-script tests). The two release-asset tests were run separately as described above. GTK tests use isolated Xvfb, D-Bus, and clipboard selections. Upstream Markdown packages emit harmless empty-directive build warnings.

Plugin tests include traversal, unknown grants, changed installed content, out-of-scope reads, descendant symlink escapes, loop cancellation, JS heap exhaustion, missing host capabilities, and spreadsheet-formula escaping. Atomics/shared buffers/promises are not exposed in the runtime.

## 0.2.3 browsing-state acceptance

Twenty-five added frontend tests exercise real React component unmount/remount, local and remote directory navigation, workspace details, back/forward menu provenance, visible filters, selection, package pagination, cleanup result reattachment/expiry, disabled/reset memory, and Markdown unsaved-change protection. They also cover fresh cursor replay after restart, late cursor cleanup, revision/credential isolation, non-UTF-8 path tokens, deferred scroll restoration, manual-scroll precedence, recent-history pruning, and byte/entry/cache limits.

A browser connected to the real Rust development backend used isolated Home/application state and 80 demonstration files. Switching from `Downloads/Projects/Assets` to Documents and back preserved list view, the `Note-0` filter, and a 2100.8-pixel scroll offset. An immediate reload restored the same path, filter, and offset. Route changes save immediately; frequent control/scroll changes are debounced by 700 ms. This is browser evidence; it does not extend Wayland or distribution certification.

Final 0.2.3 deb and AppImage packages also started in separate Xvfb/D-Bus sessions with copies of the demonstration state. Native D-Bus reported 0.2.3 for both, and each retained the nested Assets directory and filter in its session. A real GTK/WebKit development capture verified the restored scroll position and sidebar highlight.

UI snapshots are capped at 256 KiB / 256 entries, 32 KiB per value, and 1000 array items. Inactive remote metadata is bounded by four locations, 2 MiB serialized weight, and four minutes since its last request; cursor handles close on expiry, eviction, or disposal. Restart uses numeric pages with fresh server cursors. Clean results are re-read from existing backend jobs during the same run; released results require a new scan. No file contents, credential forms, server cursors, or full scan results enter durable view state.

## 0.2.2 MinIO accounts and bucket acceptance

Two isolated MinIO services used the default region and custom `lab-region-1`; profiles left region blank. Root and ordinary local IAM usernames/passwords authenticated successfully. An ordinary account paged through 106 buckets; a restricted account listed only its one authorized bucket and was denied access to another. A read-only account lacking `GetBucketLocation` permission also entered its authorized bucket in the custom region.

Scoped recursive upload/download preserved empty folders and verified approximately 9 MB of content without writing into another bucket. Transfer reports and sync previews rejected cross-bucket tokens. Automated fixtures additionally cover ListBuckets continuation tokens, signing-region hints/retries, region XML with declarations, fixed-bucket scope, restricted direct entry, incorrect passwords, and console HTML responses without disclosing credentials or raw server error text.

Browser acceptance used actual sign-in requests for inline errors, empty bucket/region, 106-bucket paging, entry/return/direct navigation, and an English dark layout at 900 pixels.

Both final 0.2.2 deb and AppImage signed in with an ordinary MinIO account in isolated native GTK/WebKit windows, leaving bucket and region blank, then listed buckets and read files from a custom-region bucket. Native D-Bus reported 0.2.2 for each.

## 0.2.1 remote-storage acceptance

Real local MinIO, SFTP, FTP, and explicit FTPS services were tested individually with isolated Home, application state, and credentials:

- A 6,007-entry directory per protocol, read across 44 pages of 137 entries, with no omissions or duplicates; wrong-scope and expired cursors were rejected.
- Batch and recursive directory upload/download, empty directories/files, and a 9 MiB multipart file, with matching round-trip content hashes.
- Existing-file preservation, continued work after individual failures, paginated/filterable reports, and rejection of symlink destination paths.
- Read-only sync previews with missing entries, size/time differences, type/ancestor conflicts, and explicit unverified-content labels for equal sizes.

Rust tests additionally cover cancellation retaining completed files and marking unprocessed entries, temporary-file cleanup, aborting started S3 multipart uploads, OSS V4 signing, profile/credential isolation, replaced upload sources, and preview snapshot boundaries.

Browser checks cover multi-file/folder picking, cross-page selection and navigation, transfer reports, a preview exceeding 6,000 entries, Chinese/English, and a 900-pixel dark layout. The final deb passed native GTK/WebKit file-picker multi-upload and selected download with two byte-identical files. The final AppImage started in extract-and-run mode and successfully browsed SFTP. Actual Alibaba and other cloud buckets still require endpoint-specific acceptance.

## Historical 0.2 memory observations

Samples read `/proc/.../smaps_rollup` for the application and its WebKit descendants. PSS apportions shared pages; summed RSS counts shared pages repeatedly. These are workload-specific observations, not universal memory ceilings.

A long-running 0.1 instance had reached approximately 1.4 GiB PSS / 1.5 GiB RSS in its main process, and about 2110 MiB PSS across its process tree. A separate stale headless converter from that preview pipeline was also found and stopped after ownership/profile verification.

A repeatable isolated Xvfb/D-Bus workload used 72 paths to a synthetic 4500×3000 JPEG (hard-linked), four directories, and 24 navigations, with separate state for each version:

| Stage                    | 0.1       | 0.2 candidate |
| ------------------------ | --------- | ------------- |
| Initial process-tree PSS | 224.9 MiB | 161.0 MiB     |
| After 24 navigations     | 334.4 MiB | 181.4 MiB     |
| After previews settled   | 317.9 MiB | 181.0 MiB     |

The hidden Shelf renderer exited after roughly 20–30 seconds, taking the process tree from four processes back to three. A subsequent short idle sample stabilized around 193 MiB PSS.

A final installed-build sample in a restored real directory/dual-pane session measured:

- Main process: 61.0 MiB PSS / 187.9 MiB RSS.
- Complete process tree: 197.2 MiB PSS / 522.4 MiB RSS, three processes.
- Five-second CPU sample: 0.6% of one logical core.
- A later sample: 197.8 MiB PSS / 523.0 MiB RSS and 0.4% CPU; the main-process values stayed unchanged.

The short workload does not reproduce or fully explain every retained allocation in the hours-old instance. Longer real usage remains part of validation.

Current budgets include 320×240 thumbnails, 2 KiB text thumbnails, 64 KiB text previews, an 8 MiB/64-entry frontend object cache, and up to eight retained completed-job results with 16 MiB serialized content/15-minute retention. Editing still supports complete text within its 5 MiB file limit. Normal job-status polling excludes full scan/report results. Plugin limits are documented in the SDK.

## Interface and actual files

Browser checks used the same Rust core with isolated Home/Trash/state:

- Reviewed and installed official tools; launched a checksum from a selected file's context menu and inspected its actual digest.
- Generated CSV/Markdown/JSON inventory reports, selected a test directory, saved a report, and undid that export. Sources remained unchanged.
- Packaged the template as `.fmp`, imported and ran it through the interface, then disabled it and verified the Run control was disabled.
- Restored two folder tabs after reload and navigated them independently.
- Inspected 1380×880 and 1280×800 layouts, light/dark skins, About, and shortcut help.
- Verified normal/secondary text and accent text contrast across the supplied palettes.

README screenshots are captured from the native WebKit application using generated demonstration files:

- [File browser](screenshots/filemanager-main.png)
- [Advanced Search](screenshots/filemanager-search.png)
- [Smart folder results](screenshots/filemanager-results.png)
- [Markdown split view](screenshots/filemanager-markdown.png)
- [Plugin center](screenshots/filemanager-plugins.png)
- [Themes](screenshots/filemanager-settings.png)

Earlier local acceptance also covered the three browser views, dual panes, PDF page two, Markdown images/save/leave protection, workspaces, bookmarks, apt inventory, and duplicate recovery. It is not an all-platform certification.

## Packages and upgrade

The earlier local 0.2.0 deb/AppImage passed isolated native checks for:

1. Startup while the default Shelf shortcut was occupied.
2. Warm instance navigation using a caller-relative directory.
3. Unicode local file URIs.
4. Raw non-UTF-8 paths through single-instance transport.
5. Lazy creation of the native Shelf window.

The final 0.2.1 deb/AppImage were built and passed the native remote-storage acceptance above. The installed 0.2.0 instance exited through its tray action before a user-level atomic replacement with the tested deb's executable. The new process and D-Bus both report 0.2.1, and the installed executable matches the tested deb byte-for-byte. The previous executable, desktop integration files, and a consistent SQLite snapshot were backed up with a rollback script.

Catalog/settings hashes match across this update. The session, operation history, and legacy data directory remain in place; no fixture connections were added to the user's database. The default directory application remains Dolphin.

The installed 0.2.1 instance subsequently exited through its tray action and was replaced with the tested 0.2.2 deb executable. The new process and D-Bus report 0.2.2 and its executable hash matches the tested package. Catalog, settings, session, and remote-profile hashes and operation-history counts are preserved. A separate backup contains the prior 0.2.1 executable, desktop integration, and consistent SQLite snapshot; Dolphin remains the default directory application.

Local generated package hashes are written to `target/release/bundle/SHA256SUMS`; generated packages and private runtime evidence are not source-control inputs. A source push is separate from a tagged/published GitHub Release.

## Remaining acceptance work

Native Wayland drag/drop, shortcuts, edge detection, portals, scaling/multiple monitors, login/reboot, and broader distribution installation follow the [roadmap](../ROADMAP.md). Signed online plugin distribution remains planned. Application updates are implemented from 0.2.4; see the [update guide](releases.md). Short regression tests do not prove days of stable resource use.
