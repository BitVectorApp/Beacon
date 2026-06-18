import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node18",
  bundle: true,
  splitting: false,
  clean: true,
  minify: true,
  banner: {
      // Creates a valid 'require' function for ESM
      js: `import { createRequire } from 'module'; const require = createRequire(import.meta.url);`
  }
});
