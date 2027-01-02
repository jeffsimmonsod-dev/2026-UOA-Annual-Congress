import type { Pool, PoolClient } from "pg";

/*
 * Polls in the Community feed (app 2.4.0). Additive tables only: a poll hangs on
 * an ordinary post (a community_discussions or congress_photos row), so likes,
 * comments, reports, hiding, deleting and scoring work as for any post, and apps
 * before 2.4.0 simply show the post's text. Deleting the post deletes its poll.
 */
type Db = Pick<Pool | PoolClient, "query">;

export const MAX_POLL_QUESTION = 200;
export const MAX_POLL_OPTION = 80;
export const MAX_POLL_MINUTES = 60 * 24 * 30;

export async function ensureCommunityPollTables(pool: Db): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_polls (
      id            SERIAL PRIMARY KEY,
      conference_id INTEGER NOT NULL,
      discussion_id INTEGER UNIQUE REFERENCES community_discussions(id) ON DELETE CASCADE,
      photo_id      TEXT UNIQUE REFERENCES congress_photos(id) ON DELETE CASCADE,
      session_token TEXT NOT NULL,
      question      TEXT NOT NULL,
      closes_at     TIMESTAMPTZ,
      closed_at     TIMESTAMPTZ,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK ((discussion_id IS NULL) <> (photo_id IS NULL))
    );
    CREATE TABLE IF NOT EXISTS community_poll_options (
      id       SERIAL PRIMARY KEY,
      poll_id  INTEGER NOT NULL REFERENCES community_polls(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      label    TEXT NOT NULL,
      UNIQUE (poll_id, position)
    );
    CREATE TABLE IF NOT EXISTS community_poll_votes (
      poll_id       INTEGER NOT NULL REFERENCES community_polls(id) ON DELETE CASCADE,
      session_token TEXT NOT NULL,
      option_id     INTEGER NOT NULL REFERENCES community_poll_options(id) ON DELETE CASCADE,
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (poll_id, session_token)
    );
    CREATE INDEX IF NOT EXISTS community_poll_votes_option_idx ON community_poll_votes (option_id);
  `);
}

export interface PollInput { question: string; options: string[]; closesInMinutes: number | null }

const line = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/** The poll of a new post: null when there is none, or a message saying what to fix. */
export function parsePollInput(value: unknown): { poll: PollInput | null } | { error: string } {
  if (value === undefined || value === null) return { poll: null };
  if (typeof value !== "object" || Array.isArray(value)) return { error: "poll is not valid" };
  const input = value as Record<string, unknown>;
  const question = line(input["question"]);
  if (!question || question.length > MAX_POLL_QUESTION) return { error: `A poll needs a question of up to ${MAX_POLL_QUESTION} characters` };
  const options = Array.isArray(input["options"]) ? input["options"].map(line) : [];
  if (options.length < 2 || options.length > 6) return { error: "A poll needs 2 to 6 options" };
  if (options.some((option) => !option || option.length > MAX_POLL_OPTION)) return { error: `Each poll option needs 1 to ${MAX_POLL_OPTION} characters` };
  if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) return { error: "Two poll options are the same" };
  const minutes = input["closesInMinutes"] ?? null;
  if (minutes !== null && (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 5 || minutes > MAX_POLL_MINUTES)) {
    return { error: "A poll can stay open from 5 minutes to 30 days" };
  }
  return { poll: { question, options, closesInMinutes: minutes as number | null } };
}

/** Inside the post's own transaction, so a post never exists without its poll. */
export async function insertPoll(
  client: Db, conferenceId: number, token: string, post: { type: "photo" | "discussion"; id: string }, poll: PollInput,
): Promise<void> {
  const { rows } = await client.query(
    `INSERT INTO community_polls (conference_id, discussion_id, photo_id, session_token, question, closes_at)
     VALUES ($1, $2, $3, $4, $5, NOW() + make_interval(mins => $6::int)) RETURNING id`,
    [conferenceId, post.type === "discussion" ? Number(post.id) : null, post.type === "photo" ? post.id : null, token, poll.question, poll.closesInMinutes],
  );
  await client.query(
    "INSERT INTO community_poll_options (poll_id, position, label) SELECT $1, o.n - 1, o.label FROM unnest($2::text[]) WITH ORDINALITY AS o(label, n)",
    [rows[0].id, poll.options],
  );
}

export interface PollView {
  id: number;
  question: string;
  closesAt: Date | null;
  closed: boolean;
  /** The attendee created it and it is still open. */
  canClose: boolean;
  myOptionId: number | null;
  /** This and votes are null until this attendee has voted or the poll has closed. */
  totalVotes: number | null;
  options: { id: number; label: string; votes: number | null }[];
}

const IS_CLOSED = "(p.closed_at IS NOT NULL OR COALESCE(p.closes_at <= NOW(), FALSE))";

async function pollRows(db: Db, where: string, params: unknown[]) {
  const { rows } = await db.query(
    `SELECT p.id, p.discussion_id AS "discussionId", p.photo_id AS "photoId", p.question, COALESCE(p.closed_at, p.closes_at) AS "closesAt",
            ${IS_CLOSED} AS closed, (p.session_token = $2) AS mine,
            (SELECT v.option_id FROM community_poll_votes v WHERE v.poll_id = p.id AND v.session_token = $2) AS "myOptionId",
            (SELECT json_agg(json_build_object('id', o.id, 'label', o.label,
                      'votes', (SELECT COUNT(*)::int FROM community_poll_votes v WHERE v.option_id = o.id)) ORDER BY o.position)
             FROM community_poll_options o WHERE o.poll_id = p.id) AS options
     FROM community_polls p WHERE p.conference_id = $1 AND ${where}`, params);
  return rows;
}

function view(row: Record<string, any>, showVotes: boolean): PollView {
  const options = row["options"] as { id: number; label: string; votes: number }[];
  return {
    id: row["id"], question: row["question"], closesAt: row["closesAt"], closed: row["closed"],
    canClose: row["mine"] && !row["closed"], myOptionId: row["myOptionId"],
    totalVotes: showVotes ? options.reduce((sum, option) => sum + option.votes, 0) : null,
    options: options.map((option) => ({ ...option, votes: showVotes ? option.votes : null })),
  };
}
const attendeeView = (row: Record<string, any>) => view(row, row["closed"] || row["myOptionId"] !== null);

/** Adds `poll` (or null) to each feed post, as this attendee may see it. */
export async function withPolls<T extends { type: string; id: string }>(db: Db, conferenceId: number, token: string, posts: T[]): Promise<(T & { poll: PollView | null })[]> {
  const rows = posts.length ? await pollRows(db, "(p.discussion_id = ANY($3::int[]) OR p.photo_id = ANY($4::text[]))", [
    conferenceId, token,
    posts.filter((post) => post.type === "discussion").map((post) => Number(post.id)),
    posts.filter((post) => post.type === "photo").map((post) => post.id),
  ]) : [];
  const byPost = new Map(rows.map((row) => [row["photoId"] !== null ? `photo:${row["photoId"]}` : `discussion:${row["discussionId"]}`, attendeeView(row)]));
  return posts.map((post) => ({ ...post, poll: byPost.get(`${post.type}:${post.id}`) ?? null }));
}

/** One poll on a visible post, or null. */
export async function findPoll(db: Db, conferenceId: number, token: string, pollId: number): Promise<PollView | null> {
  const rows = await pollRows(db, `p.id = $3 AND NOT COALESCE(
      (SELECT d.hidden FROM community_discussions d WHERE d.id = p.discussion_id),
      (SELECT ph.hidden FROM congress_photos ph WHERE ph.id = p.photo_id), TRUE)`, [conferenceId, token, pollId]);
  return rows[0] ? attendeeView(rows[0]) : null;
}

/** Every poll with its full results, for the dashboard, keyed "discussion:<id>" or "photo:<id>". */
export async function adminPolls(db: Db, conferenceId: number): Promise<Map<string, PollView>> {
  const rows = await pollRows(db, "TRUE", [conferenceId, ""]);
  return new Map(rows.map((row) => [row["photoId"] !== null ? `photo:${row["photoId"]}` : `discussion:${row["discussionId"]}`, view(row, true)]));
}

/**
 * Saves or changes one attendee's vote. The poll row is share-locked while the
 * vote is written and closing takes the full lock, so no vote can slip in after
 * the poll has closed.
 */
export async function castVote(pool: Pick<Pool, "connect">, pollId: number, token: string, optionId: number): Promise<"ok" | "closed" | "bad_option"> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(`SELECT ${IS_CLOSED} AS closed FROM community_polls p WHERE p.id = $1 FOR SHARE`, [pollId]);
    let result: "ok" | "closed" | "bad_option" = "closed";
    if (rows[0] && !rows[0].closed) {
      const saved = await client.query(
        `INSERT INTO community_poll_votes (poll_id, session_token, option_id)
         SELECT $1, $2, o.id FROM community_poll_options o WHERE o.id = $3 AND o.poll_id = $1
         ON CONFLICT (poll_id, session_token) DO UPDATE SET option_id = EXCLUDED.option_id, updated_at = clock_timestamp()`,
        [pollId, token, optionId]);
      result = saved.rowCount ? "ok" : "bad_option";
    }
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
