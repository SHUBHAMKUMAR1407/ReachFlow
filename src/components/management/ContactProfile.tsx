'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { ManagementRow } from '@/lib/management/types';

function entries(row?: ManagementRow) {
  return Object.entries(row?.attributes || {}).map(([key, value], index) => ({
    id: index, key, value: String(value ?? ''),
  }));
}

export function CustomFields({ row }: { row?: ManagementRow }) {
  const [fields, setFields] = useState(() => entries(row));
  const values = Object.fromEntries(fields.map(field => [field.key.trim(), field.value]));
  const duplicate = Object.keys(values).length !== fields.length;
  return <fieldset>
    <legend>Custom fields</legend>
    <input type="hidden" name="attributes" value={JSON.stringify(values)} />
    {fields.map((field, index) => <div className="rf-contact-pair" key={field.id}>
      <label>Field name
        <input name="customName" value={field.key} required maxLength={80} pattern="[A-Za-z][A-Za-z0-9_ \-]{0,79}"
          onChange={event => setFields(fields.map(item => item === field ? { ...item, key: event.target.value } : item))} />
      </label>
      <label>Value
        <input value={field.value} maxLength={2000}
          onChange={event => setFields(fields.map(item => item === field ? { ...item, value: event.target.value } : item))} />
      </label>
      <button type="button" className="rf-dash-text-link" aria-label={'Remove field ' + (field.key || index + 1)}
        onClick={() => setFields(fields.filter(item => item !== field))}>Remove</button>
    </div>)}
    {duplicate && <p role="alert" className="rf-manage-error">Give each field a unique name.</p>}
    <button type="button" className="rf-dash-text-link" disabled={fields.length >= 40}
      onClick={() => setFields([...fields, { id: (fields.at(-1)?.id ?? -1) + 1, key: '', value: '' }])}>
      + Add custom field
    </button>
  </fieldset>;
}

export function ContactProfile({ row }: { row: ManagementRow }) {
  const lists = row.lists as { id: string; name: string }[];
  const name = [row.firstName, row.lastName].filter(Boolean).join(' ');
  return <div className="rf-manage-form">
    <h2>{name || String(row.email)}</h2>
    <dl>
      <dt>Email</dt><dd>{String(row.email)}</dd>
      <dt>Subscription</dt><dd>{String(row.suppression)}{row.archivedAt ? ' / Archived' : ''}</dd>
      {['company','jobTitle','phone'].map(key => row[key] ?
        <div key={key} className="contents"><dt>{{ company: 'Company', jobTitle: 'Job title', phone: 'Phone' }[key]}</dt><dd>{String(row[key])}</dd></div> : null)}
      <dt>Lists</dt><dd className="rf-manage-actions">{lists.length ? lists.map(list =>
        <Link key={list.id} href={'/app/contacts?list=' + list.id}>{list.name}</Link>) : 'No lists'}</dd>
      <dt>Tags</dt><dd className="rf-manage-actions">{Array.isArray(row.tags) && row.tags.length ? row.tags.map(tag =>
        <Link key={tag} href={'/app/contacts?tag=' + encodeURIComponent(tag)}>{tag}</Link>) : 'No tags'}</dd>
      {entries(row).map(field => <div className="contents" key={field.id}><dt>{field.key}</dt><dd>{field.value}</dd></div>)}
    </dl>
  </div>;
}
