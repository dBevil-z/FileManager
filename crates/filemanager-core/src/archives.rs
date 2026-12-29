//! Stream archives through private staging directories; publish without replacement.
use crate::{
    Core, Result, err, jobs,
    operations::{self, Journal, UndoStep},
    paths, str_arg,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use flate2::{Compression, read::MultiGzDecoder, write::GzEncoder};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::{
        ffi::{OsStrExt, OsStringExt},
        fs::{MetadataExt, OpenOptionsExt, PermissionsExt, symlink},
    },
    path::{Component, Path, PathBuf},
};
use zip::write::SimpleFileOptions;

const MAX_ENTRIES: usize = 200_000;
const MAX_BYTES: u64 = 100 * 1024 * 1024 * 1024;

#[derive(Clone, Copy)]
enum Format {
    Zip,
    Tar,
    Gzip,
    SevenZip,
}
impl Format {
    fn parse(value: &str) -> Result<Self> {
        match value {
            "zip" => Ok(Self::Zip),
            "tar" => Ok(Self::Tar),
            "tar.gz" | "tgz" => Ok(Self::Gzip),
            "7z" => Ok(Self::SevenZip),
            _ => Err("暂不支持此压缩格式，请使用 ZIP、7z、TAR 或 TAR.GZ/TGZ".into()),
        }
    }
    fn suffix(self) -> &'static str {
        match self {
            Self::Zip => ".zip",
            Self::Tar => ".tar",
            Self::Gzip => ".tar.gz",
            Self::SevenZip => ".7z",
        }
    }
    fn detect(name: &str) -> Result<(Self, String)> {
        let lower = name.to_ascii_lowercase();
        for (suffix, format) in [
            (".tar.gz", Self::Gzip),
            (".tgz", Self::Gzip),
            (".zip", Self::Zip),
            (".7z", Self::SevenZip),
            (".tar", Self::Tar),
        ] {
            if lower.ends_with(suffix) {
                return Ok((format, name[..name.len() - suffix.len()].to_owned()));
            }
        }
        Err("暂不支持此压缩格式，请使用 ZIP、7z、TAR 或 TAR.GZ/TGZ".into())
    }
}

fn destination(core: &Core, args: &Value) -> Result<PathBuf> {
    let dir = fs::canonicalize(paths::decode(core, str_arg(args, "destination")?)?).map_err(err)?;
    if !dir.is_dir() {
        return Err("目标位置不是文件夹".into());
    }
    Ok(dir)
}

fn relative(path: &Path) -> Result<PathBuf> {
    // Treat Windows separators and drive prefixes as unsafe on Linux as well.
    let text = path.to_string_lossy();
    if text.contains('\\') || text.contains('\0') || text.as_bytes().get(1) == Some(&b':') {
        return Err(format!("压缩包包含不安全路径：{}", path.display()));
    }
    let mut clean = PathBuf::new();
    for part in path.components() {
        match part {
            Component::Normal(v) => clean.push(v),
            Component::CurDir => {}
            _ => return Err(format!("压缩包包含不安全路径：{}", path.display())),
        }
    }
    Ok(clean)
}

fn link_target(name: &Path, target: &Path) -> Result<PathBuf> {
    let text = target.to_string_lossy();
    if target.as_os_str().is_empty()
        || text.contains('\\')
        || text.contains('\0')
        || text.as_bytes().get(1) == Some(&b':')
    {
        return Err("压缩包包含不安全的链接".into());
    }
    let mut clean = name.parent().unwrap_or(Path::new("")).to_path_buf();
    for part in target.components() {
        match part {
            Component::Normal(v) => clean.push(v),
            Component::CurDir => {}
            Component::ParentDir if clean.pop() => {}
            _ => return Err(format!("链接指向压缩目录之外：{}", name.display())),
        }
    }
    Ok(clean)
}

fn validate_symbolic_links(links: &HashMap<PathBuf, PathBuf>) -> Result<()> {
    for (name, target) in links {
        jobs::checkpoint()?;
        link_target(name, target)?;
        if name
            .parent()
            .is_some_and(|p| p.ancestors().any(|part| links.contains_key(part)))
        {
            return Err("压缩包的文件路径穿过符号链接".into());
        }
        // Resolve components in filesystem order. Normalizing `link/..` before
        // expanding `link` can hide a target that actually escapes the root.
        let mut current = name.parent().unwrap_or(Path::new("")).to_path_buf();
        let mut pending: VecDeque<_> = target
            .components()
            .map(|part| part.as_os_str().to_os_string())
            .collect();
        let mut expanded = 0;
        while let Some(part) = pending.pop_front() {
            if part == "." {
                continue;
            }
            if part == ".." {
                if !current.pop() {
                    return Err("链接指向压缩目录之外".into());
                }
                continue;
            }
            current.push(part);
            if let Some(target) = links.get(&current) {
                expanded += 1;
                if expanded > 40 {
                    return Err("符号链接存在循环或层级超过 40 层".into());
                }
                link_target(&current, target)?;
                current.pop();
                for part in target.components().rev() {
                    pending.push_front(part.as_os_str().to_os_string());
                }
            }
        }
    }
    Ok(())
}

#[derive(Default)]
struct Progress {
    bytes: u64,
    completed: u64,
    total: u64,
}
impl Progress {
    fn copy(
        &mut self,
        source: &mut (impl Read + ?Sized),
        output: &mut impl Write,
        name: &Path,
    ) -> Result<u64> {
        let mut buffer = vec![0; 256 * 1024];
        let mut copied = 0;
        loop {
            jobs::checkpoint()?;
            let count = source.read(&mut buffer).map_err(err)?;
            if count == 0 {
                break;
            }
            self.bytes = self.bytes.checked_add(count as u64).ok_or("解压内容过大")?;
            if self.bytes > MAX_BYTES {
                return Err("压缩或解压内容超过 100 GiB 限制".into());
            }
            output.write_all(&buffer[..count]).map_err(err)?;
            copied += count as u64;
            jobs::progress(
                &name.to_string_lossy(),
                self.bytes,
                self.completed,
                self.total,
            );
        }
        Ok(copied)
    }
    fn next(&mut self, name: &Path) -> Result<()> {
        jobs::checkpoint()?;
        self.completed += 1;
        if self.completed > MAX_ENTRIES as u64 {
            return Err("压缩包项目数超过 200000 项限制".into());
        }
        jobs::progress(
            &name.to_string_lossy(),
            self.bytes,
            self.completed,
            self.total,
        );
        Ok(())
    }
}

// tar::Builder copies through Read; this adapter preserves cancellation and progress.
struct Tracked<'a> {
    file: File,
    progress: &'a mut Progress,
    name: &'a Path,
    read: u64,
}
impl Read for Tracked<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        jobs::checkpoint().map_err(io::Error::other)?;
        let count = self.file.read(buffer)?;
        self.read += count as u64;
        self.progress.bytes += count as u64;
        if self.progress.bytes > MAX_BYTES {
            return Err(io::Error::other("压缩内容超过 100 GiB 限制"));
        }
        jobs::progress(
            &self.name.to_string_lossy(),
            self.progress.bytes,
            self.progress.completed,
            self.progress.total,
        );
        Ok(count)
    }
}

pub(crate) fn open_source(path: &Path) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(err)?;
    if !file.metadata().map_err(err)?.is_file() {
        return Err(format!("不支持压缩特殊文件：{}", path.display()));
    }
    Ok(file)
}

struct Source {
    path: PathBuf,
    name: PathBuf,
    meta: fs::Metadata,
    link: Option<PathBuf>,
}

fn check_source(file: &File, source: &Source) -> Result<()> {
    let current = file.metadata().map_err(err)?;
    let before = &source.meta;
    if current.dev() != before.dev()
        || current.ino() != before.ino()
        || current.len() != before.len()
        || current.mtime() != before.mtime()
        || current.mtime_nsec() != before.mtime_nsec()
        || current.ctime() != before.ctime()
        || current.ctime_nsec() != before.ctime_nsec()
    {
        return Err(format!(
            "{} 在压缩过程中发生变化，请重试",
            source.path.display()
        ));
    }
    Ok(())
}

pub fn compress(core: &Core, args: &Value) -> Result<Value> {
    let format = Format::parse(str_arg(args, "format")?)?;
    let password = archive_password(args)?;
    if !password.is_empty() && !matches!(format, Format::Zip | Format::SevenZip) {
        return Err("此格式不支持密码".into());
    }
    let destination = destination(core, args)?;
    let name = str_arg(args, "name")?;
    paths::check_name(name)?;
    if !name.to_ascii_lowercase().ends_with(format.suffix())
        && !(matches!(format, Format::Gzip) && name.to_ascii_lowercase().ends_with(".tgz"))
    {
        return Err("文件扩展名与所选压缩格式不一致".into());
    }
    let inputs = args["paths"].as_array().ok_or("请选择要压缩的文件")?;
    if inputs.is_empty() {
        return Err("请选择要压缩的文件".into());
    }
    let mut sources = Vec::new();
    let mut names = HashSet::new();
    let mut roots = Vec::new();
    for input in inputs {
        jobs::checkpoint()?;
        let path =
            paths::canonical_entry(&paths::decode(core, input.as_str().ok_or("文件路径无效")?)?)?;
        if roots.contains(&path) {
            continue;
        }
        let meta = fs::symlink_metadata(&path).map_err(err)?;
        if meta.is_dir() && destination.starts_with(&path) {
            return Err("压缩包不能保存到正在压缩的文件夹内".into());
        }
        roots.push(path);
    }
    // Selecting a folder together with a descendant should only archive it once.
    let roots: Vec<_> = roots
        .iter()
        .filter(|p| {
            !roots
                .iter()
                .any(|other| *p != other && p.starts_with(other) && other.is_dir())
        })
        .collect();
    for root in roots {
        let base = root.file_name().ok_or("无法压缩此位置")?;
        let parent = root.parent().ok_or("无法压缩此位置")?;
        for entry in walkdir::WalkDir::new(root).follow_links(false).max_open(16) {
            jobs::checkpoint()?;
            let entry = entry.map_err(err)?;
            let rel = relative(entry.path().strip_prefix(parent).map_err(err)?)?;
            if !names.insert(rel.clone()) {
                return Err(format!("所选项目包含同名路径：{}", base.to_string_lossy()));
            }
            let meta = fs::symlink_metadata(entry.path()).map_err(err)?;
            if !(meta.is_file() || meta.is_dir() || meta.is_symlink()) {
                return Err(format!("不支持压缩特殊文件：{}", entry.path().display()));
            }
            let link = if meta.is_symlink() {
                Some(fs::read_link(entry.path()).map_err(err)?)
            } else {
                None
            };
            sources.push(Source {
                path: entry.path().to_path_buf(),
                name: rel,
                meta,
                link,
            });
            if sources.len() > MAX_ENTRIES {
                return Err("压缩项目数超过 200000 项限制".into());
            }
        }
    }
    let links = sources
        .iter()
        .filter_map(|source| {
            source
                .link
                .as_ref()
                .map(|target| (source.name.clone(), target.clone()))
        })
        .collect();
    validate_symbolic_links(&links)?;
    let stage = tempfile::Builder::new()
        .prefix(".filemanager-archive-")
        .tempdir_in(&destination)
        .map_err(err)?;
    let output = stage.path().join("archive");
    let file = File::create(&output).map_err(err)?;
    let mut progress = Progress {
        total: sources.len() as u64,
        ..Default::default()
    };
    match format {
        Format::Zip => {
            let mut zip = zip::ZipWriter::new(file);
            for source in &sources {
                progress.next(&source.name)?;
                let name = source
                    .name
                    .to_str()
                    .ok_or("ZIP 不支持此非 UTF-8 文件名，请选择 TAR")?;
                let options = SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated)
                    .unix_permissions(source.meta.permissions().mode() & 0o777)
                    .large_file(source.meta.len() >= u32::MAX as u64);
                if source.meta.is_dir() {
                    zip.add_directory(name, options).map_err(err)?;
                } else if source.meta.is_symlink() {
                    if !password.is_empty() {
                        return Err("加密 ZIP 不支持打包符号链接".into());
                    }
                    let target = source.link.as_ref().ok_or("符号链接目标为空")?;
                    zip.add_symlink(
                        name,
                        target
                            .to_str()
                            .ok_or("ZIP 不支持此非 UTF-8 链接，请选择 TAR")?,
                        options,
                    )
                    .map_err(err)?;
                } else {
                    let mut file = open_source(&source.path)?;
                    check_source(&file, source)?;
                    let options = if password.is_empty() {
                        options
                    } else {
                        options.with_aes_encryption(zip::AesMode::Aes256, password)
                    };
                    zip.start_file(name, options).map_err(err)?;
                    let copied = progress.copy(
                        &mut (&mut file).take(source.meta.len()),
                        &mut zip,
                        &source.name,
                    )?;
                    check_source(&file, source)?;
                    if copied != source.meta.len() {
                        return Err("源文件在压缩过程中变短，请重试".into());
                    }
                }
            }
            zip.finish().map_err(err)?.sync_all().map_err(err)?;
        }
        Format::SevenZip => write_7z(file, &sources, &mut progress, password)?,
        Format::Tar => {
            write_tar(file, &sources, &mut progress)?
                .sync_all()
                .map_err(err)?;
        }
        Format::Gzip => {
            write_tar(
                GzEncoder::new(file, Compression::default()),
                &sources,
                &mut progress,
            )?
            .finish()
            .map_err(err)?
            .sync_all()
            .map_err(err)?;
        }
    }
    let suffix = if name.to_ascii_lowercase().ends_with(".tgz") {
        ".tgz"
    } else {
        format.suffix()
    };
    publish(
        core,
        &output,
        &destination.join(name),
        "压缩文件",
        Some(suffix),
    )
}

fn archive_password(args: &Value) -> Result<&str> {
    let password = args["password"].as_str().unwrap_or_default();
    if password.len() > 1024 {
        return Err("压缩包密码过长".into());
    }
    Ok(password)
}

fn write_7z(file: File, sources: &[Source], progress: &mut Progress, password: &str) -> Result<()> {
    use sevenz_rust2::{ArchiveEntry, ArchiveWriter, EncoderMethod, Password};
    let mut writer = ArchiveWriter::new(file).map_err(err)?;
    if !password.is_empty() {
        use sevenz_rust2::encoder_options::AesEncoderOptions;
        writer.set_content_methods(vec![
            AesEncoderOptions::new(Password::new(password)).into(),
            EncoderMethod::LZMA2.into(),
        ]);
    }
    for source in sources {
        progress.next(&source.name)?;
        let name = source
            .name
            .to_str()
            .ok_or("7z 不支持此非 UTF-8 文件名，请选择 TAR")?;
        if source.link.is_some() {
            return Err("7z 打包暂不支持符号链接，请选择 TAR 或普通 ZIP".into());
        }
        if source.meta.is_dir() {
            writer
                .push_archive_entry::<io::Empty>(ArchiveEntry::new_directory(name), None)
                .map_err(err)?;
            continue;
        }
        let file = open_source(&source.path)?;
        check_source(&file, source)?;
        let mut reader = Tracked {
            file,
            progress,
            name: &source.name,
            read: 0,
        };
        writer
            .push_archive_entry(
                ArchiveEntry::new_file(name),
                Some((&mut reader).take(source.meta.len())),
            )
            .map_err(err)?;
        check_source(&reader.file, source)?;
        if reader.read != source.meta.len() {
            return Err("源文件在压缩过程中变短，请重试".into());
        }
    }
    writer.finish().map_err(err)?.sync_all().map_err(err)
}

fn archive_stamp(file: &File) -> Result<String> {
    let m = file.metadata().map_err(err)?;
    Ok(format!(
        "{}:{}:{}:{}:{}:{}:{}",
        m.dev(),
        m.ino(),
        m.len(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec()
    ))
}

fn read_seven_zip(file: File, password: &str) -> Result<sevenz_rust2::ArchiveReader<File>> {
    let mut reader = sevenz_rust2::ArchiveReader::new_with_memory_limit(
        file,
        sevenz_rust2::Password::new(password),
        32 * 1024,
    )
    .map_err(|e| format!("无法读取 7z 压缩包（请核对密码和格式）：{e}"))?;
    reader.set_thread_count(1);
    let files = &reader.archive().files;
    if files.len() > MAX_ENTRIES
        || files
            .iter()
            .try_fold(0u64, |total, entry| total.checked_add(entry.size))
            .is_none_or(|size| size > MAX_BYTES)
    {
        return Err("压缩包超过项目数或大小限制".into());
    }
    Ok(reader)
}

pub fn inspect(core: &Core, args: &Value) -> Result<Value> {
    let path = paths::decode(core, str_arg(args, "path")?)?;
    let (format, _) = Format::detect(
        &path
            .file_name()
            .ok_or("缺少压缩包文件名")?
            .to_string_lossy(),
    )?;
    let file = open_source(&path)?;
    let stamp = archive_stamp(&file)?;
    let password = archive_password(args)?;
    let offset = args["offset"].as_u64().unwrap_or(0).min(MAX_ENTRIES as u64) as usize;
    let mut items = Vec::new();
    let mut add =
        |id: usize, name: &Path, directory: bool, size: u64, encrypted: bool| -> Result<()> {
            jobs::checkpoint()?;
            let path = relative(name)?;
            items.push(
                json!({"id":id, "name":name.to_string_lossy(), "is_dir":directory, "size":size,
            "encrypted":encrypted, "path":URL_SAFE_NO_PAD.encode(path.as_os_str().as_bytes())}),
            );
            Ok(())
        };
    let has_more = match format {
        Format::Zip => {
            let mut zip = zip::ZipArchive::new(file).map_err(err)?;
            if zip.len() > MAX_ENTRIES {
                return Err("压缩包项目数超过 200000 项限制".into());
            }
            for i in offset..(offset + 200).min(zip.len()) {
                let entry = zip.by_index_raw(i).map_err(err)?;
                add(
                    i,
                    Path::new(entry.name()),
                    entry.is_dir(),
                    entry.size(),
                    entry.encrypted(),
                )?;
            }
            offset + 200 < zip.len()
        }
        Format::SevenZip => {
            let reader = read_seven_zip(file, password)?;
            let entries = &reader.archive().files;
            for (i, entry) in entries.iter().enumerate().skip(offset).take(200) {
                add(
                    i,
                    Path::new(&entry.name),
                    entry.is_directory,
                    entry.size,
                    false,
                )?;
            }
            offset + 200 < entries.len()
        }
        Format::Tar => inspect_tar(file, offset, &mut add)?,
        Format::Gzip if args["preview"] == true => {
            let mut reader = PreviewTar {
                input: MultiGzDecoder::new(file).take(64 * 1024 * 1024),
                limited: false,
            };
            let result = inspect_tar(&mut reader, offset, &mut add);
            if reader.limited {
                jobs::checkpoint()?;
                return Ok(
                    json!({"items":items, "stamp":stamp, "has_more":true, "preview_limited":true}),
                );
            }
            result?
        }
        Format::Gzip => inspect_tar(MultiGzDecoder::new(file), offset, &mut add)?,
    };
    Ok(json!({"items":items, "stamp":stamp, "has_more":has_more}))
}

// TAR treats the same artificial EOF as success between entries and corruption inside one.
struct PreviewTar<R> {
    input: io::Take<R>,
    limited: bool,
}
impl<R: Read> Read for PreviewTar<R> {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        self.limited |= !output.is_empty() && self.input.limit() == 0;
        self.input.read(output)
    }
}

// Check extension lengths before tar collects GNU and PAX metadata into memory.
struct TarBudget<R> {
    input: R,
    header: tar::Header,
    header_offset: usize,
    remaining: u64,
    total: u64,
    pax_data: Option<(u64, Vec<u8>)>,
    pax_size: Option<u64>,
}
impl<R: Read> TarBudget<R> {
    fn new(input: R) -> Self {
        Self {
            input,
            header: tar::Header::new_old(),
            header_offset: 512,
            remaining: 0,
            total: 0,
            pax_data: None,
            pax_size: None,
        }
    }
}
impl<R: Read> Read for TarBudget<R> {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        jobs::checkpoint().map_err(io::Error::other)?;
        if output.is_empty() {
            return Ok(0);
        }
        if self.header_offset == 512 && self.remaining == 0 {
            let next = self.input.read(&mut self.header.as_mut_bytes()[..1])?;
            if next == 0 {
                return Ok(0);
            }
            self.input
                .read_exact(&mut self.header.as_mut_bytes()[1..])?;
            self.header_offset = 0;
            if self.header.as_bytes().iter().any(|byte| *byte != 0) {
                let kind = self.header.entry_type();
                if kind.is_gnu_sparse() {
                    return Err(io::Error::other("不支持 GNU 稀疏 TAR 项目"));
                }
                let recognized = self.header.as_gnu().is_some() || self.header.as_ustar().is_some();
                let extended = kind.is_gnu_longname()
                    || kind.is_gnu_longlink()
                    || kind.is_pax_local_extensions()
                    || kind.is_pax_global_extensions();
                let raw_size = self.header.entry_size()?;
                if extended && raw_size > 256 * 1024 {
                    return Err(io::Error::other("TAR 扩展头超过 256 KiB"));
                }
                let size = if extended {
                    raw_size
                } else {
                    self.pax_size.take().unwrap_or(raw_size)
                };
                if !(recognized
                    && (kind.is_gnu_longname()
                        || kind.is_gnu_longlink()
                        || kind.is_pax_local_extensions()))
                {
                    self.pax_size = None;
                }
                if recognized && kind.is_pax_local_extensions() && size != 0 {
                    self.pax_data = Some((size, Vec::new()));
                }
                self.remaining = size
                    .checked_add(511)
                    .ok_or_else(|| io::Error::other("TAR 大小无效"))?
                    & !511;
                self.total = self
                    .total
                    .saturating_add(self.remaining.saturating_add(512));
                if self.total > MAX_BYTES + 256 * 1024 * 1024 {
                    return Err(io::Error::other("TAR 解码量超过限制"));
                }
            }
        }
        if self.header_offset < 512 {
            let count = output.len().min(512 - self.header_offset);
            output[..count].copy_from_slice(
                &self.header.as_bytes()[self.header_offset..self.header_offset + count],
            );
            self.header_offset += count;
            return Ok(count);
        }
        let count = output
            .len()
            .min(self.remaining.min(usize::MAX as u64) as usize);
        let n = self.input.read(&mut output[..count])?;
        if n == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "TAR 项目不完整",
            ));
        }
        self.remaining -= n as u64;
        if let Some((size, bytes)) = &mut self.pax_data {
            let take = n.min(*size as usize - bytes.len());
            bytes.extend_from_slice(&output[..take]);
            if bytes.len() == *size as usize {
                for field in tar::PaxExtensions::new(bytes) {
                    let field = field?;
                    if field.key() == Ok("size") {
                        let value = field
                            .value()
                            .ok()
                            .and_then(|value| value.parse::<u64>().ok());
                        self.pax_size =
                            Some(value.ok_or_else(|| io::Error::other("PAX 大小无效"))?);
                        break;
                    }
                }
                self.pax_data = None;
            }
        }
        Ok(n)
    }
}

fn inspect_tar(
    reader: impl Read,
    offset: usize,
    add: &mut impl FnMut(usize, &Path, bool, u64, bool) -> Result<()>,
) -> Result<bool> {
    let mut tar = tar::Archive::new(TarBudget::new(reader));
    let mut bytes = 0u64;
    for (i, entry) in tar.entries().map_err(err)?.enumerate() {
        jobs::checkpoint()?;
        if i == offset + 200 {
            return Ok(true);
        }
        let mut entry = entry.map_err(err)?;
        bytes = bytes
            .checked_add(entry.size())
            .filter(|size| *size <= MAX_BYTES)
            .ok_or("压缩包超过大小限制")?;
        if i >= offset {
            add(
                i,
                &entry.path().map_err(err)?,
                entry.header().entry_type().is_dir(),
                entry.size(),
                false,
            )?;
        }
        // Read skipped entries in chunks to let cancellation interrupt compressed streams.
        let mut buffer = [0u8; 64 * 1024];
        loop {
            jobs::checkpoint()?;
            if entry.read(&mut buffer).map_err(err)? == 0 {
                break;
            }
        }
    }
    Ok(false)
}

struct Selection {
    paths: Option<Vec<PathBuf>>,
    chosen: usize,
}
impl Selection {
    fn parse(args: &Value) -> Result<Self> {
        let paths = args
            .get("members")
            .map(|value| {
                let members = value.as_array().ok_or("压缩包项目无效")?;
                if members.is_empty() || members.len() > 1000 {
                    return Err("请选择 1 到 1000 项".to_owned());
                }
                members
                    .iter()
                    .map(|member| {
                        let text = member.as_str().ok_or("压缩包项目无效")?;
                        let path = PathBuf::from(std::ffi::OsString::from_vec(
                            URL_SAFE_NO_PAD.decode(text).map_err(err)?,
                        ));
                        relative(&path)
                    })
                    .collect::<Result<Vec<_>>>()
            })
            .transpose()?;
        Ok(Self { paths, chosen: 0 })
    }
    fn includes(&mut self, name: &Path) -> Result<bool> {
        let name = relative(name)?;
        let included = self
            .paths
            .as_ref()
            .is_none_or(|set| set.iter().any(|path| name.starts_with(path)));
        self.chosen += usize::from(included);
        Ok(included)
    }
}

fn write_tar<W: Write>(writer: W, sources: &[Source], progress: &mut Progress) -> Result<W> {
    let mut tar = tar::Builder::new(writer);
    tar.follow_symlinks(false);
    for source in sources {
        progress.next(&source.name)?;
        let mut header = tar::Header::new_gnu();
        header.set_metadata(&source.meta);
        header.set_mode(source.meta.permissions().mode() & 0o777);
        header.set_uid(0);
        header.set_gid(0);
        if source.meta.is_symlink() {
            header.set_size(0);
            tar.append_link(
                &mut header,
                &source.name,
                source.link.as_ref().ok_or("符号链接目标为空")?,
            )
            .map_err(err)?;
        } else if source.meta.is_dir() {
            header.set_size(0);
            tar.append_data(&mut header, &source.name, io::empty())
                .map_err(err)?;
        } else {
            let mut reader = Tracked {
                file: open_source(&source.path)?,
                progress,
                name: &source.name,
                read: 0,
            };
            check_source(&reader.file, source)?;
            tar.append_data(
                &mut header,
                &source.name,
                (&mut reader).take(source.meta.len()),
            )
            .map_err(err)?;
            check_source(&reader.file, source)?;
            if reader.read != source.meta.len() {
                return Err("源文件在压缩过程中变短，请重试".into());
            }
        }
    }
    tar.into_inner().map_err(err)
}

struct Extraction {
    root: PathBuf,
    seen: HashMap<PathBuf, bool>,
    links: Vec<(PathBuf, PathBuf, bool)>,
    directories: Vec<(PathBuf, u32)>,
    progress: Progress,
}
impl Extraction {
    fn entry(&mut self, name: &Path, directory: bool) -> Result<PathBuf> {
        let name = relative(name)?;
        self.progress.next(&name)?;
        if name.as_os_str().is_empty() {
            return if directory {
                Ok(self.root.clone())
            } else {
                Err("压缩包文件名为空".into())
            };
        }
        if let Some(was_dir) = self.seen.insert(name.clone(), directory) {
            if !(was_dir && directory) {
                return Err(format!("压缩包包含重复路径：{}", name.display()));
            }
        }
        let target = self.root.join(&name);
        if directory {
            fs::create_dir_all(&target).map_err(err)?;
        } else {
            fs::create_dir_all(target.parent().ok_or("缺少上级目录")?).map_err(err)?;
        }
        Ok(target)
    }
    fn file(
        &mut self,
        target: &Path,
        input: &mut (impl Read + ?Sized),
        size: u64,
        mode: u32,
    ) -> Result<()> {
        if size > MAX_BYTES.saturating_sub(self.progress.bytes) {
            return Err("解压内容超过 100 GiB 限制".into());
        }
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(target)
            .map_err(err)?;
        let copied = self.progress.copy(
            input,
            &mut file,
            target.strip_prefix(&self.root).map_err(err)?,
        )?;
        if copied != size {
            return Err("压缩包内容不完整".into());
        }
        file.set_permissions(fs::Permissions::from_mode(mode & 0o777))
            .map_err(err)?;
        Ok(())
    }
    fn finish(self) -> Result<()> {
        let symbolic: HashMap<_, _> = self
            .links
            .iter()
            .filter(|(_, _, hard)| !hard)
            .map(|(name, target, _)| (name.clone(), target.clone()))
            .collect();
        validate_symbolic_links(&symbolic)?;
        let hardlinks: HashMap<_, _> = self
            .links
            .iter()
            .filter(|(_, _, hard)| *hard)
            .map(|(name, target, _)| Ok((name.clone(), relative(target)?)))
            .collect::<Result<_>>()?;
        let mut resolved_hard: HashMap<PathBuf, PathBuf> = HashMap::new();
        for (name, target, hard) in &self.links {
            jobs::checkpoint()?;
            if name
                .parent()
                .is_some_and(|p| p.ancestors().any(|part| symbolic.contains_key(part)))
            {
                return Err("压缩包的文件路径穿过符号链接".into());
            }
            let path = self.root.join(name);
            if paths::existing(&path) {
                return Err("压缩包的链接与文件路径冲突".into());
            }
            if *hard {
                let mut resolved = relative(target)?;
                let mut chain = HashSet::new();
                while let Some(next) = hardlinks.get(&resolved) {
                    jobs::checkpoint()?;
                    if let Some(cached) = resolved_hard.get(&resolved) {
                        resolved = cached.clone();
                        break;
                    }
                    if !chain.insert(resolved.clone()) {
                        return Err("压缩包存在循环硬链接".into());
                    }
                    resolved = next.clone();
                }
                if resolved.ancestors().any(|part| symbolic.contains_key(part)) {
                    return Err("硬链接目标不能穿过符号链接".into());
                }
                for link in chain {
                    resolved_hard.insert(link, resolved.clone());
                }
                resolved_hard.insert(name.clone(), resolved.clone());
                let source = self.root.join(resolved);
                if !fs::symlink_metadata(&source).map_err(err)?.is_file() {
                    return Err("压缩包的硬链接目标不是普通文件".into());
                }
                fs::hard_link(source, path).map_err(err)?;
            } else {
                symlink(target, path).map_err(err)?;
            }
        }
        // Set restrictive directory permissions only after children and links exist.
        let mut directories = self.directories;
        directories.sort_by_key(|(p, _)| std::cmp::Reverse(p.components().count()));
        for (path, mode) in directories {
            fs::set_permissions(path, fs::Permissions::from_mode(mode & 0o777 | 0o700))
                .map_err(err)?;
        }
        Ok(())
    }
}

pub fn extract(core: &Core, args: &Value) -> Result<Value> {
    let source = paths::decode(core, str_arg(args, "path")?)?;
    let (format, stem) = Format::detect(
        &source
            .file_name()
            .ok_or("缺少压缩包文件名")?
            .to_string_lossy(),
    )?;
    let destination = destination(core, args)?;
    let name = args["name"].as_str().unwrap_or(if stem.is_empty() {
        "解压文件"
    } else {
        &stem
    });
    paths::check_name(name)?;
    let stage = tempfile::Builder::new()
        .prefix(".filemanager-extract-")
        .tempdir_in(&destination)
        .map_err(err)?;
    let output = stage.path().join("contents");
    fs::create_dir(&output).map_err(err)?;
    let mut extraction = Extraction {
        root: output.clone(),
        seen: HashMap::new(),
        links: Vec::new(),
        directories: Vec::new(),
        progress: Progress::default(),
    };
    let file = open_source(&source)?;
    let starting_stamp = archive_stamp(&file)?;
    let verification = file.try_clone().map_err(err)?;
    let mut selection = Selection::parse(args)?;
    if (selection.paths.is_some() || args.get("stamp").is_some()) && args["stamp"] != starting_stamp
    {
        return Err("压缩包已改变，请重新查看内容".into());
    }
    let password = archive_password(args)?;
    match format {
        Format::Zip => {
            let mut zip =
                zip::ZipArchive::new(file).map_err(|e| format!("无法读取 ZIP 压缩包：{e}"))?;
            if zip.len() > MAX_ENTRIES {
                return Err("压缩包项目数超过 200000 项限制".into());
            }
            extraction.progress.total = zip.len() as u64;
            for index in 0..zip.len() {
                jobs::checkpoint()?;
                let raw = zip.by_index_raw(index).map_err(err)?;
                let name = PathBuf::from(raw.name());
                let encrypted = raw.encrypted();
                drop(raw);
                if !selection.includes(&name)? {
                    continue;
                }
                let mut entry = if encrypted && !password.is_empty() {
                    zip.by_index_decrypt(index, password.as_bytes())
                } else {
                    zip.by_index(index)
                }
                .map_err(|e| format!("无法读取压缩包项目（请核对密码和格式）：{e}"))?;
                let target = extraction.entry(&name, entry.is_dir())?;
                let mode = entry
                    .unix_mode()
                    .unwrap_or(if entry.is_dir() { 0o755 } else { 0o644 });
                if entry.is_symlink() {
                    if entry.size() > 4096 {
                        return Err("压缩包链接过长".into());
                    }
                    let mut body = Vec::new();
                    extraction.progress.copy(&mut entry, &mut body, &name)?;
                    use std::os::unix::ffi::OsStringExt;
                    extraction.links.push((
                        relative(&name)?,
                        PathBuf::from(std::ffi::OsString::from_vec(body)),
                        false,
                    ));
                } else if entry.is_dir() {
                    extraction.directories.push((target, mode));
                } else {
                    if mode & libc::S_IFMT != 0 && mode & libc::S_IFMT != libc::S_IFREG {
                        return Err("压缩包包含不支持的特殊文件".into());
                    }
                    let size = entry.size();
                    extraction.file(&target, &mut entry, size, mode)?;
                }
            }
        }
        Format::SevenZip => {
            let mut reader = read_seven_zip(file, password)?;
            reader
                .for_each_entries(|entry, mut input| {
                    let mut extract = || -> Result<()> {
                        jobs::checkpoint()?;
                        let name = Path::new(&entry.name);
                        if !selection.includes(name)? {
                            extraction
                                .progress
                                .copy(&mut input, &mut io::sink(), name)?;
                            return Ok(());
                        }
                        let kind = (entry.windows_attributes >> 16) & libc::S_IFMT;
                        if entry.is_anti_item
                            || entry.windows_attributes & 0x400 != 0
                            || (kind != 0 && kind != libc::S_IFREG && kind != libc::S_IFDIR)
                        {
                            return Err("7z 压缩包包含不支持的链接或特殊文件".into());
                        }
                        let target = extraction.entry(name, entry.is_directory)?;
                        if entry.is_directory {
                            extraction.directories.push((target, 0o755));
                        } else {
                            extraction.file(&target, &mut input, entry.size, 0o644)?;
                        }
                        Ok(())
                    };
                    extract()
                        .map_err(|error| sevenz_rust2::Error::from(io::Error::other(error)))?;
                    Ok(true)
                })
                .map_err(err)?;
        }
        Format::Tar => read_tar(file, &mut extraction, &mut selection)?,
        Format::Gzip => {
            let mut decoder = MultiGzDecoder::new(file);
            read_tar(&mut decoder, &mut extraction, &mut selection)?;
            // Consume the gzip trailer as well, so truncated streams and CRC errors fail.
            extraction
                .progress
                .copy(&mut decoder, &mut io::sink(), Path::new(name))?;
        }
    }
    if selection.paths.is_some() && selection.chosen == 0 {
        return Err("没有找到选中的压缩包项目".into());
    }
    if archive_stamp(&verification)? != starting_stamp {
        return Err("压缩包在解压期间已改变".into());
    }
    extraction.finish()?;
    let target = destination.join(name);
    if args["conflict"] == "stop" {
        return publish_exact(core, &output, &target, "解压文件");
    }
    publish(core, &output, &target, "解压文件", None)
}

fn read_tar(
    reader: impl Read,
    extraction: &mut Extraction,
    selection: &mut Selection,
) -> Result<()> {
    let mut tar = tar::Archive::new(TarBudget::new(reader));
    for (index, entry) in tar.entries().map_err(err)?.enumerate() {
        jobs::checkpoint()?;
        if index >= MAX_ENTRIES {
            return Err("压缩包项目数超过 200000 项限制".into());
        }
        let mut entry = entry.map_err(err)?;
        let name = entry.path().map_err(err)?.into_owned();
        if !selection.includes(&name)? {
            extraction
                .progress
                .copy(&mut entry, &mut io::sink(), &name)?;
            continue;
        }
        let kind = entry.header().entry_type();
        let mode = entry.header().mode().map_err(err)?;
        let target = extraction.entry(&name, kind.is_dir())?;
        if kind.is_file() {
            let size = entry.size();
            extraction.file(&target, &mut entry, size, mode)?;
        } else if kind.is_dir() {
            extraction.directories.push((target, mode));
        } else if kind.is_symlink() || kind.is_hard_link() {
            let link = entry
                .link_name()
                .map_err(err)?
                .ok_or("链接目标为空")?
                .into_owned();
            extraction
                .links
                .push((relative(&name)?, link, kind.is_hard_link()));
        } else {
            return Err("压缩包包含不支持的特殊文件".into());
        }
    }
    Ok(())
}

pub(crate) fn publish(
    core: &Core,
    staged: &Path,
    requested: &Path,
    label: &str,
    suffix: Option<&str>,
) -> Result<Value> {
    jobs::checkpoint()?;
    let target = if let Some(suffix) = suffix {
        // Keep compound extensions intact: backup 2.tar.gz remains extractable.
        let name = requested
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or("压缩包名称无效")?;
        let (stem, suffix) = name.split_at(name.len() - suffix.len());
        let mut target = requested.to_path_buf();
        let mut index = 2;
        while paths::existing(&target) {
            target = requested.with_file_name(paths::numbered_name(
                std::ffi::OsStr::new(stem),
                Some(std::ffi::OsStr::new(&suffix[1..])),
                index,
            ));
            index += 1;
        }
        target
    } else {
        paths::unique(requested)
    };
    publish_exact(core, staged, &target, label)
}

pub(crate) fn publish_exact(
    core: &Core,
    staged: &Path,
    target: &Path,
    label: &str,
) -> Result<Value> {
    jobs::checkpoint()?;
    if paths::existing(target) {
        return Err("目标已有同名项目，已保留原项目".into());
    }
    let journal = Journal::begin(core, label)?;
    let steps = vec![UndoStep::Remove {
        path: paths::encode(target),
        fallback: None,
        fingerprint: operations::fingerprint(staged)?,
    }];
    journal.record(&steps)?;
    operations::rename_noreplace(staged, target).map_err(err)?;
    journal.finish(steps)?;
    Ok(json!({"id":journal.id,"path":paths::encode(target),"count":1}))
}
