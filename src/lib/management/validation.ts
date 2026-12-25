import 'server-only';
import { unsafeCss, cleanFragment, aligns, fonts, kinds, renderEmail, piece, layout, issue, safeUrl, type Piece, type Kind } from './design';
import sanitizeHtml from 'sanitize-html';
import { isUuid } from '@/lib/database/authorization';
import type { Prisma } from '@/generated/prisma/client';
export class ManagementError extends Error {}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ManagementError('Invalid input');
  return value as Record<string, unknown>;
}
export function text(value: unknown, max = 200, required = true): string {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) || (required && !value.trim())) throw new ManagementError('Check required fields and length limits');
  return value.trim();
}
export function id(value: unknown): string { if (typeof value !== 'string' || !isUuid(value)) throw new ManagementError('Invalid record identifier'); return value; }
export function ids(value: unknown, limit = 1000): string[] {
  if (!Array.isArray(value) || value.length > limit) throw new ManagementError('Selection is too large');
  return [...new Set(value.map(id))].sort();
}
export function integer(value: unknown, min = 1, max = 1000000): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new ManagementError('Invalid number'); return value;
}
export function html(value: unknown): string {
  return sanitizeHtml(text(value, 200000, false), {
    allowedTags: ['html','head','body','title','meta','style','div','p','br','span','b','strong','em','i','u','s','h1','h2','h3','h4','ul','ol','li','table','thead','tbody','tfoot','tr','td','th','a','img','hr','blockquote','pre'],
    allowedAttributes: { '*': ['style','class','align','width','height','role'], html: ['lang'], meta: ['charset','name','content'], a: ['href','title'], img: ['src','alt','width','height'], td: ['colspan','rowspan','valign','bgcolor','style'], table: ['cellpadding','cellspacing','border','width','style','role'] },
    allowedSchemes: ['https','http','mailto','tel'], allowedSchemesByTag: { img: ['https','http','data'] }, allowProtocolRelative: false,
    exclusiveFilter: frame => frame.tag === 'style' && unsafeCss(frame.text),
    transformTags: {
      '*':(name,attrs) => {
        if (attrs.style && unsafeCss(attrs.style)) delete attrs.style;
        return {tagName:name,attribs:attrs};
      },
      img(tagName, attribs) {
        if (/^data:/i.test(attribs.src || '') && !safeUrl(attribs.src, true)) delete attribs.src;
        return { tagName, attribs };
      },
      meta(tagName, attribs) {
        return { tagName, attribs: attribs.name === 'viewport' ? attribs : { charset:'utf-8' } };
      },
    },
    // Styles are used by email clients; previews additionally enforce a strict CSP.
    allowVulnerableTags: true,
  });
}
export function attributes(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, cell] of Object.entries(object(value ?? {}))) {
    if (Object.keys(result).length >= 40 || !/^[a-zA-Z][a-zA-Z0-9_ -]{0,79}$/.test(key)) throw new ManagementError('Use up to 40 named custom fields');
    result[key] = text(cell, 2000, false);
  }
  return result;
}
function validDesignEntry(entry: Record<string,unknown>, base: object) {
  if (Object.keys(entry).length !== Object.keys(base).length ||
      Object.entries(base).some(([key,value]) => typeof entry[key] !== typeof value)) {
    throw new ManagementError('Invalid design fields');
  }
  for (const key of ['background','color','accent','paper']) {
    if (Object.hasOwn(entry,key) && !/^#[0-9a-f]{6}$/i.test(String(entry[key]))) throw new ManagementError('Invalid colour');
  }
}

/** Regenerate the sending copy from validated editor state. Older designs retain their stored HTML. */
export function designContent(input: unknown, source: unknown, subject: string, draft = false) {
  if (!Array.isArray(input) || input[0]?.type !== 'layout') {
    return { html: html(source), blocks: blocks(input) };
  }
  if (input.length > 100 || JSON.stringify(input).length > 200000) throw new ManagementError('Design exceeds 99 blocks or 200 KB');
  const header = object(input[0]);
  validDesignEntry(header, layout);
  if (header.version !== 1 || !/^[a-z]{2}(-[A-Z]{2})?$/.test(String(header.language))) throw new ManagementError('Invalid language or version');
  text(header.footer, 500, false);
  text(header.preheader, 160, false);
  const keys = new Set<string>();
  const pieces = input.slice(1).map(raw => {
    const entry = object(raw);
    if (!kinds.includes(entry.type as Kind)) throw new ManagementError('Unknown design block');
    validDesignEntry(entry, { ...piece(entry.type as Kind, '') });
    const b = entry as unknown as Piece;
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(b.id) || keys.has(b.id)) throw new ManagementError('Invalid or duplicate block ID');
    keys.add(b.id);
    if (!fonts.includes(b.font) || !aligns.includes(b.align)) throw new ManagementError('Invalid typography');
    integer(b.padding,0,80);
    integer(b.height,1,200);
    integer(b.width,10,100);
    integer(b.radius,0,50);
    integer(b.size,10,72);
    integer(b.level,1,4);
    text(b.content,200000,false);
    text(b.alt,500,false);
    text(b.link,2048,false);
    text(b.right,20000,false);
    if (b.type === 'image' && /^data:/i.test(b.content) && !safeUrl(b.content,true)) throw new ManagementError('Upload a raster image');
    const problem = issue(b);
    if (problem && !draft) throw new ManagementError(problem);
    return b.type === 'html' ? { ...b, content: cleanFragment(b.content) } : b;
  });
  if (!pieces.length && !draft) throw new ManagementError('Add email content');
  const design = { subject, layout: header as typeof layout, pieces };
  const clean = html(renderEmail(design));
  return { html: clean, blocks: JSON.parse(JSON.stringify([header,...pieces])) as Prisma.InputJsonValue };
}

export function blocks(value: unknown): Prisma.InputJsonValue {
  if (!Array.isArray(value) || value.length > 100 || JSON.stringify(value).length > 200000) throw new ManagementError('Invalid visual design');
  if (value[0]?.type === 'layout') return designContent(value, '', '').blocks;
  // Blocks are opaque editor state; generated HTML is independently sanitised.
  for (const entry of value) {
    const b = object(entry);
    if (!['text','image','button','divider','columns','social'].includes(String(b.type)) || typeof b.id !== 'string' || !b.styles || typeof b.styles !== 'object') throw new ManagementError('Invalid visual block');
    const styles = object(b.styles);
    if (Object.keys(styles).length > 40 || Object.entries(styles).some(([key,cell]) => !/^[a-zA-Z][a-zA-Z0-9]*$/.test(key) || !['string','number'].includes(typeof cell) || String(cell).length > 2000 || /url\s*\(|expression|@import|javascript:|[<>]/i.test(String(cell)))) throw new ManagementError('Invalid visual block styling');
    if (typeof b.content !== 'string' && !Array.isArray(b.content) && (!b.content || typeof b.content !== 'object')) throw new ManagementError('Invalid visual content');
  }
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
export function variablesMissing(content: string, fields: Record<string, unknown>): string[] {
  return [...new Set([...content.matchAll(/\{\{([^{}]+)\}\}/g)].map(match => match[1]))].filter(key => typeof fields[key] !== 'string' || !String(fields[key]).trim());
}
export function csv(rows: unknown[][]): string {
  return '\uFEFF' + rows.map(row => row.map(cell => {
    let value = String(cell ?? '');
    if (/^[\s]*[=+@\-\t\r\n]/.test(value)) value = "'" + value;
    return '"' + value.replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n');
}
