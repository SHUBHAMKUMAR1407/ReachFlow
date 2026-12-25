import {
  layout, piece, serialize, libraryCategory, type Piece, type Kind,
} from './design';
import type { ComposerData } from './types';
import { starterTemplates } from './starters';

export const categories = ['Welcome','Newsletter','Onboarding','Promotional','Follow-up','Announcement','Transactional'] as const;
export const groups = [libraryCategory,'Header','Footer','Brand element'] as const;
export const sources = ['all','mine','starred','starters','blocks','trash'] as const;
export const sorts = ['recent','oldest','name','reverse'] as const;
export type Source = typeof sources[number];
export type Sort = typeof sorts[number];
export type Template = ComposerData['templates'][number];
export type Card = Template & { starter:boolean; favourite:boolean; updatedAt:string; archived:boolean };
export type Gallery = {
  rows:Card[]; total:number; page:number; pages:number; editable:boolean; canDelete:boolean; canExport?:boolean;
  categories:string[]; mine:number; favourites:number; starters:number; blocks:number;
};
export function isElement(category:string) {
  return groups.some(type => type === category);
}

type Theme = {
  slug:string; name:string; category:typeof categories[number]; subject:string;
  mark:string; kicker:string; title:string; description:string; detail:string;
  action:string; canvas:string; field:string; ink:string; accent:string; contrast:string;
  treatment:'editorial'|'centred'|'ledger';
};

/** Original fictional brands. Links use reserved example destinations. */
const collection:Theme[] = [
  {
    slug:'everyday',name:'A warm introduction',category:'Welcome',mark:'Sunday Studio',kicker:'THE WELCOME EDITION',
    subject:'Welcome to Sunday Studio, {{firstName}}',title:'Good things take a little time.',
    description:'Hi {{firstName}}, welcome to the studio. Each Sunday we send one short exercise for your creative practice.',
    detail:'Your first prompt: look for three shades of the same colour on your next walk.',
    action:'See the first exercise',canvas:'#efeae1',field:'#ffe1ce',ink:'#642e24',accent:'#9b3b21',contrast:'#ffffff',treatment:'centred',
  },
  {
    slug:'dispatch',name:'The monthly digest',category:'Newsletter',mark:'FORM    /    NOTES',kicker:'THE DESIGN LETTER     •     ISSUE 08',
    subject:'Field notes: the quieter side of design',title:'Space to think.',
    description:'This month we look at how designers use white space in print, in rooms and on the web.',
    detail:'01     Inside a one-room studio\n02     The anatomy of a page\n03     A reading list for the weekend',
    action:'Read the issue',canvas:'#e6ebff',field:'#252972',ink:'#ffffff',accent:'#c5fb94',contrast:'#172443',treatment:'editorial',
  },
  {
    slug:'setup',name:'Your first project',category:'Onboarding',mark:'Orbit Works',kicker:'GETTING STARTED     /     01',
    subject:'{{firstName}}, start your first project',title:'Make it yours.',
    description:'Your new workspace is ready. Let’s make a home for the first project at {{company}}.',
    detail:'1. Give your project a name.\n2. Add your first task.\n3. Invite a teammate to join you.',
    action:'Set up my workspace',canvas:'#e7f5ee',field:'#e0f8ec',ink:'#12463b',accent:'#08644b',contrast:'#ffffff',treatment:'ledger',
  },
  {
    slug:'spring',name:'The spring collection',category:'Promotional',mark:'PALETTE & CO.',kicker:'SPRING STUDIO SALE',
    subject:'A little colour for your desk',title:'20% off\nstudio essentials',
    description:'A fresh set of notebooks, planners and desk accessories in our new seasonal colours.',
    detail:'Use code SPRING20 at checkout. Ends Sunday at midnight. One code per order.',
    action:'Shop the collection',canvas:'#fff0ee',field:'#ffe561',ink:'#4b1537',accent:'#88194e',contrast:'#ffffff',treatment:'centred',
  },
  {
    slug:'conversation',name:'After the conversation',category:'Follow-up',mark:'Thread & Line',kicker:'A NOTE FOR {{firstName}}',
    subject:'Picking up our conversation',title:'A few ideas for {{company}}',
    description:'Hello {{firstName}}, thank you for taking the time to meet. I put together a short outline based on the two priorities we discussed.',
    detail:'If a different timeline would work better, reply with a date and I’ll adjust the plan.',
    action:'Review the outline',canvas:'#f2eee8',field:'#fffdfa',ink:'#273649',accent:'#435b80',contrast:'#ffffff',treatment:'editorial',
  },
  {
    slug:'launch',name:'Product release',category:'Announcement',mark:'Shiftline',kicker:'PRODUCT NEWS      /      V.2',
    subject:'New in Shiftline: shared views',title:'One view for the whole team.',
    description:'Share a live project view with your team, including the filters that matter most.',
    detail:'Open any project, choose Share view and invite your collaborators.',
    action:'Explore shared views',canvas:'#e9edf7',field:'#191d38',ink:'#f8f7ff',accent:'#bfb4ff',contrast:'#201943',treatment:'centred',
  },
  {
    slug:'confirmed',name:'Booking confirmation',category:'Transactional',mark:'Harbour House',kicker:'RESERVATION    /    CONFIRMED',
    subject:'Your booking is confirmed, {{firstName}}',title:'You’re all set.',
    description:'Hi {{firstName}}, we have reserved a place for you. Keep this confirmation for your records.',
    detail:'Reservation: {{bookingId}}\nDate: {{bookingDate}}\nGuest: {{firstName}} {{lastName}}',
    action:'View my booking',canvas:'#dceefa',field:'#e2f3ff',ink:'#12395a',accent:'#155889',contrast:'#ffffff',treatment:'ledger',
  },
];

function createStarter(t:Theme):Template {
  const centered = t.treatment === 'centred';
  const align = centered ? 'center' : 'left';
  function block(type:Kind,id:string,content:string,styles:Partial<Piece>): Piece {
    return { ...piece(type,id),content,align,background:t.field,color:t.ink,padding:22,...styles };
  }
  const pieces = [
    block('text','brand',t.mark,{size:20,bold:true,padding:24}),
    block('divider','line','',{accent:t.ink,height:1,padding:0}),
    block('text','edition',t.kicker,{size:12,bold:true,padding:20}),
    block('heading','headline',t.title,{size:centered ? 44 : 38, font:t.treatment === 'editorial' ? 'Georgia' : 'Arial',padding:24}),
    block('text','description',t.description,{size:17,padding:24}),
    block('button','cta',t.action,{link:'https://example.invalid/'+t.slug,accent:t.accent,color:t.contrast,padding:26,radius:centered ? 36 : 5}),
    block('text','detail',t.detail,{background:'#ffffff',color:'#31425d',size:15,padding:26,align:'left'}),
  ];
  if (t.treatment === 'ledger') {
    pieces.splice(5,2,pieces[6],pieces[5]);
    pieces[5] = {...pieces[5],font:'Courier New',bold:true};
  }
  if (t.slug === 'dispatch') {
    pieces.splice(3,0,{ ...piece('columns','masthead'), content:'01     People',right:'02     Places',
      background:t.field,color:t.accent,padding:12,size:16,bold:true });
  }
  if (t.slug === 'launch') {
    pieces.splice(3,0,block('text','release','02.0',{align:'center',size:58,bold:true,color:t.accent,padding:8}));
  }
  if (t.slug === 'conversation') {
    pieces[0] = {...pieces[0],font:'Georgia',bold:false,size:22};
    pieces[3] = {...pieces[3],italic:true};
  }
  const output = serialize({ subject:t.subject,layout:{...layout,paper:t.field,background:t.canvas,preheader:t.description},pieces });
  return { id:'starter-'+t.slug, name:t.name, subject:t.subject, category:t.category, htmlBody:output.html, editorBlocks:output.blocks, revision:1 };
}

export const designs:Template[] = [
  ...collection.map(createStarter),
  ...starterTemplates.map((entry,index) => {
    const output = serialize({subject:entry.subject,layout,pieces:[
      {...piece('html','classic'),content:entry.htmlBody,padding:24},
    ]});
    return {...entry,id:'starter-classic-'+index,editorBlocks:output.blocks,htmlBody:output.html,revision:1};
  }),
];
export function starter(key:string) { return designs.find(item => item.id === key); }
