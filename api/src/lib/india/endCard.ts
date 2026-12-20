import { normalizePhone } from "../phone/index.js";

/**
 * The +91 line on an India ad's end card. It is the ADVERTISER's own number,
 * given for this purpose (never an AdVault number: no Indian phone/address for
 * AdVault, tax-PE rule). Null unless the account is IN, the pilot is on, and
 * the number is a valid Indian mobile/landline in E.164 (+91 + 10 digits).
 */
export function endCardPhoneIndia(args: { region: string | null | undefined; pilotOn: boolean; phone: string | null | undefined }): string | null {
  if (!args.pilotOn || args.region !== "IN") return null;
  const e164 = normalizePhone(args.phone);
  if (!e164 || !/^\+91[6-9]\d{9}$/.test(e164)) return null;
  return `+91 ${e164.slice(3, 8)} ${e164.slice(8)}`;
}

/**
 * What the renderer needs for an India-pilot campaign: the +91 end-card line
 * and whether the voice step must be SKIPPED (Hindi/Telugu: stub only, no
 * audio; an English voice over a Hindi/Telugu ad would be wrong and costs money).
 */
export async function indiaRenderFacts(campaignId: string): Promise<{ endCardPhone: string | null; skipVoice: boolean }> {
  const { db } = await import("../../db/index.js");
  const { campaigns, users } = await import("../../db/schema.js");
  const { eq } = await import("drizzle-orm");
  const { isIndiaPilotEnabled } = await import("./env.js");
  const { planVoiceover } = await import("./voice.js");
  const [row] = await db
    .select({ region: users.region, phone: users.phone, voiceLanguage: campaigns.voiceLanguage })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.userId))
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  if (!row || row.region !== "IN") return { endCardPhone: null, skipVoice: false };
  return {
    endCardPhone: endCardPhoneIndia({ region: row.region, pilotOn: isIndiaPilotEnabled(), phone: row.phone }),
    skipVoice: planVoiceover(row.voiceLanguage).status === "pending",
  };
}
