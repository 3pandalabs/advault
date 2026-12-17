import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Terms (India pilot, draft)", robots: { index: false, follow: false } };

// DRAFT. Not reviewed by a lawyer. Needs: governing law/venue for Indian users,
// consumer-protection and Google Ads policy terms, and tax wording.
export default function IndiaTermsPage() {
  return (
    <LegalPage
      title="Terms of service (India pilot)"
      effective="draft, not in force"
      summary="The rules for using the free AdVault pilot in India."
      notice={<>Draft, needs legal review. Not yet in force. It applies only to the admin preview of the India pilot.</>}
    >
      <h2>The pilot is free</h2>
      <p>AdVault by 3PandaLabs charges no fee during the pilot: no plan fee, no per-ad fee, no website fee.</p>
      <h2>Your ad spend</h2>
      <p>Your ads run on a Google Ads account billed to your own card. Google, not AdVault, charges you for the views and adds any GST on that spend. AdVault does not hold, move or guarantee your ad money.</p>
      <h2>What you must make sure of</h2>
      <ul>
        <li>Everything in your ad is true and you have the right to use your photos.</li>
        <li>Your ad follows Google Ads policies and Indian law.</li>
        <li>Hindi and Telugu voiceovers, if offered, are machine-made and may contain mistakes. Check them before you run an ad.</li>
      </ul>
      <h2>Changes and ending</h2>
      <p>We may change or end the pilot at any time. Before any fee is introduced we will tell you and ask for your agreement.</p>
      <h2>Contact</h2>
      <p><a href="mailto:3pandas@3pandalabs.com">3pandas@3pandalabs.com</a></p>
    </LegalPage>
  );
}
