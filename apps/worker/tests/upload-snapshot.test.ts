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

describe("source reconciliation", () => {
  async function read(lines: string[]) {
    const extraction = await extractContract("application/pdf", makeTextPdf(lines));
    const snapshot = uploadSnapshot({ sha256: "d".repeat(64), filename: "terms.pdf", extraction, loans });
    return { extraction, snapshot, fields: uploadedFields(extraction) };
  }

  it("retains both serial citations without choosing either one", async () => {
    const { extraction, fields, snapshot } = await read(["identifier: FL-004821", "identifier: FL-999999"]);
    expect(fields.identifier).toBeNull();
    expect(extraction.reviewFields).toEqual(["identifier"]);
    expect(extraction.unknownFields).toContain("collateral.identifier");
    expect(comparisonCoverage(snapshot).compared).toBe(0);
    expect(snapshot.evidence.filter(e => e.applicationId === snapshot.applicationId).map(e => e.locator))
      .toEqual(["page 1 line 1", "page 1 line 2"]);
  });

  it("preserves a supported ID while withholding conflicting amounts and ownership", async () => {
    const { extraction, fields, snapshot } = await read([
      "identifier: FL-004821", "identifier: fl-004821", "amountCents: 500", "amountCents: 600",
      "exclusiveOwnershipClaim: true", "Demo does not claim exclusive ownership of the equipment.",
    ]);
    expect(extraction.reviewFields).toEqual(["amountCents", "exclusiveOwnershipClaim"]);
    expect(fields).toMatchObject({ amountCents: null, identifier: "FL-004821", exclusiveOwnershipClaim: null });
    expect(snapshot.collateral[0]).toMatchObject({ exclusiveOwnershipClaim: null, ownershipEvidenceIds: [] });
    expect(analyzeSnapshot(snapshot).results.some(r => r.findingType === "collateral_conflict")).toBe(false);
  });

  it("preserves a negative claim and refuses an unreadable amount", async () => {
    const { snapshot, extraction } = await read([
      "identifier: FL-004821", "exclusiveOwnershipClaim: false", "Requested loan amount: USD 1,2.00",
    ]);
    expect(snapshot.collateral[0]?.exclusiveOwnershipClaim).toBe(false);
    expect(extraction.reviewFields).toEqual(["amountCents"]);
  });
});
