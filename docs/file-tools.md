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
