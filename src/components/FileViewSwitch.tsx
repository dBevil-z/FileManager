import { Columns3, Grid2X2, List } from "lucide-react";
import { t } from "../i18n";
import { IconButton } from "./ui";

const views = [
  ["icons", Grid2X2, "图标视图"],
  ["list", List, "列表视图"],
  ["columns", Columns3, "分栏视图"],
] as const;

export type FileView = (typeof views)[number][0];

export const isFileView = (value: unknown): value is FileView =>
  views.some(([id]) => id === value);

export function FileViewSwitch({
  view,
  onChange,
}: {
  view: FileView;
  onChange: (value: FileView) => void;
}) {
  return (
    <div className="segmented">
      {views.map(([value, Icon, label]) => (
        <IconButton
          key={value}
          label={t(label)}
          active={view === value}
          aria-pressed={view === value}
          onClick={() => onChange(value)}
        >
          <Icon size={15} />
        </IconButton>
      ))}
    </div>
  );
}
