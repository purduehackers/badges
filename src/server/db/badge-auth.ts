import { sqliteTable, text, integer, uniqueIndex, index } from "drizzle-orm/sqlite-core";

const id = () => text("id").primaryKey();
const date = (name: string) => integer(name, { mode: "timestamp_ms" });
const timestamps = () => ({
  createdAt: date("created_at").notNull(),
  updatedAt: date("updated_at").notNull(),
});
export const user = sqliteTable("badge_auth_user", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull(),
  image: text("image"),
  ...timestamps(),
});
const byUser = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
export const session = sqliteTable(
  "badge_auth_session",
  {
    id: id(),
    token: text("token").notNull().unique(),
    userId: byUser(),
    expiresAt: date("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    ...timestamps(),
  },
  (t) => [index("badge_auth_session_user").on(t.userId)],
);
export const account = sqliteTable(
  "badge_auth_account",
  {
    id: id(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: byUser(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: date("access_token_expires_at"),
    refreshTokenExpiresAt: date("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("badge_auth_provider_subject").on(t.providerId, t.accountId),
    index("badge_auth_account_user").on(t.userId),
  ],
);
export const verification = sqliteTable(
  "badge_auth_verification",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: date("expires_at").notNull(),
    ...timestamps(),
  },
  (t) => [index("badge_auth_verification_identifier").on(t.identifier)],
);
