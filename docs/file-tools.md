# FileManager user guide

[English](file-tools.md) · [简体中文](file-tools.zh-CN.md)

## GNOME default file manager

On Ubuntu GNOME, install FileManager and select **Settings → Default file manager → Use FileManager**. This affects only your account. Finish screen sharing and close file dialogs first because switching restarts the desktop portal.

- Folders open in FileManager. If **Show in folder** stays **Queued**, close all Nautilus windows or sign out and back in to release `FileManager1`, then select **Refresh**.
- GNOME opens your home folder with `Win+E`. FileManager adds `<Super>e` to your `home` shortcuts only if available. Existing bindings stay in place.
- Only apps using the portal for opening, saving or uploading files get the new picker. **Use system file chooser** switches back to GNOME or GTK for one request. FileManager leaves the global `GTK_USE_PORTAL` setting alone.

Select **Restore previous settings** on the same page before uninstalling, moving the executable or downgrading. Keep `~/.config/filemanager/desktop-integration/` while enabled.

## KDE default file manager

In **Settings → Default file manager**, select **Use FileManager** for the current user. This requires an installed copy, KDE Plasma, a systemd user session, XDG Desktop Portal with KDE and GTK backends, and Python 3 with PyGObject. Switching restarts the portal service. Finish screen sharing and open file dialogs first.

![Four integration indicators in the KDE default file manager settings](screenshots/filemanager-integration.png)

- Folders open in FileManager. Win+E moves with them if Dolphin held the binding. Custom bindings are left alone.
- FileManager1 handles requests to reveal local items. If another file manager owns the service, close its windows and refresh the status. FileManager leaves existing windows open.
- Portal clients can open files, select directories and multiple items, and save files. Select **Use system file chooser** to switch to KDE for one request. Requests with extra choices use KDE and batch saves use GTK. Some GTK apps need a new login session. Applications with private dialogs or explicit launchers keep their own behavior.

Select **Restore previous settings** on the same page before uninstalling, moving the executable or downgrading. Keep the rollback record in `~/.config/filemanager/desktop-integration/` while enabled.

## Verify a checksum manifest

Open **Tools → Verify checksum manifest**, choose a GNU `SHA256SUMS` or `SHA512SUMS` file and start verification. Each row reports match, mismatch, missing file, unsafe path or read failure. Filter by filename or status, or show issues only. Expand a row to compare and copy the expected and actual digests. **Copy all issues** copies the issue summary for the entire manifest. Verification is read-only, runs in the background and can be cancelled; Task Center also shows its status.

Leaving this page keeps the background job running; returning restores its retained result until the normal result budget expires. The file picker supports more pages and direct file-path entry.

The manifest directory is the scope. Linux openat2 enforces beneath-root resolution, including concurrent directory-rename protection; unsupported kernels fail closed. Absolute paths, parent-directory traversal, symbolic links and special files are not read. Nested regular files, spaces, GNU escaped filenames, CRLF and uppercase digests are supported. Each manifest uses a single algorithm, is at most 1 MiB and contains at most 5000 unique paths. Files replaced or modified while hashing are not reported as matching. Only UTF-8 manifests are supported.

## Import and export themes

In **Settings → Appearance**, select **Import theme package**. Review both light and dark previews, then choose **Import and apply**. Cancellation leaves settings unchanged. Select one of the built-in low-saturation backgrounds or choose a local PNG, JPEG or WebP image. Apply the image to the current theme or all themes, preview the selected image, and adjust blur from 0 to 32 px. Custom themes persist across restarts and can be selected or deleted like other skins. **Export current theme** asks for a destination folder and saves a JSON package including current accent, folder-color and optional background settings; an existing filename is not overwritten. Exports can be undone from operation history.

Packages are JSON objects using schema v1 or v2. They contain `name`, `accent`, `folder`, `dark` and `light`, with an optional background descriptor in v2. Colors use `#RRGGBB`; the two surface arrays each contain five colors. Packages must preserve text contrast, contain no CSS/scripts or unknown fields, and be at most 3 MiB. Background images are limited to 2 MiB, with opacity from 0 to 0.4 and blur from 0 to 32 px, and are validated before saving. Up to 12 custom themes are supported. Export a built-in theme to obtain a valid starting template.

## Directory pagination

The file browser initially reads detailed metadata for 1000 entries. **Load more** continues a scoped, sorted name snapshot without rescanning the directory. File metadata is read when each page is requested. Filtering, sorting and Select all apply to loaded entries; use Advanced Search for a recursive search of a larger scope. Revealing a file from search loads further pages as needed.

Only partial listings requested by paged clients retain name snapshots. A local refresh control recovers an expired continuation without resetting the other pane. Name snapshots expire after two minutes; at most four snapshots and 64 MiB of estimated retained data are cached per application instance. A directory is limited to 200000 entries. Membership changes, expired/evicted tokens and mismatched directory/hidden-file options reject continuation; refresh the directory to start again. Old offset-only API clients remain supported.

Run the repeatable 100000-file measurement with:

```bash
cargo test -p filemanager-core --test directory_pages directory_pagination_budget_100k -- --ignored --nocapture
```

The test checks page ordering and prints first-page and continuation times. Timings depend on the filesystem and machine; they are not a universal latency guarantee.

## Advanced search

Open **Advanced Search** in the sidebar. Enter a name or a path containing `/`, including an absolute path or one starting with `~/`. Recent searches and visits appear without scanning the disk. After about 250 ms of inactivity, a machine-wide name query can use an existing `plocate` index for suggestions. Press Enter to scan directories if the index is stale or unavailable. Use ↑ / ↓ to select an item, Enter to open it, and Space to preview it. Esc closes a panel, stops a search, or returns to the search home screen.

- **Scope** covers accessible local files and folders, including system directories. The home folder, workspaces and recent locations have priority. Automatic scans skip network mounts, removable devices, virtual filesystems and hidden items. They do not follow directory symlinks. Choose a drive, folder or workspace to narrow the scope. Hidden items are optional. Select a `.git`, `.cache`, `node_modules` or `target` folder directly to search inside it.
- **Quick searches** use the current scope and any keywords you entered. On the search home screen, find items modified in the last 24 hours, files of at least 100 MiB, or a specific type such as documents, spreadsheets, PDFs, images, videos or archives.
- **Filters** include type, extension, size and modification time. To search file contents, narrow the scope and choose text content in the filter panel. The search reads up to 256 KiB per UTF-8 text, code, Markdown or CSV file and 64 MiB in total.
- **Results** show counts by type for items returned so far. Select a type to narrow the list or **All** to restore it. Sort by relevance, modification time, filename (natural order) or size (largest first). Switching types and sorting do not trigger another scan. Saving a smart folder includes the selected type.
- **File actions** let you reveal a file in its containing folder, copy its path, drag it out of the list or add it to Holding in Drop Shelf. Holding stores a reference without copying or moving the file.
- **Search limits** cap results at 500 entries and 1 MiB of entry data. Traversal stops at 200,000 items, 30 levels or 15 seconds. Check the message for skipped locations or limits and narrow the scope to retry.
- **History** holds up to 30 searches and 20 recent visits locally. Remove individual entries or clear a list. Content keywords, path queries and result lists stay out of search history. Pausing search or file recording keeps previous entries. Disabling folder recording clears folder history. Conditions explicitly saved as smart folders are included in data backups, including content keywords.

## Packages

In **Packages**, press Ctrl+F to search names, versions and descriptions. Separate keywords with spaces, filter by source or installation type and sort by name, size or source. The storage total includes installed packages with a reported size.

- **Updates** lists candidates from the local APT index. Refreshing the list leaves the index unchanged. Select an installed APT package to follow declared dependencies between installed packages or locate registered paths under **Files**. The list excludes virtual package resolution and loads up to 2,000 paths or 512 KiB per package.
- **Multiple versions** shows current and old revisions together. Residual settings have their own tab. Open **Software cache** to measure or open a cache folder.
- **Export** uses checked packages or all matching pages when nothing is checked. CSV records versions. Install scripts leave versions unpinned and skip automatic dependencies, old revisions, residual entries and missing commands. Review scripts and copied commands before running them yourself.

## Smart Clean

When you open **Smart Clean**, a quick scan checks Downloads, Desktop, Documents, Videos and known caches. It lists up to three of the largest files per category. Select a file to locate it or a category for a targeted scan. Time and entry limits can produce a partial result. Choose a smaller scope to check it more closely.

**Start scan** also checks for duplicates. Its default scope includes `~/.cache` and caches such as npm, Gradle and Cargo. Select the scope below the button to choose one or more folders. Rescans reuse the selected scope. Scans are read-only. A manual scan continues in the background when you leave the page.

- **Targeted scans** cover duplicates, developer and app caches, large files, old downloads, installers, screen recordings and mail attachments. Old downloads use modification times within Downloads. Mail attachments default to `~/.local/share/akonadi/file_db_data`. Check that you can download the mail again. Open Packages to review residual settings and multiple versions.
- **Scan rules** adjust the large file and old download thresholds, initially over 500 MiB and over 90 days. Duplicate detection compares nonempty files of equal size using SHA-256, up to 1 GiB per file and 3 GiB of reads. If you reach a scan or report limit, try a smaller folder.
- **Review files** by filtering names or paths, sorting, previewing or showing the enclosing folder. The combined scan lists duplicates only in their groups and excludes one kept copy per group from the review total. Use “Keep instead” to change it. Scans skip application data and Trash directories, including external drives’ `.Trash` and `.Trash-UID`. The app rechecks each file and its retained copy before moving anything to Trash. The header selects eligible files on this page. Switching category or filter clears the selection.
- **Move to Trash** asks you to confirm the count and size. The app checks for changes first. Use “Undo cleanup” or restore files from Trash. Moving files to Trash does not immediately free space. If interrupted, check Trash and Task Center.

## Recent folders

The sidebar keeps the last 20 successfully opened local folders in visit order across restarts. Search paths, validate and open a location, add it to favourites, remove one entry, or confirm clearing history. Recent locations also appear in the `Ctrl+K` switcher. Missing folders remain listed with an error so a disconnected drive can be reattached or its entry removed.

Turn off **Settings → Browsing and restore → Record recent folders** to stop recording and clear history. This preference is independent of navigation memory. Failed opens, preview-only folders, and the standalone Drop Shelf do not add entries.

## New file templates

Choose **New file…** on the toolbar or right-click empty space and select **New**. Under **Settings → New file types**, choose from 16 templates with matching icons. Plain text, Word, Excel, PowerPoint, Markdown and CSV are enabled by default. Markdown starts with a heading, JSON with an empty object, and TXT and CSV files are empty.

The dialog selects only the filename stem. Switching templates replaces a matching extension, so `report.v2.txt` becomes `report.v2.xlsx` when you choose Excel. Custom extensions stay intact. Office documents require the matching extension. The template extension alone is not a valid name. The entire filename must fit within 255 UTF-8 bytes.

Creation refreshes the directory and selects the new entry. Existing files and symlinks are preserved; invalid names and write errors remain visible for correction. File creation uses the existing undo mechanism.

## Work data backup and migration

Use **Settings → Work data backup** to export or import a JSON backup, limited to 1 MiB, 2000 entries per regular section and 20000 file-tag paths. It includes workspaces and layouts, favourite folders, bookmark collections, bookmarks, smart folders and file tags. It stores references; back up actual files separately. Remote connections, credentials, app settings and browsing history are excluded. Backups contain local paths and bookmark URLs, so store them carefully.

Imports validate the format, version, fields, URL protocols and counts, then preview additions and skipped entries. Nothing is saved until **Merge work data** is selected. Existing records are retained with these duplicate rules:

- Favourite folders match by path, collections by name and bookmarks by URL.
- Workspaces match by name and ordered path list; local layout and other fields are retained.
- Smart folders match by name, complete filters and remapped scope.

New entries receive new IDs, with collection/bookmark/workspace/search relationships remapped. Dangling references are removed; searches with missing workspaces are skipped. Importing the same backup again does not add duplicates. Failed saves retain the preview for retry. Successful merges can be undone from Task Center operation history. Check paths after migration: importing does not create, move or overwrite referenced files.

## Settings, Task Center and Trash

In KDE, open these pages from KRunner with `filemanager settings`, `filemanager tasks` or `filemanager trash`.

- **Settings**. Press Ctrl+F to find a category, setting, template or shortcut such as `Ctrl+K`. Escape clears the query. Reset the appearance, new file types and shortcuts separately. Drop Shelf stays closed by default when dragging files or hovering at the top edge. Use Ctrl+Alt+Space to open it manually. In Desktop and Drop Shelf settings you can enable either trigger, or add, reorder and unpin folders to assign keys 1–9. Removing the last pin restores common locations. Resource polling runs while the resource panel is visible.
- **Task Center**. Active and queued jobs appear first. Filter by type, status or path. Expand a job to see elapsed time, copy errors or locate output files. Manifest checks include a summary by outcome. Detailed results expire. To undo an operation, open **Operation history**, verify the operation and timestamp, then confirm after background jobs finish.
- **Trash**. Search by original path or name and filter by type and deletion date. Select all applies to the current page. Selections persist across pages and clear when filters change. Restoring in place preserves existing files. **Restore to…** picks an unused name at the destination and keeps the original in Trash for cross-volume copies. Choose a destination outside Trash with no symbolic links in the path.
- **Permanent deletion**. Clear filters and selections before emptying Trash. The confirmation lists the top-level entries in scope. Other entries added later are kept. Deleting a folder permanently removes its contents. The listing excludes folder contents from size totals and does not check for individual changes deep inside a folder.

## Places, favourites, workspaces and bookmarks

- Drag the right edge of the sidebar to resize it. Double-click the edge to reset its width. The control beside Quick switcher adjusts spacing and expands or collapses all sections. Navigation memory restores these preferences after a restart.
- Press **Ctrl+K** to find tools, favourite names or paths, workspaces, bookmarks and tags, collections, saved searches and files. Select with ↑ or ↓ and press Enter to open. An open folder reuses its tab.
- **Locations** shows common folders, drive capacity and recent folders. Click a star to save a favourite. Drag a file from the file pane to a sidebar folder to move it. Hold Ctrl as you start dragging to copy it.
- **Favorites** lets you search by name or path and copy paths or remove shortcuts in batches. Check paths to find broken shortcuts and choose new locations. Drag favourites in the sidebar to reorder them. Removing a shortcut keeps the original folder and its contents.
- **Workspaces** can save and restore tabs and a split-pane layout. Relocating a folder updates tabs and the right pane that point to it. If a smart folder uses the workspace, change its search scope before deleting the workspace or archive the workspace instead.
- **Bookmarks** can show duplicate links or untagged items. Select multiple bookmarks to tag them or add them to a collection. Paste a web address outside a text field to start a new bookmark. Bookmarks and backup imports accept HTTP or HTTPS links without embedded usernames or passwords.

## File browser

- **Address bar** — Press Ctrl+L to type a path. Use ↑ and ↓ to choose a suggestion, Tab to complete a folder, and Enter to open the folder or reveal the file. Alt+↑ goes up one level. The star toggles the current folder in favourites.
- **Tabs and split panes** — Drag to reorder tabs or use the tab menu to move left or right, duplicate a tab or open its folder in the right pane. Middle-click to close and press Ctrl+Shift+T to reopen. Double-click the divider to split evenly. F5 refreshes a single pane. In split view F5 copies and F6 moves the selection to the other pane.
- **File list** — Click a column heading to reverse its sort order. Check multiple items, use Shift to extend a range or Ctrl+I to invert selection at the current level. Ctrl+F filters the current folder and Esc ends filtering. Large folders show and select items from loaded pages.
- **Preview** — Drag the left edge to resize and double-click it to reset. With no selection you can measure the current folder on demand. Cancel a measurement with the cancel button, by switching targets or by closing the pane. Select several items to see a breakdown by type and known file sizes, copy names or paths, and preview individual files.
- **Context menu** — Right-click or press Shift+F10 to copy names or choose a destination for copying or moving files. Drop onto a highlighted folder tab or ancestor in the address bar. An internal drag moves by default. Hold Ctrl as you start dragging to copy.

## Dialogs and shortcuts

- Expand a wide dialog with its top-right button or double-click the title. Esc closes the topmost dialog.
- **Quick switcher** — Press Ctrl+K and choose a category. In **All** or **Files**, type at least two characters to search the active folder or workspace. Other pages search your home folder. Changing the query or closing the dialog stops the previous temporary search. Ctrl+Enter carries the query into Advanced Search.
- **File picker** — Drag any edge or corner to resize the dialog. Click a folder in the path to jump to that level. Switch between icons, list and columns on the toolbar. The dialog remembers its size, expanded state and view across restarts, even when navigation memory is off. Back and Forward (Alt+← and Alt+→) revisit folders until you close the picker. In columns, click a folder to open it or use its checkbox to select it when choosing folders. Ctrl+L edits the path, Esc leaves path editing, Ctrl+F filters this folder, Ctrl+H toggles hidden entries and Alt+↑ goes up. You can create a destination folder. Multiple selections persist across folders. Review the selection before confirming an upload or share. Select up to 256 items for a LAN share or 1,000 for a remote upload.
- **File operations** — Text templates accept initial content. Batch rename shows old and new names and can show changed items only. Compare conflicting versions before confirming replacements. A file marked Skip stays in place even if the destination disappears.
- **Extraction** — Select up to 1,000 items across pages. Selecting a folder includes its descendants. To exclude individual files, uncheck the folder and select the files you want. Filtering applies to the current page and requires a selection before extraction. Clear the filter and selection to use **Extract all**.
- **Compare and sync** — Check the transfer direction. Switching pages and filtering preserves checked items, with a count for those outside the current view. Changing direction clears the selection.
- **Markdown** — Ctrl+F searches the source. Press Enter or Shift+Enter to move between matches, then Esc to return to the source. Ctrl+G and Ctrl+Shift+G repeat the search. The outline uses rendered preview headings. Ctrl+S saves.
- **Other tools** — Filter Git changes and copy relative paths. Filter recent logs before copying. Copy selected paths in Drop Shelf or remove references while keeping the source files.
