import { t } from 'spacetimedb/server'
import { actor, audit, caseFor, deadline, requireCondition } from './domain'
import { db, type WriteContext, type User } from './schema'

function accessible(ctx: WriteContext, user: User, documentId: string, version: number) {
  const doc = ctx.db.documents.id.find(documentId)
  requireCondition(doc && doc.current && doc.version === version &&
    ctx.timestamp.microsSinceUnixEpoch < doc.createdAt.microsSinceUnixEpoch + 30n * 86400n * 1000000n,
    'NOT_FOUND_OR_FORBIDDEN')
  caseFor(ctx.db, user, doc.applicationId)
  requireCondition(user.role === 'officer' || user.role === 'reviewer' ||
    (user.role === 'borrower' && doc.uploadedBy === user.id), 'NOT_FOUND_OR_FORBIDDEN')
  return doc
}

export const authorizeDownload = db.reducer({
  documentId: t.string(), version: t.u32(), secretHash: t.string(), ttlSeconds: t.u32(),
}, (ctx, { documentId, version, secretHash, ttlSeconds }) => {
  const user = actor(ctx, 'officer', 'reviewer', 'borrower')
  const doc = accessible(ctx, user, documentId, version)
  requireCondition(/^[a-f0-9]{64}$/.test(secretHash) && ttlSeconds >= 1 && ttlSeconds <= 60, 'INVALID_INPUT')
  const receipt = [...ctx.db.uploadGrants.uploaderId.filter(doc.uploadedBy)]
    .find(row => row.used && row.attachedDocumentId === doc.id && row.applicationId === doc.applicationId)
  requireCondition(receipt, 'NOT_FOUND_OR_FORBIDDEN')
  const worker = ctx.db.users.identity.find(receipt.workerIdentity)
  requireCondition(worker?.active && worker.role === 'worker' && worker.organizationId === user.organizationId, 'NOT_FOUND_OR_FORBIDDEN')
  for (const old of [...ctx.db.downloadGrants.readerId.filter(user.id)]) {
    if (old.expiresAt.microsSinceUnixEpoch <= ctx.timestamp.microsSinceUnixEpoch) ctx.db.downloadGrants.secretHash.delete(old.secretHash)
  }
  ctx.db.downloadGrants.insert({ secretHash, readerId: user.id, workerIdentity: worker.identity,
    uploadId: receipt.id, applicationId: doc.applicationId, documentId, version, sha256: doc.sha256,
    expiresAt: deadline(ctx, ttlSeconds) })
})

// Run after the worker has verified the original bytes, immediately before release.
export const consumeDownload = db.reducer({ secretHash: t.string(), documentId: t.string() }, (ctx, args) => {
  const worker = actor(ctx, 'worker')
  const grant = ctx.db.downloadGrants.secretHash.find(args.secretHash)
  requireCondition(grant && grant.workerIdentity.isEqual(ctx.sender) && grant.documentId === args.documentId &&
    grant.expiresAt.microsSinceUnixEpoch > ctx.timestamp.microsSinceUnixEpoch, 'NOT_FOUND_OR_FORBIDDEN')
  const reader = ctx.db.users.id.find(grant.readerId)
  requireCondition(reader?.active && reader.organizationId === worker.organizationId, 'NOT_FOUND_OR_FORBIDDEN')
  const doc = accessible(ctx, reader, grant.documentId, grant.version)
  requireCondition(doc.applicationId === grant.applicationId && doc.sha256 === grant.sha256, 'NOT_FOUND_OR_FORBIDDEN')
  ctx.db.downloadGrants.secretHash.delete(grant.secretHash)
  audit(ctx, doc.applicationId, reader.id, 'original_accessed', doc.id + ' v' + doc.version)
})
