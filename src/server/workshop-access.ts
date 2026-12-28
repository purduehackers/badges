import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { badgeReviews, workshopAccess as access, type Db } from "./db/index.ts";
import { linkedMember } from "./directory.ts";
import { hash } from "../workflow/review.ts";
import { reviewSchema } from "../workflow/contracts.ts";

const minute = 60_000;
const draftScope = (version: number) => "draft:" + version;
const denied = () => Error("Request a fresh link from Wack in your badge thread.");

/** Wack attests the Discord actor. Only an authenticated ID session can redeem the private link. */
export function createWorkshopAccess(db: Db) {
  return {
    async issue(reviewId: string, actorId: string, version: number, handoff?: string) {
      const token = randomBytes(32).toString("base64url");
      const scope = handoff ?? draftScope(version);
      const claim = { version, tokenHash: hash(token), expiresAt: Date.now() + 5 * minute };
      // A second click cancels a pending link but cannot reassign an already bound ID account.
      await db
        .insert(access)
        .values({ reviewId, actorId, scope, ...claim })
        .onConflictDoUpdate({
          target: [access.reviewId, access.actorId, access.scope],
          set: claim,
        });
      return token;
    },
    async redeem(token: string, memberId: string) {
      const digest = hash(token);
      const [pending] = await db
        .select({ actorId: access.actorId })
        .from(access)
        .where(and(eq(access.tokenHash, digest), gt(access.expiresAt, Date.now())))
        .limit(1);
      if (!pending || !(await linkedMember(memberId, pending.actorId))) throw denied();
      return db.transaction(async (tx) => {
        const now = Date.now();
        const [grant] = await tx
          .update(access)
          .set({ tokenHash: null, memberId, publishUntil: now + 15 * minute })
          .where(
            and(
              eq(access.tokenHash, digest),
              eq(access.actorId, pending.actorId),
              gt(access.expiresAt, now),
              or(isNull(access.memberId), eq(access.memberId, memberId)),
            ),
          )
          .returning();
        if (!grant) throw denied();
        const [source] = await tx
          .select()
          .from(badgeReviews)
          .where(eq(badgeReviews.id, grant.reviewId));
        if (!source) throw denied();
        const { workshop, author } = reviewSchema.parse(JSON.parse(source.document));
        if (!workshop) throw denied();
        const { handoff, batchId } = workshop;
        if (!handoff) {
          if (grant.scope !== draftScope(source.version) || grant.actorId !== author.id)
            throw denied();
          return { kind: "draft", id: source.id, version: source.version };
        }
        const [batch] = batchId
          ? await tx.select().from(badgeReviews).where(eq(badgeReviews.id, batchId))
          : [];
        if (
          grant.scope !== handoff ||
          (batchId && !batch) ||
          grant.version !== source.version + (batch?.version ?? 0)
        )
          throw denied();
        return { kind: "open", id: handoff };
      });
    },
    async ownsDraft(draft: { id: string; version: number }, memberId: string) {
      const [match] = await db
        .select({ actorId: access.actorId })
        .from(access)
        .where(
          and(
            eq(access.reviewId, draft.id),
            eq(access.scope, draftScope(draft.version)),
            eq(access.memberId, memberId),
          ),
        )
        .limit(1);
      return !!match && linkedMember(memberId, match.actorId);
    },
    async canPublish(memberId: string, target: { handoff: string } | { batchId: string }) {
      const [match] = await db
        .select({ actorId: access.actorId })
        .from(access)
        .innerJoin(badgeReviews, eq(badgeReviews.id, access.reviewId))
        .where(
          and(
            eq(access.memberId, memberId),
            gt(access.publishUntil, Date.now()),
            sql`json_extract(${badgeReviews.document}, '$.workshop.handoff') = ${access.scope}`,
            "handoff" in target
              ? eq(access.scope, target.handoff)
              : sql`json_extract(${badgeReviews.document}, '$.workshop.batchId') = ${target.batchId}`,
          ),
        )
        .limit(1);
      return !!match && linkedMember(memberId, match.actorId);
    },
  };
}
