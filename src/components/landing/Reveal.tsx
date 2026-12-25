'use client';
import { useEffect, useRef, type ReactNode } from 'react';

/** Content is visible without JS. Only offscreen elements opt into a reveal. */
export function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = element.current;
    if (!target || !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (target.getBoundingClientRect().top <= window.innerHeight) return;
    target.dataset.reveal = 'pending';
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { target.dataset.reveal = 'visible'; observer.disconnect(); } }, { threshold: 0.08 });
    observer.observe(target);
    return () => { observer.disconnect(); target.removeAttribute('data-reveal'); };
  }, []);
  return <div ref={element} className={`rf-section-reveal ${className}`}>{children}</div>;
}
