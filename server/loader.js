//server: quieter loader
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export async function load(relativePath, fallback) {
  const url = new URL(relativePath, import.meta.url);
  if (fs.existsSync(fileURLToPath(url))) {
    return await import(url.href); 
  }
  if (fallback) console.warn(`[loader] ${relativePath} not found yet -> using temporary fallback`);
  return fallback;
}
