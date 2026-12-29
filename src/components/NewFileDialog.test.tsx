// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { NewFileDialog } from "./NewFileDialog";
import { request } from "../api";
import { defaultSettings } from "../types";
import { ViewMemory } from "../lib/view-memory";
import {
  appContext,
  button,
  click,
  input,
  installViewDOM,
  mount,
  providers,
  settle,
} from "../test/view-ui";
vi.mock("../api", () => ({
  request: vi.fn(),
  errorText: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));
beforeEach(() => {
  installViewDOM();
  vi.mocked(request).mockReset();
});
async function select(node: HTMLSelectElement, value: string) {
  await act(async () => {
    node.value = value;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
it("creates the selected template and reports the entry without opening another application", async () => {
  const app = appContext({
    settings: {
      ...defaultSettings,
      newFileTemplates: [...defaultSettings.newFileTemplates, "json"],
    },
  });
  const close = vi.fn(),
    created = vi.fn();
  const entry = { path: "/files/untitled.json", name: "untitled.json" };
  vi.mocked(request).mockResolvedValue({ entry });
  const ui = await mount(
    providers(
      new ViewMemory(),
      <NewFileDialog directory="/files" close={close} created={created} />,
      app,
    ),
  );
  await select(ui.container.querySelector("select")!, "json");
  expect(ui.container.querySelector("input")?.value).toBe("untitled.json");
  await click(button(ui.container, "创建"));
  expect(request).toHaveBeenCalledWith("create_text", {
    directory: "/files",
    name: "untitled.json",
    text: "{}\n",
  });
  expect(app.refreshAll).toHaveBeenCalledOnce();
  expect(created).toHaveBeenCalledWith(entry);
  expect(close).toHaveBeenCalledOnce();
  expect(app.open).not.toHaveBeenCalled();
});
it("focuses the filename first and selects only its stem, including after switching templates", async () => {
  const ui = await mount(
    providers(
      new ViewMemory(),
      <NewFileDialog directory="/files" close={vi.fn()} created={vi.fn()} />,
    ),
  );
  const name = ui.container.querySelector("input")!;
  const template = ui.container.querySelector("select")!;
  expect(ui.container.querySelector("input,select")).toBe(name);
  expect(document.activeElement).toBe(name);
  expect(name.value.slice(name.selectionStart!, name.selectionEnd!)).toBe(
    "untitled",
  );

  await input(name, "报告.v2.TXT");
  template.focus();
  await select(template, "xlsx");
  expect(name.value).toBe("报告.v2.xlsx");
  expect(button(ui.container, "创建").disabled).toBe(false);
  name.focus();
  // WebKit selects the entire value after keyboard focus.
  name.select();
  await settle();
  expect(name.value.slice(name.selectionStart!, name.selectionEnd!)).toBe(
    "报告.v2",
  );
  await input(name, ".env");
  await select(template, "txt");
  expect(name.value).toBe(".env");
});

it.each(["txt", "docx"])(
  "does not create a hidden .%s when the selected stem is deleted",
  async (id) => {
    const ui = await mount(
      providers(
        new ViewMemory(),
        <NewFileDialog
          directory="/files"
          initialTemplate={id}
          close={vi.fn()}
          created={vi.fn()}
        />,
      ),
    );
    const name = ui.container.querySelector("input")!;
    await input(name, "." + id);
    expect(button(ui.container, "创建").disabled).toBe(true);
    await act(async () => {
      name.form!.requestSubmit();
    });
    expect(request).not.toHaveBeenCalled();
    await select(ui.container.querySelector("select")!, "md");
    expect(name.value).toBe(".md");
    expect(button(ui.container, "创建").disabled).toBe(true);
    await input(name, ".env");
    expect(button(ui.container, "创建").disabled).toBe(false);
  },
);

it("respects an explicit caret position on refocus and checks UTF-8 length after a template change", async () => {
  const ui = await mount(
    providers(
      new ViewMemory(),
      <NewFileDialog directory="/files" close={vi.fn()} created={vi.fn()} />,
    ),
  );
  const name = ui.container.querySelector("input")!;
  const template = ui.container.querySelector("select")!;
  await input(name, "custom.txt");
  template.focus();
  name.focus();
  name.setSelectionRange(2, 2);
  await settle();
  expect(name.selectionStart).toBe(2);
  expect(name.selectionEnd).toBe(2);
  await input(name, "文".repeat(83) + "12.txt");
  expect(button(ui.container, "创建").disabled).toBe(false);
  await select(template, "docx");
  expect(button(ui.container, "创建").disabled).toBe(true);
});

it("keeps a custom name on template changes and lets a collision be corrected", async () => {
  vi.mocked(request)
    .mockRejectedValueOnce(new Error("同名文件已存在，请选择其他名称"))
    .mockResolvedValueOnce({ entry: { path: "/files/final.md" } });
  const close = vi.fn();
  const ui = await mount(
    providers(
      new ViewMemory(),
      <NewFileDialog directory="/files" close={close} created={vi.fn()} />,
    ),
  );
  await input(ui.container.querySelector("input")!, "custom.md");
  await select(ui.container.querySelector("select")!, "md");
  expect(ui.container.querySelector("input")?.value).toBe("custom.md");
  await click(button(ui.container, "创建"));
  expect(close).not.toHaveBeenCalled();
  expect(ui.container.textContent).toContain("同名文件已存在");
  await input(ui.container.querySelector("input")!, "../escape.md");
  expect(button(ui.container, "创建").disabled).toBe(true);
  await input(ui.container.querySelector("input")!, "final.md");
  await click(button(ui.container, "创建"));
  expect(request).toHaveBeenLastCalledWith("create_text", {
    directory: "/files",
    name: "final.md",
    text: "# ",
  });
  expect(close).toHaveBeenCalledOnce();
});

it("starts with the template selected in the context submenu", async () => {
  const ui = await mount(
    providers(
      new ViewMemory(),
      <NewFileDialog
        directory="/files"
        initialTemplate="html"
        close={vi.fn()}
        created={vi.fn()}
      />,
      appContext({
        settings: {
          ...defaultSettings,
          newFileTemplates: [...defaultSettings.newFileTemplates, "html"],
        },
      }),
    ),
  );
  expect(ui.container.querySelector("select")?.value).toBe("html");
  expect(ui.container.querySelector("input")?.value).toBe("untitled.html");
  vi.mocked(request).mockResolvedValue({
    entry: { path: "/files/untitled.html" },
  });
  await click(button(ui.container, "创建"));
  expect(request).toHaveBeenCalledWith(
    "create_text",
    expect.objectContaining({
      name: "untitled.html",
      text: expect.stringContaining("<!doctype html>"),
    }),
  );
});

it.each(["docx", "xlsx", "pptx"])(
  "creates a real %s template and requires a matching extension",
  async (kind) => {
    const ui = await mount(
      providers(
        new ViewMemory(),
        <NewFileDialog
          directory="/files"
          initialTemplate={kind}
          close={vi.fn()}
          created={vi.fn()}
        />,
      ),
    );
    await input(ui.container.querySelector("input")!, "wrong.txt");
    expect(button(ui.container, "创建").disabled).toBe(true);
    await input(ui.container.querySelector("input")!, `report.${kind}`);
    vi.mocked(request).mockResolvedValue({
      entry: { path: `/files/report.${kind}` },
    });
    await click(button(ui.container, "创建"));
    expect(request).toHaveBeenCalledWith("create_document", {
      directory: "/files",
      name: `report.${kind}`,
      template: kind,
    });
  },
);

it("hides disabled templates in the dialog and prevents creation when all are disabled", async () => {
  const memory = new ViewMemory();
  const app = appContext();
  const dialog = (
    <NewFileDialog directory="/files" close={vi.fn()} created={vi.fn()} />
  );
  const ui = await mount(providers(memory, dialog, app));
  expect(
    [...ui.container.querySelectorAll("option")].map((o) => o.value),
  ).toEqual(app.settings.newFileTemplates);
  await ui.render(
    providers(memory, dialog, {
      ...app,
      settings: { ...app.settings, newFileTemplates: [] },
    }),
  );
  expect(button(ui.container, "创建").disabled).toBe(true);
  await click(button(ui.container, "创建"));
  expect(request).not.toHaveBeenCalled();
});

it("keeps text drafts per template, restores defaults, and saves only the active content", async () => {
  const { container } = await mount(
    providers(
      new ViewMemory(),
      <NewFileDialog directory="/files" close={vi.fn()} created={vi.fn()} />,
    ),
  );
  const template = container.querySelector("select")!;
  const initial = container.querySelector("textarea")!;
  await input(initial, "draft");
  await select(template, "md");
  expect(initial.value).toBe("# ");
  await input(initial, "# 2026");
  await click(button(container, "恢复模板"));
  expect(initial.value).toBe("# ");
  await select(template, "xlsx");
  expect(container.querySelector("textarea")).toBeNull();
  await select(template, "txt");
  expect(container.querySelector("textarea")?.value).toBe("draft");
  vi.mocked(request).mockResolvedValue({
    entry: { path: "/files/untitled.txt" },
  });
  await click(button(container, "创建"));
  expect(request).toHaveBeenCalledWith("create_text", {
    directory: "/files",
    name: "untitled.txt",
    text: "draft",
  });
});
