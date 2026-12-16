# UOA 2027 Conference App: Release 2 specification

Author: Gerald (advisor), 2026-12-04; updated 2026-12-16 with Jarf's answers to the five Release 2 questions. Owner: Jeff "Jarf" Simmons, OD. Builder: Claude Code. Reviewer: Gerald.
Event: UOA Annual Congress, **June 10-13, 2027** (first live event for this app).
Status: scope approved by Jarf. On **Dec 16, 2026** Jarf answered all five Release 2 questions (registration import, deletion dates and schedule, badge holder size, privacy contact email, exhibitor visibility and lead-use agreement). Those answers are now decided requirements in this spec. The only items still marked **DECISION** are smaller wording or policy choices outside those five questions (5.4 remaining wording, 5.5 recall, 7 camera wording, 9 Community content); each has a stated default Claude should build.

## 0. The one-paragraph version
Every registered attendee gets a printed badge with a QR code. Scanning it in the app "claims" that person's identity on that phone (one badge, one phone). A new round button in the middle of the bottom bar opens "my QR, scan someone, and my privacy setting". Attendees choose whether they are Hidden, Name only (default) or Full profile. Exhibitors log in with their own access code and scan badges to collect leads; they only receive what each attendee chose to share, and attendees can see who scanned them. Personal data is deleted on a published schedule after the congress.

## 1. Rules that apply to everything (from CLAUDE.md and Jarf)
1. **No session reminders.** Not in this release.
2. **The app never tracks CE credits.** OE Tracker stays a launch button only. My Schedule may show an hours total of official COPE hours already in session data (Release 1); nothing records who attended what for credit. No "attended" flags, no per-person session scan-ins.
3. **No secrets in the repo or in chat.** Admin PIN, exhibitor codes, tokens, signing secrets: names only in docs. Exhibitor access codes and badge codes are data, not source: never in git, logs, or PR text.
4. **Additive database changes only** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`). No `drizzle-kit push`. No DELETE/TRUNCATE/DROP without Jarf's written OK. Deletion (section 9): on Dec 16, 2026 Jarf approved the deletion dates and said "go", so the cleanup is built **enabled** and **scheduled** for those dates. It always keeps an admin preview of what will be removed, and admins can pause it. Claude never runs it against real data.
5. **Keep the existing look.** Same colors, fonts, card style, icons as today. No restyling of working screens.
6. **OTA updates are off.** Every phone change needs a store build, so phone work ships as ONE batch (version 2.1.0 unless Jarf says otherwise). Server and admin work ships earlier and must stay backward compatible with apps 2.0.2 through 2.0.4 already in people's hands.
7. **Voting is untouched.** Do not change vote counting, tokens, limits or open/close. (Tying votes to badge identity is a possible later release, section 11.)
8. **Shared venue Wi-Fi.** Everyone shares one public IP. Never rate-limit successful actions per IP. Count failed guesses only, and keep ceilings generous (lesson from the voting and ratings limits).
9. **Plain-language admin screens** for UOA staff (not developers), usable on a laptop at the registration desk.
10. **No EHR or patient data, ever.**

## 2. Current state the build must fit (verified in the repo)
- Phone app: Expo 54, `artifacts/conference-app`. Tabs are a swipeable pager with a custom bottom bar (`app/(tabs)/_layout.tsx`): Home, Schedule, My Schedule, Community, More. `expo-camera` and `react-native-svg` are already installed; there is no QR-drawing library. Camera text is set in `events/uoa-2026/event.json` (`ios.cameraUsageDescription`, currently "Used to scan booth QR codes in the exhibit hall") and flows through `app.config.ts` into `ios.infoPlist`, and the `expo-camera` plugin is also listed. The plugin may write its own default text, so the final Info.plist value must be checked, not assumed.
- Server: Express + Postgres, `artifacts/api-server`. Tables are created at runtime. `qrcode` is already a server dependency. Admin routes use the shared PIN (`requireAdmin`). Signed tokens exist (`lib/signedToken.ts`) and are used for voting. Booth QR payloads look like `uoa2026:boothcode:<id>:<code>`. Existing `congress_attendees` is the exhibit-hall raffle passport (anonymous token, optional name/email); **leave it as is**.
- Admin dashboard: React/Vite at `/admin-dashboard/`, tabs in `pages/conference-detail.tsx`, a CSV import component exists (`csv-import.tsx`) that parses in the browser.
- Photos/Community use `expo-image-picker`; unrelated to this release but share the camera/photo permission strings. Check them when editing the camera wording.

## 3. Feature A: Badge QR identity

### 3.1 What it does
UOA uploads the registration list. The system creates a unique code for each person. Staff print badge sheets on plain cardstock. Attendees open the app, scan the QR on their badge (or type the code under it) and the app now knows who they are. Late registrants are added at the desk in under a minute and their badge prints immediately.

### 3.2 Data (new tables, additive)
`conference_registrants`: id, conference_id, badge_code (unique per conference), first_name, last_name, credentials (OD, DO, etc., optional), practice, city, state, email, phone, attendee_type (Attendee, Speaker, Exhibitor staff, Student, Guest, Staff...), source (`import` or `late_add`), privacy_level (`hidden` | `name` | `full`, default `name`), claimed_at, claim_session_id (the id of the current phone session; null if unclaimed), printed_at, voided_at (soft void; never hard delete), created_at, updated_at. Unique index on (conference_id, lower(email)) where email is not empty.
Log table `conference_registrant_events` (who did what, no personal data beyond registrant id): imported, claimed, released, code_regenerated, privacy_changed, voided, printed. Keep it small; it is how staff answer "why does this badge not work?".

### 3.3 The code
- 8 characters from an alphabet with no look-alikes: `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (31 symbols; no 0/O/1/I/L), shown as `XXXX-XXXX`. About 8.5 trillion combinations.
- Generated with a cryptographic random source on the server. Never derived from name, email or row number. Never guessable or sequential.
- Typed entry is case-insensitive and ignores dashes and spaces.
- QR payload: `UOA1:<conferenceId>:<CODE>` (no name, no email, no personal data in the QR). The scanner rejects anything not starting with `UOA1:`; booth QR codes (`uoa2026:boothcode:...`) must keep working in the existing exhibit-hall scanner.

### 3.4 Registration list upload (admin dashboard, new "Badges" tab)
1. Staff choose a CSV (Excel "Save as CSV" works). The app reads the header row and maps columns automatically by common names (first name, last name, email, phone, practice/company, city, state, credentials/degree, registration type) and lets staff fix the mapping on screen. **Decided (Jarf, Dec 16, 2026):** the importer accepts name, email, phone, practice, city, state, credentials and type if present. The mapper must tolerate missing columns; only a name (first+last or a single "full name" column) is required.
2. **Preview before saving:** "312 rows: 290 new, 20 will update existing people, 2 skipped (no name). 3 possible duplicates". Nothing is written until staff press Confirm.
3. Re-uploading an updated list never creates a second badge for someone who already has one (match on email, else on first+last name+practice) and never changes an existing code. Rows missing from a newer file are **left alone** (no deletions).
4. Codes are created for new people only. After import staff see counts: total, unprinted, claimed.
5. Staff can search, view and edit one person (typo fixes), void a person (hides them everywhere, keeps the row), and download a CSV of the list with each person's claim status (without privacy-restricted data being sent anywhere else).

### 3.5 Printing badge sheets (plain cardstock)
- "Print badges" button with filters: Unprinted only (default), Selected people, By type, Everyone. Opens a print-ready page (browser Print or Save as PDF). Printing marks those badges `printed_at` only after staff confirm "Printed OK" (so a jam can be reprinted).
- Layout default: **US Letter portrait, 2 columns x 3 rows, each badge 4 in x 3 in (the common name-badge holder insert)**, 0.25 in margins, light dashed cut marks, black and white friendly (no color needed). Layout options offered: 6-up (default), 8-up (4 x 2.5 in), 10-up (Avery-style 4 x 2 in). **Decided (Jarf, Dec 16, 2026):** UOA's badge holders take **4 x 3 inch inserts, printed six per page on Letter cardstock**, so 6-up 4 x 3 in is the layout to use and test.
- Each badge shows: first name very large, last name + credentials, practice and city smaller, attendee type as a plain label (for example SPEAKER, EXHIBITOR), the QR (at least 1.4 in square, error correction level M), the typed code under it in a large monospace font with a line like "Scan with the UOA Congress app" (no brand claims beyond UOA).
- The QR must be generated on the server (the `qrcode` library is already there) as an SVG so printing stays sharp. Print pages are fetched with the admin PIN header; the PIN is never in a URL.
- Cut-sheet sanity: the print page must have a "Test print: 1 sample badge" button so staff can check alignment before wasting cardstock.

### 3.6 Claiming (phone)
1. Not claimed yet: the center button (and a banner on Home the first days) shows "Claim your badge". Opens the camera to scan the badge QR. Below the camera: "Can't scan? Type your code".
2. Server checks the code. Success: shows "Hi, <First name> <Last name>. Is this you?" with Confirm / Not me. On Confirm the server marks it claimed and returns a **signed attendee session token** (purpose bound to the conference, like voting tokens). The app stores it locally and now knows the person.
3. Then a short consent screen (section 5.4) where they pick their privacy level (default Name only). Claiming is complete only after they have seen it.
4. **A code can be claimed by only one phone.** If it is already claimed: "This badge is already claimed. If this is your badge, ask the registration desk to reset it." No automatic transfer and no way for a second phone to take over (matches Jarf's "no device transfer" preference).
5. **Admin "Release claim"** (registration desk): clears the claim so the person can claim again on a new phone; the old phone's session stops working (server checks `claim_session_id` on every attendee call). Also "Issue new code" for a lost or photographed badge (old code stops working; reprint).
6. Wrong-code protection: count **failed** attempts only, per IP, with a generous ceiling (for example 40 failures per 10 minutes) and a slower, uniform error message that does not reveal whether a code exists. Successful claims are never limited.
7. Claiming must work for 300 people in a 10-minute window on one IP (test it).
8. Offline: scanning needs the network once. After claiming, "My QR" must display with no network (the app caches the payload).

### 3.7 Late registrants (desk)
Admin dashboard "Add person": first name, last name, practice, city, email (optional), phone (optional), type. One button "Add and print badge" creates the record and opens the single-badge print view. Target time: under 60 seconds. Same duplicate warning as the import.

### 3.8 Acceptance criteria
- Uploading a 300-row CSV with a preview and confirm creates exactly that many badges; re-uploading the same file creates 0 new rows and changes 0 codes.
- A malformed CSV (missing header, quotes, extra commas, Excel BOM, 5,000 rows, a "=cmd" cell) is handled with a clear message and no partial write.
- Printed QR scans with a phone camera from a normal office printer at 6-up size; typed code works if the QR is smudged.
- A second phone cannot claim an already-claimed code; Release claim fixes it; the old phone loses access.
- QR contains no personal data (verify by decoding it).
- Unit tests for code generation (alphabet, uniqueness over 100k generations, no look-alike characters), CSV parsing and mapping, claim/release rules. DB tests on a disposable database for import idempotence and claim races (two phones claiming the same code at the same instant: exactly one wins).

## 4. Feature B: center button and new bottom bar

### 4.1 Layout
Bottom bar left to right: **Home, Schedule, (center round button), Community, More.** The center button is raised/larger, uses the existing primary color, and shows a QR icon. It is **not a swipe page**: it opens a bottom sheet / modal screen (new stack route, for example `/connect`). The swipeable pager keeps four pages (Home, Schedule, Community, More); swipe left/right must still move between them, and Schedule must still swipe days instead of tabs. iOS blur bar and Android solid bar behave as today. Accessibility labels on every button; the center button label is "My badge, scan, and privacy".

### 4.2 My Schedule folds into Schedule
- Add a two-option toggle at the top of the Schedule screen: **All sessions | My Schedule** (default All). My Schedule keeps its existing content: bookmarked sessions, the COPE hours total from Release 1, and the "Scan for CE" button that opens OE Tracker.
- Keep the route `/my-schedule` working (redirect into Schedule with the toggle on), because Home, notifications or old links may point to it. Keep both existing files `app/my-schedule.tsx` and `app/(tabs)/my-schedule.tsx` consistent or remove the duplicate carefully; do not delete bookmarks or change how they are stored (`ScheduleContext`, AsyncStorage). Existing bookmarks must survive the update.
- The swipe-day gesture on Schedule must not conflict with the toggle.

### 4.3 What the center sheet shows
- Not claimed: big "Claim your badge" (scan or type code), plus "Scan a booth code" shortcut to the exhibit hall scanner.
- Claimed: three actions: **My QR** (large QR, name, and the current privacy level in words), **Scan someone** (opens the camera for attendee QR codes), **Privacy** (the three-level selector, section 5). Also "Attendee directory" and "People I've scanned" (section 5.5).
- Exhibitor staff logged in see an extra **Scan a lead** action (section 6). Exhibitor login lives in More, not on the center button.

### 4.4 "Scan someone" for attendees
Scanning another attendee's QR shows a card with what that person allows (Name only: name, practice, city. Full: adds email and phone. Hidden: "This person is not sharing their details"). Button: Save to My People (stored on this phone only: a snapshot of what was shown). No automatic adding to the phone's address book (avoid a contacts permission). Share/copy for email and phone using existing share actions.

### 4.5 Acceptance criteria
- Bar order and labels exactly as in 4.1 on iPhone, iPad, Android and web preview; center button never overlaps the home indicator.
- Swipe between the four pages works; Schedule day-swipe still works; tapping every button works.
- Existing bookmarks and the COPE total still appear under My Schedule; `/my-schedule` links still land there.
- Tapping the center button before claiming never shows an error, only the claim prompt.
- No change to Home, Community, More layouts other than adding the new entries.

## 5. Feature C: attendee directory and privacy

### 5.1 The three levels
| Level | Who sees what | Default |
| --- | --- | --- |
| **Hidden** | Not in the directory. Scans by attendees or exhibitors show only "not sharing". Nothing is recorded by an exhibitor scan. | no |
| **Name only** | Name, practice, city. Not email or phone. Appears in the directory. Exhibitor scans capture name, practice, city only. **Decided (Jarf, Dec 16, 2026):** this is what exhibitors see by default. | **yes** |
| **Full profile** | Adds email and phone (only the fields that exist). Appears in the directory. Exhibitor scans capture all of it. **Decided (Jarf, Dec 16, 2026):** email and phone are shared with exhibitors only if the attendee chooses Full profile. | no |

Levels apply everywhere: directory, attendee-to-attendee scans, exhibitor lead scans, exports. **The server enforces the level; the phone never receives data it should not show.** A modified app must not be able to fetch hidden fields.

### 5.2 Profile fields an attendee can edit (after claiming)
Practice, city, phone, email (pre-filled from registration). Name is set by registration (staff fix typos). Nothing else (no photo, no bio) in this release.

### 5.3 Directory
- New screen reachable from the center sheet and from More. Searchable list (by name, practice or city), alphabetical, paged.
- **Only claimed attendees can open it**, and only claimed attendees at Name only or Full appear. The server requires a valid attendee session; rate-limited per session to stop scraping (generous, for example 120 requests per 10 minutes per session).
- Tapping a person shows the card allowed by their level.
- Empty state in plain words ("Nobody is listed yet. As people claim their badges, they appear here.").

### 5.4 Consent screen (shown at claim and always reachable from Privacy)
Plain wording, shown before the level is saved. The Full profile sentence below is a decided requirement (Jarf, Dec 16, 2026); Jarf may still polish the other wording (**DECISION**, not blocking):
> "Choose what other people can see.
> Hidden: nobody can find or scan you.
> Name only (recommended): attendees and exhibitors who scan your badge see your name, practice and city.
> Full profile: also your email and phone. Choosing Full profile lets exhibitors whose badge you let them scan, or whose booth you visit, follow up with you by email or phone.
> Exhibitors who scan you get a copy of what you share at that moment. You can change this any time. You can see who scanned you under 'People who scanned me'."

### 5.5 Transparency lists
- **People who scanned me:** exhibitor company name or attendee display name and time. (For attendees scanned by other attendees, show name only if that scanner is not Hidden; otherwise "an attendee".)
- **People I've scanned** (My People): local snapshots, deletable one by one.
- Changing to Hidden later does **not** erase copies already captured by exhibitors or saved on someone's phone. State this in the consent screen in one sentence. **DECISION:** Jarf may prefer to also recall exhibitor copies; default here is no recall.

### 5.6 Delete my details (required)
In Privacy, a button "Delete my details": sets level to Hidden and clears the person's email, phone, practice and city on their record (name stays so the badge still prints and votes/attendance counts are unaffected), after a confirm dialog. This is a user-initiated scrub of their own row and is allowed; it is not a bulk delete. Reason: Apple expects an in-app way to remove data once an app lets people claim an identity. Record it in the events log.

### 5.7 Acceptance criteria
- Server tests prove that for each level the API returns exactly the allowed fields to attendees and exhibitors, and nothing at all for Hidden. Test with a hand-built request that asks for hidden fields.
- Default level after claim is Name only; Hidden people never appear in directory responses (checked in a DB test).
- Directory and scan endpoints reject unclaimed and revoked sessions.
- Delete my details clears the four fields and sets Hidden, nothing else.

## 6. Feature D: exhibitor lead scanning

### 6.1 Accounts
Admin dashboard new "Exhibitors" tab: create an exhibitor account (company name, optional link to an existing booth, contact email for the admin's own notes). The system generates a **10-character access code** (same safe alphabet) shown once and printable on a card; staff can regenerate or disable it. One code per company; any number of that company's staff can sign in with it. Exhibitors do **not** use the shared admin PIN and have no admin powers.

### 6.2 Exhibitor login (phone)
More > "Exhibitor login": enter company access code. The server verifies, returns a signed exhibitor session token (conference-bound, expires after 4 days, revocable by disabling/regenerating the code). Failed attempts limited per IP (failures only). The login screen shows the lead-use agreement (6.5) once and requires a checkbox. Until the agreement is accepted for that exhibitor account, the server refuses lead scans and exports. Logging out is one tap.

### 6.3 Scanning a lead
- Exhibitor scans an attendee's in-app QR or printed badge QR. The server looks up the registrant and applies the attendee's privacy level (section 5.1): Hidden returns "This attendee is not sharing" and records nothing; Name only returns name, practice, city; Full adds email and phone.
- The exhibitor sees the card, can add a one-line note and a rating (Hot / Warm / Cold), and taps Save. The server stores a **snapshot of exactly what was shared at that moment**, tied to that exhibitor only. Scanning the same person again updates the note instead of creating a duplicate.
- The exhibitor never receives the badge code or any hidden field. Lead data of one company is never visible to another (every query filters on the exhibitor id from the session, not from the request).
- Works for several staff on one account; each device's scans appear in the shared list.
- If the network drops, scans queue on the phone and send when back (mirror the existing booth check-in queue). The consent is applied at send time by the server.
- Rate limit per exhibitor session (generous, for example 300 scans per hour); never per IP.

### 6.4 Lead list and export
- In-app lead list (search, note, rating, time). **Export CSV** button: the app downloads the CSV from the server and opens the share sheet (`expo-sharing` and `expo-file-system` are already installed). Columns: scanned_at, first_name, last_name, practice, city, email, phone, rating, note, privacy_level_at_scan. Email/phone columns are empty unless the attendee chose Full.
- CSV must be spreadsheet-safe: cells starting with `=`, `+`, `-`, `@` are neutralized.
- Admin can export any exhibitor's leads and all attendees' "scanned by" totals from the dashboard (PIN protected), for sponsor reporting (counts only unless Jarf says otherwise).
- Export window and deletion follow section 9.

### 6.5 Lead-use agreement (exhibitor must accept; **wording written by Gerald and approved to write by Jarf, Dec 16, 2026**)
The exhibitor must accept this agreement in the app before scanning or exporting leads (6.2). Show it in full on the exhibitor login screen with a checkbox "I have read and agree to the Exhibitor Lead-Use Agreement" and an Accept button; keep it readable later from the exhibitor lead list. Store the acceptance time and the agreement version per exhibitor account. If the text changes later, exhibitors accept the new version before their next scan or export.

> **Exhibitor Lead-Use Agreement**
> **UOA Annual Congress 2027**
>
> By accepting, your company agrees to the following when collecting or exporting attendee leads through the UOA Congress app:
>
> 1. **Use leads only for follow-up.** You will use leads only to follow up with attendees about your own products or services related to the UOA Annual Congress.
> 2. **No selling or sharing.** You will not sell, share, or rent leads, or any information in them, to any other person or company.
> 3. **Honor opt-out requests.** If an attendee asks you to stop contacting them or unsubscribes, you will honor that request promptly, and you will follow applicable email and privacy laws.
> 4. **Respect what attendees chose to share.** Every lead includes the attendee's name, practice and city. An attendee's email or phone number is included only when that attendee chose to share their full profile. You will not try to find or add contact details an attendee chose not to share.
> 5. **Export deadline.** Your access to export leads ends on **June 27, 2027**. Please delete any copies you exported once you no longer need them.
> 6. **UOA may revoke access.** UOA may turn off your exhibitor access if these terms are not followed.
> 7. **Privacy questions.** Questions about privacy or attendee data can be sent to **uoa@utaheyedoc.org**.

Note: UOA may have its attorney review this agreement.

### 6.6 Acceptance criteria
- Two exhibitor accounts in a DB test cannot see each other's leads even when one forges the other's id in a request.
- A Hidden attendee produces no lead row. A Name-only attendee's lead has empty email/phone in the database and in the CSV. A Full attendee's lead has them.
- If the attendee later changes level, the stored snapshot is unchanged (and the CSV says what the level was at scan time).
- Disabling an exhibitor code makes its sessions fail on the next call.
- An exhibitor who has not accepted the current lead-use agreement (6.5) cannot scan or export leads; acceptance time and version are stored.
- Export of 2,000 leads completes in under 10 seconds and opens cleanly in Excel and Google Sheets, including names with commas, quotes and accents.

## 7. Feature E: iOS camera permission wording
Replace the text in `events/uoa-2026/event.json` (`ios.cameraUsageDescription`) with plain, accurate wording (proposed, **DECISION**):
> "The camera is used only to scan QR codes: exhibit hall booth codes, your own badge, and other attendees' badges. It does not take or save photos."
Requirements: (1) make sure this is the **final** value in the built app. The `expo-camera` plugin may overwrite it with its own default, so Claude must check the resolved config (for example `npx expo config --type introspect` for the `uoa-2026` event) and set the plugin's `cameraPermission` option too if needed. (2) Confirm what `expo-image-picker` (Community photos) adds for camera/photo-library text and keep all permission strings consistent and truthful. (3) This is a native text change, so it only takes effect in the new store build, and iOS review may ask about it. (4) Android already lists the CAMERA permission; no new Android permission. (5) Every claim in the text must be true: the app must not store camera frames.
Owner steps outside the code (Jarf, in the stores): update the **App Store "App Privacy" answers** (name, email, phone, user content, identifiers) and the **Google Play "Data safety" form**, and make sure a privacy-policy page exists and is linked. Claude should draft the exact answers as a plain table in `docs/STORE_PRIVACY_ANSWERS.md`.

## 8. Phone build batching
Everything on the phone (sections 3.6, 4, 5, 6.2-6.4, 7) goes into **one** store build, version **2.1.0**, after the server and admin parts are live and tested. No new native modules are expected: QR drawing should use a JS-only QR generator with the already-installed `react-native-svg`. If any native module or config plugin is needed, Claude must say so before adding it. A merge to `main` that touches `artifacts/conference-app/**` starts a paid Android build; Claude says so in the PR and Jarf approves the merge.

## 9. Feature F: data retention rule (**dates approved by Jarf, Dec 16, 2026; cleanup built enabled and scheduled**)
Principle: keep personal data only as long as needed, delete on a published schedule, tell people the schedule in the app. Congress ends **Sunday June 13, 2027**.

| Data | Keep until | What happens |
| --- | --- | --- |
| Registrant contact details (email, phone) | **July 13, 2027** (30 days after) | Fields cleared. Name + attendee type kept to July 2028 for UOA's own attendance counts, then name cleared too. |
| Practice, city, privacy choice, claim status | July 13, 2027 | Cleared with the above. |
| Exhibitor lead copies (snapshots) | Exhibitors may export until **June 27, 2027** (14 days). Rows deleted **July 13, 2027** | Exhibitors are told the export deadline in the app and by UOA. |
| Exhibitor access codes and sessions | June 20, 2027 | Disabled. Rows kept until July 13, then deleted. |
| "Who scanned me" history | July 13, 2027 | Deleted. |
| Course ratings and comments | 12 months (June 2028) | They contain no names. Kept for planning the next congress; rater keys dropped at 90 days (Sept 11, 2027). |
| Voting records (ballots) | **Not deleted by any automatic rule.** UOA's board and bylaws decide. | Out of scope for this release. |
| Push notification tokens | August 12, 2027 (60 days) | Deleted. |
| Community posts, photos, names typed in Community | UOA's choice; proposal 90 days (Sept 11, 2027) archive then delete | Not part of Jarf's Dec 16 approval. **DECISION**; default: the scheduled cleanup does **not** touch Community content; the admin page may offer it as a separate manual action. |
| Printed badge codes | Void on July 13, 2027 | Codes stop working. |
| Backups | The database host keeps point-in-time history (Neon: 7 days on the current plan). Deleted data can persist in backups until that window passes. | Say so in the privacy page. |

**How deletion is built (decided, Jarf "go", Dec 16, 2026):** the cleanup is built **enabled** and **scheduled** for the dates in the table above, instead of switched off.
- **Schedule:** the server runs each rule automatically on its date (early morning, Mountain Time, America/Denver). Use the same pattern the server already uses for scheduled push sends: a protected run endpoint that an outside cron or scheduled job can call, plus the optional in-process timer for an always-on single instance. A rule never runs before its date. If the server was asleep or down on the date, the missed rule runs on the next check. Each rule runs at most once unless an admin runs it again.
- **Preview:** the admin page "Data cleanup" always shows, for each rule, the upcoming date and a **preview** of what will be removed ("this will clear contact details for 287 people"), before and after it runs. When a rule has run, the page shows what was removed (counts only).
- **Pause:** admins can **pause** the schedule (all rules, or one rule) and resume it later, from the Data cleanup page. While paused, nothing is removed; a paused rule whose date has passed runs after it is resumed.
- **Manual run (optional):** an admin can also run a due rule by hand: it shows the preview, requires typing the word CLEAR plus the admin PIN, runs inside a transaction, and writes an audit line (counts only, no personal data).
- Every scheduled or manual run happens inside a transaction and writes an audit line (rule, time, counts only, scheduled or manual).
- `RETENTION_TOOL_ENABLED` may exist only as an emergency off switch and **defaults to on**. Pause state is kept in the database, not only in an environment variable.
- Claude builds and tests the schedule, preview and pause on a disposable database with test dates; **Claude never runs it against real data.**
- Ballots are never deleted by any automatic rule.

Also: a plain "Privacy and data" screen in More showing the approved schedule in plain words, how to delete your own details (5.6), and the privacy contact email **uoa@utaheyedoc.org** (decided by Jarf, Dec 16, 2026). Use **uoa@utaheyedoc.org** everywhere the app or store forms show a privacy contact (Privacy and data screen, consent screen if it names a contact, exhibitor agreement, `docs/STORE_PRIVACY_ANSWERS.md` and any privacy-policy text). Do not use jeffsimmonsod@gmail.com as a privacy contact anywhere.

## 10. Delivery plan (PRs; each is separately testable)
0. **PR #6 finish** (Prompt A): ratings fixes, slidesUrl, version 2.0.4, new server address. Must be merged and built first.
1. **PR-R2-1 Server foundation** (no phone build): registrants, import preview/commit API, claim/release/new-code, attendee sessions, privacy API, directory and scan endpoints, exhibitor accounts/login/leads/CSV, lead-use agreement acceptance, retention cleanup (enabled, scheduled, with preview and admin pause), OpenAPI + generated files, tests, docs.
2. **PR-R2-2 Admin dashboard** (no phone build): Badges tab (import, list/search/edit/void, add late, print layouts), Exhibitors tab, Data cleanup page (preview, schedule status, pause/resume).
3. **PR-R2-3 Phone app** (the one store build, version 2.1.0): bottom bar and center sheet, schedule toggle, claim, My QR, scan someone, privacy and consent, directory, My People, exhibitor login/scan/leads/export, camera wording, Privacy and data screen, store-privacy draft doc.
Jarf's test gates: after PR-1+2, UOA staff do a full dry run (import a fake 30-person list, print, claim on two phones, add a late registrant); only then PR-3 is built and tested on real phones at least a month before the congress; then a venue test (see 12).

## 11. Not in this release (parking lot)
Tying votes to badge identity (would give true one-person-one-vote; needs a bylaws/secret-ballot design so ballots stay anonymous); attendee-to-attendee chat; automatic address-book saving; session attendance or CE tracking (never); session reminders (dropped); a minimum-app-version "please update" screen (recommended for 2027 events).

## 12. Risks Gerald wants Claude to design around
- **Shared venue Wi-Fi:** one IP for the whole room. Limits per person/session, failures only per IP.
- **Cold starts / autoscale:** claims, scans and exports are slow on a sleeping server. Always-on hosting for event week (the new host decision) is part of readiness.
- **A photographed badge:** anyone who sees an unclaimed badge could claim it. Mitigations: claim only once, desk can release/re-issue, Claim banner pushes people to claim early, and the first claim shows the person's name for Confirm. Documented honestly.
- **Exhibitor holds a scanned badge code:** claimed codes are locked, so this only matters for unclaimed badges; the code is never returned to exhibitors by the API (the QR payload itself is on the badge they scan).
- **Mass scraping of the directory:** claimed-only, rate-limited, paged, no "download all".
- **CSV formula injection** in every CSV the system makes.
- **Apple/Google review:** new data collection needs privacy answers (section 7); give reviewers a demo badge code in the review notes (as a text, not committed).
- **Old apps:** server stays compatible with 2.0.2 to 2.0.4; none of these features exist there.

## 13. Questions for Jarf: all answered
All five questions in `OPEN-QUESTIONS.md` were **answered by Jarf on Dec 16, 2026**. Nothing in them is open:
1. Registration import: accept name, email, phone, practice, city, state, credentials and type if present; only a name is required.
2. Deletion dates approved (contact details cleared July 13, 2027; exhibitor export closes June 27, 2027; ratings kept 12 months; ballots never auto-deleted). Cleanup built enabled and scheduled, with admin preview and pause.
3. Badge holders: 4 x 3 inch inserts, six per page on Letter cardstock.
4. Privacy contact email: uoa@utaheyedoc.org.
5. Exhibitors see only name, practice and city by default; email and phone only if the attendee chooses Full profile. Lead-use agreement uses our wording (section 6.5).
