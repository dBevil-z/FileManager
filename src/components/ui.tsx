import { t } from "../i18n";
import {
  useEffect,
  useState,
  useRef,
  useId,
  Children,
  isValidElement,
  cloneElement,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  X,
  LoaderCircle,
  Maximize2,
  Minimize2,
  PanelsTopLeft,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Check,
} from "lucide-react";
export function IconButton({
  children,
  label,
  active,
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      title={label}
      aria-label={label}
      className={`icon-button ${active ? "active" : ""} ${className}`}
    >
      {children}
    </button>
  );
}
export function Button({
  children,
  tone = "normal",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "normal" | "primary" | "danger";
}) {
  return (
    <button
      type="button"
      {...props}
      className={`button ${tone} ${props.className || ""}`}
    >
      {children}
    </button>
  );
}
export function Empty({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      <div>{children}</div>
    </div>
  );
}
export function Loading({ label = t("正在载入…") }: { label?: string }) {
  return (
    <div className="loading">
      <LoaderCircle size={18} className="spin" />
      {label}
    </div>
  );
}
export function ErrorState({
  error,
  retry,
}: {
  error: string;
  retry?: () => void;
}) {
  return (
    <div className="error-state">
      <AlertCircle size={22} />
      <strong>{t("无法完成操作")}</strong>
      <p>{t(error)}</p>
      {retry && <Button onClick={retry}>{t("重新尝试")}</Button>}
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
  onEscape = onClose,
  wide = false,
  defaultExpanded = false,
  onExpandedChange,
  icon,
  footer,
  className,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  onEscape?: () => void;
  wide?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  icon?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(defaultExpanded);
  function toggleExpanded() {
    setExpanded(!expanded);
    onExpandedChange?.(!expanded);
  }
  const [previous] = useState(() => document.activeElement);
  const closeRef = useRef(onEscape);
  closeRef.current = onEscape;
  useEffect(() => {
    const dialog = ref.current!;
    const top = () =>
      dialog === [...document.querySelectorAll(".modal")].at(-1);
    const visible = (el: HTMLElement) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled") &&
      !el.closest("[hidden],[inert],details:not([open]) > :not(summary)") &&
      (el.checkVisibility
        ? el.checkVisibility({ visibilityProperty: true })
        : getComputedStyle(el).display !== "none");
    const key = (e: KeyboardEvent) => {
      if (!top() || e.isComposing || e.defaultPrevented) return;
      if (e.key === "Escape") {
        if (dialog.querySelector('[role="menu"]')) return;
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key !== "Tab") return;
      const els = [
        ...dialog.querySelectorAll<HTMLElement>(
          "a[href],button,input:not([type=hidden]),textarea,select,summary,[tabindex]",
        ),
      ].filter(visible);
      const index = els.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || (e.shiftKey ? index === 0 : index === els.length - 1)) {
        e.preventDefault();
        els.at(e.shiftKey ? -1 : 0)?.focus();
      }
    };
    window.addEventListener("keydown", key, true);
    if (top() && !dialog.contains(document.activeElement)) {
      const els = [
        ...dialog.querySelectorAll<HTMLElement>(
          "[autofocus],input:not([type=hidden]),textarea,select",
        ),
      ].filter(visible);
      (
        els.find((el) => el.hasAttribute("autofocus")) ??
        els.find((el) => el.matches("input,textarea,select")) ??
        dialog.querySelector<HTMLElement>("header button:last-child")
      )?.focus({ preventScroll: true });
    }
    return () => {
      window.removeEventListener("keydown", key, true);
      if (
        previous instanceof HTMLElement &&
        previous.isConnected &&
        (!document.querySelector(".modal") ||
          previous.closest(".modal") ===
            [...document.querySelectorAll(".modal")].at(-1))
      )
        previous.focus({ preventScroll: true });
    };
  }, [previous]);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={["modal", wide && "wide", expanded && "expanded", className]
          .filter(Boolean)
          .join(" ")}
        ref={ref}
      >
        <header>
          <span className="dialog-mark" aria-hidden="true">
            {icon ?? <PanelsTopLeft size={16} />}
          </span>
          <h2 title={title} onDoubleClick={wide ? toggleExpanded : undefined}>
            {title}
          </h2>
          {wide && (
            <IconButton
              label={t(expanded ? "还原窗口大小" : "展开对话框")}
              aria-pressed={expanded}
              onClick={toggleExpanded}
            >
              {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </IconButton>
          )}
          <IconButton label={t("关闭")} onClick={onClose}>
            <X size={17} />
          </IconButton>
        </header>
        <div className="modal-content">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}
export type MenuItem = {
  label: string;
  icon?: ReactNode;
  key?: string;
  danger?: boolean;
  disabled?: boolean;
  action?: () => void;
  separator?: boolean;
  children?: MenuItem[];
  quick?: boolean;
};
export function Menu({
  heading,
  items,
  x,
  y,
  close,
  autoFocus = false,
  anchorLeft,
}: {
  heading?: string;
  items: MenuItem[];
  x: number;
  y: number;
  close: () => void;
  autoFocus?: boolean;
  anchorLeft?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [submenu, setSubmenu] = useState<{
    index: number;
    x: number;
    y: number;
    left: number;
    focus: boolean;
  } | null>(null);
  useEffect(() => {
    const click = () => close();
    window.addEventListener("pointerdown", click);
    const k = (e: KeyboardEvent) => {
      if (
        ref.current !== [...document.querySelectorAll(".context-menu")].at(-1)
      )
        return;
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", k);
    const box = ref.current?.getBoundingClientRect();
    if (box && ref.current) {
      const left =
        anchorLeft != null && x + box.width > window.innerWidth - 8
          ? anchorLeft - box.width
          : x;
      ref.current.style.left = `${Math.max(8, Math.min(left, window.innerWidth - box.width - 8))}px`;
      ref.current.style.top = `${Math.max(8, Math.min(y, window.innerHeight - box.height - 8))}px`;
    }
    if (autoFocus)
      ref.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
    return () => {
      window.removeEventListener("pointerdown", click);
      window.removeEventListener("keydown", k);
    };
  }, [x, y, close]);
  return (
    <div
      role="menu"
      ref={ref}
      aria-label={heading}
      className={heading ? "context-menu file-actions-menu" : "context-menu"}
      style={{ left: x, top: y }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (
          e.target instanceof HTMLElement &&
          e.target.closest('[role="menu"]') !== ref.current
        )
          return;
        const quick = (e.target as HTMLElement).closest("[data-quick]");
        if (quick && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          const next =
            e.key === "ArrowLeft"
              ? quick.previousElementSibling
              : quick.nextElementSibling;
          if (
            next instanceof HTMLButtonElement &&
            next.hasAttribute("data-quick")
          )
            next.focus();
          return;
        }
        if (e.key === "ArrowLeft" && autoFocus) {
          e.preventDefault();
          close();
        }
        if (
          e.key === "ArrowDown" ||
          e.key === "ArrowUp" ||
          (heading && ["Home", "End", "Tab"].includes(e.key))
        ) {
          e.preventDefault();
          const buttons = [
            ...ref.current!.querySelectorAll<HTMLButtonElement>(
              ":scope > button:not(:disabled)",
            ),
          ];
          const index = buttons.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const forward =
            e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey);
          buttons[
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? buttons.length - 1
                : (index + (forward ? 1 : buttons.length - 1)) % buttons.length
          ]?.focus();
        }
      }}
    >
      {heading && (
        <div className="file-actions-heading" title={heading}>
          {heading}
        </div>
      )}
      {items.map((item, i) =>
        item.separator ? (
          <hr key={i} />
        ) : (
          <button
            role="menuitem"
            key={i}
            data-quick={item.quick || undefined}
            title={
              item.quick
                ? [item.label, item.key].filter(Boolean).join(" · ")
                : undefined
            }
            disabled={item.disabled}
            className={item.danger ? "danger-text" : ""}
            aria-haspopup={item.children ? "menu" : undefined}
            aria-expanded={item.children ? submenu?.index === i : undefined}
            onMouseEnter={(e) => {
              if (!item.children || item.disabled) {
                setSubmenu(null);
                return;
              }
              const box = e.currentTarget.getBoundingClientRect();
              setSubmenu({
                index: i,
                x: box.right,
                y: box.top,
                left: box.left,
                focus: false,
              });
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" && item.children) {
                e.preventDefault();
                const box = e.currentTarget.getBoundingClientRect();
                setSubmenu({
                  index: i,
                  x: box.right,
                  y: box.top,
                  left: box.left,
                  focus: true,
                });
              }
            }}
            onClick={(e) => {
              if (item.children) {
                const box = e.currentTarget.getBoundingClientRect();
                setSubmenu({
                  index: i,
                  x: box.right,
                  y: box.top,
                  left: box.left,
                  focus: true,
                });
                return;
              }
              close();
              item.action?.();
            }}
          >
            {item.icon || <span className="menu-icon-space" />}
            <span>{item.label}</span>
            {item.key && !item.quick && <kbd>{item.key}</kbd>}
            {item.children && <ChevronRight size={13} />}
          </button>
        ),
      )}
      {submenu && items[submenu.index]?.children && (
        <Menu
          items={items[submenu.index].children!.map((item) => ({
            ...item,
            action: () => {
              close();
              item.action?.();
            },
          }))}
          x={submenu.x}
          y={submenu.y}
          anchorLeft={submenu.left}
          autoFocus={submenu.focus}
          close={() => {
            setSubmenu(null);
            ref.current
              ?.querySelectorAll<HTMLButtonElement>(":scope > button")
              [
                items.slice(0, submenu.index).filter((item) => !item.separator)
                  .length
              ]?.focus();
          }}
        />
      )}
    </div>
  );
}
export function Select({
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="select-wrap">
      <select {...props}>{children}</select>
      <ChevronDown size={13} />
    </span>
  );
}
export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span>{checked && <Check size={10} />}</span>
    </button>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  const id = useId();
  let linked = false;
  const attach = (nodes: ReactNode): ReactNode =>
    Children.map(nodes, (child) => {
      if (!isValidElement(child)) return child;
      const element = child as ReactElement<{
        id?: string;
        children?: ReactNode;
      }>;
      if (
        !linked &&
        (["input", "textarea", "select"].includes(String(element.type)) ||
          element.type === Select)
      ) {
        linked = true;
        return cloneElement(element, { id });
      }
      if (element.props.children)
        return cloneElement(element, {
          children: attach(element.props.children),
        });
      return element;
    });
  const content = attach(children);
  return (
    <div className="field">
      {linked ? (
        <label htmlFor={id}>{label}</label>
      ) : (
        <span className="field-label">{label}</span>
      )}
      {content}
      {hint && <small>{hint}</small>}
    </div>
  );
}
export function Badge({
  children,
  color,
}: {
  children: ReactNode;
  color?: string;
}) {
  return (
    <span
      className="badge"
      style={color ? { color, backgroundColor: `${color}18` } : undefined}
    >
      {children}
    </span>
  );
}
