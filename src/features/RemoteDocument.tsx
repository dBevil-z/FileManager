import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2 } from "lucide-react";
import { errorText, request } from "../api";
import { ErrorState, IconButton, Loading } from "../components/ui";
import { t } from "../i18n";
import type { PreviewData } from "../lib/previews";

type Page = { src: string } | { error: string };

export function RemoteDocument({
  first,
}: {
  first: PreviewData & { token?: string };
}) {
  const count = Number(first.metadata?.Pages || 1);
  const box = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [fitWidth, setFitWidth] = useState(true);
  const viewport = useRef({ width: 0, height: 0 });
  const ratios = useRef(new Map<number, number>());
  const size = (index: number) => {
    const { width, height } = viewport.current;
    const ratio = ratios.current.get(index) ?? Math.SQRT2;
    return Math.max(1, height, fitWidth ? Math.round(width * ratio) : 0);
  };
  const pages = useVirtualizer({
    count,
    getScrollElement: () => box.current,
    estimateSize: size,
    gap: 12,
    overscan: 1,
    useFlushSync: false,
  });
  const visible = pages.getVirtualItems();
  const anchor = useRef(0);
  pages.shouldAdjustScrollPositionOnItemSizeChange = (item) =>
    item.index < anchor.current;
  function go(index: number) {
    anchor.current = index;
    setCurrent(index);
    pages.scrollToIndex(index, { align: "start" });
  }
  // A larger scroll offset is only reachable once the resized document is in the DOM.
  const realign = useRef(false);
  useLayoutEffect(() => {
    if (!realign.current) return;
    realign.current = false;
    pages.scrollToIndex(anchor.current, { align: "start" });
  }, [pages, visible]);
  useLayoutEffect(() => {
    const node = box.current!;
    function resize() {
      const width = node.clientWidth,
        height = node.clientHeight;
      if (!width || !height) return;
      viewport.current = { width, height };
      realign.current = true;
      pages.measure();
    }
    resize();
    const observer = new ResizeObserver(() => {
      if (
        node.clientWidth !== viewport.current.width ||
        node.clientHeight !== viewport.current.height
      )
        resize();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [pages, fitWidth]);

  const [images, setImages] = useState(
    () =>
      new Map<number, Page>([
        [
          0,
          first.inline
            ? { src: first.inline }
            : { error: first.warning || "无法读取 PDF 页面" },
        ],
      ]),
  );
  const pending = useRef(false);
  // The native renderer serializes conversion. Choose the next page only when idle.
  useEffect(() => {
    if (pending.current || !first.token) return;
    const indexes = visible.map((item) => item.index);
    // A change of scale briefly pairs the old scroll offset with the new page sizes.
    if (!indexes.includes(current)) return;
    const target = indexes
      .sort((a, b) => Math.abs(a - current) - Math.abs(b - current))
      .find((index) => !images.has(index));
    if (target === undefined) return;
    pending.current = true;
    function finish(index: number, result: Page) {
      pending.current = false;
      setImages((old) => {
        const next = new Map(old);
        for (const key of next.keys()) {
          if (key !== 0 && !indexes.includes(key)) next.delete(key);
        }
        next.set(index, result);
        return next;
      });
    }
    void request<PreviewData>("remote_preview_page", {
      token: first.token,
      page: target + 1,
    })
      .then((data) =>
        finish(
          target,
          data.inline ? { src: data.inline } : { error: "无法读取 PDF 页面" },
        ),
      )
      .catch((e) => finish(target, { error: errorText(e) }));
  }, [visible, current, images, first.token]);

  return (
    <div className="pdf-pages">
      <div
        className="pdf-page-content"
        ref={box}
        tabIndex={0}
        onScroll={(event) => {
          const node = event.currentTarget;
          const item = pages.getVirtualItemForOffset(
            node.scrollTop + node.clientHeight / 2,
          );
          if (item) {
            anchor.current = item.index;
            setCurrent(item.index);
          }
        }}
      >
        <div className="pdf-document" style={{ height: pages.getTotalSize() }}>
          {visible.map(({ index, start, size: height }) => {
            const page = images.get(index);
            return (
              <div
                key={index}
                className="pdf-sheet"
                style={{ top: start, height }}
              >
                {!page ? (
                  <Loading label={t("第 {0} 页", index + 1)} />
                ) : "error" in page ? (
                  <ErrorState
                    error={t(page.error)}
                    retry={
                      index
                        ? () =>
                            setImages((old) => {
                              const next = new Map(old);
                              next.delete(index);
                              return next;
                            })
                        : undefined
                    }
                  />
                ) : (
                  <img
                    className="preview-image"
                    alt={t("第 {0} 页", index + 1)}
                    src={page.src}
                    onLoad={({ currentTarget: image }) => {
                      if (image.naturalWidth && image.naturalHeight) {
                        ratios.current.set(
                          index,
                          image.naturalHeight / image.naturalWidth,
                        );
                        const actual = size(index);
                        pages.resizeItem(index, actual);
                        // A seek can land below the bottom of a shorter landscape page.
                        if (
                          index === anchor.current &&
                          actual < height &&
                          box.current!.scrollTop + viewport.current.height / 2 >
                            start + actual
                        )
                          pages.scrollToIndex(index, { align: "end" });
                      }
                    }}
                    onError={() =>
                      setImages((old) =>
                        new Map(old).set(index, { error: "无法读取 PDF 页面" }),
                      )
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="pdf-page-controls">
        <IconButton
          label={t("上一页")}
          disabled={!current}
          onClick={() => go(current - 1)}
        >
          <ChevronLeft size={16} />
        </IconButton>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const page = Number(draft ?? current + 1);
            if (!Number.isInteger(page) || page < 1 || page > count) return;
            go(page - 1);
            box.current?.focus();
            setDraft(null);
          }}
        >
          <input
            type="number"
            required
            min={1}
            max={count}
            aria-label={t("跳转到页")}
            value={draft ?? current + 1}
            onFocus={(event) => event.target.select()}
            onBlur={() => setDraft(null)}
            onChange={(event) => setDraft(event.target.value)}
          />
          <span> / {count}</span>
        </form>
        <IconButton
          label={t("下一页")}
          disabled={current + 1 >= count}
          onClick={() => go(current + 1)}
        >
          <ChevronRight size={16} />
        </IconButton>
        <IconButton
          label={t(fitWidth ? "显示整页" : "适合宽度")}
          onClick={() => setFitWidth((v) => !v)}
        >
          {fitWidth ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </IconButton>
      </div>
    </div>
  );
}
