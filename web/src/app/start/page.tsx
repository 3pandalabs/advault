import type { Metadata } from "next";
import Link from "next/link";
import { PlayLink } from "@/components/AppPayments";
import { BusinessLookup } from "@/components/BusinessLookup";

// Landing page for ad clicks (2026-12-04). The home page is a full tour; a
// click from a YouTube ad needs one promise and one button. Server-rendered,
// no client code of its own: the root layout's AdVisitTracker still counts
// the visit and remembers utm_campaign for sign-up attribution.
// Wording follows the home page (From $55 a month, No contract, no Google Ads
// account needed); change the price lines together with web/src/lib/prices.
export const metadata: Metadata = {
  title: "Your ad on YouTube, made from your photos",
  description: "Upload a few photos, pick your ZIP codes, and AdVault makes and runs your local YouTube ad. No contract.",
  robots: { index: false, follow: false },
};

const STEPS = [
  { n: "1", title: "Upload photos", body: "A few photos of your shop, work or team. From your phone is fine." },
  { n: "2", title: "Pick your area", body: "Choose the ZIP codes you want to reach. Only people near you see it." },
  { n: "3", title: "We make and run it", body: "We write and make the ad, put it on YouTube and Shorts, and you never open Google Ads." },
];

export default function Start() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col px-6 pt-10 pb-16 text-zinc-100">
      <p className="text-xs font-medium tracking-wide text-amber-200 uppercase">AdVault by 3PandaLabs</p>
      <h1 className="mt-3 text-4xl leading-[1.05] font-extrabold text-balance sm:text-5xl">
        Your ad on YouTube, made from your photos.
      </h1>
      <p className="mt-4 text-lg text-zinc-300">
        Local customers see it near you. <span className="text-amber-300">From $55 a month.</span> We make your ad and
        your website.
      </p>

      <BusinessLookup ctaClassName="min-h-12 rounded-xl bg-amber-400 px-6 py-3 text-base font-semibold text-zinc-950 hover:bg-amber-300" />

      <Link
        href="/signup"
        className="mt-4 inline-flex min-h-12 items-center justify-center rounded-xl bg-amber-400 px-6 py-3.5 text-base font-semibold text-zinc-950 shadow-[0_10px_40px_-10px_rgba(251,191,36,.7)] hover:bg-amber-300"
      >
        Make my ad
      </Link>
      <p className="mt-3 text-sm text-zinc-500">No contract. Cancel any time.</p>

      <ol className="mt-10 grid gap-4">
        {STEPS.map((s) => (
          <li key={s.n} className="flex gap-4 rounded-2xl border border-white/10 bg-white/5 p-4">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-400 text-sm font-bold text-zinc-950">
              {s.n}
            </span>
            <div>
              <p className="font-semibold">{s.title}</p>
              <p className="mt-1 text-sm text-zinc-400">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <Link href="/" className="inline-flex min-h-11 items-center text-zinc-300 underline hover:text-white">
          See ads we made
        </Link>
        <Link href="/faq" className="inline-flex min-h-11 items-center text-zinc-300 underline hover:text-white">
          Questions
        </Link>
      </div>
      <PlayLink className="mt-1" />
    </main>
  );
}
