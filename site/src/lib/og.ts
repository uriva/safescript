export const DEFAULT_OG_IMAGE = "/og/default.png";

export const OG_IMAGE_SIZE = {
  width: 1200,
  height: 630,
} as const;

export const ogImage = (url: string, alt: string) => ({
  url,
  width: OG_IMAGE_SIZE.width,
  height: OG_IMAGE_SIZE.height,
  type: "image/png" as const,
  alt,
});
