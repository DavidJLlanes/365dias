import { birthday, visitHistory } from '../js/visits.js';
import { complete, dominant, projectRing } from '../js/finale.js';
import { cardCaption, downloadLayout, frameLayout, fullFrameSize, wallLayout } from '../js/cards.js';
import assert from 'node:assert/strict';
const store=new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)} });
const catalog={manifest:{publishedByDay:{1:1,15:15}},total:365,hasPhoto(day){return !!this.manifest.publishedByDay[day]}};
const first=visitHistory(2027,catalog);
assert.deepEqual(first.newDays(),[]);
first.mark(15);first.toggle(1);
catalog.manifest.publishedByDay[4]=100;
const returning=visitHistory(2027,catalog);
assert.equal(returning.resume(),15);
assert.deepEqual(returning.newDays(),[4]);
assert(returning.favorites.has(1));
assert(!visitHistory(2028,catalog).favorites.has(1));
assert.equal(birthday(2027,2,29),null);
assert.equal(birthday(2028,2,29),60);
assert.equal(birthday(2027,12,31),365);
assert.equal(birthday(2027,4,31),null);
for (const n of [365,366]){
 const full={total:n,hasPhoto:d=>d<=n};
 assert(complete(full));assert(!complete({...full,hasPhoto:d=>d!==n-1}));
 for(const t of [0,2,3.8,5.9,8.5]){
 const frames=projectRing(n,t,390,390,844);
 assert(frames.length>0);
 for(const frame of frames)assert(Object.values(frame).every(Number.isFinite));
 if(t===8.5)assert.equal(frames.length,n);
 }
}
assert.equal(dominant([34,68,200,255,36,68,200,255,0,0,0,255]),'rgb(35,68,200)');
for (const [width,height] of [[4200,1600],[1200,3000],[999,999],[1000,1430]]) {
 const frame=frameLayout({width,height}), p=frame.photo;
 assert(p.x>0&&p.y>0&&p.x+p.w<frame.width&&p.y+p.h<frame.height);
 assert(Math.abs(p.w/p.h-width/height)<0.02);
 for (const h of [1920,1350,1080]) {
  const w=wallLayout(frame,h);
  assert(w.x>=0&&w.y>=0&&w.x+w.w<=1080&&w.y+w.h<=h);
  assert(Math.abs(w.w/w.h-frame.width/frame.height)<0.02);
 }
}
assert.deepEqual(downloadLayout({width:1000,height:1430}),{width:864,height:1230,photo:{x:132,y:132,w:600,h:858}});
{ const {width,height}=fullFrameSize({width:4284,height:5712}); assert.deepEqual([width,height],[6169,8368]); }
assert.equal(cardCaption(2028,60),'29 DE FEBRERO DE 2028   ·   060 / 366');
assert.equal(cardCaption(2027,1),'1 DE ENERO DE 2027   ·   001 / 365');
console.log('OK: visits, favorites, date validation, private history per year, frame and wall layouts, finale 365/366, dominant colors');
