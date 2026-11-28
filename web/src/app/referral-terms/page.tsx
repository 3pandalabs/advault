import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal/LegalPage";

// Referral program terms (2026-11-28). DRAFT for owner review: not live until
// Anil approves the commission terms. The numbers here MUST match the ONE
// program config, api/src/lib/referrals/config.ts (rate 20%, 12 months,
// 30-day hold, $25 minimum, $600 W-9 line, USD), which is what actually
// computes money. Change both in the same PR, and tell partners before a
// less generous change takes effect (section 9).
//
// Shared by AdVault and SiteVault: SiteVault's footer links here.

const CONTACT = "3pandas@3pandalabs.com";

export const metadata: Metadata = {
  title: "Referral program terms",
  description:
    "How the 3PandaLabs referral program for AdVault and SiteVault works: what you earn, when we pay, and the rules.",
};

export default function ReferralTermsPage() {
  return (
    <LegalPage
      title="Referral program terms"
      effective="Draft, not yet in effect"
      summary="Share your link. When a business you refer pays for AdVault or SiteVault, you earn 20% of what they pay us, minus any ad budget that goes to Google, for their first 12 months. We pay once a month by PayPal or Wise, in US dollars, once you have $25 or more ready."
      notice={
        <>
          <strong>Draft.</strong> These terms are being reviewed and are not yet in effect. They may change before the
          program opens.
        </>
      }
    >
      <h2>1. Who this agreement is with</h2>
      <p>
        The referral program is run by <strong>3PandaLabs LLC</strong>, a limited liability company formed in the
        State of New Jersey, United States (&ldquo;we&rdquo;, &ldquo;us&rdquo;), for its products AdVault and
        SiteVault. &ldquo;You&rdquo; means the person or business taking part (a &ldquo;partner&rdquo;). You take part
        by using your referral link or code, which every signed-in account can get from{" "}
        <Link href="/dashboard/refer">Refer &amp; earn</Link>. These terms are in addition to our{" "}
        <Link href="/terms">Terms of Service</Link>.
      </p>

      <h2>2. How a referral counts</h2>
      <p>
        A referral counts when someone opens your link (for example{" "}
        <code>advault.3pandalabs.com/?ref=YOURCODE</code>, which also works on sitevault.3pandalabs.com) and creates a
        new 3PandaLabs account within 60 days, in the same browser. If they opened another partner&rsquo;s link
        first, that first link counts. Once an account is credited to a partner it never changes. People who already
        had an account do not count.
      </p>

      <h2>3. What you earn</h2>
      <p>
        You earn <strong>20% of our net revenue</strong> from each payment a referred customer makes for AdVault or
        SiteVault during their <strong>first 12 months</strong>, counted from their first payment. Net revenue means
        what they pay us, less refunds and chargebacks, and <strong>not</strong> counting any ad budget that we pass
        on to Google for their ads. Payments in a currency other than US dollars, and payments made inside a mobile
        app, earn nothing. Amounts are rounded down to the cent.
      </p>

      <h2>4. Hold, refunds and chargebacks</h2>
      <p>
        Each commission is held for <strong>30 days</strong>. If the payment is refunded or disputed in that time,
        the commission is reduced or cancelled to match. After the hold the commission is ready to pay.
      </p>

      <h2>5. Payouts</h2>
      <p>
        We pay once a month, by <strong>PayPal or Wise</strong>, to the email address you enter on Refer &amp; earn,
        in <strong>US dollars</strong>. We pay when you have at least <strong>$25</strong> ready; smaller amounts roll
        over to the next month. Fees charged by PayPal or Wise on your side are yours. If you earn $600 or more in a
        calendar year we will ask you for a W-9 (or the right form for you) by email before paying more; we never
        collect tax numbers on our websites. You are responsible for your own taxes.
      </p>

      <h2>6. Rules</h2>
      <ul>
        <li>
          <strong>No self-referrals.</strong> You may not refer yourself, your own business, or another account of
          yours or of your company. Accounts on the same company email domain as yours do not count.
        </li>
        <li>
          <strong>No spam.</strong> Do not send unsolicited email, texts or messages, and follow anti-spam laws such as
          CAN-SPAM and the TCPA.
        </li>
        <li>
          <strong>No paid search on our names.</strong> Do not bid on &ldquo;AdVault&rdquo;,
          &ldquo;SiteVault&rdquo;, &ldquo;3PandaLabs&rdquo; or similar terms or misspellings in search ads, and do not
          use our names in domain names or ads that could be mistaken for ours.
        </li>
        <li>
          <strong>Be honest.</strong> Do not make promises about results, prices or features that we do not make
          ourselves, and do not pretend to be us.
        </li>
        <li>
          <strong>Tell people you earn from your link.</strong> Under the US Federal Trade Commission&rsquo;s
          Endorsement Guides you must clearly disclose your referral relationship wherever you share your link, for
          example &ldquo;I earn a commission if you sign up with my link.&rdquo;
        </li>
      </ul>
      <p>
        If you break these rules we may cancel commissions earned through the breach and remove you from the program.
      </p>

      <h2>7. You are independent</h2>
      <p>
        You take part as an independent party. Nothing here makes you our employee, agent, partner or joint venturer,
        and you may not make commitments on our behalf.
      </p>

      <h2>8. Your information</h2>
      <p>
        We keep your referral code, link click counts (totals only), which accounts you referred, your commissions and
        your payout email. Partners see only totals, never who signed up. See our{" "}
        <Link href="/privacy">Privacy Policy</Link>.
      </p>

      <h2>9. Changes and ending the program</h2>
      <p>
        We may change these terms or end the program at any time. We will post changes here and, for changes that
        reduce what you earn, email you before they apply to new payments. Commissions already ready to pay when the
        program ends will be paid under these terms.
      </p>

      <h2>10. Governing law</h2>
      <p>
        These terms are governed by the laws of the State of New Jersey, United States. Questions:{" "}
        <a href={"mailto:" + CONTACT}>{CONTACT}</a>.
      </p>
    </LegalPage>
  );
}
