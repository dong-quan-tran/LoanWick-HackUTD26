import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { extractContract } from "../src/extraction/intake.js";
import { DOCX } from "../src/extraction/optional.js";

const schedule = readFileSync(new URL("./schedule.docx", import.meta.url));
const scan = readFileSync(new URL("./scan.pdf", import.meta.url));
afterEach(() => vi.unstubAllEnvs());

it("requires independent opt-ins for Word and scanned PDFs", async () => {
  vi.stubEnv("LOANWICK_DOCX", "0");
  vi.stubEnv("LOANWICK_OCR", "0");
  expect((await extractContract(DOCX, schedule)).failureReason).toMatch(/disabled/);
  expect((await extractContract("application/pdf", scan)).extractionStatus).toBe("unsupported");
});

it.runIf(process.env.LOANWICK_DOCX === "1")("joins split Word runs and preserves the paragraph number", async () => {
  const result = await extractContract(DOCX, schedule);
  expect(result.evidence[0]).toMatchObject({
    extractionMethod: "docx", locator: "paragraph 2", fieldValue: "FL-999999",
  });
  expect((await extractContract(DOCX, scan)).extractionStatus).toBe("unsupported");
});

it.runIf(process.env.LOANWICK_OCR === "1")("requires confirmation even for a legible scan", async () => {
  const result = await extractContract("application/pdf", scan);
  expect(result.reviewFields).toContain("OCR transcription");
  expect(result.evidence.find(item => item.fieldName === "identifier")).toMatchObject({
    extractionMethod: "pdf_ocr", pageNumber: 1, fieldValue: "FL-999999",
  });
}, 20_000);
