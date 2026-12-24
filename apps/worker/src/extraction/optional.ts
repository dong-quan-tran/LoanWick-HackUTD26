import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// No shell, inherited provider credentials or user-supplied filenames.
function run(command: string, args: string[], bytes: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      encoding: "buffer", timeout: 8_000, maxBuffer: 8_000_000,
      env: { PATH: process.env.PATH, OMP_THREAD_LIMIT: "1" },
    }, (error, output) => error ? reject(error) : resolve(output));
    child.stdin?.on("error", reject);
    child.stdin?.end(bytes);
  });
}

export async function wordParagraphs(bytes: Buffer): Promise<string[]> {
  const helper = fileURLToPath(new URL("./docx.py", import.meta.url));
  return JSON.parse((await run("python3", ["-I", helper], bytes)).toString("utf8"));
}

export async function scanPage(bytes: Buffer, page: number): Promise<string> {
  const image = await run("pdftoppm", ["-f", String(page), "-l", String(page),
    "-singlefile", "-scale-to", "1800", "-gray", "-"], bytes);
  return (await run("tesseract", ["stdin", "stdout", "-l", "eng"], image)).toString("utf8");
}
