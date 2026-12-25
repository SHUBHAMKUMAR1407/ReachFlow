import sanitizeHtml from 'sanitize-html';
/** Inert email preview: sanitise before SSR too, then sandbox and block network assets. */
export function previewDocument(html: string): string {
  const clean = sanitizeHtml(html, { allowedTags: ['div','p','br','span','b','strong','em','i','u','s','h1','h2','h3','h4','ul','ol','li','table','thead','tbody','tr','td','th','img','hr','blockquote','pre','style'],
    allowedAttributes: { '*':['style','class','align','width','height'], img:['src','alt','width','height'], td:['colspan','rowspan','style'], table:['cellpadding','cellspacing','border','width','style'] },
    allowedSchemes:['data'], allowedSchemesByTag:{img:['data']}, allowVulnerableTags:true,
    transformTags:{a:'span'},
  });
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${clean}</body></html>`;
}
