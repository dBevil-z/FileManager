import type { SystemInfo } from "./system-info";

// shortcut: verified product families only; add a source when another model is confirmed.
const photos = [
  {
    vendor: /\blenovo\b/i,
    model:
      /^(?:82WK[A-Z0-9]*|(?:Lenovo )?Legion (?:Y9000P IRX8|Pro 5 16IRX8))$/i,
    name: "Lenovo Legion Y9000P IRX8",
    image:
      "https://p1-ofp.static.pub/fes/cms/2024/06/21/46aru146hxa7vcnf7mo6fileon0eil348229.png?height=584&width=584",
    source:
      "https://www.lenovo.com/us/en/p/laptops/legion-laptops/legion-pro-series/legion-pro-5i-gen-8-%2816-inch-intel%29/len101g0024",
  },
  {
    vendor: /\bdell\b/i,
    model: /^XPS 13 9340$/i,
    name: "Dell XPS 13 9340",
    image:
      "https://i.dell.com/is/image/DellContent/content/dam/ss2/product-images/dell-client-products/notebooks/xps-notebooks/13-9340/spi/13-9340-oled/silver/notebook-xps-13-9340-t-oled-silver-relsize-500-ng.psd?fmt=png-alpha&wid=800",
    source:
      "https://www.dell.com/support/product-details/en-us/product/xps-13-9340-laptop",
  },
  ...[
    ["Laptop 13", "6ou8q6io9z68ecbjuc0se3qxxbiw", "laptop13"],
    ["Laptop 16", "2go7hla66f448kffzjxj6zvwtx84", "laptop16"],
    ["Desktop", "3bay32p8nnpegez5s3tdzor1dhwo", "desktop"],
  ].map(([model, image, page]) => ({
    vendor: /\bframework\b/i,
    model: new RegExp(`^(?:Framework )?${model}$`, "i"),
    name: `Framework ${model}`,
    image: `https://static.frame.work/${image}`,
    source: `https://frame.work/${page}`,
  })),
];

export function devicePhoto(hardware: SystemInfo["hardware"]) {
  const models = [hardware?.model, hardware?.family];
  return photos.find(
    (photo) =>
      photo.vendor.test(hardware?.vendor?.trim() || "") &&
      models.some((model) => model && photo.model.test(model.trim())),
  );
}
