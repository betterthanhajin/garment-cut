import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectGarment} from '../src/garment.js'
import {fitHeadwear} from '../src/headwear.js'

const berry=[162,32,83,255], gold=[242,190,55,255], paper=[252,251,250,255]
const shape={
 brim:(x,y)=>((x/.57)**2+((y+.04)/.43)**2<=1&&y<.12)?y>.02?gold:berry:
    x*x+((y-.14)/.13)**2<=1?berry:null,
 beret:(x,y)=>((x+.04)/.91)**2+((y+.02+.11*x)/.40)**2<=1?berry:
    Math.abs(x)<.68&&y>=.16&&y<=.41?gold:null,
 bow:(x,y)=>Math.abs(x)<.14&&Math.abs(y)<=.14?gold:
    Math.abs(x)<=.82&&Math.abs(y)<.08+.51*Math.abs(x)?berry:null,
 clip:(x,y)=>x*x+(y/.19)**2<1?Math.abs(x)>.46?gold:berry:null,
}
function sample(kind,transparent=false,w=290,h=182){
 const data=new Uint8ClampedArray(w*h*4), bg=transparent?[12,35,241,0]:paper
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const u=(x-w/2)/(w*.412),v=(y-h/2)/(h*.864)
   data.set(shape[kind]?.(u,v)||bg,4*(y*w+x))
 }
 return {width:w,height:h,data}
}

for(const kind of Object.keys(shape))test('headwear: suggest '+kind+' on opaque and transparent backgrounds',()=>{
 for(const alpha of [false,true]){
   const a=inspectGarment(sample(kind,alpha))
   const fit=fitHeadwear(a)
   assert.equal(fit?.variant,kind)
   assert.match(fit.color,/^#[a-f0-9]{6}$/)
   assert.match(fit.trimColor,/^#[a-f0-9]{6}$/)
   const {width,height,data}=fit.front
   assert.ok(width<=400 && height<=400 && width>80 && height>18)
   assert.equal(data.length,width*height*4)
   // Project only the selected foreground onto opaque fabric, even at corners.
   for(let i=0;i<data.length;i+=4){
     assert.equal(data[i+3],255)
     assert.ok(data[i+2]<=83 && data[i+1]<200,'background in the fitted swatch')
   }
 }
})

test('headwear: bound a large photo, keep a contrasting knot, reject blanks',()=>{
 const fit=fitHeadwear(inspectGarment(sample('bow',false,960,800)))
 assert.equal(fit.variant,'bow')
 assert.equal(fit.color,'#a22053')
 assert.equal(fit.trimColor,'#f2be37')
 assert.equal(Math.max(fit.front.width,fit.front.height),400)
 const {width,height,data}=fit.front
 const center=(Math.floor(width/2)+width*Math.floor(height/2))*4
 assert.deepEqual([...data.slice(center,center+4)],gold)
 assert.equal(fitHeadwear(inspectGarment(sample('blank'))),null)
 assert.equal(fitHeadwear(null),null)
})
