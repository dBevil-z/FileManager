import type { ThemeBackground } from "./themes";

const MAX_IMAGE_BYTES = 512 * 1024;
const MAX_DATA_URL = 700 * 1024;
const MAX_PIXELS = 16_000_000;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export function isThemeImageData(value: unknown): value is string {
  if (
    typeof value === "string" &&
    value.length <= MAX_DATA_URL &&
    /^data:image\/(?:png|jpeg|webp);base64,[a-z\d+/]+=*$/i.test(value)
  ) {
    const payload = value.slice(value.indexOf(",") + 1);
    const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
    return Math.floor((payload.length * 3) / 4) - padding <= MAX_IMAGE_BYTES;
  }
  return false;
}

export function isThemeBackground(value: unknown): value is ThemeBackground {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const background = value as Record<string, unknown>;
  if (background.kind === "builtin")
    return (
      typeof background.id === "string" &&
      /^[a-z0-9-]{1,48}$/.test(background.id)
    );
  return background.kind === "image" && isThemeImageData(background.dataUrl);
}

async function validateThemeImageData(dataUrl: string) {
  if (!isThemeImageData(dataUrl)) throw new Error("背景图片格式无效或体积过大");
  const dimensions = await new Promise<{ width: number; height: number }>(
    (resolve, reject) => {
      const image = new Image();
      image.onload = () =>
        resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error("无法解码背景图片"));
      image.src = dataUrl;
    },
  );
  if (
    !dimensions.width ||
    !dimensions.height ||
    dimensions.width * dimensions.height > MAX_PIXELS
  )
    throw new Error("背景图片像素数量过大");
}

export async function validateThemeBackground(background: ThemeBackground) {
  if (background.kind === "image")
    await validateThemeImageData(background.dataUrl);
}

export async function readThemeImage(file: File): Promise<ThemeBackground> {
  if (!IMAGE_TYPES.has(file.type) || file.size > MAX_IMAGE_BYTES)
    throw new Error("背景图片仅支持 512 KiB 以内的 PNG、JPEG 或 WebP");
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取背景图片"));
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("无法读取背景图片"));
    reader.readAsDataURL(file);
  });
  const background = { kind: "image" as const, dataUrl };
  await validateThemeBackground(background);
  return background;
}
