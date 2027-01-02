import type { Pool } from "pg";
import { ensureCommunityPollTables } from "./communityPolls";
import { ensureSessionQuestionTables } from "./sessionQuestions";

/*
 * Additive storage for the combined Community feed (app 2.3.0). Nothing that
 * exists is moved or rewritten:
 *   - a post without photos is a community_discussions row, as before;
 *   - a post with photos is ONE congress_photos row (its first photo; the
 *     message is the caption), as before, so likes, comments, reports,
 *     moderation and leaderboard scoring all treat it as one photo;
 *   - community_post_photos holds only the 2nd, 3rd... photo of such a post.
 *     photo_id is NULL while the author is still writing it.
 *   - community_discussion_likes: likes on posts without photos (no points).
 *   - community_post_keys: which post each "Post" tap created, so a retry after
 *     a lost response gets that post back instead of creating a second one.
 *   - parent_id on both comment tables: the comment a reply belongs to, always a
 *     top-level one (one level deep). NULL for ordinary comments. Deleting a
 *     comment keeps other people's replies: they become ordinary comments.
 */
export async function ensureCommunityFeedTables(pool: Pick<Pool, "query" | "connect">): Promise<void> {
  await pool.query(`ALTER TABLE congress_photos ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT ''`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_post_photos (
      id            TEXT PRIMARY KEY,
      conference_id INTEGER NOT NULL,
      session_token TEXT NOT NULL,
      photo_id      TEXT REFERENCES congress_photos(id) ON DELETE CASCADE,
      position      INTEGER NOT NULL DEFAULT 0,
      object_path   TEXT NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_community_post_photos_photo ON community_post_photos(photo_id);
    CREATE INDEX IF NOT EXISTS idx_community_post_photos_path ON community_post_photos(object_path);
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_discussion_likes (
      discussion_id INTEGER NOT NULL REFERENCES community_discussions(id) ON DELETE CASCADE,
      session_token TEXT NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (discussion_id, session_token)
    );
    CREATE TABLE IF NOT EXISTS community_post_keys (
      conference_id INTEGER NOT NULL,
      session_token TEXT NOT NULL,
      client_key    TEXT NOT NULL,
      post_type     TEXT NOT NULL,
      post_id       TEXT NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (conference_id, session_token, client_key)
    );
  `);
  for (const table of ["community_photo_comments", "community_replies"]) {
    await pool.query(`
      ALTER TABLE IF EXISTS ${table}
        ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES ${table}(id) ON DELETE SET NULL
    `);
  }
  // The Community routes also read these (polls in the feed; reported questions).
  await ensureCommunityPollTables(pool);
  await ensureSessionQuestionTables(pool);
}
