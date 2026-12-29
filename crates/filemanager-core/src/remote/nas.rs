use super::{Config, Core, Provider, Result, Value, block, profile, smb};
use std::io::Write;
use std::process::{Command, Stdio};
use zeroize::Zeroizing;

const UNAVAILABLE: &str = "无法访问本机 NAS 管理工具，请检查 Docker 权限和 Fileos NAS 容器";
const INVALID: &str = "NAS 管理参数无效";
const WRITE_BUSY: &str = "正在执行远程写入，请在完成后重试";

impl Config {
    // Device management is a capability of the bundled deployment, not SMB.
    pub(super) fn is_managed_nas(&self) -> bool {
        self.endpoint == "smb://127.0.0.1:14445"
            && self.root.is_empty()
            && matches!(&self.provider, Provider::Smb { user, share }
                if user == "fileos" && share.eq_ignore_ascii_case("Fileos"))
    }
}

impl Core {
    // Called from the main desktop window only. Keep Docker out of the HTTP API and job queue.
    pub fn manage_nas(&self, args: &Value) -> Result<Value> {
        let command = &args["command"];
        let write = match command["action"].as_str() {
            Some("status") => false,
            Some("sync" | "scrub" | "create") => true,
            Some("update" | "delete")
                if command["expectedSid"]
                    .as_str()
                    .is_some_and(|sid| !sid.is_empty()) =>
            {
                true
            }
            _ => return Err(INVALID.into()),
        };
        let input = Zeroizing::new(serde_json::to_vec(command).map_err(|_| INVALID)?);
        if input.len() > 4096 {
            return Err(INVALID.into());
        }
        // Unlike a queued transfer, the modal cannot cancel a wait for another upload.
        let _guard = write
            .then(|| self.remote.writes.try_lock().map_err(|_| WRITE_BUSY))
            .transpose()?;
        let (config, secret) = profile::scoped(self, args, write)?;
        if !config.is_managed_nas() {
            return Err("请使用本机 NAS 的共享根目录和管理员账号".into());
        }
        block(async { smb::Client::connect(&config, &secret).await.map(drop) })?;

        // Never inherit a remote Docker context or put credentials in argv.
        let mut child = Command::new("/usr/bin/timeout")
            .args([
                "-k",
                "5",
                "300",
                "/usr/bin/docker",
                "--host",
                "unix:///var/run/docker.sock",
                "exec",
                "-i",
                "fileos-nas-samba-1",
                "/usr/local/bin/fileos-admin",
            ])
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| UNAVAILABLE)?;
        let sent = child.stdin.take().unwrap().write_all(&input);
        let output = child.wait_with_output().map_err(|_| UNAVAILABLE)?;
        sent.map_err(|_| UNAVAILABLE)?;
        if output.status.code() == Some(124) {
            return Err("NAS 响应超时，请刷新状态后再操作".into());
        }
        let response: Value = serde_json::from_slice(&output.stdout).map_err(|_| UNAVAILABLE)?;
        if let Some(code) = response["error"].as_str() {
            return Err(match code {
                "BUSY" => "NAS 正在执行其他任务，请稍后刷新",
                "NEEDS_SYNC" => "数据已变化，请先同步校验再巡检",
                "SYNC_FAILED" => "同步失败，请检查剩余空间和共享文件的变化",
                "SCRUB_FAILED" => "巡检失败，请检查 SnapRAID 状态和数据完整性",
                "STATUS_FAILED" => "读取 NAS 状态失败，请检查卷和 SnapRAID 配置",
                "INVALID_USER" => {
                    "账号须以小写字母开头，仅含小写字母、数字、短横线或下划线，最多 31 位"
                }
                "INVALID_PASSWORD" => "密码须为 8 至 127 个字符，不能含控制字符",
                "USER_EXISTS" => "该 NAS 账号已存在",
                "USER_NOT_FOUND" => "该 NAS 账号已移除，请刷新",
                "USER_LOCKED" => "不能修改管理员或系统账号",
                "ACCOUNT_ERROR" => "修改共享账号失败，请刷新并确认账号是否已停用",
                _ => INVALID,
            }
            .into());
        }
        if !output.status.success()
            || response["accounts"].as_array().is_none_or(|accounts| {
                accounts
                    .iter()
                    .any(|account| account["admin"] != true && !account["sid"].is_string())
            })
            || !response["volumes"].is_array()
            || !response["array"].is_object()
        {
            return Err(UNAVAILABLE.into());
        }
        Ok(response)
    }
}

#[test]
fn management_does_not_queue_behind_a_transfer() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let app = Core::with_paths(root.join("state"), root.to_owned(), root.join("Trash")).unwrap();
    let _upload = app.remote.writes.lock().unwrap();
    let change = serde_json::json!({"command":{"action":"sync"}});
    assert_eq!(app.manage_nas(&change).unwrap_err(), WRITE_BUSY);
}
