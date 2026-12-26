import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal/LegalPage";

// Every factual claim on this page was checked against the code rather than
// copied from a template, because a privacy policy that describes a system we
// do not run is worse than none: it is a written misrepresentation, and the
// Google Ads API review reads it against the live product.
//
// If you change what the app collects, who it sends data to, or how long it is
// kept, this page changes in the same PR. The specific things that pin it to
// the implementation:
//
//   - the subprocessor table mirrors the configured providers in api/src/lib
//   - the Resend row's service emails are api/src/lib/customerEmails (welcome, ad account
//     ready, ad ready, low ad budget), sent only to the account's own email
//   - "two cookies, no third-party trackers" is true only while web/src sets no other
//     cookie: the referral cookie 3pl_ref (web/src/lib/referral.ts, SiteVault sets the
//     same one) and the ambassador cookie av_ref (web/src/lib/ambassador.ts, api
//     migration 0061 / lib/ambassador: users.ambassador_code, device_hash and
//     signup_net_hash as salted hashes only, ambassador_payments), both only after a ?ref= link
//   - "Referral program" is api migration 0052 / lib/referrals: users.referred_by_user_id,
//     referral_partners (code + payout email), referral_clicks (totals only),
//     referral_commissions; account deletion clears the payout email
//   - "Visit counts" is web/src/lib/visitCount.ts + 3pandalabs/admin visits/ (totals only)
//   - "Visits from an AdVault ad" is campaign_site_visits + users.signup_campaign_id
//     (api migration 0045, lib/siteVisits, POST /track/visit): a per-campaign,
//     per-day, per-path counter, no IP / user agent stored; the IP is only an
//     in-memory rate-limit key; web/src/lib/adAttribution.ts keeps the campaign
//     id in localStorage for 30 days (not a cookie)
//   - "Which steps people reach" is api migration 0063 (lib/funnelEvents, POST /events, GET /admin/funnel-events):
//     allow-listed event names + short codes, random anon id in localStorage (web/src/lib/track.ts),
//     user_id when logged in, coarse device/browser only, 90-day purge, dropped on DNT/GPC
//   - "Where visitors come from" is api migration 0057 (lib/funnel, POST /track/landing,
//     utm_site_visits counter; users.signup_utm_*) + web/src/lib/utmAttribution.ts (localStorage, 30 days)
//   - "Meta advertising pixel" is web/src/lib/metaPixel.ts: loads ONLY if the deploy sets
//     NEXT_PUBLIC_META_PIXEL_ID, on public marketing pages, not with DNT/GPC. When the pixel
//     is off the "no advertising pixel" sentence below is true; if it is turned on, review
//     that sentence and add a consent banner
//   - "Google click number" is web/src/lib/adAttribution.ts rememberGclid (localStorage, 30 days) +
//     api migration 0053 users.signup_gclid, lib/adsConversion (uploaded once to Google Ads, then cleared)
//   - the log/metric retention figures come from the monitoring stack
//     (Loki 14 days, VictoriaMetrics 3 months)
//   - AES-256-GCM at rest is api/src/lib/crypto.ts, bcrypt is auth/password.ts
//   - "published as an unlisted video" is privacyStatus in api/src/lib/youtube/
//     upload.ts, and the org-channel default is lib/youtube/channels.ts
//   - the synthetic-content declaration is `containsSyntheticMedia`, derived
//     from the creative's motion/voice source in render/youtubeUploads.ts
//   - "confirmations" (IP + user agent + ad snapshot) are ad_attestations and
//     terms_acceptances (api/src/lib/compliance, migration 0043): append-only,
//     kept after account deletion with ip_address / user_agent blanked by
//     lib/accountDeletion.ts; reports are ad_reports (routes/reports.ts)
//   - "Requests from your website" is the leads table (api migration 0050,
//     lib/leads, routes/sitevaultLeads.ts + routes/leads.ts): name, phone,
//     optional email / message / best time / photo links / booking time and the
//     ad-source tags SiteVault sends; deleted with the owner's account
//     (lib/accountDeletion.ts); customer emails only for booking confirm /
//     decline and one owner-requested review ask (lib/leads/templates.ts)
//   - "Your Google business listing" is campaigns.google_place_id (migration
//     0051, lib/places): only the place id is stored; name, address, phone,
//     website, hours and rating are fetched for the owner and not kept; the
//     ad's rating line is fetched fresh at render time
//
// The Limited Use paragraph under "Google account data" is required near-verbatim
// by the Google API Services User Data Policy. Do not paraphrase it.

const CONTACT = "privacy@3pandalabs.com";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "What AdVault collects, why, who it is shared with, and how to have it deleted.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      effective="23 December 2026"
      summary="We collect what we need to make your ad and run your campaign, and nothing else. We do not sell your data and we do not track you around the internet. The only cookies we set are two referral cookies, and only if you arrive through a referral link. If we switch on Meta's advertising pixel on our public pages, Meta sets its own cookies too (see below)."
    >
      <h2>Who we are</h2>
      <p>
        AdVault is a product of <strong>3PandaLabs LLC</strong>, a limited liability
        company registered in the United States. In this policy, &ldquo;we&rdquo; and
        &ldquo;us&rdquo; mean 3PandaLabs LLC, and &ldquo;you&rdquo; means the business or
        person using AdVault.
      </p>
      <p>
        For anything in this policy, including a request to see or delete your data,
        write to <a href={"mailto:" + CONTACT}>{CONTACT}</a>. A person reads that address
        and we aim to reply within seven days.
      </p>

      <h2>What we collect</h2>
      <p>
        Almost all of it is information you type into AdVault yourself. We do not buy data
        about you. Before you create an account we collect only what you choose to send us
        (the contact form or an ad report), ordinary server logs, and the anonymous ad-visit
        count described below.
      </p>
      <ul>
        <li>
          <strong>Your account</strong> — email address, a password (stored only as a
          bcrypt hash, never as text we can read), your name, your business name and
          category, your phone number, and your country.
        </li>
        <li>
          <strong>One 3PandaLabs account for AdVault and SiteVault</strong> — your account is
          shared with SiteVault, our website builder (also by 3PandaLabs): the same email and
          password sign you in to both, and AdVault stores that account for both apps,
          including accounts created on SiteVault. With it we record which app you created
          the account on and when you first used each app (your first AdVault campaign, your
          first SiteVault website), so we know whether you use AdVault, SiteVault or both and
          can offer benefits that depend on it.
        </li>
        <li>
          <strong>Your campaign</strong> — what you sell, the offer you are running, your
          call to action, your website address, the pin or ZIP codes you want to reach
          (or, for real-estate ads, the listing address), the radius around them, any
          audience filters you choose (age, gender, parental status, household income,
          language), and your daily budget. The listing address and filters are sent to
          Google Ads as the campaign&apos;s targeting.
        </li>
        <li>
          <strong>Photos you upload</strong> — the pictures of your shop, team or work
          that go into the video, plus the original filename, file type and size.
        </li>
        <li>
          <strong>Before &amp; after photos</strong> — for trades only (contractors, cleaning,
          landscaping, auto work and similar), if you add them: up to two pairs of photos of a
          job you did, and a record of who confirmed they are real photos of your own work and
          when. They appear in your ad exactly as you took them (no touch-ups, no animation) and,
          if we make your website, on your SiteVault site.
        </li>
        <li>
          <strong>Videos you upload</strong> — if you use your own finished video instead of
          one AdVault makes: the video file, its size and length, and a record of who
          confirmed they hold the rights to it and when. An AdVault staff member watches
          every uploaded video before it can be published or run as an ad, and we keep
          whether it was approved and, if not, the reason we gave you.
        </li>
        <li>
          <strong>Your Google Ads connection</strong> — see the separate section below.
        </li>
        <li>
          <strong>Payment records</strong> — the amount, currency, date, status and the
          payment provider&apos;s reference for each transaction.{" "}
          <strong>We never see or store your card or bank details.</strong> Those go
          directly to the payment provider and never reach our servers.
        </li>
        <li>
          <strong>WhatsApp messages</strong> — not offered in the app at the moment.
          When it is, only if you give us your mobile number (optional) and tick &ldquo;Message me on WhatsApp
          about my ads&rdquo;. We store the number, the time you ticked the box, and the
          text of messages between you and AdVault about your ads; you can untick it or
          remove the number in Settings any time, or reply STOP. If you message us from a
          number that isn&apos;t on an account, we keep that message and may reply once
          to say how to add the number. If you send a <strong>photo</strong> for your ad, it
          is saved with your other uploaded photos. If you send a <strong>voice
          note</strong>, we send the recording to a speech-to-text service (fal.ai) to
          type out your offer, delete the recording straight after, and keep only the
          typed-out text with the message.
        </li>
        <li>
          <strong>What we generate for you</strong> — the ad script, the finished video
          and voiceover, and the YouTube video ID once it is published. When you change
          your offer, we keep each new version of the ad, its offer text and end date,
          and which version is running.
        </li>
        <li>
          <strong>Technical records</strong> — server logs containing IP addresses and
          request paths, and a session token in your browser that keeps you logged in.
        </li>
        <li>
          <strong>Your confirmations</strong> — each time you tick that your ad is truthful
          and that you have the rights to your photos and videos (when you order, make,
          re-make, upload or launch an ad), accept our Terms of Service, or confirm that you
          run the business when we make your website, we record the exact words you agreed
          to, the date and time, your IP address and your browser&rsquo;s user agent, and a
          copy of what your ad said at that moment (business details, offer, script, badges,
          and the storage names of the photos and videos used). This is the record of what
          you confirmed, kept in case a claim in an ad is ever challenged.
        </li>
        <li>
          <strong>Reports about ads</strong> — anyone can report an AdVault ad at our
          report page. We keep the reason and details given, the email address if the
          person chose to leave one, and their IP address and user agent (used to stop
          the form being abused).
        </li>
        <li>
          <strong>Messages you send us</strong> — our contact form emails us your name, email
          address, subject and message (and which account you were signed in to, if any) so
          we can reply. Your IP address is held in memory for up to an hour to stop the form
          being abused; AdVault&rsquo;s database keeps no copy of the message.
        </li>
        <li>
          <strong>Requests from your website</strong> — when someone uses &ldquo;Request a
          quote&rdquo;, &ldquo;Call me back&rdquo; or &ldquo;Book&rdquo; on your SiteVault
          website, SiteVault sends us what they typed so we can show it on your Leads page and
          email it to you: their name and phone number, and if they gave them, their email,
          message, best time to call, links to photos they added, and the booking&rsquo;s
          service and time. We also keep which site it came from and whether the visitor
          arrived from your AdVault ad (the ad&rsquo;s campaign number in the link), so your
          results can show leads from your ad. We only email that person about their own
          request: when you confirm or decline their booking, and once if you tap &ldquo;Ask
          for a review&rdquo;.
        </li>
        <li>
          <strong>Your Google business listing</strong> — if you use &ldquo;Find your business
          on Google&rdquo;, we send the name and town you type to Google to find it, show you
          the name, address, phone, website, opening hours and star rating Google has, and fill
          them into your form, where you can change them. We save only Google&rsquo;s ID for
          the business you picked. If you tick &ldquo;Show my Google rating in the ad&rdquo;,
          we look the rating up again when your ad is made; we never use reviews&rsquo; text
          or Google&rsquo;s photos.
        </li>
        <li>
          <strong>Visits from an AdVault ad</strong> — when you arrive on this site by
          clicking one of our ads (the link carries the ad&rsquo;s campaign number), we add
          one to a count for that ad, that day and that page. The count holds no IP address,
          no browser details and nothing that identifies you. Your browser remembers the
          campaign number for 30 days (in browser storage, not a cookie), and if you create
          an account in that time we note on your account which ad brought you. If the ad was
          a Google ad, your browser also keeps Google&rsquo;s click number (also in browser
          storage, for 30 days); when you create an account we send that number to Google Ads
          once, to tell it that this click led to a sign-up, and then delete it from our
          records. We send no name, email or other detail about you.
        </li>
        <li>
          <strong>Referral program</strong> — if you open a partner&rsquo;s referral link
          (one with <code>?ref=</code>), your browser keeps that partner&rsquo;s code in a
          cookie named <code>3pl_ref</code> for 60 days, shared by our sites on
          3pandalabs.com (AdVault and SiteVault). It holds only the code, nothing about you.
          If you create an account in that time we note on your account which partner
          referred you and when; the partner sees only totals (clicks, sign-ups, paying
          customers and what they earned), never your name or email. We count clicks on
          each partner&rsquo;s link as daily totals, with no IP address. If you become a
          partner yourself, we keep your code, your commissions and the PayPal or Wise
          email you give us for payouts (deleting your account removes that email). We
          never collect bank numbers or tax IDs here. See the{" "}
          <Link href="/referral-terms">referral program terms</Link>.
        </li>
        <li>
          <strong>Referral codes</strong> — if you open a link with <code>?ref=</code> from
          someone who is helping us spread the word, your browser keeps that code in a
          cookie named <code>av_ref</code> for 30 days, on this site only. If you create an
          account in that time we store the code on your account, plus a one-way hash of a
          random id kept in your browser and a one-way hash of your network (never the id
          or your IP address), which we use to spot fake sign-ups. We use the code only to
          credit the helper, who sees totals per code and never your name or email. You
          get no reward, discount or credit for using a code, and it changes nothing about
          your account or price. We count visits to the link as anonymous totals. The Google
          Play link carries the code so the helper can be credited if you install the app.
        </li>
        <li>
          <strong>Visit counts, in total only</strong> — we count visits to this site
          ourselves: the day, the section of the site, the kind of place the visit came
          from (for example YouTube, LinkedIn, or a site that links to us), the country and
          the type of device. We don&rsquo;t store your IP address, your browser details or
          anything that identifies you, and we keep no record of any one visitor.
        </li>
        <li>
          <strong>Which steps people reach, with no personal data</strong> — to find out where
          people get stuck, our own site records short events such as &ldquo;opened the
          sign-up page&rdquo; or &ldquo;reached step 3 of the ad form&rdquo;, with a random
          number kept in your browser&rsquo;s local storage (not a cookie). If you are logged
          in, the event is linked to your account. These events never contain your name,
          email, phone number, business name or anything you type. We store only whether
          your device is a phone or a computer and a broad browser family, not your IP address.
          We delete them after 90 days, and we don&rsquo;t record them if your browser sends
          Do Not Track or Global Privacy Control.
        </li>
      </ul>

      <h3>What we do not collect</h3>
      <ul>
        <li>
          <strong>Two cookies of our own, and no third-party trackers.</strong> This site sets no cookies
          except the two referral cookies above (only after a referral link), and there is no Google Analytics and no third-party tracker
          on it. The only exception is Meta&rsquo;s advertising pixel on our public pages, when we switch it
          on (see above); it sets Meta&rsquo;s own cookies in your browser. Your login is held in browser storage, not a tracking cookie.
        </li>
        <li>
          <strong>No card or bank details</strong>, as above.
        </li>
        <li>
          <strong>Nothing about the people who see your ad.</strong> AdVault targets areas — pin
          codes and a radius — not individuals. We hold no list of the people who see or
          click your ad, and we cannot identify them. The only details we hold about your
          customers are the requests they choose to send from your website (above).
        </li>
        <li>
          <strong>No location tracking.</strong> The only location we hold is the area you
          typed in as your target.
        </li>
      </ul>

      <h2>Why we use it</h2>
      <p>
        We use the information above to create your ad, run and monitor your campaign,
        take payment, keep your account secure, send you service messages about your own
        campaigns, and meet our tax and accounting obligations. We do not use it for
        anything else, and we do not sell it or rent it to anybody, ever.
      </p>

      <h2>Google user data: what we access and why</h2>
      <p>
        AdVault asks for three Google permissions. Each is requested only when you choose
        to connect the matching account, and each is used only for the purpose listed.
      </p>
      {/* Scrolls on its own on a 360px phone instead of widening the page. */}
      <div className="overflow-x-auto">
        <table>
        <thead>
          <tr>
            <th>Permission</th>
            <th>What we access</th>
            <th>What we use it for</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Google Ads (adwords)</td>
            <td>
              The list of Google Ads account IDs you can access; for the account you pick,
              its customer ID, name, currency, time zone and whether it is a manager
              account; the campaigns, ad groups and ads AdVault created; and campaign spend
              figures
            </td>
            <td>
              To let you choose which account to connect, and to create, update, pause and
              report on the campaigns you asked AdVault to run. Creating an ad uploads your
              logo, your ad text and a link to your YouTube video into that account. We
              never change a campaign AdVault did not create
            </td>
          </tr>
          <tr>
            <td>YouTube upload (youtube.upload)</td>
            <td>Permission to add videos to the channel you connect</td>
            <td>
              To publish your finished ads to that channel as unlisted videos. We never
              delete, edit or read your other videos
            </td>
          </tr>
          <tr>
            <td>YouTube read-only (youtube.readonly)</td>
            <td>Your channel&apos;s ID and title</td>
            <td>
              To show you which channel is connected and to publish to the right one.
              Nothing else on the channel is read
            </td>
          </tr>
        </tbody>
        </table>
      </div>
      <p>
        <strong>Storage:</strong> the identifiers above and an encrypted refresh token per
        connection, on our servers in Germany. <strong>Sharing:</strong> Google user data
        is not shared with anyone outside AdVault, and never sent to an AI provider.{" "}
        <strong>Deletion:</strong> disconnecting an account in Settings deletes its refresh
        token immediately, and revoking access from your Google account makes it unusable
        at once; the rest follows the retention periods below, or is deleted on request to
        privacy@3pandalabs.com.
      </p>

      <h2>Google account data</h2>
      <p>
        If you connect an existing Google Ads account, you grant AdVault access through
        Google&apos;s own consent screen, and you can withdraw it at any time from your{" "}
        <a
          href="https://myaccount.google.com/permissions"
          target="_blank"
          rel="noreferrer noopener"
        >
          Google account permissions page
        </a>
        . From that connection we store your Google Ads customer ID, the account name, its
        currency and time zone, and a refresh token which lets us keep managing your
        campaign without asking you to log in again.
      </p>
      <p>
        <strong>
          That refresh token is encrypted at rest with AES-256-GCM, under a key held
          separately from the database
        </strong>{" "}
        — it is the one credential we hold that could be used to spend your money. We use
        it only to create, update, pause and report on the campaigns you asked us to run.
      </p>
      <p>
        AdVault&apos;s use and transfer of information received from Google APIs to any
        other app will adhere to the{" "}
        <a
          href="https://developers.google.com/terms/api-services-user-data-policy"
          target="_blank"
          rel="noreferrer noopener"
        >
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>
      <p>
        In particular: we do not transfer Google user data to third parties except as
        needed to provide AdVault to you, or for security or legal reasons; we do not use
        it to advertise to you; we do not sell it; and{" "}
        <strong>
          we never send data retrieved from your Google Ads account to any AI provider
        </strong>
        . The only material that reaches an AI provider is what you gave us for the ad:
        the campaign description you wrote and the photos you uploaded.
      </p>

      <h2>Where your finished ads are published</h2>
      <p>
        A YouTube ad has to be a YouTube video — Google&apos;s advertising system can only
        run a video that is already on YouTube, not a file we host. So before an ad can
        run, AdVault publishes it to YouTube as an{" "}
        <strong>unlisted</strong> video: it does not appear in search, in feeds, or on a
        channel&apos;s public video list, and it is not promoted to anyone who is not shown
        the ad.
      </p>
      <p>
        By default that upload goes to a <strong>YouTube channel owned by 3PandaLabs</strong>,
        so that you do not need a channel of your own. You can instead connect your own
        channel from Settings, in which case new ads are published there. Ads already
        published stay on the channel they were published to — YouTube does not allow a
        video to be moved between channels.
      </p>
      <p>
        If you connect your own channel, we store a second Google refresh token for it,
        encrypted at rest with AES-256-GCM in the same way as the Google Ads one, and it
        is used for nothing except uploading your ads. You can withdraw it from Settings
        or from your Google account permissions page at any time.
      </p>
      <p>
        Where an ad was produced using AI-generated footage or an AI voiceover, we declare
        that to YouTube as synthetic content, as YouTube&apos;s policies require. Where an
        ad is a photo slideshow with no AI-generated material, we do not. A video you
        upload yourself is always declared as synthetic content, because we cannot tell
        how it was made. A video you upload is only published to YouTube after AdVault
        has approved it.
      </p>

      <h2>Who else sees your data</h2>
      <p>
        We use the following companies to run AdVault. Each receives only what it needs
        for its part of the job, and none of them may use your data for their own
        purposes.
      </p>
      {/* Scrolls on its own on a 360px phone instead of widening the page. */}
      <div className="overflow-x-auto">
        <table>
        <thead>
          <tr>
            <th>Who</th>
            <th>What they get</th>
            <th>Why</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Google (Ads and YouTube)</td>
            <td>
              Your campaign settings, and your finished video published as an unlisted
              YouTube video
            </td>
            <td>To run the ad, and to host the video the ad plays</td>
          </tr>
          <tr>
            <td>Google (Maps Platform: Places)</td>
            <td>The business name and town you type into &ldquo;Find your business on Google&rdquo;</td>
            <td>
              Only if you use it: to find your business and fill in your details. When you
              chose to show your rating in the ad, we ask Google for it again when the ad is made
            </td>
          </tr>
          <tr>
            <td>Mercury (our bank)</td>
            <td>Your business name, as the label on the payment card we use for your ads</td>
            <td>
              When AdVault pays Google for your ads, each customer gets their own card so
              spending is capped and accounted for separately
            </td>
          </tr>
          <tr>
            <td>SiteVault (our own website builder, also by 3PandaLabs, hosted on Cloudflare)</td>
            <td>
              Your business name, category, offer, the phone, town and hours you give us (the
              website builder starts from the phone on your profile and your campaign&rsquo;s
              town), your ad photos, and your before &amp; after photos if you added any
            </td>
            <td>
              Only if you press &ldquo;Make me a website&rdquo;: to fill in the website builder
              shown here (SiteVault keeps that draft for up to an hour, deletes its photos once
              your website is made and the rest within a day), then to build and publish your
              public website. You can change or remove it with its edit link. If you tick &ldquo;Also
              put this offer on my website&rdquo; when buying an ad, we send only your offer
              text to that website, after payment. Your shared account: when you sign in to
              SiteVault, it sends us the email and password you typed so we can check them, and
              we reply only yes or no with your account ID; when you follow a link between
              AdVault and SiteVault while signed in, the two apps pass a one-time sign-in code
              (it works once, for 60 seconds, and holds your account ID and email, never your
              password) so you arrive signed in; when you sign up on SiteVault, it
              asks us to create your account here, and tells us when you make your first website.
              If you picked your business on Google, we also send SiteVault that business&rsquo;s
              Google ID. Requests people send from your website (quotes, call backs, bookings)
              come to us from SiteVault so they can show on your Leads page
            </td>
          </tr>
          <tr>
            <td>Cloudflare</td>
            <td>Your uploaded photos and finished videos; site traffic</td>
            <td>File storage, and serving the website</td>
          </tr>
          <tr>
            <td>Hetzner</td>
            <td>Everything in the database</td>
            <td>The servers the application runs on</td>
          </tr>
          <tr>
            <td>AI providers for script, photos, video and voice (Anthropic; Google Gemini video, directly through Google Cloud and through fal.ai; Meta Muse image editing, Kling and ElevenLabs through fal.ai)</td>
            <td>Your business name, category and offer text; the photos you uploaded for the ad; the ad&apos;s narration text</td>
            <td>To write the script (the script writer looks at your photos), touch up the photos (lighting, sharpness, tidying; never the agent portrait or before &amp; after photos), animate them and read the voiceover</td>
          </tr>
          <tr>
            <td>Payment providers</td>
            <td>Your name, email and the amount</td>
            <td>To take payment. They, not we, handle your card</td>
          </tr>
          <tr>
            <td>Resend (through our 3PandaLabs mailer)</td>
            <td>
              Your email address, and a one-time link; or, if you use the contact form, your name,
              email address, subject and message
            </td>
            <td>
              To send a password-reset email when you ask for one, from
              passwordReset@3pandalabs.com; to send service emails about your own account from
              advault@3pandalabs.com (a welcome when you sign up, when your ad account is ready,
              when your ad is ready, and when your ad budget is running low); to email you each
              request from your website, and to email the person who sent it when you confirm or
              decline their booking or ask them for a review, from sitevault@3pandalabs.com (their
              name and email, and the booking details or your review link); or to deliver your
              contact-form message to us. We send no marketing email
            </td>
          </tr>
          <tr>
            <td>Meta (WhatsApp)</td>
            <td>Your phone number, message text, and any photo or voice note you send us</td>
            <td>Not offered at the moment; only if you turn on WhatsApp messages</td>
          </tr>
          <tr>
            <td>fal.ai (speech to text)</td>
            <td>A WhatsApp voice note you send us about your offer</td>
            <td>To type out the offer. Only when you send a voice note; the recording is deleted from our storage right after</td>
          </tr>
        </tbody>
        </table>
      </div>
      <p>
        We choose providers whose terms do not permit training AI models on customer
        content, and we do not consent to such training on your behalf. We may change a
        provider within a category above; if a change materially affects your privacy we
        will tell you before it takes effect.
      </p>
      <p>
        Beyond these, we will disclose your information only where the law requires it, or
        where it is necessary to protect our rights or someone&apos;s safety. If we are
        ever compelled to hand over your data, we will tell you unless we are legally
        forbidden from doing so.
      </p>

      <h2>Where your data lives</h2>
      <p>
        Our servers and database are in <strong>Falkenstein, Germany</strong>. Uploaded
        photos and videos are stored on Cloudflare&apos;s network. Because 3PandaLabs LLC
        is a United States company, our staff access this data from outside the country
        you are in. By using AdVault you agree to your information being stored and
        processed in these places.
      </p>

      <h2>How long we keep it</h2>
      <ul>
        <li>
          <strong>Your account</strong> — for as long as it is open. When you delete it
          (Settings → Delete account), your sign-in, name, business details and phone
          number are erased at once. Because the account is shared, this also ends your
          SiteVault sign-in; your SiteVault website itself is removed separately (see
          SiteVault&rsquo;s privacy page).
        </li>
        <li>
          <strong>Requests from your website</strong> (leads) — for as long as your account is
          open; deleted when you delete your account.
        </li>
        <li>
          <strong>The Google ID of your business</strong> — with the campaign it was picked
          for, until you delete the campaign or your account. Nothing else from Google is kept.
        </li>
        <li>
          <strong>Uploaded photos</strong> (including photos sent by WhatsApp) — until you
          delete them or your account.
        </li>
        <li>
          <strong>WhatsApp messages</strong> — the text, and the typed-out text of voice
          notes, for as long as your account is open; deleted when you delete your
          account. Voice-note recordings are deleted as soon as they are typed out.
        </li>
        <li>
          <strong>Payment and invoice records, and the campaigns and finished ads they
          paid for</strong> — up to eight years, because tax law requires us to keep books
          of account. These we cannot delete on request; once you delete your account they
          are no longer linked to your email.
        </li>
        <li>
          <strong>Your confirmations</strong> (ad confirmations and Terms acceptances) —
          kept as the legal record of what you confirmed, and never edited. They stay
          after you delete your account, but the IP address and user agent on them are
          erased when you do.
        </li>
        <li>
          <strong>Reports about ads</strong> — for as long as we need them to handle the
          report and any dispute about the ad.
        </li>
        <li>
          <strong>Server logs</strong> — fourteen days.
        </li>
        <li>
          <strong>Performance metrics</strong> — three months.
        </li>
        <li>
          <strong>Your Google refresh token</strong> — deleted as soon as you disconnect
          the account, or close your own. This covers both the Google Ads token and, if
          you connected one, the YouTube channel token.
        </li>
        <li>
          <strong>Ads already published to YouTube</strong> — these are videos on a
          YouTube channel, not rows in our database. Ask us and we will delete the ones on
          our channel; ones on your own channel are yours to delete directly.
        </li>
      </ul>

      <h2 id="delete-account">Your rights</h2>
      <p>You can ask us at any time to:</p>
      <ul>
        <li>show you a copy of everything we hold about you;</li>
        <li>correct anything that is wrong;</li>
        <li>
          delete your account and its data, subject to the financial records we are
          required to keep. You can also do this yourself at any time, in the app or on
          the web: Settings → Delete account;
        </li>
        <li>stop sending you anything that is not essential to your service.</li>
      </ul>
      <p>
        Write to <a href={"mailto:" + CONTACT}>{CONTACT}</a> and we will act within thirty
        days. We will not charge you and we will not ask why. If you are in India, these
        rights are yours under the Digital Personal Data Protection Act 2023, and the same
        address is our grievance contact; if you are unhappy with our answer you may
        complain to the Data Protection Board of India.
      </p>

      <h2>Security</h2>
      <p>
        Passwords are stored as bcrypt hashes and Google refresh tokens are encrypted with
        AES-256-GCM. All traffic to the site and the API is encrypted in transit. Uploads
        go straight from your browser to storage over short-lived signed links, so your
        photos never sit on an intermediate server. Administrative access to our
        infrastructure is restricted by identity and by network address.
      </p>
      <p>
        No system is perfectly secure. If a breach ever affects your data we will tell you
        and the relevant authority promptly, describe what happened, and say what we are
        doing about it.
      </p>

      <h2>Children</h2>
      <p>
        AdVault is a tool for businesses and is not intended for anyone under 18. We do
        not knowingly collect information from children. If you believe a child has given
        us data, write to us and we will delete it.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        If we change this policy we will update the date at the top. For anything that
        materially affects your privacy we will email you before the change takes effect,
        rather than relying on you to notice.
      </p>

      <h2>Contact</h2>
      <p>
        3PandaLabs LLC, United States — <a href={"mailto:" + CONTACT}>{CONTACT}</a>. The
        rest of the product is at the <Link href="/">AdVault home page</Link>.
      </p>
    </LegalPage>
  );
}
