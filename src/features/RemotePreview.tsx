import { useState } from "react";
import { Copy, Download, Eye, Music2 } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { mediaUrl, native, request } from "../api";
import { RemoteDocument } from "./RemoteDocument";
import {
  Button,
  ErrorState,
  IconButton,
  Loading,
  Modal,
} from "../components/ui";
import { useAsync } from "../hooks/useAsync";
import { useApp } from "../context";
import "../styles/transfer-dialogs.css";
import { t } from "../i18n";
import { formatBytes } from "../lib/files";
import type { PreviewData } from "../lib/previews";
import type { Connection } from "./RemoteBrowser";
import type { RemoteEntry } from "./RemoteStorage";

type Preview = PreviewData & {
  token?: string;
  bytes?: number;
  items?: Pick<RemoteEntry, "name" | "is_dir" | "size">[];
};

// WebKitGTK can fetch custom scheme URLs, but its media player needs a blob URL.
async function playbackUrl(id: string, size: number, signal: AbortSignal) {
  const url = mediaUrl(id);
  if (!native) return url;
  const parts: Blob[] = [];
  let offset = 0;
  while (offset < size) {
    const response = await fetch(url, {
      signal,
      cache: "no-store",
      headers: { Range: `bytes=${offset}-` },
    });
    if (response.status !== 206) throw new Error(t("无法读取媒体文件"));
    const part = await response.blob();
    if (!part.size || offset + part.size > size)
      throw new Error(t("无法读取媒体文件"));
    parts.push(part);
    offset += part.size;
  }
  signal.throwIfAborted();
  const src = URL.createObjectURL(new Blob(parts, { type: parts[0].type }));
  signal.addEventListener("abort", () => URL.revokeObjectURL(src), {
    once: true,
  });
  return src;
}

export function RemotePreview({
  conn,
  entry,
  close,
  download,
}: {
  conn: Connection;
  entry: RemoteEntry;
  close: () => void;
  download?: () => void;
}) {
  const app = useApp();
  const { data, error, loading, refresh } = useAsync(
    async (signal) => {
      const token = crypto.randomUUID();
      const release = () => {
        void request("remote_preview_close", { token }).catch(() => {});
      };
      signal.addEventListener("abort", release, { once: true });
      let result: Preview | undefined;
      try {
        result = await request<Preview>("remote_preview", {
          ...conn,
          path: entry.path,
          token,
        });
        if (result.media && result.bytes) {
          result.media = await playbackUrl(result.media, result.bytes, signal);
        }
        return result;
      } finally {
        if (!result?.token || (native && result.media))
          signal.removeEventListener("abort", release);
        if (result?.token && (signal.aborted || (native && result.media)))
          release();
      }
    },
    [conn.id, conn.revision, conn.bucket, entry.path],
  );
  const previewText = data?.text?.text;
  return (
    <Modal
      wide
      icon={<Eye size={16} />}
      title={t("预览 {0}", entry.name)}
      onClose={close}
      className="remote-preview"
      footer={
        <>
          <Button disabled={!download} onClick={download}>
            <Download size={15} aria-hidden="true" />
            {t("下载文件")}
          </Button>
          {previewText && (
            <Button onClick={() => void app.saveText(previewText)}>
              {t("复制预览文本")}
            </Button>
          )}
          <span className="muted">{formatBytes(entry.size)}</span>
          {data?.warning && <span role="status">{t(data.warning)}</span>}
          <Button tone="primary" onClick={close}>
            {t("关闭")}
          </Button>
        </>
      }
    >
      <div className="remote-preview-path">
        <span title={entry.path}>{entry.path}</span>
        <IconButton
          label={t("复制相对路径")}
          onClick={() => void app.saveText(entry.path)}
        >
          <Copy size={14} />
        </IconButton>
      </div>
      <div className="peek-content">
        {loading ? (
          <Loading label={t("生成预览…")} />
        ) : error || !data ? (
          <ErrorState error={t(error)} retry={() => void refresh()} />
        ) : (
          <Content data={data} name={entry.name} />
        )}
      </div>
    </Modal>
  );
}

function Content({ data, name }: { data: Preview; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return <ErrorState error={t("当前系统无法播放此文件，请下载后查看。")} />;
  if (data.kind === "pdf")
    return <RemoteDocument key={data.token} first={data} />;
  if (data.inline)
    return <img className="preview-image" src={data.inline} alt={name} />;
  if (data.media) {
    const props = {
      controls: true,
      src: data.media,
      onError: () => setFailed(true),
    };
    return data.kind === "video" ? (
      <video {...props} />
    ) : (
      <div className="audio-preview">
        <Music2 size={64} aria-hidden="true" />
        <audio {...props} />
      </div>
    );
  }
  if (data.items) {
    if (!data.items.length) return <p>{t("压缩包为空")}</p>;
    return (
      <table className="remote-table">
        <thead>
          <tr>
            <th>{t("名称")}</th>
            <th>{t("大小")}</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item, i) => (
            <tr key={i}>
              <td>{item.name}</td>
              <td>{item.is_dir ? "—" : formatBytes(item.size)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (!data.text?.text) return <p>{t("文件为空")}</p>;
  if (data.kind === "markdown")
    return (
      <div className="markdown-content">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          disallowedElements={["img", "a"]}
          unwrapDisallowed
        >
          {data.text.text}
        </ReactMarkdown>
      </div>
    );
  return <pre className="code-preview">{data.text.text}</pre>;
}
