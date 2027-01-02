import conferenceConfig from "@/conference.config";
import { apiFetch } from "@/services/apiFetch";
import type { Sponsor } from "@/types";

const API_BASE = conferenceConfig.apiBaseUrl || `https://${process.env.EXPO_PUBLIC_DOMAIN}`;

type Listing = { sponsorId: string } | { company: string; booth: string };

/**
 * Adds one to an anonymous total for the sponsor report: a listing was opened
 * ("view") or its website, phone or email tapped ("link"). Nothing about the
 * attendee or phone is sent. Never waited for; a lost count is fine.
 */
export function countListing(event: "view" | "link", listing: Listing): void {
  apiFetch(`${API_BASE}/api/partners/count`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, ...listing }),
  }).catch(() => {});
}

export const countSponsor = (event: "view" | "link", sponsor: Pick<Sponsor, "id">) => countListing(event, { sponsorId: sponsor.id });
