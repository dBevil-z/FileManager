# Theme packages, checksum manifests and large directories

[English](file-tools.md) · [简体中文](file-tools.zh-CN.md)

## Verify a checksum manifest

Open **Tools → Verify checksum manifest**, choose a GNU `SHA256SUMS` or `SHA512SUMS` file and start verification. Each row reports match, mismatch, missing file, unsafe path or read failure. Filter the results and expand a row to compare expected and actual digests. Verification is read-only, runs in the background and can be cancelled; Task Center also shows its status.

Leaving this page keeps the background job running; returning restores its retained result until the normal result budget expires. The file picker supports more pages and direct file-path entry.

The manifest directory is the scope. Linux openat2 enforces beneath-root resolution, including concurrent directory-rename protection; unsupported kernels fail closed. Absolute paths, parent-directory traversal, symbolic links and special files are not read. Nested regular files, spaces, GNU escaped filenames, CRLF and uppercase digests are supported. Each manifest uses a single algorithm, is at most 1 MiB and contains at most 5000 unique paths. Files replaced or modified while hashing are not reported as matching. Only UTF-8 manifests are supported.

## Import and export themes

In **Settings → Appearance**, select **Import theme package**. Review both light and dark previews, then choose **Import and apply**. Cancellation leaves settings unchanged. Custom themes persist across restarts and can be selected or deleted like other skins. **Export current theme** asks for a destination folder and saves a JSON package including current accent and folder-color overrides; an existing filename is not overwritten. Exports can be undone from operation history.

Packages are JSON objects containing exactly `schema_version: 1`, `name`, `accent`, `folder`, `dark` and `light`. Colors use `#RRGGBB`; the two surface arrays each contain five colors. Packages must preserve text contrast, contain no CSS/scripts or unknown fields, and be at most 16 KiB. Up to 12 custom themes are supported. Export a built-in theme to obtain a valid starting template.

## Directory pagination

The file browser initially reads detailed metadata for 1000 entries. **Load more** continues a scoped, sorted name snapshot without rescanning the directory. File metadata is read when each page is requested. Filtering, sorting and Select all apply to loaded entries; use Advanced Search for a recursive search of a larger scope. Revealing a file from search loads further pages as needed.

Only partial listings requested by paged clients retain name snapshots. A local refresh control recovers an expired continuation without resetting the other pane. Name snapshots expire after two minutes; at most four snapshots and 64 MiB of estimated retained data are cached per application instance. A directory is limited to 200000 entries. Membership changes, expired/evicted tokens and mismatched directory/hidden-file options reject continuation; refresh the directory to start again. Old offset-only API clients remain supported.

Run the repeatable 100000-file measurement with:

```bash
cargo test -p filemanager-core --test directory_pages directory_pagination_budget_100k -- --ignored --nocapture
```

The test checks page ordering and prints first-page and continuation times. Timings depend on the filesystem and machine; they are not a universal latency guarantee.

## Advanced search

Open **Advanced search** in the sidebar. Enter a name or a path containing `/`, including an absolute path or one starting with `~/`. Recent searches and visits appear without scanning the disk. After about 250 ms of inactivity, a machine-wide name query can use an existing `plocate` index for suggestions. Press Enter to scan directories if the index is stale or unavailable. Use ↑ / ↓ to select an item, Enter to open it, and Space to preview it when the list has focus. Esc closes a panel, stops a search, or returns to the search home screen.

- **Scope** covers accessible local files and folders, including system directories. The home folder, workspaces and recent locations have priority. Automatic scans skip network mounts, removable devices, virtual filesystems and hidden items. They do not follow directory symlinks. Choose a drive, folder or workspace to narrow the scope. Hidden items are optional. Select a `.git`, `.cache`, `node_modules` or `target` folder directly to search inside it.
- **Filters** include type, extension, size and modification time. To search file contents, narrow the scope and choose text content in the filter panel. The search reads up to 256 KiB per UTF-8 text, code, Markdown or CSV file and 64 MiB in total.
- **Results** are capped at 500 entries and 1 MiB of entry data. Traversal stops at 200,000 items, 30 levels or 15 seconds. Check the message for skipped locations or limits and narrow the scope to retry. The reveal action opens the containing folder and selects the file.
- **History** holds up to 30 searches and 20 recent visits locally. Remove individual entries or clear a list. Content keywords, path queries and result lists stay out of search history. Pausing search or file recording keeps previous entries. Disabling folder recording clears folder history. Conditions explicitly saved as smart folders are included in data backups, including content keywords.

## Recent folders

The sidebar keeps the last 20 successfully opened local folders in visit order across restarts. Search paths, validate and open a location, add it to favourites, remove one entry, or confirm clearing history. Recent locations also appear in the `Ctrl+K` switcher. Missing folders remain listed with an error so a disconnected drive can be reattached or its entry removed.

Turn off **Settings → Browsing and restore → Record recent folders** to stop recording and clear history. This preference is independent of navigation memory. Failed opens, preview-only folders, and the standalone Drop Shelf do not add entries.

## New file templates

Choose **New file…** on the toolbar or right-click empty space and select **New**. Under **Settings → New file types**, choose from 16 templates with matching icons. Plain text, Word, Excel, PowerPoint, Markdown and CSV are enabled by default. Markdown starts with a heading, JSON with an empty object, and TXT and CSV files are empty.

The dialog selects only the filename stem. Switching templates replaces a matching extension, so `report.v2.txt` becomes `report.v2.xlsx` when you choose Excel. Custom extensions stay intact. Office documents require the matching extension. The template extension alone is not a valid name. The entire filename must fit within 255 UTF-8 bytes.

Creation refreshes the directory and selects the new entry. Existing files and symlinks are preserved; invalid names and write errors remain visible for correction. File creation uses the existing undo mechanism.

## Work data backup and migration

Use **Settings → Work data backup** to export or import a JSON backup, limited to 1 MiB and 2000 entries per section. It includes workspaces and layouts, favourite folders, bookmark collections, bookmarks and smart folders. It stores references; back up actual files separately. Remote connections, credentials, app settings and browsing history are excluded. Backups contain local paths and bookmark URLs, so store them carefully.

Imports validate the format, version, fields, URL protocols and counts, then preview additions and skipped entries. Nothing is saved until **Merge work data** is selected. Existing records are retained with these duplicate rules:

- Favourite folders match by path, collections by name and bookmarks by URL.
- Workspaces match by name and ordered path list; local layout and other fields are retained.
- Smart folders match by name, complete filters and remapped scope.

New entries receive new IDs, with collection/bookmark/workspace/search relationships remapped. Dangling references are removed; searches with missing workspaces are skipped. Importing the same backup again does not add duplicates. Failed saves retain the preview for retry. Successful merges can be undone from Task Center operation history. Check paths after migration: importing does not create, move or overwrite referenced files.
