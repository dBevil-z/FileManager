import type { ThemeBackground } from "./themes";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_DATA_URL = 3 * 1024 * 1024;
const MAX_PIXELS = 16_000_000;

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
  if (background.kind !== "image" || !isThemeImageData(background.dataUrl))
    return false;
  return (
    (background.opacity === undefined ||
      (typeof background.opacity === "number" &&
        Number.isFinite(background.opacity) &&
        background.opacity >= 0 &&
        background.opacity <= 0.4)) &&
    (background.blur === undefined ||
      (typeof background.blur === "number" &&
        Number.isFinite(background.blur) &&
        background.blur >= 0 &&
        background.blur <= 32))
  );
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
