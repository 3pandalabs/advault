"use client";

import { useEffect } from "react";
import { track } from "@/lib/track";
import { TestCustomerPicker } from "./test-customer-picker";
import { StepBusiness } from "./step-business";
import { StepCreative } from "./step-creative";
import { StepReach } from "./step-reach";
import { StepReview } from "./step-review";
import { STEP_COUNT, WizardProvider, useWizard } from "./wizard-state";

// The four-step new-campaign wizard: 1 Business, 2 Photos or video, 3 Where
// and budget, 4 Review and launch. All state lives in wizard-state.tsx (one
// reducer + context, autosaved to sessionStorage so a refresh keeps progress);
// each step is its own component. Rules for moving on are in validators.ts.
//
// Nothing chargeable happens here. The campaign is created as a draft and the
// creatives render for free; spending is a separate, explicit action on the
// campaign page.

const STEP_LABELS = ["Business", "Photos", "Where & budget", "Review"];
const STEP_LABELS_VIDEO = ["Business", "Video", "Where & budget", "Review"];

function WizardBody() {
  const { step, useVideo, error, askWho, setAskWho } = useWizard();
  useEffect(() => {
    track("wizard_step_view", { step });
  }, [step]);

  if (askWho) {
    return (
      <div>
        <h1 className="mb-6 text-2xl font-semibold tracking-tight">New campaign</h1>
        <TestCustomerPicker currentName={askWho.currentName} onContinue={() => setAskWho(null)} />
      </div>
    );
  }

  const labels = useVideo ? STEP_LABELS_VIDEO : STEP_LABELS;

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">New campaign</h1>

      <ol className="mt-6 mb-8 flex flex-wrap items-center gap-2 text-sm" aria-label={`Step ${step} of ${STEP_COUNT}`}>
        {labels.map((label, i, all) => (
          <li key={label} className="flex items-center gap-2">
            <span
              className={
                step === i + 1
                  ? "rounded-full bg-amber-400 px-3 py-1 font-medium text-zinc-950"
                  : step > i + 1
                    ? "rounded-full bg-white/10 px-3 py-1 text-zinc-300"
                    : "rounded-full border border-white/10 px-3 py-1 text-zinc-500"
              }
            >
              {i + 1}. {label}
            </span>
            {i < all.length - 1 && <span className="text-zinc-700">—</span>}
          </li>
        ))}
      </ol>

      {error && (
        <p className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}

      {step === 1 && <StepBusiness />}
      {step === 2 && <StepCreative />}
      {step === 3 && <StepReach />}
      {step === 4 && <StepReview />}
    </div>
  );
}

export default function NewCampaignPage() {
  return (
    <WizardProvider>
      <WizardBody />
    </WizardProvider>
  );
}

