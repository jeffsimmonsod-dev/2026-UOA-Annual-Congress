/*
 * Exhibitor Lead-Use Agreement, exactly as written in docs/RELEASE2_SPEC.md
 * section 6.5 (wording by Gerald, approved by Jarf on Dec 16, 2026).
 *
 * If this text ever changes, bump LEAD_AGREEMENT_VERSION: every exhibitor then
 * has to accept the new version before their next scan or export.
 * A unit test compares this text with the spec file.
 */
export const LEAD_AGREEMENT_VERSION = "2026-12-16";

export const LEAD_AGREEMENT_TITLE = "Exhibitor Lead-Use Agreement";
export const LEAD_AGREEMENT_SUBTITLE = "UOA Annual Congress 2027";
export const LEAD_AGREEMENT_CHECKBOX = "I have read and agree to the Exhibitor Lead-Use Agreement";

export const LEAD_AGREEMENT_INTRO =
  "By accepting, your company agrees to the following when collecting or exporting attendee leads through the UOA Congress app:";

/** Each item: bold heading and the sentence(s) after it. */
export const LEAD_AGREEMENT_ITEMS: ReadonlyArray<{ heading: string; text: string }> = [
  { heading: "Use leads only for follow-up.", text: "You will use leads only to follow up with attendees about your own products or services related to the UOA Annual Congress." },
  { heading: "No selling or sharing.", text: "You will not sell, share, or rent leads, or any information in them, to any other person or company." },
  { heading: "Honor opt-out requests.", text: "If an attendee asks you to stop contacting them or unsubscribes, you will honor that request promptly, and you will follow applicable email and privacy laws." },
  { heading: "Respect what attendees chose to share.", text: "Every lead includes the attendee's name, practice and city. An attendee's email or phone number is included only when that attendee chose to share their full profile. You will not try to find or add contact details an attendee chose not to share." },
  { heading: "Export deadline.", text: "Your access to export leads ends on June 27, 2027. Please delete any copies you exported once you no longer need them." },
  { heading: "UOA may revoke access.", text: "UOA may turn off your exhibitor access if these terms are not followed." },
  { heading: "Privacy questions.", text: "Questions about privacy or attendee data can be sent to uoa@utaheyedoc.org." },
];

export function leadAgreement() {
  return {
    version: LEAD_AGREEMENT_VERSION,
    title: LEAD_AGREEMENT_TITLE,
    subtitle: LEAD_AGREEMENT_SUBTITLE,
    intro: LEAD_AGREEMENT_INTRO,
    items: LEAD_AGREEMENT_ITEMS,
    checkboxLabel: LEAD_AGREEMENT_CHECKBOX,
  };
}
