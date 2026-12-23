// Explicitly authored local cutouts, not inferred physics or AI generation.
export const MOTION_SCENE_SCHEMA='makevideo/authored-layers/v1';
export const MAX_LAYER_CHARS=1_400_000;
export const MAX_MOTION_CHARS=2_800_000;
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(v);
function checked(v,min,max,name){
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new Error('Invalid motion '+name+'.');
 return v;
}
export function inspectLayerPng(data){
 if(typeof data!=='string'||data.length>MAX_LAYER_CHARS||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(data))throw new Error('Motion layer must be a bounded local PNG data URL.');
 let bytes;try{bytes=Uint8Array.from(atob(data.slice(data.indexOf(',')+1).slice(0,44)),c=>c.charCodeAt(0));}catch{throw new Error('Invalid motion layer PNG.');}
 const sig=[137,80,78,71,13,10,26,10],view=new DataView(bytes.buffer);
 if(bytes.length<29||!sig.every((v,i)=>bytes[i]===v)||view.getUint32(8)!==13||String.fromCharCode(...bytes.slice(12,16))!=='IHDR'||bytes[24]!==8||![4,6].includes(bytes[25]))throw new Error('Motion layer needs an 8-bit PNG with an alpha channel.');
 const width=view.getUint32(16),height=view.getUint32(20);
 if(!width||!height||width*height>2_000_000)throw new Error('Motion layer dimensions exceed the limit.');return {width,height};
}
export function normalizeMotionScene(input,imageData){
 if(input==null)return null;
 if(!input||typeof input!=='object'||input.schema!==MOTION_SCENE_SCHEMA||input.background_is_clean!==true||!imageData||!Array.isArray(input.layers)||input.layers.length<1||input.layers.length>3)throw new Error('Motion scene requires an authored clean background and 1–3 transparent layers.');
 const ids=new Set(),events=new Map();
 const layers=input.layers.map(layer=>{
  if(!layer||!validId(layer.id)||ids.has(layer.id))throw new Error('Motion layer IDs must be unique.');ids.add(layer.id);
  const dimensions=inspectLayerPng(layer.imageData);
  if(!Array.isArray(layer.keyframes)||layer.keyframes.length<2||layer.keyframes.length>24)throw new Error('Motion layer requires 2–24 authored keyframes.');
  const keyframes=layer.keyframes.map((k,i)=>{
   if(!k||!validId(k.event)||events.has(k.event))throw new Error('Motion event IDs must be unique and valid.');
   const t=checked(k.t,0,1,'time'),x=checked(k.x,-.5,.5,'x'),y=checked(k.y,-.5,.5,'y'),angle=checked(k.angle,-45,45,'angle'),scale=checked(k.scale??1,.1,3,'scale'),opacity=checked(k.opacity??1,0,1,'opacity');
   if(i&&t<=layer.keyframes[i-1].t)throw new Error('Motion keyframes must strictly increase.');
   if(k.after!=null&&!validId(k.after))throw new Error('Invalid preceding motion event.');
   const event={event:k.event,t,x,y,angle,scale,opacity,...(k.after?{after:k.after}:{})};events.set(k.event,event);return event;
  });
  if(keyframes[0].t!==0||keyframes.at(-1).t!==1||!keyframes.some(k=>['x','y','angle','scale','opacity'].some(p=>k[p]!==keyframes[0][p])))throw new Error('Motion layer needs explicit changing transforms from start to end.');
  return {id:layer.id,imageData:layer.imageData,dimensions,pivotX:checked(layer.pivotX,0,1,'pivot x'),pivotY:checked(layer.pivotY,0,1,'pivot y'),keyframes};
 });
 for(const k of events.values())if(k.after&&(!events.has(k.after)||events.get(k.after).t>=k.t))throw new Error('A linked motion event must follow its declared predecessor.');
 if(layers.reduce((n,l)=>n+l.imageData.length,0)>MAX_MOTION_CHARS)throw new Error('Motion scene exceeds the local storage budget.');
 return {schema:MOTION_SCENE_SCHEMA,background_is_clean:true,layers};
}
export function sampleMotion(layer,progress){
 const time=Math.max(0,Math.min(1,progress)),i=layer.keyframes.findIndex(k=>k.t>=time);
 if(i<=0)return layer.keyframes[0];
 const b=layer.keyframes[i],a=layer.keyframes[i-1],u=(time-a.t)/(b.t-a.t);
 return Object.fromEntries(['x','y','angle','scale','opacity'].map(name=>[name,a[name]+(b[name]-a[name])*u]));
}
export function drawMotionLayer(ctx,image,layer,W,H,progress){
 const p=sampleMotion(layer,progress),cx=layer.pivotX*W,cy=layer.pivotY*H;
 ctx.save();ctx.translate(cx+p.x*W,cy+p.y*H);ctx.rotate(p.angle*Math.PI/180);ctx.scale(p.scale,p.scale);ctx.globalAlpha=p.opacity;
 ctx.drawImage(image,-cx,-cy,W,H);ctx.restore();
}
