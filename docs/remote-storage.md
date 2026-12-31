# Remote storage

English · [简体中文](remote-storage.zh-CN.md)

Open **Remote storage → Add connection** in the sidebar. Enter the server and credentials, then use **Test connection** to check that the starting folder can be listed. Save the connection to browse, filter a page, create folders, and upload or download batches of files and directories in the background. Deleting a file or an empty folder requires confirmation. Connections can also be made read only.

![Choose a connection protocol in Remote storage](screenshots/filemanager-remote.png)

| Storage                | Example endpoint                          | Setup                                                                                                                                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MinIO                  | `https://minio.example.com:9000`          | Select MinIO, enter the API endpoint and local credentials. Bucket and region are optional; path-style addressing is used.                                                                                                                                                                  |
| AWS S3 / S3 compatible | `https://s3.ap-southeast-1.amazonaws.com` | Enter the access key, secret key, and optional session token; choose the required addressing style. Leave bucket blank to list buckets, or region blank for automatic detection.                                                                                                                                    |
| Alibaba Cloud OSS      | `https://oss-cn-hangzhou.aliyuncs.com`    | Select Alibaba Cloud OSS. Enter the regional endpoint, region (`cn-hangzhou`), bucket, AccessKey, and optional STS token. The app adds the bucket subdomain and uses [native OSS V4 signing](https://www.alibabacloud.com/help/en/oss/developer-reference/guidelines-for-upgrading-v1-signatures-to-v4-signatures). |
| NAS (SMB)              | `smb://nas.example.com:445`               | Enter the share name, username, and password. The starting folder is relative to the share root. |
| SFTP                   | `sftp://files.example.com:22`             | Enter the SSH user and choose an SSH agent, private key file, or password. The host key is checked against the system and user's OpenSSH `known_hosts` before authentication. Verify new fingerprints with the server administrator.                                                                                |
| FTP or explicit FTPS   | `ftps://files.example.com:21`             | Enter the username and password, or use `anonymous`. Connections use passive mode. Explicit FTPS requires `AUTH TLS` and a system-trusted certificate. `ftp://` is unencrypted.                                                                                                                                     |

## Connections and pinned folders

Search by name, address or protocol, pin connections or filter by read-only access and missing credentials. Choose a protocol to open its form. Use **All connections** to return from the browser or enter `filemanager remote` in KDE KRunner to open the list.

- Choose icons, list or columns beside the filter, including on the MinIO and S3 bucket picker. The layout applies across remote connections. Switching views keeps the current folder and checked items. File icons use the same categories as local files without downloading remote thumbnails.
- In columns, click a folder to open it on the right. Nearby parent folders stay on the left for quick navigation between siblings. Click a filename to preview it. In icons and columns, the ellipsis menu offers downloads and relative path copying.
- Go to a folder relative to the starting folder, such as `projects/docs/`. Enter `/` to return to the start. Star a subfolder to add it to **Pinned folders**.
- Each connection supports up to 12 pins per bucket. Pins stay separate when changing servers, accounts, shares or roots. Connection and folder pins use browsing memory and may be lost when it is disabled, reset or pruned.
- Name and type filters and sorting apply to the loaded page and expanded child pages. Copying relative paths and downloading selected items includes checks from other pages and hidden results. Clear the selection before picking only visible items.

## Connect Aliyun Drive through local CloudDrive2

New connections under **Remote storage → Aliyun Drive** use CloudDrive2 by default. You don't need an Aliyun Drive developer app.

1. [Install and start CloudDrive2](https://www.clouddrive2.com/help) separately on this computer. Select **Open CloudDrive2** to visit the [local dashboard](http://127.0.0.1:19798/). To keep drive credentials on this computer only, turn off [cloud sync](https://www.clouddrive2.com/privacy) when signing in.
2. Under **Cloud storage → Add cloud storage**, select **Aliyun Drive Open** and authorize your drive. In [WebDAV settings](https://www.clouddrive2.com/features), enable the DAV server, allow CloudDrive account access and disable anonymous access. Set the account root to Aliyun Drive to limit access to that drive.
3. In FileManager, enter your CloudDrive2 email and password or dedicated WebDAV credentials. Keep your Aliyun Drive password private. Select **Sign in and save**. **Read-only connection** is on by default. To upload, check that the server permits writes, then clear this option.

The preset uses a fixed address, `http://127.0.0.1:19798/dav`. For a custom port or path, select **Cloud drive (WebDAV) → Other WebDAV service** and enter the full URL.

## Sign in directly to Aliyun Drive or Baidu Netdisk

Under **Remote storage**, choose **Aliyun Drive → Direct developer app connection** or **Baidu Netdisk**. Both options use the provider APIs directly without CloudDrive2 or OpenList.

1. Provide credentials for an approved application with QR authorization and file access. FileManager ships without shared client secrets. Do not enter a personal cloud password.
   - [Aliyun Drive developer portal](https://www.alipan.com/developer) provides a Client ID and Client Secret. This build uses confidential-client QR authorization, requests `user:base` and `file:all:read`, and opens the default drive.
   - The [Baidu Netdisk developer portal](https://pan.baidu.com/union) provides an App Key and Secret Key. Below the sign-in form, the official guides cover [app creation](https://pan.baidu.com/union/doc/使用入门/创建应用/), [QR authorization](https://pan.baidu.com/union/doc/使用入门/接入授权/设备码模式授权/) and [folder permissions](https://pan.baidu.com/union/doc/使用入门/接入授权/目录授权/). FileManager requests `basic,netdisk`. Access depends on the application and the account grant.
2. Generate the QR code, scan it with the provider’s mobile app and check the app name and requested permissions before approving. Once FileManager can read the root, select **Sign in and save**.
3. Direct connections support browsing, previews and downloads. The database stores the label and app ID. App secrets and tokens stay in memory unless you opt into the system keyring. FileManager attempts to refresh expiring tokens. Edit the connection to authorize again if needed.
4. Removing a connection deletes local configuration and saved credentials. Revoke the grant separately in the provider’s account settings.

Provider limits may apply to access, download speed and traffic. Existing WebDAV connections remain available for uploads.

## Connect a cloud drive with WebDAV

Choose **Remote storage → Cloud drive (WebDAV)**. Enter the full HTTPS URL including the service path. Keep credentials in their separate fields. A local gateway can also use `http://127.0.0.1:port/dav/`. **Sign in and save** checks the starting folder first. Consider a read-only connection for your first test.

- **Aliyun Drive and Baidu Netdisk**. Authorize [Aliyun Drive Open](https://doc.oplist.org/guide/drivers/aliyundrive_open) or [Baidu Netdisk](https://doc.oplist.org/guide/drivers/baidu) in your own OpenList instance. Enable [WebDAV read access](https://doc.oplist.org/guide/advanced/webdav) for a dedicated user and select the [local proxy WebDAV policy](https://doc.oplist.org/guide/drivers/common) on the storage. Enter the gateway address, such as `https://cloud.example.com/dav/`, and gateway credentials. Set the mount name in **Advanced settings → Starting folder** to open that drive directly. Keep cloud credentials and OAuth tokens out of FileManager. The gateway is separate software. Alibaba Cloud OSS has its own object storage connection.
- **Nutstore**. The preset fills in `https://dav.jianguoyun.com/dav`. Use your account and an [app password](https://help.jianguoyun.com/?p=2064) generated in Security options.
- **Nextcloud and other WebDAV services**. Paste the full URL and use the app password provided by your service. For [Nextcloud](https://docs.nextcloud.com/server/stable/developer_manual/client_apis/WebDAV/basic.html), an example is `https://cloud.example.com/remote.php/dav/files/username/`.

The client uses Basic authentication and blocks redirects. Directory pages come from one `PROPFIND` response, capped at 8 MiB. The service may impose its own item limits. Previews and downloads require file size metadata. Grant create, upload and rename permissions for uploads. FileManager stages the file in the destination folder, checks its size, then uses `MOVE` with `Overwrite: F`. Avoid concurrent writes to the same path if your gateway ignores this condition. Interruptions or missing strong ETags can leave `.filemanager-*` temporary files. Manage deletions in your cloud service to avoid recursive WebDAV directory deletion.

## Connect a NAS over SMB

1. Open **Remote storage → Add connection** and select **NAS (SMB)**. Enter a connection name and an endpoint. The default port is 445. For the local Docker example, use `smb://127.0.0.1:14445`.
2. Enter a single share name such as `Fileos` in its own field. Leave the starting folder blank in **Advanced settings** for the share root, or enter a relative path such as `projects/docs`. Save a separate connection for each share.
3. Enter your NAS username and password. **Test connection** checks that the starting folder is readable. **Sign in and save** runs this check automatically. Changing the address, share or account requires entering the password again.

SMB 2 and 3 shares work without a mount. Read-only connections support preview and download. Configure permissions and link restrictions on the NAS. The starting folder controls navigation only. Uploads use a temporary file in the destination folder and a server-side rename that refuses to overwrite. Names containing SMB-reserved characters such as backslashes and colons, or ending in a space or period, cannot be uploaded.

## Manage the local Docker NAS

The [included NAS](../scripts/nas/) runs Samba and SnapRAID. Update existing deployments in place, retaining the password file and volumes. For a new deployment with no existing instance, run these commands from the project root.

```sh
cd scripts/nas
test -e password || (umask 077 && openssl rand -hex 20 > password)
docker compose up -d --build
```

In the desktop app, connect to `smb://127.0.0.1:14445`, share `Fileos`, as `fileos` using the password in `password`. Leave the starting folder blank and choose **Manage NAS** beside the connection name. Management uses the local Docker socket and requires Docker access, `/usr/bin/docker` and `/usr/bin/timeout`. Other SMB devices support file operations. Read-only administrator connections can inspect status only.

- **Disks and array** reports filesystem capacity. The two local volumes share disk space. Do not add their capacities together or rely on them for drive failure protection. The container has no host disk devices attached.
- Pause writes before using **Sync parity**. Sync includes modifications and deletions, so avoid it after accidental deletion. Run **Full scrub** after syncing to check data and parity. A failed scrub remains flagged until a successful scrub. Both actions run manually. Each SnapRAID command has a 60-second limit for small local tests. See the [SnapRAID manual](https://www.snapraid.it/manual).
- Under **Device accounts**, new accounts default to read-only. Edit an account to change its password, grant write access or disable it. Leave the password blank to keep it. Changing only the password preserves current permissions. Password and permission changes disconnect existing sessions for that user. Refresh before editing a new account with a previously used name. If applying permissions was interrupted, refresh to retry recovery, then check access before manually enabling a disabled account. Deleting an account retains shared files. The deployment password file controls the administrator account.
- Keep all three volumes (`data`, `parity`, `state`). Use `docker compose stop` and `docker compose up -d` to stop and resume. Avoid `down -v`, which removes volumes. Run `./test-admin.sh` for disposable container tests including a simulated parity failure.

## Expand folders and check usage

Click the arrow next to a folder to expand or collapse it in place. Click the folder name to enter it. Each level has its own pagination. The header checkbox selects the current page at the current level.

The footer shows the size of files at this level, limited to the current page in paged listings. Choose **Include subfolders** to scan the entire current folder. You can cancel at any time. The scan reads directory metadata and marks totals as partial if a size is unknown, a read fails, or a limit is reached. NAS (SMB) and SFTP servers that report capacity also show used, total, and available space. S3, OSS, and FTP show folder totals only.

The MinIO footer shows the selected bucket’s used space and, when available, its quota and a usage bar. Opening subfolders keeps the bucket total. Refreshing the listing requests an update. Server figures may lag behind writes.

If the server does not report usage, FileManager sums the sizes of visible objects, excluding older versions. A configured starting folder limits this calculation to that prefix. The first page covers up to 1,000 objects. Choose **Calculate all pages** to scan up to 100 pages. Incomplete totals are labeled **At least**.

## Preview files

Click a filename or the eye icon to preview a file, including on read-only connections. Press **Esc** or click **Close** at the bottom right to return to the list. To save a copy, use **Download file** at the bottom left.

- UTF-8 text, code, logs, CSV and Markdown show up to the first 64 KiB. Markdown does not load linked local or external images.
- Preview common images and SVG. LibreOffice converts Word, Excel, PowerPoint and OpenDocument files to PDF for rendering with Poppler. Scroll continuously through PDFs and converted documents as nearby pages load automatically. You can also use the page buttons or switch between fit width and fit page. iWork files use embedded previews.
- Audio and video playback depends on system codecs. View the first 200 entries of ZIP, 7z, TAR and TAR.GZ archives without extracting files to a user folder. Remote TAR.GZ and TGZ previews decode up to 64 MiB including TAR headers and padding. A warning accompanies the entries read when this limit is reached.
- Other than text, the preview reads the whole file, up to 64 MiB. Private temporary files are released on close. Larger files, unsupported formats and documents that need missing converters can be downloaded instead.

## MinIO sign-in and all buckets (0.2.2)

Select **MinIO**. Use **Advanced settings** to set a bucket, region, starting folder, or session token. Enter the server's **API** endpoint and credentials, then choose **Sign in and save**. MinIO root and local IAM usernames/passwords are used as S3 access/secret keys ([MinIO user documentation](https://min.io/docs/minio/linux/administration/identity-access-management/minio-user-management.html)). Access-key credentials also work. This entry does not perform LDAP/OIDC browser sign-in.

- **Region blank**: discover the bucket region automatically for default or custom-region MinIO. Enter a region manually only if the service cannot disclose it; an unconfigured region does not require entering `us-east-1`.
- **Bucket blank**: list the buckets the account is authorized to enumerate, with pagination, current-page filtering, entry, and return navigation. Permissions remain enforced by MinIO. When enumeration is unavailable, enter an authorized bucket in the connection or use **Open a bucket directly**.
- **Named bucket**: enter that bucket directly, retaining previous connection behavior. Request parameters cannot switch a fixed-bucket connection to another bucket. In all-buckets mode, directory cursors, transfers, reports, and sync previews retain the selected bucket scope.
- **Starting folder**: blank starts at the bucket root; a prefix applies when entering any bucket. MinIO's API usually uses port `9000`, while the console usually uses `9001`; use your deployment's actual API endpoint.

The sign-in form verifies credentials before saving. Passwords follow the existing session/keyring choice. Enumeration uses S3 ListBuckets and server continuation tokens, bounded to 100,000 buckets and 4 MiB per XML response; connect directly to a bucket if those limits are exceeded. OSS still requires a named bucket and region. Bucket creation/deletion is outside this version.

Except for WebDAV, the endpoint contains only the scheme, host, and optional port. The starting folder is a bucket prefix for object stores. For SFTP and FTP/FTPS, leave it blank for the login directory or use an absolute path, including `/` for the server root. Enforce access restrictions through server permissions or bucket policies.

Changing a previously filled endpoint, share, username or private key path clears draft passwords, passphrases and tokens. SQLite stores connection settings. Passwords, secret keys, tokens, and private key passphrases stay in memory unless you select **Remember credentials in the system keyring**. That option uses Linux Secret Service; without a working keyring, use the connection for the current run. HTTPS and FTPS use the system CA store.

The Rust core manages connection state and protocol adapters. It uses OpenDAL for S3/OSS, a built-in SMB client for NAS shares, a dedicated SSH adapter for SFTP, and a dedicated FTP adapter for FTP/FTPS. The UI uses the existing Tauri interface and the job queue for transfers and cancellation. The built-in WebDAV client requires a separate gateway for services lacking WebDAV support. QuickJS plugin permissions are unchanged. A separate service would make sense if shared connections, multiple users, or an independent API become requirements.

Object uploads support up to 80,000 MiB (10,000 parts of 8 MiB each). It uses existing buckets and UTF-8 names. Downloads are staged locally and only published after the expected size is received; existing local names are preserved. Uploads check for existing names and use conditional writes or non-overwriting rename where supported. FTP lacks a portable conditional rename, and versioned OSS buckets ignore the no-overwrite condition ([PutObject](https://www.alibabacloud.com/help/en/oss/developer-reference/putobject), [CompleteMultipartUpload](https://www.alibabacloud.com/help/en/oss/developer-reference/completemultipartupload)). Avoid concurrent writes to the same path in those cases. Automatic sync execution, overwrite mirrors, resuming, implicit FTPS, and filesystem mounts are outside this version.

MinIO, SFTP, FTP, and explicit FTPS were exercised locally with empty and 9 MiB files, hash comparisons, name conflicts, and directory operations. The native file picker and keyring persistence across restart were also checked. Automated tests cover OSS V4 requests, credential isolation, aborting S3 multipart uploads, and cleanup after download failure or cancellation. A real Alibaba Cloud bucket still needs acceptance testing.

## Batch transfers (0.2.1)

**Upload file** accepts multiple files. **Upload folders** recursively transfers selected folders, retaining their names, descendants, and empty folders. Check remote items across pages and use **Download selected**. Descendants already covered by a selected parent are deduplicated.

Each selection is limited to 1,000 items; expansion is limited to 100,000 items and 64 levels. The complete scope is scanned before writing. Unreadable remote listings fail planning rather than silently omitting entries. Uploads reject symbolic links and special files. Existing directories can be merged, while existing files are kept. Individual failures do not stop unrelated items; descendants of failed directories are skipped. In **View results**, filter for failures and use **Copy paths on this page** to copy the displayed paths. Cancellation or a stopped batch keeps unprocessed regular files in the report. Retry uses up to 1,000 recoverable regular files, including failed and unprocessed items, across all pages of the report. Each retry transfers a file from the beginning and reuses the saved path and source checks where available. This is file-level retry, not byte-range resume. Cancellation retains completed items and cleans the active temporary file; created empty folders can remain.

Downloads descend through directory file descriptors and reject symlink parents. Uploads verify source identity, size, and modification time against the scan before opening, and check for changes after transfer. Reports expire after 15 minutes and retain at most 8 reports and 200,000 records in total. Downloads are published only after their temporary file completes, so a retry never resumes or publishes a partial destination file. Status polling returns summaries. Exiting the app interrupts active transfers; remote cleanup depends on connectivity and the server.

## Remote directory pagination (0.2.1)

Directories load 100 entries at a time in server order. **Next page** continues the remote cursor beyond the former 5,000-entry limit. S3/OSS use server continuation tokens; SMB, SFTP and FTP retain their directory stream position. **Filter this page** applies to the loaded page at each expanded level. It does not search the entire directory.

The last 20 pages are cached for backward navigation. Selection is retained across pages. The app keeps up to four directory listings for up to four minutes after navigation. Background uploads, sync uploads and upload retries invalidate older listings for the same connection and bucket, even on partial success. Refresh manually after changes by other clients. Server cursors expire after five idle minutes, with at most 16 active cursors.

## Directory sync preview (0.2.1)

Open the target remote directory, choose **Sync preview**, select a local directory and direction, then start scanning. The preview compares relative paths, sizes, and modification times with a 2-second tolerance. It distinguishes local-only, remote-only, size/time differences, type conflicts, parent conflicts, and unsupported items. Results support status/path filters and pagination. Scanning is cancellable and performs no transfer, overwrite, or deletion.

Select up to 1,000 regular files present only on the source side. Selections survive filtering and paging. Check the count of hidden selections before confirming. Changing direction clears the preview and selections. The app rescans and checks the selected files before transferring them. Existing files are kept. Read-only connections allow downloads.

When size is unknown, the scan still compares available timestamps. Files with no detected metadata difference are labeled **File contents unverified**. Sync uploads to a NAS stop before writing if selected paths or their parent folders collide with another target differing only in case. This is a scan snapshot, not a transaction across servers. Exceeding 100,000 items or 64 levels, or encountering an unreadable remote entry, fails the entire comparison rather than inferring missing files from a partial listing. Previews expire after 15 minutes, retaining at most 4 previews and 200,000 entries in total; closing the dialog releases the preview.

Local 0.2.1 checks exercised recursive transfers, empty directories, 9 MiB hash comparisons, continuation after conflicts, symlink protection, and 6,007 entries across cursor pages for each of MinIO, SFTP, FTP, and explicit FTPS. Real cloud endpoints still require acceptance testing.
