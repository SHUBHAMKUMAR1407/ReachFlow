"use client";

import { useState } from 'react';
import Link from 'next/link';
import { useWizardStore } from '@/store/wizardStore';
import { StepSmtpConfig } from './01-StepSmtpConfig';
import { StepRecipients } from './02-StepRecipients';
import { StepEmailDesigner } from './03-StepEmailDesigner';
import { StepReviewSend } from './04-StepReviewSend';

export function WizardController({senders}:{senders?:{id:string;name:string;fromEmail:string}[]}) {
  const [chosen,setChosen]=useState(senders?.[0]?.id||'');
  const selected=senders?.find(a=>a.id===chosen);
  const connect=()=>senders?<section className="rf-dash-panel rf-manage-form">
    <h2>Workspace sender</h2>
    <label>Verified sending account<select value={selected?.id||''} onChange={event=>setChosen(event.target.value)}>
      <option value="">Select sender</option>
      {senders.map(account=><option key={account.id} value={account.id}>{account.name} ({account.fromEmail})</option>)}
    </select></label>
    <Link href="/app/settings/sending">Manage accounts and domains</Link>
    <button className="rf-dash-button" disabled={!selected} onClick={handleNext}>Continue to recipients</button>
  </section>:<StepSmtpConfig onNext={handleNext}/>;
  // Get the current step and the function to change it from our Zustand store
  const { step, setStep } = useWizardStore();

  const handleNext = () => setStep(step + 1);
  const handleBack = () => setStep(step - 1);

  // Give the visual editor more room without changing step state or submission.
  const containerClass = step === 3 
    ? "max-w-7xl mx-auto transition-all duration-300" 
    : "max-w-4xl mx-auto transition-all duration-300";

  const renderStep = () => {
    switch (step) {
      case 1:
        return connect();
      case 2:
        return <StepRecipients onNext={handleNext} onBack={handleBack} />;
      case 3:
        return <StepEmailDesigner onNext={handleNext} onBack={handleBack} />;
      case 4:
        return senders&&!selected?connect():<StepReviewSend sender={selected} onBack={handleBack} />;
      default:
        // Default to step 1 if the state is somehow invalid
        return connect();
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
