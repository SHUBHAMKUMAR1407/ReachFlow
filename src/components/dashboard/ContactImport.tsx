'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Papa from 'papaparse';
import { Upload } from 'lucide-react';

export function ContactImport() {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  function importFile(file: File | undefined) {
    if (!file) return;
    setError(''); setMessage('');
    if (file.size > 262144) { setError('Use a CSV file smaller than 256 KB.'); return; }
    setBusy(true);
    Papa.parse<Record<string, string>>(file, { header: true, skipEmptyLines: 'greedy', transformHeader: header => header.trim(), complete: async result => {
      try {
        if (result.errors.length || result.data.length < 1 || result.data.length > 100) throw new Error('Use a valid CSV with 1–100 rows.');
        const rows = result.data.map(row => {
          const normalized = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));
          return { ...row, email: normalized.email || normalized['email address'] || '', firstName: normalized.firstname || normalized['first name'] || '', lastName: normalized.lastname || normalized['last name'] || '', company: normalized.company || '' };
        });
        const response = await fetch('/api/dashboard/contacts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rows) });
        if (!response.ok) throw new Error('Import failed. Check your permissions, email column and file limits.');
        const value: { imported: number } = await response.json();
        setMessage(`${value.imported} contact rows imported. No emails were sent.`); router.refresh();
      } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Import unavailable'); }
      finally { setBusy(false); if (input.current) input.current.value = ''; }
    }, error: () => { setBusy(false); setError('The CSV file could not be read.'); } });
  }
  return <div className="rf-dash-import"><label htmlFor="contact-csv" className="rf-dash-button rf-dash-button-secondary"><Upload size={15} aria-hidden="true" />{busy ? 'Importing...' : 'Import CSV'}</label><input ref={input} id="contact-csv" type="file" accept=".csv,text/csv" disabled={busy} onChange={event => importFile(event.target.files?.[0])} /><small>Up to 100 rows · email column required · no sending</small>{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}</div>;
}
