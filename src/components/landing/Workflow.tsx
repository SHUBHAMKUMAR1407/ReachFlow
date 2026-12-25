import { ArrowRight, FileUp, MailCheck, MousePointer2, PanelsTopLeft } from 'lucide-react';
import { Reveal } from './Reveal';
const steps = [
  { icon: FileUp, number: '01', title: 'Import your contacts', text: 'Bring your CSV recipients and the personal details that make a message relevant.', detail: 'Your people, your context' },
  { icon: PanelsTopLeft, number: '02', title: 'Create your email campaign', text: 'Design visually or work in HTML. Add personalisation that feels intentional.', detail: 'Create something worth opening' },
  { icon: MailCheck, number: '03', title: 'Send and automate follow-ups', text: 'Connect your provider and configure your sending and follow-up workflow.', detail: 'A considered next step' },
  { icon: MousePointer2, number: '04', title: 'Track and optimise performance', text: 'Review recorded campaign events and status to inform your next conversation.', detail: 'Learn from every connection' },
];
export function Workflow() { return <section id="how-it-works" className="rf-site-section rf-workflow"><div className="rf-site-container"><Reveal><div className="rf-section-heading"><span className="rf-site-eyebrow">From first hello to what&apos;s next</span><h2>A clear path.<br />A personal touch.</h2><p>Four steps to a more connected outreach workflow.</p></div><ol className="rf-workflow-grid">{steps.map(({ icon: Icon, number, title, text, detail }) => <li key={number}><div className="rf-workflow-step-top"><span className="rf-workflow-icon"><Icon size={24} aria-hidden="true" /></span><span>{number}</span><ArrowRight className="rf-workflow-connector" size={19} aria-hidden="true" /></div><h3>{title}</h3><p>{text}</p><small>{detail}</small></li>)}</ol></Reveal></div></section>; }
