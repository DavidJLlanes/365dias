import { birthday, visitHistory } from '../js/visits.js';
import { complete, dominant, projectRing } from '../js/finale.js';
import { paintCard } from '../js/cards.js';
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
for (const h of [1920,1350,1080]) for (const [width,height] of [[4200,1600],[1200,3000],[999,999]]){
 const draws=[],texts=[];
 const ctx={fillRect(){},drawImage:(...args)=>draws.push(args),fillText:t=>texts.push(t)};
 paintCard(ctx,{width,height},{width:2048,height:682},2028,60,h);
 assert.equal(draws.length,2);
 for(const [img,x,y,w,ht] of draws){assert(x>=0&&y>=0&&x+w<=1080&&y+ht<=h);assert(Math.abs(w/ht-img.width/img.height)<0.02)}
 assert.deepEqual(texts,['365Fotos.es','DÍA   060','29 de febrero de 2028']);
}
console.log('OK: visits, favorites, date validation, private history per year, all 9 card layouts, finale 365/366, dominant colors');
