use crate::{Core, Result, archives, err, jobs, paths, process, str_arg};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
};

const MAX_PDF_BYTES: u64 = 1024 * 1024 * 1024;

pub fn run(core: &Core, args: &Value) -> Result<Value> {
    let mode = str_arg(args, "mode")?;
    let name = str_arg(args, "name")?;
    paths::check_name(name)?;
    let destination = paths::decode(core, str_arg(args, "destination")?)?
        .canonicalize()
        .map_err(err)?;
    let selected = args["paths"].as_array().ok_or("请选择文件")?;
    if selected.is_empty() || selected.len() > 200 {
        return Err("请选择 1 到 200 个文件".into());
    }
    let sources = selected
        .iter()
        .map(|value| paths::decode(core, value.as_str().ok_or("文件路径无效")?))
        .collect::<Result<Vec<_>>>()?;
    let stage = tempfile::Builder::new()
        .prefix(".filemanager-tools-")
        .tempdir_in(&destination)
        .map_err(err)?;
    let output = stage.path().join("output");
    let mut failures = Vec::new();
    let (label, suffix, outputs) = match mode {
        "images" => {
            fs::create_dir(&output).map_err(err)?;
            let extension = str_arg(args, "format")?;
            let format = match extension {
                "png" => image::ImageFormat::Png,
                "jpg" => image::ImageFormat::Jpeg,
                "webp" => image::ImageFormat::WebP,
                _ => return Err("图片转换格式无效".into()),
            };
            let mut outputs = Vec::new();
            for (index, source) in sources.iter().enumerate() {
                jobs::checkpoint()?;
                jobs::progress(
                    &paths::encode(source),
                    0,
                    index as u64,
                    sources.len() as u64,
                );
                let target = output.join(
                    source
                        .with_extension(extension)
                        .file_name()
                        .ok_or("无效文件名")?,
                );
                let target = paths::unique(&target);
                match convert(source, &target, format) {
                    Ok(()) => outputs.push(target),
                    Err(error) => {
                        let _ = fs::remove_file(target);
                        failures.push(json!({"path":paths::encode(source), "error":error}));
                    }
                }
            }
            if outputs.is_empty() {
                jobs::partial_result(&json!({"failures":failures}));
                return Err("没有图片转换成功，请查看任务详情".into());
            }
            ("转换图片", None, outputs)
        }
        "merge_pdf" if sources.len() >= 2 => {
            if !name.to_ascii_lowercase().ends_with(".pdf") {
                return Err("请输入以 .pdf 结尾的文件名".into());
            }
            let mut arguments = stage_pdfs(&sources, stage.path())?;
            arguments.push(output.clone());
            poppler("pdfunite", arguments, None)?;
            ("合并 PDF", Some(".pdf"), vec![])
        }
        "split_pdf" if sources.len() == 1 => {
            let inputs = stage_pdfs(&sources, stage.path())?;
            let mut arguments = Vec::new();
            let first = args["first"].as_u64().unwrap_or(1);
            let last = args["last"].as_u64();
            let info = poppler("pdfinfo", inputs.clone(), None)?;
            let pages: u64 = info
                .lines()
                .find_map(|line| line.strip_prefix("Pages:")?.trim().parse().ok())
                .ok_or("无法读取 PDF 页数")?;
            let last = last.unwrap_or(pages);
            if first == 0 || last < first || last > pages || last - first >= 500 {
                return Err(format!(
                    "页码范围无效：该 PDF 有 {pages} 页，每次最多拆分 500 页"
                ));
            }
            fs::create_dir(&output).map_err(err)?;
            arguments.extend([
                PathBuf::from("-f"),
                PathBuf::from(first.to_string()),
                PathBuf::from("-l"),
                PathBuf::from(last.to_string()),
            ]);
            arguments.extend(inputs);
            arguments.push(PathBuf::from("output/page-%d.pdf"));
            poppler("pdfseparate", arguments, Some(stage.path()))?;
            let outputs = (first..=last)
                .map(|page| output.join(format!("page-{page}.pdf")))
                .collect::<Vec<_>>();
            if !outputs.iter().all(|path| path.is_file()) {
                return Err("PDF 拆分产物不完整".into());
            }
            ("拆分 PDF", None, outputs)
        }
        "merge_pdf" => return Err("请选择至少两个 PDF".into()),
        "split_pdf" => return Err("请选择一个 PDF".into()),
        _ => return Err("未知批量工具".into()),
    };
    jobs::checkpoint()?;
    let mut result = archives::publish(core, &output, &destination.join(name), label, suffix)?;
    let root = paths::decode(core, str_arg(&result, "path")?)?;
    result["count"] = json!(outputs.len().max(1));
    result["outputs"] = json!(
        outputs
            .iter()
            .take(100)
            .filter_map(|p| p.file_name())
            .map(|name| paths::encode(&root.join(name)))
            .collect::<Vec<_>>()
    );
    result["failures"] = json!(failures);
    Ok(result)
}

fn convert(path: &Path, target: &Path, format: image::ImageFormat) -> Result<()> {
    let file = archives::open_source(path)?;
    if file.metadata().map_err(err)?.len() > 128 * 1024 * 1024 {
        return Err("图片文件超过 128 MiB".into());
    }
    let mut reader = image::ImageReader::new(BufReader::new(file))
        .with_guessed_format()
        .map_err(err)?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(12_000);
    limits.max_image_height = Some(12_000);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let bitmap = reader.decode().map_err(err)?;
    jobs::checkpoint()?;
    if format == image::ImageFormat::Jpeg {
        bitmap
            .to_rgb8()
            .save_with_format(target, format)
            .map_err(err)?;
    } else {
        bitmap.save_with_format(target, format).map_err(err)?;
    }
    Ok(())
}

fn stage_pdfs(sources: &[PathBuf], staging: &Path) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    let mut transferred = 0;
    let mut buffer = vec![0; 256 * 1024];
    for (index, source) in sources.iter().enumerate() {
        jobs::checkpoint()?;
        let mut input = archives::open_source(source)?;
        let local = staging.join(format!("input-{index}.pdf"));
        let mut target = File::create(&local).map_err(err)?;
        loop {
            jobs::checkpoint()?;
            let n = input.read(&mut buffer).map_err(err)?;
            if n == 0 {
                break;
            }
            transferred += n as u64;
            if transferred > MAX_PDF_BYTES {
                return Err("PDF 输入总大小超过 1 GiB".into());
            }
            target.write_all(&buffer[..n]).map_err(err)?;
            jobs::progress(
                &paths::encode(source),
                transferred,
                index as u64,
                sources.len() as u64,
            );
        }
        files.push(local);
    }
    Ok(files)
}

fn poppler(command: &str, arguments: Vec<PathBuf>, cwd: Option<&Path>) -> Result<String> {
    let executable = process::which(command).ok_or_else(|| {
        format!("需要 Poppler 工具 {command}（Ubuntu/Debian 软件包 poppler-utils）")
    })?;
    let mut args = vec![PathBuf::from("LC_ALL=C"), executable];
    args.extend(arguments);
    process::run("/usr/bin/env", args, cwd, 300)
}
