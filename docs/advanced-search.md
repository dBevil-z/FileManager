# Advanced Search design and validation

[English](advanced-search.md) · [简体中文](advanced-search.zh-CN.md) · [User guide](file-tools.md#advanced-search)

## Start with a name or a recent visit

The search home screen shows up to four recent searches and five recent visits without scanning the disk or fetching thumbnails. Pick a scope, then use a shortcut to find files by type, items modified in the last 24 hours or files of at least 100 MiB. Any keywords you entered still apply.

![Search home](screenshots/filemanager-search.png)

Select a recent search to reuse its scope and filters. Use the arrow keys to select a result, Enter to open it and Space to preview it. The row actions let you reveal the file, copy its path or add a reference to Drop Shelf. After revealing a file, Back reruns the query and tries to restore the selected path when navigation memory is enabled. A smart folder keeps frequently used criteria in the sidebar.

![Matching names in different folders](screenshots/filemanager-results.png)

## Query lifecycle

| Stage | Behavior |
| --- | --- |
| Type | Wait for IME composition to finish. After about 250 ms, a machine-wide name query can check up to 1,024 candidates from an existing plocate index. No background indexer is added. |
| Submit | With no result selected, Enter searches directories. Ordinary words match names. A slash switches to path matching. Absolute paths and paths starting with `~/` get a direct check. Indexed candidates are checked against scope, permissions and current file state. |
| Traverse | Prioritize home, workspaces and recent locations while including accessible local system directories. Read directories in rotating batches. Automatic traversal excludes network mounts, removable media and virtual filesystems. Directory symlinks are never followed. |
| Filter | Filter by type, extension, size, date or hidden status. Select `.git`, `.cache`, `node_modules` or `target` directly to search inside them. Scoped content search covers UTF-8 text, code, Markdown and CSV. Office and PDF files remain searchable by name. |
| Display | Rank exact names, prefixes, substrings and path matches in that order. Filter returned items by type or sort by time, name or size without rescanning. Lists above 50 entries render only the visible rows and a buffer. Partial searches report skips and limits. |
| Cancel | Esc closes a panel, stops the task while retaining visible items, then returns home. Changing queries or scopes and leaving the page cancel the previous request. Late results cannot overwrite the current search. |

The [page](../src/features/AdvancedSearch.tsx) uses a [controller](../src/hooks/useSearch.ts) to retrieve changes by job ID and revision. The [job queue](../crates/filemanager-core/src/jobs.rs) releases final result data when consumed. The [engine](../crates/filemanager-core/src/search.rs) limits traversal to 15 seconds, 200,000 items and 30 levels. A result set holds at most 500 entries and 1 MiB of entry data. A reusable buffer reads the first 256 KiB per supported file, with 64 MiB of cumulative reads per query.

## Privacy and persistence

[History](../src/lib/search-history.ts) deduplicates up to 30 searches by query, scope and filters. The scope may include a folder path. Drafts, cancelled or failed requests, path and content queries and results stay out of search history. The 20 recent visits include external opens once the system launcher accepts the request. Pausing search or file recording preserves existing entries. Turning off folder recording clears folder history.

Work data exports omit history and results. Explicitly saved smart folders include their filters and any content keywords. Restarting restores the search page or a smart folder ID.

## Local workload

On 2026-12-26 we tested the 0.2.11 search changes in a release build before the version bump on Linux x86_64 using Xvfb, software-rendered WebKit and an isolated profile. We summed PSS from Linux `smaps_rollup` across the application process tree. Peak sampling was about every 100 ms. These numbers describe one run.

| Scenario | Process tree PSS |
| --- | ---: |
| Ordinary folder baseline | 203.0 MiB |
| Search home after 30 seconds | 201.8 MiB |
| Folder name / scoped text peaks | 216.1 / 215.0 MiB |
| 500 results / machine-wide peaks | 215.2 / 219.1 MiB |
| 30 cycles, back in the folder for 60 seconds | 239.4 MiB |
| 60 cycles, back in the folder for 60 seconds | 249.2 MiB |

A 201,000-file fixture exercised result and traversal limits. Cycles alternated name, content, large-directory and machine-wide searches, cancelling the last type early. The first 30 cycles retained an additional 36.4 MiB against a 10 MiB goal. The next 30 added another 9.8 MiB, including about 9.5 MiB in the WebKit renderer. Longer sessions and memory retention still need investigation.

Direct traversal worked with an unreadable system index. A separate small plocate database exercised suggestions, misses and scan deduplication. Five input-to-first-frame measurements took 325–355 ms including the 250 ms input delay. Large indexes, physical drive disconnection and other desktop backends need separate coverage.
