# Store privacy answers: UOA Congress app 2.1.0 (DRAFT)

Draft answers for the **App Store "App Privacy"** form (App Store Connect) and the **Google Play "Data safety"** form (Play Console) for version 2.1.0 (Release 2: badges, attendee directory, exhibitor lead scanning). Written from what the code actually sends, Dec 17, 2026. **Jarf (or whoever submits) checks and enters these by hand; nothing here is submitted automatically.** Gerald: please check them against the code before submission.

- **Privacy contact (for both stores and the privacy policy):** uoa@utaheyedoc.org
- **Privacy policy URL:** needed by both stores. It must cover badges, the directory, exhibitor leads, and the deletion dates in the app's "Privacy and data" screen (More > Privacy and Data). *To do: Jarf publishes or updates the policy page and enters its address. Not decided here.*
- **Developer / seller:** whatever the store accounts already show. Not changed by this release.

## What the app collects (and why)

| Data | Where it comes from | Sent to our server? | Purpose | Linked to the person? |
|---|---|---|---|---|
| Name, attendee type | UOA registration list (imported by an admin). The attendee confirms it when claiming their badge. | Yes (already on the server) | Badge, directory, sharing with exhibitors they let scan them | Yes |
| Email, phone, practice, city | Registration list, then edited by the attendee in My details | Yes | Shared only at the level the attendee picks (Hidden / Name only / Full profile) | Yes |
| Privacy level and consent time | The attendee's choice | Yes | Decide what others see | Yes |
| Exhibitor leads (copy of what the attendee shared at that level, plus the exhibitor's note and Hot/Warm/Cold) | Exhibitor scans a badge | Yes | Exhibitor follow-up; they agree to the Lead-Use Agreement first | Yes |
| Who scanned me (name and time) | Badge scans | Yes | "People who scanned me" list | Yes |
| Name and email for the exhibit hall raffle (optional, entered at onboarding) | The attendee | Yes, with booth check-ins | Raffle drawing | Yes |
| Community posts: photos, title, message, comments, likes, the name the poster types | The attendee | Yes | Shown in Community | Yes |
| Course ratings and comments | The attendee | Yes, with a random rater key, **no name** | Course feedback for UOA and COPE | No (rater key dropped Sept 11, 2027) |
| Push notification token | The phone | Yes | Conference announcements | No (not tied to a name) |
| Business meeting vote | Voting members | Yes, with a one-time device token, **no name** | Count votes | No |
| Saved sessions, notes, "My People" saved cards | The attendee | **No, stays on the phone** | Personal use | Not collected (on-device only) |

**Not collected:** precise or approximate location (the app never asks for location), contacts or address book, browsing history, purchases or payment info, health data, device advertising ID, crash or analytics data (no analytics or ad SDKs are included), audio (the microphone permission is removed in 2.1.0). The camera is used only to scan QR codes; no photos are taken or saved by the scanner. Photos are only read from the library when someone picks one to post in Community.

**Not tracking.** No data is used for tracking across other companies' apps or websites, and none is sold or used for ads.

## App Store: "App Privacy" answers

**Do you or your third-party partners collect data from this app?** Yes.

**Is data used to track users?** No, for every type below.

Enter these data types (choose "Linked to the user" only where marked):

| Apple data type | Linked to user? | Used for (Apple purpose) |
|---|---|---|
| Contact Info > Name | Yes | App Functionality |
| Contact Info > Email Address | Yes | App Functionality |
| Contact Info > Phone Number | Yes | App Functionality |
| Contact Info > Other User Contact Info (practice, city) | Yes | App Functionality |
| User Content > Photos or Videos (Community posts) | Yes | App Functionality |
| User Content > Other User Content (captions, exhibitor notes, course comments) | Yes for captions and notes; course comments are not linked | App Functionality, and Analytics only if UOA uses the ratings report as product feedback (choose App Functionality if unsure) |
| Identifiers > User ID (badge session, raffle passport) | Yes | App Functionality |
| Identifiers > Device ID (push token, vote device token, rater key) | No | App Functionality |

Leave everything else unchecked (Location, Health, Financial, Contacts, Browsing, Search, Purchases, Usage Data, Diagnostics, Sensitive Info).

**Account deletion (App Store rule 5.1.1(v)):** the app has no account sign-up; the badge is claimed with a printed code. Attendees can still remove their details in the app: center button > Privacy > **Delete my details**. Everything is also deleted on the published schedule.

**Camera purpose text (2.1.0):** "The camera is used only to scan QR codes: exhibit hall booth codes, your own badge, and other attendees' badges. It does not take or save photos."
**Photo library purpose text (2.1.0):** "Used only when you choose a photo from your library to share in Community."

**App Review notes (enter in App Store Connect, never in this repo):** the reviewer needs a working **demo badge code** and a **demo exhibitor access code** to reach the badge, directory and exhibitor screens. Create them in the admin dashboard just before submission, type them only into App Store Connect's review notes, and void them after review. Do not put them in git, PR text, or chat.

## Google Play: "Data safety" answers

- **Does your app collect or share any of the required user data types?** Yes.
- **Is all of the user data collected by your app encrypted in transit?** Yes (HTTPS only).
- **Do you provide a way for users to request that their data is deleted?** Yes. In the app: center button > Privacy > Delete my details. By email: uoa@utaheyedoc.org. Automatic deletion schedule shown in More > Privacy and Data.
- **Data shared with third parties:** answer **Yes, Personal info** (name, and email/phone only at the Full profile level) is **shared** with exhibitors the attendee chooses to let scan their badge. Google counts a transfer to another company as sharing even when the user starts it. Purpose: App functionality. Everything else: not shared.

| Play data type | Collected | Shared | Optional? | Purpose |
|---|---|---|---|---|
| Personal info > Name | Yes | Yes (exhibitors, at Name only or Full) | Required for a claimed badge; optional to claim at all | App functionality |
| Personal info > Email address | Yes | Yes (exhibitors, Full only) | Optional | App functionality |
| Personal info > Phone number | Yes | Yes (exhibitors, Full only) | Optional | App functionality |
| Personal info > Other info (practice, city) | Yes | Yes (exhibitors, at Name only or Full) | Optional | App functionality |
| Photos and videos > Photos | Yes (Community) | No | Optional | App functionality |
| App activity > Other user-generated content (captions, notes, ratings, comments) | Yes | No | Optional | App functionality |
| Device or other IDs (push token, device tokens) | Yes | No | Optional (push), required for voting | App functionality |

Not collected: Location, Financial info, Health and fitness, Messages, Audio, Files and docs, Calendar, Contacts, Web browsing, App info and performance (no crash or analytics SDKs).

**Is data processed ephemerally?** No. **Collection required?** Mixed, as in the table.

## What changed from 2.0 (for whoever fills the forms)

- **New in 2.1.0:** badge claim, privacy level, directory, attendee-to-attendee scans, exhibitor lead scanning and export, "People who scanned me", "Privacy and data" screen.
- **Removed:** the Android microphone permission (RECORD_AUDIO) and the iOS microphone text; the camera never records audio.
- **Location library removed in 2.2.0:** 2.1.0 still carried `expo-location` (unused), which added generic location text to the iOS and Android files. 2.2.0 removes it; the resolved config shows no location keys or permissions. Answer "Location: not collected" either way.
- **2.3.0 (combined Community feed):** no new kind of data. A post can now hold several photos, messages can be liked, and attendees can see the names of people who liked a post (before, only the number). The form answers stay the same.
- **2.4.0 (course questions, polls, sponsor counts): the form answers change.** The app now counts how often sponsor and exhibitor listings are opened and their links tapped. Nothing about the person or phone is sent or kept, but both stores ask about it:
  - **Apple:** add **Usage Data > Product Interaction**, **not** linked to the user, **not** used for tracking, purpose **Analytics**. (This replaces "leave Usage Data unchecked" above.)
  - **Google:** add **App activity > App interactions**: collected, not shared, purpose **Analytics**.
  - Course questions, upvotes and poll votes are **Other User Content** / **Other user-generated content**, already declared and linked to the user. Attendees and presenters don't see who asked or voted; UOA staff can see the name of someone who asked a question.
  - Membership and PAC buttons only open a web page in the phone's browser. No payment or donation data passes through the app: purchases and financial info stay "not collected".
