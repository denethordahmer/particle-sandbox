import { defineConfig } from "vite";
import { cpSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// Relative base so the built site works from any subpath. GitHub Pages serves
// this project from /particle-sandbox/, and an absolute "/assets/..." path
// would look for the files at the domain root and 404.
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  plugins: [
    {
      // Vite only traces what the code imports, and the music is loaded at
      // runtime by URL, so the mp3s would be missing from dist without this.
      // They are copied as-is rather than fingerprinted, because music.ts
      // builds "music/<name>.mp3" paths by hand.
      name: "copy-music",
      writeBundle(options) {
        const from = resolve(process.cwd(), "music");
        const to = resolve(options.dir ?? "dist", "music");
        if (!existsSync(from)) {
          this.warn("no music/ folder found; the build will have no soundtrack");
          return;
        }
        cpSync(from, to, { recursive: true });
      },
    },
    {
      // index.html references fonts/ by URL, which Vite does not trace, so the
      // bundled faces would be missing from dist without this copy.
      name: "copy-fonts",
      writeBundle(options) {
        const from = resolve(process.cwd(), "fonts");
        const to = resolve(options.dir ?? "dist", "fonts");
        if (!existsSync(from)) {
          this.warn("no fonts/ folder found; the build will fall back to system faces");
          return;
        }
        cpSync(from, to, { recursive: true });
      },
    },
  ],
});
