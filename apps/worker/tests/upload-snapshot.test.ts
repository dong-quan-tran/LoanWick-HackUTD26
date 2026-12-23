import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { analyzeSnapshot, comparisonCoverage } from "@loanwick/analysis";

import { extractContract } from "../src/extraction/intake.js";
import { makeTextPdf } from "../src/extraction/pdf-text.js";
import { loadSeededLoans, uploadedFields, uploadSnapshot } from "../src/investigation/upload-snapshot.js";

const loans = loadSeededLoans(resolve(import.meta.dirname, "../../.."));

function contract(serial: string): Buffer {
  return makeTextPdf([
    "LOANWICK DEMO - SYNTHETIC DOCUMENT",
    "COMMERCIAL LOAN COLLATERAL SCHEDULE",
    "Business name: Redwood Warehouse Services",
    "Requested loan amount: USD 180,000.00",
    "Currency: USD",
    "Equipment description: Warehouse forklift",
    `Equipment serial number: ${serial}`,
    "Redwood Warehouse Services claims sole and exclusive ownership of the listed",
    "equipment.",
  ]);
}

describe("uploaded contract comparison", () => {
  it("reports the seeded loans that already claim the uploaded serial number", async () => {
    const extraction = await extractContract("application/pdf", contract("FL-004821"));
    expect(uploadedFields(extraction)).toMatchObject({
      businessName: "Redwood Warehouse Services",
      amountCents: 18000000,
      identifier: "FL-004821",
      exclusiveOwnershipClaim: true,
    });
    const snapshot = uploadSnapshot({ sha256: "a".repeat(64), filename: "01-duplicate-collateral.pdf", extraction, loans });
    const conflict = analyzeSnapshot(snapshot).results.find((result) => result.findingType === "collateral_conflict");
    expect(conflict?.applicationIds).toEqual([snapshot.applicationId, "demo-case-1", "demo-case-2"].sort());
  });

  it("returns no conflict for a serial that no seeded loan claims", async () => {
    const extraction = await extractContract("application/pdf", contract("FL-999999"));
    const snapshot = uploadSnapshot({ sha256: "b".repeat(64), filename: "unique.pdf", extraction, loans });
    expect(analyzeSnapshot(snapshot).results.filter((result) => result.findingType === "collateral_conflict")).toEqual([]);
  });
});

describe("equipment comparison coverage", () => {
  async function build(serial: string, portfolio = loans) {
    const extraction = await extractContract("application/pdf", contract(serial));
    return uploadSnapshot({ sha256: "c".repeat(64), filename: "contract.pdf", extraction, loans: portfolio });
  }

  it("distinguishes a missing serial from a completed no-match", async () => {
    expect(comparisonCoverage(await build(""))).toMatchObject({ status: "missing", compared: 0 });
    expect(comparisonCoverage(await build("FL-999999"))).toEqual({ status: "complete", compared: 3, total: 8, skipped: 0 });
  });

  it("reports an empty portfolio and unsupported identifiers", async () => {
    expect(comparisonCoverage(await build("FL-999999", []))).toMatchObject({ status: "empty", compared: 0 });
    const snapshot = await build("FL-999999");
    snapshot.collateral[0]!.identifier = "bad/serial";
    expect(comparisonCoverage(snapshot)).toMatchObject({ status: "unsupported", compared: 0 });
  });

  it("preserves a conflict when another asset lacks evidence", async () => {
    const snapshot = await build("FL-004821");
    snapshot.collateral.push({ ...snapshot.collateral[0]!, id: "extra", evidenceIds: [] });
    expect(comparisonCoverage(snapshot)).toMatchObject({ status: "partial", skipped: 1, compared: 3 });
    expect(analyzeSnapshot(snapshot).results.some(r => r.findingType === "collateral_conflict")).toBe(true);
  });
});
