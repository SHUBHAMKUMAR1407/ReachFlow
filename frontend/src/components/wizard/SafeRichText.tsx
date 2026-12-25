'use client';
import { useSyncExternalStore, type CSSProperties } from 'react';
import DOMPurify from 'dompurify';
const subscribe = () => () => {};
export function SafeRichText({ value, style }: { value: string; style?: CSSProperties }) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const clean = mounted ? DOMPurify.sanitize(value.replace(/\n/g, '<br>'), { ALLOWED_TAGS: ['p','br','span','b','strong','em','i','u','s','h1','h2','h3','ul','ol','li'], ALLOWED_ATTR: [] }) : '';
  return <div style={style} dangerouslySetInnerHTML={{ __html: clean }} />;
}
