import { useLayoutEffect, useRef } from "react";
import { ChevronRight } from "lucide-react";
import { t } from "../i18n";

export function Breadcrumbs({
  path,
  displayPath,
  onNavigate,
}: {
  path: string;
  displayPath?: string;
  onNavigate: (path: string) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollLeft = ref.current.scrollWidth;
  }, [path]);
  const opaque = path.startsWith("fileos:bytes:");
  const parts = path.split("/").filter(Boolean);
  const crumbs = opaque
    ? [{ name: displayPath || path, path }]
    : parts.map((name, i) => ({
        name,
        path: "/" + parts.slice(0, i + 1).join("/"),
      }));
  return (
    <nav className="breadcrumbs" aria-label={t("目录路径")} ref={ref}>
      <button
        title={t("文件系统")}
        aria-current={path === "/" ? "location" : undefined}
        onClick={() => onNavigate("/")}
      >
        /
      </button>
      {crumbs.map((part, i) => (
        <span key={part.path}>
          <ChevronRight size={11} aria-hidden="true" />
          <button
            title={part.path}
            aria-current={i === crumbs.length - 1 ? "location" : undefined}
            onClick={() => onNavigate(part.path)}
          >
            {part.name}
          </button>
        </span>
      ))}
    </nav>
  );
}
