import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Privacy (India pilot, draft)", robots: { index: false, follow: false } };

// DRAFT. Not reviewed by a lawyer. Do not publish before: legal review of DPDP
// Act 2023 obligations (consent, notice, grievance officer, data fiduciary
// duties), the one-cookie statement on /privacy, and the processors table.
export default function IndiaPrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy (India pilot)"
      effective="draft, not in force"
      summary="What AdVault by 3PandaLabs collects from advertisers in the India pilot, and why."
      notice={<>Draft, needs legal review. Not yet in force. It applies only to the admin preview of the India pilot.</>}
    >
      <h2>Who we are</h2>
      <p>AdVault is made by 3PandaLabs LLC, a company in the United States. We have no office, staff or agent in India.</p>
      <h2>What we collect</h2>
      <ul>
        <li><strong>Account details:</strong> your email, business name, category and optional mobile number (+91).</li>
        <li><strong>Ad material:</strong> the photos and text you upload, to make your ad.</li>
        <li><strong>Region:</strong> the site you signed up on (India or United States). We do not change it from your location later.</li>
      </ul>
      <h2>Payments</h2>
      <p>During the pilot AdVault charges nothing and never receives your ad money. Your card pays Google directly.</p>
      <h2>One small cookie</h2>
      <p>If you choose a region on our site, a first-party cookie <code>av_region</code> remembers that choice (US or IN) for one year. It holds nothing else.</p>
      <h2>Your rights and contact</h2>
      <p>You can ask us to access, correct or delete your data at <a href="mailto:3pandas@3pandalabs.com">3pandas@3pandalabs.com</a>. A grievance officer contact will be added after legal review.</p>
    </LegalPage>
  );
}
