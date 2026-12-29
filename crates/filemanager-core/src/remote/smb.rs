use super::{
    Listing, ReadMode, TIMEOUT, check_cancel, check_size, cleanup_message, deadline,
    pagination::{self, Step},
    parent,
    profile::{Config, Provider, Secret},
    progress, source_unchanged, valid_name,
};
use crate::{Result, err};
use futures_util::StreamExt;
use smb::{
    ClientConfig, ConnectionConfig, CreateDisposition, CreateOptions, Directory, Error,
    FileAccessMask, FileAttributes, FileBasicInformation, FileCreateArgs, FileDirectoryInformation,
    FileFsFullSizeInformation, FileRenameInformation, GetLen, ReadAt, Resource, ShareAccessFlags,
    Status, UncPath, WriteAt,
};
use std::{
    fs::{File, Metadata},
    io::{Read, Write},
    sync::Arc,
};
use tokio::sync::mpsc;

// A single credit works even on servers without multi-credit reads/writes.
const BLOCK: usize = 64 * 1024;
const TYPE_ERROR: &str = "NAS 不支持此项目类型";
const REQUEST_ERROR: &str = "NAS 请求失败，请检查路径、权限和服务器状态";

pub(super) struct Client {
    client: smb::Client,
    root: UncPath,
}

fn message(error: Error) -> String {
    match error {
        Error::UnexpectedMessageStatus(code) | Error::ReceivedErrorMessage(code, _) => match code {
            Status::U32_LOGON_FAILURE => "NAS 登录失败，请检查用户名和密码",
            Status::U32_BAD_NETWORK_NAME => "NAS 共享不存在，请检查共享名称",
            Status::U32_ACCESS_DENIED => "NAS 拒绝访问，请检查共享权限",
            Status::U32_OBJECT_NAME_COLLISION => "远程已有同名项目，未覆盖",
            Status::U32_DIRECTORY_NOT_EMPTY => "只能删除空的远程文件夹",
            _ => REQUEST_ERROR,
        },
        Error::SspiError(_) => "NAS 登录失败，请检查用户名和密码",
        Error::TransportError(_) | Error::ConnectionStopped => {
            "无法连接 NAS，请检查服务器地址和端口"
        }
        _ => REQUEST_ERROR,
    }
    .into()
}

pub(super) fn valid_component(name: &str) -> bool {
    valid_name(name)
        && name.encode_utf16().count() <= 255
        && !name.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.ends_with(['.', ' '])
}

pub(super) fn check_path(path: &str) -> Result<()> {
    if path.is_empty()
        || path
            .strip_suffix('/')
            .unwrap_or(path)
            .split('/')
            .all(valid_component)
    {
        Ok(())
    } else {
        Err("NAS 路径包含无效字符或名称".into())
    }
}

impl Client {
    pub async fn connect(config: &Config, secret: &Secret) -> Result<Self> {
        let Provider::Smb { user, share } = &config.provider else {
            return Err("远程连接参数无效".into());
        };
        let origin = config.origin()?;
        let server = origin.host_str().ok_or("服务器地址无效")?;
        let target = UncPath::new(server)
            .and_then(|p| p.with_share(share))
            .map_err(message)?;
        let client = smb::Client::new(ClientConfig {
            dfs: false,
            connection: ConnectionConfig {
                port: origin.port(),
                timeout: Some(TIMEOUT),
                smb2_only_negotiate: true,
                disable_notifications: true,
                ..Default::default()
            },
            ..Default::default()
        });
        deadline(async {
            client
                .share_connect(&target, user, secret.value.clone())
                .await
                .map_err(|error| match error {
                    // Samba may reject a password before it can sign the session reply.
                    Error::InvalidMessage(_) | Error::SignatureVerificationFailed => {
                        "NAS 登录验证失败，请检查用户名、密码和服务器的 SMB 设置".into()
                    }
                    other => message(other),
                })
        })
        .await?;
        check_path(&config.root)?;
        Ok(Self {
            client,
            root: target.with_path(&config.root),
        })
    }

    fn path(&self, relative: &str) -> Result<UncPath> {
        check_path(relative)?;
        Ok(if relative.is_empty() {
            self.root.clone()
        } else {
            self.root
                .clone()
                .with_add_path(relative.trim_end_matches('/'))
        })
    }

    async fn open(&self, path: &str, mut args: FileCreateArgs) -> Result<Resource> {
        args.set_options(args.options().with_open_reparse_point(true));
        args.set_desired_access(args.desired_access().with_file_read_attributes(true));
        let resource = self
            .client
            .create_file(&self.path(path)?, &args)
            .await
            .map_err(message)?;
        let handle = match &resource {
            Resource::File(file) => file.handle(),
            Resource::Directory(dir) => dir.handle(),
            Resource::Pipe(_) => return Err(TYPE_ERROR.into()),
        };
        if args.disposition() != CreateDisposition::Create
            && handle
                .query_info::<FileBasicInformation>()
                .await
                .map_err(message)?
                .file_attributes
                .reparse_point()
        {
            return Err(TYPE_ERROR.into());
        }
        Ok(resource)
    }

    async fn directory(&self, path: &str, disposition: CreateDisposition) -> Result<Directory> {
        let args = FileCreateArgs::make_list_dir()
            .with_attributes(FileAttributes::new().with_directory(true))
            .with_disposition(disposition);
        self.open(path, args)
            .await?
            .try_into()
            .map_err(|_| TYPE_ERROR.into())
    }

    pub async fn mkdir(&self, path: &str) -> Result<()> {
        self.directory(path, CreateDisposition::Create)
            .await?
            .close()
            .await
            .map_err(message)
    }

    pub async fn ensure_dir(&self, path: &str) -> Result<()> {
        self.directory(path, CreateDisposition::OpenIf)
            .await?
            .close()
            .await
            .map_err(message)
    }

    pub async fn delete(&self, path: &str, is_dir: bool) -> Result<()> {
        let args = FileCreateArgs::make_open_existing(FileAccessMask::new().with_delete(true))
            .with_options(
                CreateOptions::new()
                    .with_directory_file(is_dir)
                    .with_non_directory_file(!is_dir),
            );
        let resource = self.open(path, args).await?;
        let handle = match &resource {
            Resource::File(file) if !is_dir => file.handle(),
            Resource::Directory(dir) if is_dir => dir.handle(),
            _ => return Err(TYPE_ERROR.into()),
        };
        handle.mark_for_deletion().await.map_err(message)?;
        handle.close().await.map_err(message)
    }

    pub async fn disk(&self, path: &str) -> Result<Option<serde_json::Value>> {
        let dir = self.directory(path, CreateDisposition::Open).await?;
        let info = dir.query_fs_info::<FileFsFullSizeInformation>().await;
        dir.close().await.map_err(message)?;
        Ok(info.ok().and_then(|s| {
            crate::system::disk_bytes(
                s.total_allocation_units,
                s.actual_available_allocation_units,
                s.caller_available_allocation_units,
                u64::from(s.sectors_per_allocation_unit) * u64::from(s.bytes_per_sector),
            )
        }))
    }

    pub async fn reader(&self, path: &str) -> Result<Reader> {
        let dir = Arc::new(self.directory(path, CreateDisposition::Open).await?);
        let path = path.to_owned();
        // The SMB stream borrows its directory and must be dropped inside the runtime.
        // Keep both in one task, even when a UI cursor is closed from another thread.
        let (tx, rx) = mpsc::channel(100);
        tokio::spawn(async move {
            let result = async {
                let mut entries = Directory::query::<FileDirectoryInformation>(&dir, "*")
                    .await
                    .map_err(message)?;
                while let Some(entry) = entries.next().await {
                    let entry = entry.map_err(message)?;
                    let name = String::try_from(entry.file_name);
                    let step = match name.as_deref() {
                        Ok("." | "..") => continue,
                        Ok(name)
                            if valid_component(name) && !entry.file_attributes.reparse_point() =>
                        {
                            let modified = std::time::SystemTime::from(entry.last_write_time)
                                .duration_since(std::time::UNIX_EPOCH)
                                .ok()
                                .map(|value| value.as_millis() as i64);
                            pagination::entry(
                                &path,
                                name,
                                entry.file_attributes.directory(),
                                Some(entry.end_of_file),
                                modified,
                            )
                        }
                        _ => Step::Skipped,
                    };
                    if tx.send(Ok(Some(step))).await.is_err() {
                        break;
                    }
                }
                dir.close().await.map_err(message)?;
                Ok(None)
            }
            .await;
            let _ = tx.send(result).await;
        });
        Ok(Reader(rx))
    }

    pub async fn list(&self, path: &str, limit: usize) -> Result<Listing> {
        let mut reader = self.reader(path).await?;
        let mut listing = Listing::default();
        while let Some(step) = reader.next().await? {
            if listing.entries.len() + listing.skipped >= limit {
                listing.truncated = true;
                break;
            }
            match step {
                Step::Entry(entry) => listing.retain_entry(entry),
                Step::Skipped => listing.skipped += 1,
            }
            if listing.truncated || limit == 1 {
                break;
            }
        }
        Ok(listing)
    }

    pub async fn upload(&self, path: &str, source: &mut File, meta: &Metadata) -> Result<u64> {
        let dest = self.path(path)?;
        // Skip the transfer for existing files. The final rename also rejects races.
        let probe = FileCreateArgs::make_open_existing(
            FileAccessMask::new().with_file_read_attributes(true),
        )
        .with_options(CreateOptions::new().with_open_reparse_point(true));
        match self.client.create_file(&dest, &probe).await {
            Ok(_) => return Err("远程已有同名项目，未覆盖".into()),
            Err(
                Error::UnexpectedMessageStatus(Status::U32_OBJECT_NAME_NOT_FOUND)
                | Error::ReceivedErrorMessage(Status::U32_OBJECT_NAME_NOT_FOUND, _),
            ) => (),
            Err(e) => return Err(message(e)),
        }
        let staging = format!(
            "{}.filemanager-upload-{}",
            parent(path),
            uuid::Uuid::new_v4()
        );
        let args = FileCreateArgs::make_open_existing(
            FileAccessMask::new()
                .with_file_write_data(true)
                .with_delete(true),
        )
        .with_disposition(CreateDisposition::Create)
        .with_options(CreateOptions::new().with_non_directory_file(true))
        .with_share_access(ShareAccessFlags::new());
        let Resource::File(file) = self.open(&staging, args).await? else {
            return Err(TYPE_ERROR.into());
        };
        let result = async {
            let mut buf = vec![0; BLOCK];
            let mut sent = 0;
            while sent < meta.len() {
                check_cancel()?;
                let n = (meta.len() - sent).min(BLOCK as u64) as usize;
                source.read_exact(&mut buf[..n]).map_err(err)?;
                let written = file.write_at(&buf[..n], sent).await.map_err(message)?;
                check_size(written as u64, n as u64)?;
                sent += written as u64;
                progress(path, sent, meta.len());
            }
            file.flush().await.map_err(|_| REQUEST_ERROR)?;
            source_unchanged(source, meta, sent)?;
            file.set_info(FileRenameInformation {
                replace_if_exists: false.into(),
                root_directory: 0,
                file_name: dest.path().ok_or(TYPE_ERROR)?.into(),
            })
            .await
            .map_err(message)?;
            Ok(sent)
        }
        .await;
        match result {
            Ok(sent) => {
                file.close().await.map_err(message)?;
                Ok(sent)
            }
            Err(error) => {
                let cleanup = deadline(async {
                    file.mark_for_deletion()
                        .await
                        .and(file.close().await)
                        .map_err(message)
                })
                .await;
                Err(cleanup_message(error, cleanup))
            }
        }
    }

    pub async fn download(&self, path: &str, target: &mut File, mode: ReadMode) -> Result<u64> {
        let args =
            FileCreateArgs::make_open_existing(FileAccessMask::new().with_file_read_data(true))
                .with_options(CreateOptions::new().with_non_directory_file(true))
                .with_share_access(ShareAccessFlags::new().with_read(true));
        let Resource::File(file) = self.open(path, args).await? else {
            return Err(TYPE_ERROR.into());
        };
        let size = file.get_len().await.map_err(message)?;
        let limit = mode.prefix(size)?.unwrap_or(size);
        let mut buf = vec![0; BLOCK];
        let mut received = 0;
        progress(path, 0, size);
        while received < limit {
            check_cancel()?;
            let n = (limit - received).min(BLOCK as u64) as usize;
            let read = file
                .read_at(&mut buf[..n], received)
                .await
                .map_err(message)?;
            if read == 0 {
                return Err("远程文件已更改，请重试".into());
            }
            target.write_all(&buf[..read]).map_err(err)?;
            received += read as u64;
            progress(path, received, size);
        }
        file.close().await.map_err(message)?;
        Ok(received)
    }
}

pub(super) struct Reader(mpsc::Receiver<Result<Option<Step>>>);

impl Reader {
    pub async fn next(&mut self) -> Result<Option<Step>> {
        check_cancel()?;
        deadline(async { self.0.recv().await.ok_or("远程目录读取失败，请刷新重试")? }).await
    }
}
