CREATE TABLE IF NOT EXISTS badge_workshop_access (
  review_id text NOT NULL,
  actor_id text NOT NULL,
  scope text NOT NULL,
  version integer NOT NULL,
  token_hash text UNIQUE,
  expires_at integer NOT NULL,
  member_id text,
  publish_until integer NOT NULL DEFAULT 0,
  PRIMARY KEY (review_id, actor_id, scope)
);
CREATE INDEX IF NOT EXISTS badge_workshop_member ON badge_workshop_access(member_id, scope);
