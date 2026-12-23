import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMotionScene,sampleMotion,drawMotionLayer} from '../assets/motionLayers.js';
import {newProject,normalizeProject} from '../assets/model.js';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAffX8sgAAAABJRU5ErkJggg==';
const layer={id:'needle',imageData:png,pivotX:.4,pivotY:.5,keyframes:[{event:'start',t:0,x:0,y:0,angle:0},{event:'contact',t:.5,x:0,y:.1,angle:10},{event:'lift',t:1,x:0,y:0,angle:0}]};
const second={id:'ink',imageData:png,pivotX:.4,pivotY:.5,keyframes:[{event:'rest',t:0,x:0,y:0,angle:0,opacity:0},{event:'drop',after:'contact',t:.7,x:0,y:.2,angle:0,opacity:1},{event:'settled',t:1,x:0,y:.2,angle:0,opacity:0,scale:2}]};
const scene={schema:'makevideo/authored-layers/v1',background_is_clean:true,layers:[layer,second]};
const jpeg='data:image/jpeg;base64,AAA=';
test('authored cutout samples independent transforms and causal event ordering',()=>{
 const s=normalizeMotionScene(scene,jpeg);
 assert.equal(s.layers[0].dimensions.width,1);assert.deepEqual(sampleMotion(s.layers[0],.25),{x:0,y:.05,angle:5,scale:1,opacity:1});
 assert.equal(sampleMotion(s.layers[0],.5).angle,10);assert.equal(sampleMotion(s.layers[0],1).angle,0);
 assert.equal(sampleMotion(s.layers[1],.7).opacity,1);
 assert.equal(sampleMotion(s.layers[1],1).scale,2);
 const calls=[];const ctx={save:()=>calls.push('save'),translate:(...x)=>calls.push(x),rotate:x=>calls.push(x),scale:(...x)=>calls.push(x),drawImage:(...x)=>calls.push(x),restore:()=>calls.push('restore')};
 drawMotionLayer(ctx,'needle',s.layers[0],100,200,.5);
 assert.deepEqual(calls,['save',[40,120],10*Math.PI/180,[1,1],['needle',-40,-100,100,200],'restore']);
});
test('rejects unknown, pre-cause and duplicate events, invalid cutouts, and unproved background',()=>{
 assert.throws(()=>normalizeMotionScene({...scene,background_is_clean:false},jpeg));
 assert.throws(()=>normalizeMotionScene(scene,''));
 assert.throws(()=>normalizeMotionScene({...scene,layers:[{...layer,imageData:'https://example.invalid/a.png'}]},jpeg));
 assert.throws(()=>normalizeMotionScene({...scene,layers:[{...layer,keyframes:[layer.keyframes[0],{...layer.keyframes[0],t:1,event:'end'}]}]},jpeg));
 assert.throws(()=>normalizeMotionScene({...scene,layers:[{...layer,keyframes:[layer.keyframes[0],{...layer.keyframes[1],event:'start'},layer.keyframes[2]]}]},jpeg));
 assert.throws(()=>normalizeMotionScene({...scene,layers:[{...layer,keyframes:[layer.keyframes[0],{...layer.keyframes[1],angle:90},layer.keyframes[2]]}]},jpeg));
 for(const after of ['unknown','lift'])assert.throws(()=>normalizeMotionScene({...scene,layers:[layer,{...second,keyframes:[second.keyframes[0],{...second.keyframes[1],after},second.keyframes[2]]}]},jpeg));
});
test('motion scene survives project JSON normalization and legacy model remains unchanged',()=>{
 const plan=newProject();plan.shots[0].imageData=jpeg;plan.shots[0].motion_scene=scene;
 const normalized=normalizeProject(plan);assert.equal(normalized.shots[0].motion_scene.layers[1].keyframes[1].after,'contact');
 assert.equal(normalizeProject(JSON.parse(JSON.stringify(normalized))).shots[0].motion_scene.layers.length,2);
 assert.equal('motion_scene' in normalizeProject(newProject()).shots[0],false);
});
