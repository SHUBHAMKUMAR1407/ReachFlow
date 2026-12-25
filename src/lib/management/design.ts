import sanitizeHtml from 'sanitize-html';

/** Serializable visual designs share the existing campaign/template JSON column. */
export const kinds = ['heading','text','image','button','columns','divider','spacer','social','html'] as const;
export type Kind = typeof kinds[number];
export const fonts = ['Arial','Verdana','Georgia','Tahoma','Trebuchet MS','Courier New'] as const;
export const aligns = ['left','center','right'] as const;
export interface Piece {
  id: string;
  type: Kind;
  content: string;
  right: string;
  link: string;
  alt: string;
  color: string;
  background: string;
  accent: string;
  font: typeof fonts[number];
  size: number;
  padding: number;
  height: number;
  width: number;
  radius: number;
  align: typeof aligns[number];
  bold: boolean;
  italic: boolean;
  level: number;
}
export const layout = {
  type: 'layout' as const, version: 1, preheader: '', background: '#f1f5f9', paper: '#ffffff',
  language: 'en', footer: 'You received this email because you are on our mailing list.',
};
export type Design = { subject: string; layout: typeof layout; pieces: Piece[] };
export type EditorValue = { subject: string; html: string; blocks: unknown };
export const unsubscribeTag = '#rf-unsubscribe';
export const libraryCategory = 'Reusable block';
export const baseFields = ['firstName','lastName','email','company','jobTitle'];
export const names: Record<Kind,string> = {
  heading:'Heading', text:'Text', image:'Image', button:'Button', columns:'Columns', divider:'Divider',
  spacer:'Spacer', social:'Social link', html:'HTML',
};

export function piece(type: Kind, id: string): Piece {
  const copy: Record<Kind,string> = {
    heading:'A quick update', text:'Hello {{firstName}},\n\nHere is the latest from our team.',
    image:'', button:'Read more', columns:'First column', divider:'', spacer:'', social:'Follow us', html:'<p>Hello {{firstName}},</p>',
  };
  return {
    id, type, content: copy[type], right: type === 'columns' ? 'Second column' : '', link: '', alt: '',
    color: type === 'button' ? '#ffffff' : '#17233d', background: '#ffffff', accent: type === 'divider' ? '#dce2ee' : '#4f46e5',
    font:'Arial', size:type === 'heading' ? 30 : 16, padding:type === 'spacer' ? 0 : 16,
    height:type === 'divider' ? 1 : 24, width:100, radius:6, align:type === 'button' || type === 'image' ? 'center' : 'left',
    bold:type === 'heading' || type === 'button', italic:false, level:1,
  };
}

export function initialDesign(subject: string, html: string, blocks: unknown): Design {
  if (Array.isArray(blocks) && blocks[0]?.type === 'layout' && blocks[0].version === 1) {
    return { subject, layout: blocks[0], pieces: blocks.slice(1) };
  }
  // Original drafts and custom HTML remain editable without guessing their DOM structure.
  if (!html) return { subject, layout, pieces: [] };
  return { subject, layout: { ...layout, footer:'' }, pieces: [{ ...piece('html','source'), padding:0, content:html }] };
}

// Retain responsive email CSS but reject remote CSS and script-like client extensions.
export function unsafeCss(css:string) {
  return /url\s*\(|@import|expression\s*\(|behavior\s*:|javascript:|vbscript:|image-set\s*\(/i.test(
    css.replace(/\/\*[^]*?\*\//g,'').replace(/\\([0-9a-f]{1,6})\s?/gi,(_,hex:string)=>String.fromCharCode(parseInt(hex,16))),
  );
}

// Imported markup is kept as a code block. Clean it before HTML export as well as on the server.
export function cleanFragment(source: string) {
  return sanitizeHtml(source, {
    // Style elements are raw-text nodes in sanitize-html. textFilter skips them.
    exclusiveFilter: frame => frame.tag === 'style' && unsafeCss(frame.text),
    transformTags: {
      '*':(name,attrs) => {
        if (attrs.style && unsafeCss(attrs.style)) delete attrs.style;
        return {tagName:name,attribs:attrs};
      },
    },
    allowedTags: ['style','div','p','br','span','b','strong','em','i','u','s','h1','h2','h3','h4','ul','ol','li','table','thead','tbody','tfoot','tr','td','th','a','img','hr','blockquote','pre'],
    allowedAttributes: { '*':['class','style','role','align','width','height','bgcolor','valign'],
      img:['src','alt'],a:['href','title'],td:['colspan','rowspan'],table:['cellspacing','cellpadding','border'] },
    allowedSchemes:['https','http','mailto','tel'],allowedSchemesByTag:{ img:['https','http'] },
    allowProtocolRelative:false,allowVulnerableTags:true,
  });
}

export function safeUrl(value: string, image = false) {
  if (image && /^data:image\/(png|gif|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/i.test(value)) return true;
  if (/[\s<>"'{}\\]/.test(value)) return false;
  if (!image && /^(mailto:|tel:).+/i.test(value)) return true;
  try { return /^https?:\/\//i.test(value) && !!new URL(value).hostname; }
  catch { return false; }
}

export function issue(block: Piece): string {
  if (block.type === 'html' && !cleanFragment(block.content).trim()) return 'Add email-safe HTML content';
  if (block.type === 'image') {
    if (!safeUrl(block.content, true)) return 'Add an image URL or upload a small image';
    if (!block.alt.trim()) return 'Describe this image for screen readers';
  }
  if (['button','social'].includes(block.type) && !safeUrl(block.link)) return 'Add a valid link destination';
  if (block.type === 'image' && block.link && !safeUrl(block.link)) return 'Check the image link';
  if (!['image','spacer','divider'].includes(block.type) && !block.content.trim()) return 'Enter block content';
  if (block.type === 'columns' && !block.right.trim()) return 'Enter the second column';
  return '';
}

export function escapeHtml(value: string) {
  return value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
const lines = (value: string) => escapeHtml(value).replace(/\r?\n/g,'<br>');
const table = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
export function typography(b: Piece) {
  return {
    fontFamily: b.font + (b.font === 'Georgia' ? ',serif' : b.font === 'Courier New' ? ',monospace' : ',sans-serif'),
    fontSize: b.size + 'px', color:b.color, fontWeight:b.bold ? 'bold' : 'normal',
    fontStyle:b.italic ? 'italic' : 'normal', lineHeight:1.5, textAlign:b.align,
  };
}

function renderPiece(b: Piece) {
  const font = Object.entries(typography(b)).map(([key,value]) =>
    key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()) + ':' + value).join(';');
  const text = b.type === 'image' || b.type === 'html' ? '' : lines(b.content);
  const href = safeUrl(b.link) ? escapeHtml(b.link) : '';
  const style = `${font};margin:0;overflow-wrap:anywhere`;
  const row = (content: string) => `<tr><td align="${b.align}" bgcolor="${b.background}" style="background-color:${b.background};padding:${b.padding}px;${style}">${content}</td></tr>`;
  switch (b.type) {
    case 'heading': return row(`<h${b.level} style="${style}">${text}</h${b.level}>`);
    case 'text': return row(`<p style="${style}">${text}</p>`);
    case 'image': {
      if (!safeUrl(b.content,true)) return row(lines(b.alt));
      const image = `<img src="${escapeHtml(b.content)}" alt="${escapeHtml(b.alt)}" width="${Math.round((600-2*b.padding)*b.width/100)}" style="width:${b.width}%;max-width:100%;height:auto;vertical-align:middle;border:0;border-radius:${b.radius}px">`;
      return row(href ? `<a href="${href}">${image}</a>` : image);
    }
    case 'social':
    case 'button': {
      const decoration = b.type === 'social' ? 'text-decoration:underline' :
        `display:inline-block;text-decoration:none;background-color:${b.accent};padding:12px 24px;border-radius:${b.radius}px`;
      return row(`<a href="${href}" style="${font};${decoration}">${text}</a>`);
    }
    case 'spacer': return row(`<div style="height:${b.height}px;line-height:${b.height}px;font-size:1px">&nbsp;</div>`);
    case 'divider': return row(`<hr style="border:0;border-top:${b.height}px solid ${b.accent};margin:0">`);
    case 'columns': return row(`<table ${table}><tr>${[text,lines(b.right)].map(cell =>
      `<td class="rf-column" valign="top" width="50%" style="${style};padding:8px;vertical-align:top">${cell}</td>`).join('')}</tr></table>`);
    case 'html': return row(cleanFragment(b.content));
  }
}

export function renderEmail({ layout: settings, pieces, subject }: Design) {
  const preheader = settings.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${escapeHtml(settings.preheader)}</div>` : '';
  const footer = `<tr><td align="center" style="padding:24px 20px;font:13px/1.6 Arial,sans-serif;color:#475569;background-color:#f8fafc">${lines(settings.footer)}${settings.footer ? '<br>' : ''}<a href="${unsubscribeTag}" style="color:#4338ca;text-decoration:underline">Unsubscribe</a></td></tr>`;
  return `<!doctype html><html lang="${escapeHtml(settings.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title>
<style>@media only screen and (max-width:600px){.rf-column{display:block!important;width:auto!important}.rf-wrap{width:100%!important}}</style></head>
<body style="margin:0;padding:0;background-color:${settings.background}">${preheader}<table ${table}><tr><td align="center" bgcolor="${settings.background}" style="padding:16px 0;background-color:${settings.background}">
<table role="presentation" class="rf-wrap" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background-color:${settings.paper}">
${pieces.map(renderPiece).join('\n')}
${footer}</table></td></tr></table></body></html>`;
}

export function serialize(design: Design): EditorValue {
  return { subject: design.subject, html: renderEmail(design), blocks: [design.layout, ...design.pieces] };
}
