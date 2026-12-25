'use client';
import { useState } from 'react';
import { previewDocument } from '@/lib/email-preview';
export function EmailPreview({ html, subject }: { html: string; subject: string }) {
  const [mobile, setMobile] = useState(false);
  return <section className="rf-manage-preview"><div className="rf-manage-row"><strong>{subject || 'Subject preview'}</strong><button type="button" className="rf-dash-text-link" onClick={() => setMobile(!mobile)}>{mobile ? 'Desktop preview' : 'Mobile preview'}</button></div><p className="rf-dash-muted">Inert preview. Remote images and tracking requests are blocked.</p><iframe title="Inert email content preview" sandbox="" referrerPolicy="no-referrer" srcDoc={previewDocument(html)} style={{ width: mobile ? 'min(360px, 100%)' : '100%' }} /></section>;
}
