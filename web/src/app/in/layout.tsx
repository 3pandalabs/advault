import type { Metadata } from "next";
import { IndiaGate } from "@/components/IndiaPilot";

// India pilot, step 1: ADMIN-ONLY preview. IndiaGate sends everyone who is not
// an admin (or an admin's test customer), and every logged-out visitor, to /.
// noindex while it is a preview, and these paths are NOT in sitemap.ts.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  alternates: { canonical: "https://advault.3pandalabs.com/in/" },
};

export default function IndiaLayout({ children }: { children: React.ReactNode }) {
  return <IndiaGate>{children}</IndiaGate>;
}
