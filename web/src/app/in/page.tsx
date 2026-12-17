import Link from "next/link";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { WordmarkName, WordmarkTag } from "@/components/Wordmark";
import { buttonVariants } from "@/components/ui/button";
import { INDIA_MIN_DAILY_BUDGET_INR, inr, monthlyEquivalentInr } from "@/lib/india";

// AdVault India: free pilot (admin preview). Copy rules (docs/india-pilot.md):
// "AdVault by 3PandaLabs" only; no Indian address, phone or staff for AdVault
// (tax PE risk); AdVault charges nothing in the pilot; the advertiser's own
// card pays Google directly and Google bills them GST on that spend.

const ROWS = [
  { item: "AdVault plan fee", price: "Rs 0", note: "Free during the pilot" },
  { item: "Making your ad (per ad)", price: "Rs 0", note: "Free during the pilot" },
  { item: "Website for your ad", price: "Rs 0", note: "Free during the pilot" },
  { item: "Your ad spend (Google)", price: `from ${inr(INDIA_MIN_DAILY_BUDGET_INR)} a day`, note: `about ${inr(monthlyEquivalentInr(INDIA_MIN_DAILY_BUDGET_INR))} a month, paid by you to Google` },
];

const STEPS = [
  { title: "Tell us about your business", body: "Name, what you do, your offer, and the PIN codes or city you serve." },
  { title: "Upload a few photos", body: "We write the script, add captions and make the video. Hindi and Telugu voiceover are coming (pilot)." },
  { title: "Link your own Google Ads payment", body: "Your own card pays Google directly. AdVault never handles your ad money." },
];

export default function IndiaHomePage() {
  return (
    <main>
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-6 py-6">
        <div className="text-lg font-semibold tracking-tight">
          <WordmarkName />
          <WordmarkTag />
        </div>
        <nav className="flex gap-2 text-sm">
          <Link href="/in/privacy" className="rounded-lg px-3 py-2 text-zinc-300 hover:bg-white/10">Privacy</Link>
          <Link href="/in/terms" className="rounded-lg px-3 py-2 text-zinc-300 hover:bg-white/10">Terms</Link>
        </nav>
      </header>

      <section className="mx-auto w-full max-w-5xl px-6 pt-6 pb-12">
        <p className="text-sm font-medium text-amber-300">AdVault India · free pilot</p>
        <h1 className="mt-2 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          YouTube and Shorts ads for local businesses in India
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-zinc-400">
          Upload a few photos, pick your PIN codes or city and a daily budget in rupees. We make the ad. You pay
          Google for the views, we charge nothing during the pilot.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/in/signup" className={buttonVariants({})}>Start the free pilot</Link>
          <Link href="/" className={buttonVariants({ variant: "outline" })}>US site</Link>
        </div>
      </section>

      <section className="mx-auto w-full max-w-5xl px-6 pb-12" aria-labelledby="in-prices">
        <h2 id="in-prices" className="text-2xl font-semibold tracking-tight">Pricing</h2>
        <Card className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-zinc-400"><th className="pb-2 pr-4 font-medium">What</th><th className="pb-2 pr-4 font-medium">Price</th><th className="pb-2 font-medium">Note</th></tr>
            </thead>
            <tbody>
              {ROWS.map((r) => (
                <tr key={r.item} className="border-t border-white/5">
                  <td className="py-3 pr-4 text-zinc-200">{r.item}</td>
                  <td className="py-3 pr-4 font-semibold text-zinc-100">{r.price}</td>
                  <td className="py-3 text-zinc-400">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card className="mt-4">
          <CardTitle>About GST and your Google invoice</CardTitle>
          <CardDescription>
            Your ad spend is billed by Google to your own Google Ads payment profile, and Google India adds GST to
            that spend on its invoice. AdVault does not collect your ad money and does not issue an invoice for
            it. This text is a draft and needs review by an Indian tax adviser before launch.
          </CardDescription>
        </Card>
      </section>

      <section className="mx-auto w-full max-w-5xl px-6 pb-16">
        <h2 className="text-2xl font-semibold tracking-tight">How it works</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <Card className="h-full">
                <p className="text-sm text-amber-300">Step {i + 1}</p>
                <CardTitle className="mt-1">{s.title}</CardTitle>
                <CardDescription>{s.body}</CardDescription>
              </Card>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
