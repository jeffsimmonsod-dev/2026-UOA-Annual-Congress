/** Pure rules for the Community feed (no React Native imports, so they can be unit tested). */
import type { Poll } from "./polls";

export type PostType = "photo" | "discussion";

/** One item of GET /api/community/feed. "photo" = has photos, "discussion" = message only. */
export interface FeedPost {
  type: PostType;
  id: string;
  title: string;
  body: string;
  authorName: string;
  photos: string[];
  likes: number;
  likedByMe: boolean;
  commentCount: number;
  canDelete: boolean;
  createdAt: string;
  /** Missing from servers older than polls. */
  poll?: Poll | null;
}

/** The message to show. A poll posted without one stores its question there for older apps; don't show it twice. */
export function shownBody(post: Pick<FeedPost, "body" | "poll">): string {
  return post.poll && post.body === post.poll.question ? "" : post.body;
}

/** Same limits as the server (POST /api/community/posts). */
export const MAX_POST_PHOTOS = 6;
export const MAX_POST_TITLE = 120;
export const MAX_POST_BODY = 4000;

export function postKey(post: Pick<FeedPost, "type" | "id">): string {
  return `${post.type}:${post.id}`;
}

/** A post needs a message, a photo or a poll; a title alone is not enough. An unfinished poll holds the post back. */
export function canSharePost(draft: { body: string; photoCount: number; poll?: "none" | "unfinished" | "ready" }): boolean {
  if (draft.poll === "unfinished") return false;
  return draft.body.trim().length > 0 || draft.photoCount > 0 || draft.poll === "ready";
}

/**
 * Identifies one draft, so the server can tell a retried "Post" tap from a new
 * post. Only has to be unique among one attendee's posts.
 */
export function newDraftKey(): string {
  const random = () => Math.random().toString(36).slice(2, 12);
  return `${Date.now().toString(36)}-${random()}${random()}`;
}

/** False when the server answered with an earlier try's post and the draft was edited since. */
export function isSamePost(post: Pick<FeedPost, "title" | "body" | "photos">, draft: { title: string; body: string; photos: string[] }): boolean {
  return post.title === draft.title && post.body === draft.body
    && post.photos.length === draft.photos.length && post.photos.every((path, index) => path === draft.photos[index]);
}

/** Adds the next page, skipping posts already shown. */
export function appendPage(current: FeedPost[], next: FeedPost[]): FeedPost[] {
  const seen = new Set(current.map(postKey));
  return [...current, ...next.filter((post) => !seen.has(postKey(post)))];
}

export function replacePost(posts: FeedPost[], key: string, change: (post: FeedPost) => FeedPost): FeedPost[] {
  return posts.map((post) => (postKey(post) === key ? change(post) : post));
}

export function toggledLike(post: FeedPost): FeedPost {
  return { ...post, likedByMe: !post.likedByMe, likes: Math.max(0, post.likes + (post.likedByMe ? -1 : 1)) };
}

export function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Answer of GET /api/community/posts/:type/:id/likes: the likers with a name, and all likes. */
export interface PostLikes { total: number; likers: { name: string; likedAt: string }[] }

/** Note for likes that can't be listed (made before the person had a profile name), or "". */
export function unnamedLikesNote({ total, likers }: PostLikes): string {
  const unnamed = total - likers.length;
  if (unnamed <= 0) return "";
  if (!likers.length) return `${countLabel(unnamed, "like")} from people who hadn't added a name.`;
  return `Plus ${countLabel(unnamed, "earlier like")} from people who hadn't added a name.`;
}

/** A comment on a post. `parentId` = the top-level comment it answers. */
export interface PostComment {
  id: number;
  body: string;
  authorName: string;
  createdAt: string;
  canDelete: boolean;
  /** Missing from servers older than threaded replies. */
  parentId?: number | null;
}

export interface CommentRow { comment: PostComment; isReply: boolean; replyCount: number }

/** Comments in display order: each top-level comment followed by its replies, oldest first. */
export function threadComments(comments: PostComment[]): CommentRow[] {
  const ids = new Set(comments.map((comment) => comment.id));
  const replies = new Map<number, PostComment[]>();
  const top: PostComment[] = [];
  for (const comment of comments) {
    const parentId = comment.parentId ?? null;
    // A reply whose comment isn't here still shows, as an ordinary comment.
    if (parentId === null || parentId === comment.id || !ids.has(parentId)) top.push(comment);
    else replies.set(parentId, [...(replies.get(parentId) ?? []), comment]);
  }
  return top.flatMap((comment) => {
    const own = replies.get(comment.id) ?? [];
    return [
      { comment, isReply: false, replyCount: own.length },
      ...own.map((reply) => ({ comment: reply, isReply: true, replyCount: 0 })),
    ];
  });
}

/** Rows of photo indexes for a post's grid; `more` = photos not shown (badge on the last tile). */
export function photoGrid(count: number): { rows: number[][]; more: number } {
  if (count <= 0) return { rows: [], more: 0 };
  if (count === 1) return { rows: [[0]], more: 0 };
  if (count === 2) return { rows: [[0, 1]], more: 0 };
  if (count === 3) return { rows: [[0], [1, 2]], more: 0 };
  return { rows: [[0, 1], [2, 3]], more: count - 4 };
}

/** Long messages are shortened in the feed, with "See more". */
export function isLongMessage(body: string): boolean {
  return body.length > 280 || body.split("\n").length > 6;
}

/** "Dr. Ana Ruiz, OD" -> "AR" (credentials after a comma are left out). */
export function initials(name: string): string {
  const words = name.split(",")[0].trim().split(/\s+/).filter((word) => !/^(dr|mr|mrs|ms)\.?$/i.test(word) && /^[\p{L}\p{N}]/u.test(word));
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? [words[0]] : [words[0], words[words.length - 1]];
  return letters.map((word) => Array.from(word)[0].toUpperCase()).join("");
}

export function timeAgo(value: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(value).getTime()) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}
