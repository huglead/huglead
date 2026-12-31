export const cdnOrigins = ["https://cdn.huglead.com", "https://dev.cdn.huglead.com"] as const;

export const imageOrigins = {
  brand: "https://media.brand.dev",
  linkedin: "https://media.licdn.com",
  x: "https://pbs.twimg.com",
} as const;

export type ImageSource = keyof typeof imageOrigins;
