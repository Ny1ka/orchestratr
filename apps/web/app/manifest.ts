import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Orchestratr",
    short_name: "Orchestratr",
    description: "See the whole project and keep parallel coding agents from colliding.",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0b0d",
    theme_color: "#0b0b0d",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/brand/orchestratr-app-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
