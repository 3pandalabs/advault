import { FollowUs } from "@/components/FollowUs";
import Link from "next/link";
import { IndiaRegionToggle } from "@/components/IndiaPilot";

// Copied verbatim from 3pandalabs/brand `footer/` — do not reword.
//
// The exact copy and the two-span layout (copyright left, "All rights
// reserved." right) are the canonical org footer, and RentVault, RsvpVault and
// MealMargin all render it identically. branding.md makes the brand repo the
// source of truth precisely so these don't drift app by app.
//
// AdVault briefly rendered "© 3PandaLabs LLC · Registered in USA. All rights
// reserved." as one span, which came from a product spec rather than the brand
// repo. If a future spec asks for different footer wording again, change it in
// 3pandalabs/brand first and sweep every app — one app quietly disagreeing
// about the company's own legal line is the failure mode this comment exists to
// prevent.
//
// The tagline line under the copyright row is the brand repo's
// `.footer-tagline` (DECIDED 2026-11-22: on every app's footer).
//
// The link back to 3pandalabs.com deliberately lives in the attribution tag
// (see Wordmark.tsx), not here — same as the other apps.
//
// The legal-links row below is an ADDITION, not a rewording: the canonical
// two-span row is reproduced verbatim and untouched, and the links sit in their
// own row above it so the copyright line still reads exactly as the brand repo
// specifies. AdVault needs them because the Google Ads API review requires a
// privacy policy reachable from the site, and a policy nobody can find is the
// most common reason that review comes back.
//
// If a second app ever needs the same thing, promote this row to
// 3pandalabs/brand rather than copying it — that is the drift the comment above
// exists to prevent.
export function Footer() {
  return (
    <footer className="border-t border-white/10 px-6 pt-8 pb-24">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-5 gap-y-2 pb-4 text-sm">
        <Link href="/faq" className="text-zinc-400 hover:text-zinc-200">
          FAQ
        </Link>
        <Link href="/privacy" className="text-zinc-400 hover:text-zinc-200">
          Privacy
        </Link>
        <Link href="/terms" className="text-zinc-400 hover:text-zinc-200">
          Terms
        </Link>
        <Link href="/content-policy" className="text-zinc-400 hover:text-zinc-200">
          Content policy
        </Link>
        <Link href="/report" className="text-zinc-400 hover:text-zinc-200">
          Report an ad
        </Link>
        <Link href="/contact" className="text-zinc-400 hover:text-zinc-200">
          Contact us
        </Link>
        <Link href="/referral-terms" className="text-zinc-400 hover:text-zinc-200">
          Referral program
        </Link>
        <FollowUs className="text-zinc-400" />
        {/* India pilot: admin preview only; renders nothing for everyone else. */}
        <IndiaRegionToggle />
      </div>
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 text-sm text-zinc-500">
        <span>&copy; 3PandaLabs LLC, USA.</span>
        <span>All rights reserved.</span>
        <p className="mt-1 basis-full text-xs text-zinc-500">Built by pandas. Loved by people.</p>
      </div>
    </footer>
  );
}
