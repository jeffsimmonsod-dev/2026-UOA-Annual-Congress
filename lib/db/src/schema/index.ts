import {
  pgTable,
  serial,
  varchar,
  text,
  boolean,
  integer,
  timestamp,
  primaryKey,
  unique,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const conferences = pgTable("conferences", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  organization: varchar("organization", { length: 255 }).notNull(),
  dates: varchar("dates", { length: 255 }),
  location: varchar("location", { length: 255 }),
  primaryColor: varchar("primary_color", { length: 20 }),
  primaryDarkColor: varchar("primary_dark_color", { length: 20 }),
  secondaryColor: varchar("secondary_color", { length: 20 }),
  secondaryDarkColor: varchar("secondary_dark_color", { length: 20 }),
  accentColor: varchar("accent_color", { length: 20 }),
  accentForegroundColor: varchar("accent_foreground_color", { length: 20 }),
  logoUrl: text("logo_url"),
  featureVoting: boolean("feature_voting").notNull().default(false),
  featurePhotos: boolean("feature_photos").notNull().default(false),
  featureExhibitHall: boolean("feature_exhibit_hall").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const congressBooths = pgTable("congress_booths", {
  id: serial("id").primaryKey(),
  conferenceId: integer("conference_id").notNull().default(1),
  name: varchar("name", { length: 255 }).notNull(),
  company: varchar("company", { length: 255 }).notNull(),
  boothNumber: varchar("booth_number", { length: 50 }),
  description: text("description"),
  secretToken: varchar("secret_token", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const congressAttendees = pgTable("congress_attendees", {
  id: serial("id").primaryKey(),
  conferenceId: integer("conference_id").notNull().default(1),
  token: varchar("token", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 255 }),
  email: varchar("email", { length: 255 }),
  emailConsent: boolean("email_consent").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const congressBoothVisits = pgTable(
  "congress_booth_visits",
  {
    id: serial("id").primaryKey(),
    boothId: integer("booth_id").references(() => congressBooths.id, {
      onDelete: "cascade",
    }),
    attendeeId: integer("attendee_id").references(() => congressAttendees.id, {
      onDelete: "cascade",
    }),
    deviceId: varchar("device_id", { length: 255 }),
    attendeeName: varchar("attendee_name", { length: 255 }),
    attendeeEmail: varchar("attendee_email", { length: 255 }),
    emailConsent: boolean("email_consent").notNull().default(false),
    visitedAt: timestamp("visited_at").defaultNow(),
  },
  (table) => [unique("uq_booth_visits_booth_attendee").on(table.boothId, table.attendeeId)]
);

export const congressCheckinNonces = pgTable("congress_checkin_nonces", {
  nonce: varchar("nonce", { length: 64 }).primaryKey(),
  attendeeId: integer("attendee_id")
    .notNull()
    .references(() => congressAttendees.id, { onDelete: "cascade" }),
  boothId: integer("booth_id")
    .notNull()
    .references(() => congressBooths.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").notNull().default(false),
});

export const congressBoothScanCodes = pgTable("congress_booth_scan_codes", {
  code: varchar("code", { length: 64 }).primaryKey(),
  boothId: integer("booth_id")
    .notNull()
    .references(() => congressBooths.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const congressRegistrationRate = pgTable(
  "congress_registration_rate",
  {
    ip: varchar("ip", { length: 64 }).notNull(),
    windowStart: timestamp("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.ip, table.windowStart] })]
);

export const congressPhotos = pgTable("congress_photos", {
  id: text("id").primaryKey(),
  conferenceId: integer("conference_id").notNull().default(1),
  objectPath: text("object_path").notNull(),
  uploaderName: text("uploader_name").notNull(),
  uploaderDeviceId: text("uploader_device_id").notNull(),
  title: text("title").notNull().default(""),
  caption: text("caption").notNull().default(""),
  hidden: boolean("hidden").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const congressPhotoLikes = pgTable(
  "congress_photo_likes",
  {
    photoId: text("photo_id")
      .notNull()
      .references(() => congressPhotos.id, { onDelete: "cascade" }),
    deviceId: text("device_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.photoId, table.deviceId] })]
);

export const communityProfiles = pgTable(
  "community_profiles",
  {
    conferenceId: integer("conference_id").notNull(),
    sessionToken: text("session_token").notNull(),
    name: varchar("name", { length: 50 }).notNull(),
    restricted: boolean("restricted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.conferenceId, table.sessionToken] })]
);

export const communityDiscussions = pgTable("community_discussions", {
  id: serial("id").primaryKey(),
  conferenceId: integer("conference_id").notNull(),
  sessionToken: text("session_token").notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  body: text("body").notNull(),
  hidden: boolean("hidden").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 2nd, 3rd... photo of a post; photoId is null until the post is shared. */
export const communityPostPhotos = pgTable("community_post_photos", {
  id: text("id").primaryKey(),
  conferenceId: integer("conference_id").notNull(),
  sessionToken: text("session_token").notNull(),
  photoId: text("photo_id").references(() => congressPhotos.id, { onDelete: "cascade" }),
  position: integer("position").notNull().default(0),
  objectPath: text("object_path").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const communityDiscussionLikes = pgTable(
  "community_discussion_likes",
  {
    discussionId: integer("discussion_id").notNull().references(() => communityDiscussions.id, { onDelete: "cascade" }),
    sessionToken: text("session_token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.discussionId, table.sessionToken] })]
);

/** The post each "Post" tap created, so a retried tap doesn't create a second one. */
export const communityPostKeys = pgTable(
  "community_post_keys",
  {
    conferenceId: integer("conference_id").notNull(),
    sessionToken: text("session_token").notNull(),
    clientKey: text("client_key").notNull(),
    postType: text("post_type").notNull(),
    postId: text("post_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.conferenceId, table.sessionToken, table.clientKey] })]
);

export const communityReplies = pgTable("community_replies", {
  id: serial("id").primaryKey(),
  conferenceId: integer("conference_id").notNull(),
  discussionId: integer("discussion_id").notNull().references(() => communityDiscussions.id, { onDelete: "cascade" }),
  /** Top-level reply this one answers; null for a top-level reply. */
  parentId: integer("parent_id").references((): AnyPgColumn => communityReplies.id, { onDelete: "set null" }),
  sessionToken: text("session_token").notNull(),
  body: text("body").notNull(),
  hidden: boolean("hidden").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const communityPhotoComments = pgTable("community_photo_comments", {
  id: serial("id").primaryKey(),
  conferenceId: integer("conference_id").notNull(),
  photoId: text("photo_id").notNull().references(() => congressPhotos.id, { onDelete: "cascade" }),
  /** Top-level comment this one answers; null for a top-level comment. */
  parentId: integer("parent_id").references((): AnyPgColumn => communityPhotoComments.id, { onDelete: "set null" }),
  sessionToken: text("session_token").notNull(),
  body: text("body").notNull(),
  hidden: boolean("hidden").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const communityReports = pgTable("community_reports", {
  id: serial("id").primaryKey(),
  conferenceId: integer("conference_id").notNull(),
  type: varchar("type", { length: 16 }).notNull(),
  targetId: text("target_id").notNull(),
  reason: varchar("reason", { length: 500 }).notNull(),
  reporterToken: text("reporter_token").notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const communitySettings = pgTable("community_settings", {
  conferenceId: integer("conference_id").primaryKey(),
  cutoffAt: timestamp("cutoff_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const communityAdminActions = pgTable("community_admin_actions", {
  id: serial("id").primaryKey(),
  conferenceId: integer("conference_id").notNull(),
  action: varchar("action", { length: 32 }).notNull(),
  targetType: varchar("target_type", { length: 32 }).notNull(),
  targetId: text("target_id").notNull(),
  previousValue: text("previous_value"),
  newValue: text("new_value"),
  reason: varchar("reason", { length: 500 }).notNull(),
  actorLabel: varchar("actor_label", { length: 50 }).notNull(),
  actorSessionId: text("actor_session_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const congressPushTokens = pgTable("congress_push_tokens", {
  token: text("token").primaryKey(),
  conferenceId: integer("conference_id").notNull().default(1),
  registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeen: timestamp("last_seen", { withTimezone: true }).notNull().defaultNow(),
});

export const congressScheduledAnnouncements = pgTable(
  "congress_scheduled_announcements",
  {
    id: serial("id").primaryKey(),
    conferenceId: integer("conference_id").notNull().default(1),
    title: varchar("title", { length: 255 }).notNull(),
    body: text("body").notNull(),
    scheduledFor: timestamp("scheduled_for").notNull(),
    sentAt: timestamp("sent_at"),
    createdAt: timestamp("created_at").defaultNow(),
  }
);
