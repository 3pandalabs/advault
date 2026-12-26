import { categoryFromPlaceType } from "@/lib/places";

/**
 * What to search Google for, from what the owner typed or pasted: a plain
 * business name stays as is; a Google Maps place link gives the name in its
 * path; a website link gives its domain words ("mikes-plumbing.com" ->
 * "mikes plumbing"). Short share links (maps.app.goo.gl) carry nothing, so
 * they return null and the page asks for the name instead.
 */
export function searchQueryFromInput(raw: string): string | null {
  const input = raw.trim();
  if (input.length < 2) return null;
  if (!/^(https?:\/\/|www\.)|^[\w-]+(\.[\w-]+)+(\/|$)/i.test(input) || /\s/.test(input)) return input.slice(0, 120);
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (/(^|\.)goo\.gl$|(^|\.)g\.page$/.test(host)) return null;
  if (/(^|\.)google\.[a-z.]+$/.test(host)) {
    const m = decodeURIComponent(url.pathname).match(/\/maps\/place\/([^/@]+)/);
    const name = m?.[1]?.replace(/\+/g, " ").trim();
    return name ? name.slice(0, 120) : null;
  }
  const words = host.replace(/\.(com|net|org|biz|co|us|io|info|shop|site|online|[a-z]{2})(\.[a-z]{2})?$/, "").replace(/[-_.]+/g, " ").trim();
  return words.length >= 2 ? words : null;
}

/** The wizard category for a Google place type, or null (signup then keeps its default). */
export function categoryForPlace(primaryType: string | null | undefined): string | null {
  return categoryFromPlaceType(primaryType);
}

const HEADLINES: Record<string, string> = {
  Plumbing: "Leak, clog or no hot water? {name} is minutes away.",
  Electrical: "Safe, licensed electrical work from {name}.",
  HVAC: "Stay comfortable all year with {name}.",
  Dentistry: "A healthy smile starts at {name}. New patients welcome.",
  Restaurant: "Hungry? {name} is just around the corner.",
  "Real estate": "Thinking of buying or selling? Talk to {name}.",
  Landscaping: "A yard you will love, from {name}.",
  "Auto repair": "Honest car repair at {name}. Book today.",
  "Car wash": "A sparkling clean car at {name}.",
  "Cleaning services": "Come home to a spotless place. {name} does the cleaning.",
};
const GENERIC = "{name}: local, trusted and close to you.";

/** A sample ad line from the category templates. Plain text, no generation, no cost. */
export function sampleHeadline(name: string, category: string | null): string {
  return ((category && HEADLINES[category]) || GENERIC).replace("{name}", name.trim() || "Your business");
}
