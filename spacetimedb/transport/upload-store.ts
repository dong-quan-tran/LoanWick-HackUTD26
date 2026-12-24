import { ScheduleReviewRequired, type StoreDocument } from "./upload.js";
import { ingestAuthorizedUpload, prepareAttachment } from "../../apps/worker/src/extraction/intake.js";
import { WorkerRunError } from "../../apps/worker/src/errors.js";

const extensions = new Map([
  ["application/pdf", "pdf"], ["application/json", "json"], ["text/csv", "csv"],
]);

// Called only by createUploadServer after claimUpload succeeds. The grant
// snapshot was ready at authorization. attachDocument rechecks it atomically.
export function createUploadStore(root: string): StoreDocument {
  return async input => {
    const contentType = input.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    const extension = extensions.get(contentType);
    if (!extension) throw new WorkerRunError("INVALID_ARGUMENTS", "Unsupported upload format");
    const request = input.requestId === undefined ? {} : { requestId: input.requestId };
    const stored = await ingestAuthorizedUpload({
      root, contentType, bytes: input.bytes, nowMs: Date.now(),
      filename: `${input.documentId}.${extension}`,
      applicationId: input.applicationId, documentType: input.documentType, ...request,
      grant: input.authorizedGrant,
    });
    if (stored.sha256 !== input.sha256) {
      throw new WorkerRunError("INVALID_ARGUMENTS", "Upload digest changed before attachment");
    }
    if (stored.reviewFields?.length || stored.evidence.length > 64 ||
        stored.evidence.some(item => item.excerpt.length > 5000 || item.fieldValue.length > 1000)) {
      throw new ScheduleReviewRequired();
    }
    const document = prepareAttachment(stored, input.authorizedGrant.applicationRevision);
    return {
      storageKey: document.storageKey,
      displayFilename: document.displayFilename,
      extractionStatus: document.extractionStatus,
      replacesDocumentId: undefined,
      evidence: document.evidence.map(item => ({ ...item, pageNumber: item.pageNumber })),
    };
  };
}
