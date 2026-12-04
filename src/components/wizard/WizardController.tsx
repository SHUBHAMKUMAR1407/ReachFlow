"use client";

import { useWizardStore } from '@/store/wizardStore';
import { StepSmtpConfig } from './01-StepSmtpConfig';
import { StepRecipients } from './02-StepRecipients';
import { StepEmailDesigner } from './03-StepEmailDesigner';
import { StepReviewSend } from './04-StepReviewSend';

export function WizardController() {
  // Get the current step and the function to change it from our Zustand store
  const { step, setStep } = useWizardStore();

  const handleNext = () => setStep(step + 1);
  const handleBack = () => setStep(step - 1);

  // --- THIS IS THE FIX ---
  // Define the container class based on the current step.
  // Step 3 (Email Designer) gets a wider container.
  const containerClass = step === 3 
    ? "max-w-7xl mx-auto transition-all duration-300" 
    : "max-w-4xl mx-auto transition-all duration-300";
  // --- END OF FIX ---

  const renderStep = () => {
    switch (step) {
      case 1:
        return <StepSmtpConfig onNext={handleNext} />;
      case 2:
        return <StepRecipients onNext={handleNext} onBack={handleBack} />;
      case 3:
        return <StepEmailDesigner onNext={handleNext} onBack={handleBack} />;
      case 4:
        return <StepReviewSend onBack={handleBack} />;
      default:
        // Default to step 1 if the state is somehow invalid
        return <StepSmtpConfig onNext={handleNext} />;
    }
  };

  return (
    // Use the dynamic class here
    <div className={`${containerClass} wizard-workspace`}>
      <nav aria-label="Campaign progress" className="mb-6">
        <ol className="grid grid-cols-4 gap-1 rounded-2xl border bg-card p-2 sm:gap-3 sm:p-3">
          {['Connect', 'Recipients', 'Design', 'Review & send'].map((label, index) => (
            <li key={label} aria-current={step === index + 1 ? 'step' : undefined} className={`flex min-w-0 flex-col items-center gap-2 rounded-xl px-1 py-3 text-center sm:flex-row sm:px-3 ${step === index + 1 ? 'bg-primary/10 text-primary' : 'text-muted-foreground'}`}>
              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${step >= index + 1 ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>{index + 1}</span>
              <span className="text-[11px] font-medium sm:text-sm">{label}</span>
            </li>
          ))}
        </ol>
      </nav>
      {renderStep()}
    </div>
  );
}
