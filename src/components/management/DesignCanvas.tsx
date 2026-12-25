'use client';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import {
  AlignLeft, ArrowDown, ArrowUp, Code2, Columns2, Copy, GripVertical, Heading, ImageIcon,
  Minus, MousePointer2, MoveVertical, Share2, Trash2, type LucideIcon,
} from 'lucide-react';
import { names, safeUrl, typography, type Kind, type Piece } from '@/lib/management/design';
import { previewDocument } from '@/lib/email-preview';

const icons: Record<Kind, LucideIcon> = {
  heading:Heading, text:AlignLeft, image:ImageIcon, button:MousePointer2, divider:Minus,
  columns:Columns2, spacer:MoveVertical, social:Share2, html:Code2,
};

export function Tile({ type, onAdd }: { type: Kind; onAdd: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id:'new-'+type, data:{ type } });
  const Icon = icons[type];
  return <button type="button" className="rfb-tile" ref={setNodeRef} {...attributes} {...listeners}
    aria-label={'Insert ' + names[type]} onClick={onAdd} data-moving={isDragging}>
    <Icon size={19} aria-hidden />{names[type]}
  </button>;
}

function Face({ block: b }: { block: Piece }) {
  const words = b.content || 'Enter content';
  switch (b.type) {
    case 'heading':
    case 'text': return <span>{words}</span>;
    case 'image': return safeUrl(b.content,true) && b.content.startsWith('data:') ?
      // Local raster data only. Rendering remote content here could fire tracking pixels.
      // eslint-disable-next-line @next/next/no-img-element
      <img alt={b.alt} src={b.content} style={{ width:b.width + '%', borderRadius:b.radius }} /> :
      <span className="rfb-image" style={{ width:b.width + '%', borderRadius:b.radius }}>
        <ImageIcon size={27} />{b.alt || 'Choose an image'}{b.content && <small>External image hidden</small>}
      </span>;
    case 'divider': return <span style={{ display:'block', borderTop:b.height + 'px solid ' + b.accent }} />;
    case 'spacer': return <span style={{ display:'block', height:b.height }} />;
    case 'columns': return <span className="rfb-columns"><span>{words}</span><span>{b.right}</span></span>;
    case 'social': return <u>{words}</u>;
    case 'button': return <span style={{ backgroundColor:b.accent, borderRadius:b.radius, display:'inline-block', padding:'12px 24px' }}>{words}</span>;
    case 'html': return <iframe tabIndex={-1} sandbox="" referrerPolicy="no-referrer" title="Imported HTML"
      srcDoc={previewDocument(b.content)} />;
  }
}

export function Slot({ index }: { index: number }) {
  const { isOver, setNodeRef } = useDroppable({ id:'slot-'+index, data:{ index } });
  return <div ref={setNodeRef} className="rfb-slot" data-over={isOver} />;
}

type Props = {
  block: Piece; index: number; count: number; selected: boolean; select: () => void;
  duplicate: () => void; remove: () => void; move: (position:number) => void;
};
export function CanvasBlock({ block, index, count, selected, select, duplicate, remove, move }: Props) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id:block.id, data:{ index } });
  const label = names[block.type] + ' ' + (index+1);
  return <div className="rfb-piece" data-selected={selected} data-moving={isDragging} ref={setNodeRef}>
    <button className="rfb-face" type="button" aria-label={'Edit ' + label} aria-pressed={selected} onClick={select}
      style={{ ...typography(block), padding:block.padding, backgroundColor:block.background }}>
      <Face block={block} />
    </button>
    <div className="rfb-actions" role="group" aria-label={label + ' actions'}>
      <button type="button" {...attributes} {...listeners} title="Drag to move" aria-label={'Drag ' + label}><GripVertical /></button>
      <button type="button" title="Move up" aria-label={'Move ' + label + ' up'} disabled={index === 0} onClick={() => move(index-1)}><ArrowUp /></button>
      <button type="button" title="Move down" aria-label={'Move ' + label + ' down'} disabled={index === count-1} onClick={() => move(index+1)}><ArrowDown /></button>
      <button type="button" title="Duplicate" aria-label={'Duplicate ' + label} onClick={duplicate}><Copy /></button>
      <button type="button" title="Delete" aria-label={'Delete ' + label} onClick={remove}><Trash2 /></button>
    </div>
  </div>;
}
