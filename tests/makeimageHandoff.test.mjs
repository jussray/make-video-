import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { verifyMakeImageReceipt, importMakeImageFiles } from '../assets/makeimageHandoff.js';

if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;

const signature=Buffer.from([137,80,78,71,13,10,26,10]);
function crc32(buf){let c=0xffffffff;for(const n of buf){c^=n;for(let i=0;i<8;i++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;}return (c^0xffffffff)>>>0}
function chunk(type,data=Buffer.alloc(0)){const name=Buffer.from(type),out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length,0);name.copy(out,4);data.copy(out,8);out.writeUInt32BE(crc32(Buffer.concat([name,data])),8+data.length);return out}
const ihdr=Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0]);
const idat=deflateSync(Buffer.from([0,255,0,0]));
const png=(...chunks)=>Uint8Array.from(Buffer.concat([signature,...chunks]));
function fixture(input=png(chunk('IHDR',ihdr),chunk('IDAT',idat),chunk('IEND'))) {
  const bytes=input;
  const sha = createHash('sha256').update(bytes).digest('hex');
  const receipt = {
    schema: 'makeimage/local-composite/v1',
    state: 'VERIFIED_LOCAL_RENDER',
    output: { format: 'PNG', sha256: sha, width: 1, height: 1 },
    continuity_fingerprint: 'a'.repeat(64),
    continuity_cookie: { publish_authority: false }
  };
  return { bytes, receipt };
}

test('matching receipt returns source digest and non-authorizing continuity note', async () => {
  const {bytes,receipt} = fixture();
  const result = await verifyMakeImageReceipt(bytes.buffer,receipt);
  assert.equal(result.digest,receipt.output.sha256);
  assert.match(result.continuity,/publication are not verified/);
});

test('rejects changed pixels, unsupported states, mismatched dimensions, and authority', async () => {
  const {bytes,receipt} = fixture();
  const changed = bytes.slice();
  changed[30] ^= 1;
  await assert.rejects(verifyMakeImageReceipt(changed.buffer,receipt),/do not match/);
  await assert.rejects(verifyMakeImageReceipt(bytes.buffer,{...receipt,state:'PUBLISHED'}),/proof format/);
  await assert.rejects(verifyMakeImageReceipt(bytes.buffer,{...receipt,output:{...receipt.output,width:123}}),/dimensions/);
  await assert.rejects(verifyMakeImageReceipt(bytes.buffer,{...receipt,continuity_cookie:{publish_authority:true}}),/proof format/);
});

test('rejects fake PNG headers and malformed receipts without modifying project', async () => {
  const {bytes,receipt} = fixture();
  const invalid = bytes.slice();
  invalid[0] = 0;
  await assert.rejects(verifyMakeImageReceipt(invalid.buffer,receipt),/PNG header/);
  await assert.rejects(verifyMakeImageReceipt(bytes.buffer,{}),/proof format/);
});

test('file adapter checks receipt then invokes original image optimizer', async () => {
  const {bytes,receipt} = fixture();
  const file = { type: 'image/png',size: bytes.length,arrayBuffer: async () => bytes.buffer };
  const proofFile = { size: 800,text: async () => JSON.stringify(receipt) };
  const result = await importMakeImageFiles(file,proofFile,'9:16',async (_image,format) => {
    assert.equal(format,'9:16');
    return 'data:image/jpeg;base64,AAAA';
  },async()=> 'c'.repeat(64));
  assert.equal(result.imageData,'data:image/jpeg;base64,AAAA');
  assert.equal(result.publication_authorized,false);assert.equal(result.release_authorized,false);assert.match(result.continuity,/Legacy byte-only/);
  await assert.rejects(importMakeImageFiles(file,{size:20,text:async()=>'{'}),/valid JSON/);
});

test('new receipts require a real decoded pixel digest before converting a shot', async () => {
  const {bytes,receipt} = fixture();
  receipt.output.pixel_sha256 = 'c'.repeat(64);
  receipt.output.bytes = bytes.length;
  receipt.output.full_decode = true;
  const file = {type:'image/png',size:bytes.length,arrayBuffer:async()=>bytes.buffer};
  const proof = {size:800,text:async()=>JSON.stringify(receipt)};
  let conversions=0;
  const convert=async()=>{conversions++;return 'data:image/jpeg;base64,AAAA';};
  await assert.rejects(importMakeImageFiles(file,proof,'9:16',convert,async()=> 'd'.repeat(64)),/Decoded pixels/);
  assert.equal(conversions,0);
  const result=await importMakeImageFiles(file,proof,'9:16',convert,async()=> 'c'.repeat(64));
  assert.equal(result.pixel_digest_matched,true);
  assert.equal(conversions,1);
  receipt.output.bytes++;
  await assert.rejects(importMakeImageFiles(file,proof,'9:16',convert,async()=> 'c'.repeat(64)),/byte count/);
});

test('contradictory authority/inference/decoding flags and lineage are rejected', async()=> {
  const {bytes,receipt}=fixture();
  for (const value of [
    {...receipt,continuity_cookie:{publish_authority:false,release_authority:true}},
    {...receipt,continuity_cookie:{publish_authority:false,parent:'wrong'}},
    {...receipt,output:{...receipt.output,ai_inference_verified:true}},
    {...receipt,output:{...receipt.output,full_decode:false}},
  ]) await assert.rejects(verifyMakeImageReceipt(bytes.buffer,value),/proof format/);
});
test('animated PNG control chunks and incomplete PNG cannot pass matching byte digest',async()=>{
  const {bytes,receipt}=fixture();
  const ctl=Buffer.alloc(8);ctl.writeUInt32BE(2,0);
  const frame=(seq)=>{const b=Buffer.alloc(26);b.writeUInt32BE(seq,0);b.writeUInt32BE(1,4);b.writeUInt32BE(1,8);b.writeUInt16BE(1,20);b.writeUInt16BE(10,22);return b};
  const seq=Buffer.alloc(4);seq.writeUInt32BE(2);
  const apng=png(chunk('IHDR',ihdr),chunk('acTL',ctl),chunk('fcTL',frame(0)),chunk('IDAT',idat),chunk('fcTL',frame(1)),chunk('fdAT',Buffer.concat([seq,deflateSync(Buffer.from([0,0,0,255]))])),chunk('IEND'));
  const altered={...receipt,output:{...receipt.output,sha256:createHash('sha256').update(apng).digest('hex')}};
  await assert.rejects(verifyMakeImageReceipt(apng.buffer,altered),/animated PNG/);
  const incomplete=bytes.slice(0,33);
  await assert.rejects(verifyMakeImageReceipt(incomplete.buffer,{...receipt,output:{...receipt.output,sha256:createHash('sha256').update(incomplete).digest('hex')}}),/Incomplete PNG/);
});

test('valid CRC parsing rejects tampered CRC, duplicate/malformed IHDR, unknown critical, IDAT split and trailing bytes',async()=>{
 const {bytes}=fixture();const badCRC=bytes.slice();badCRC[29]^=1;
 const cases=[[badCRC,/CRC mismatch/],
 [png(chunk('IHDR',ihdr),chunk('IHDR',ihdr),chunk('IDAT',idat),chunk('IEND')), /Duplicate/],
 [png(chunk('IHDR',Buffer.concat([ihdr,Buffer.from([0])])),chunk('IDAT',idat),chunk('IEND')), /malformed PNG IHDR/],
 [png(chunk('IHDR',ihdr),chunk('ABCD'),chunk('IDAT',idat),chunk('IEND')), /Unknown critical/],
 [png(chunk('IHDR',ihdr),chunk('IDAT',idat.subarray(0,2)),chunk('tEXt',Buffer.from('x')),chunk('IDAT',idat.subarray(2)),chunk('IEND')), /IDAT ordering/],
 [png(chunk('IHDR',ihdr),chunk('IDAT',idat),chunk('PLTE',Buffer.from([0,0,0])),chunk('IEND')), /PLTE ordering/],
 [Uint8Array.from(Buffer.concat([Buffer.from(bytes),Buffer.from([0])])), /trailing bytes/]];
 for(const [input,reason] of cases){const f=fixture(input);await assert.rejects(verifyMakeImageReceipt(f.bytes.buffer,f.receipt),reason);}
});
test('legacy still requires actual opaque full decode before conversion', async()=>{
 const transparentHeader=Buffer.from(ihdr);transparentHeader[9]=6;
 const {bytes,receipt}=fixture(png(chunk('IHDR',transparentHeader),chunk('IDAT',deflateSync(Buffer.from([0,255,0,0,0]))),chunk('IEND')));
 const file={type:'image/png',size:bytes.length,arrayBuffer:async()=>bytes.buffer};
 const proof={size:800,text:async()=>JSON.stringify(receipt)};
 let conversions=0;
 await assert.rejects(importMakeImageFiles(file,proof,'16:9',async()=>{conversions++;return 'data:image/jpeg;base64,AAAA'},async()=>{throw new Error('Decoded pixels must be opaque.')}),/opaque/);
 assert.equal(conversions,0);
});

test('receipt SHA strings do not coerce arrays or other JSON values',async()=>{
  const {bytes,receipt}=fixture();
  await assert.rejects(verifyMakeImageReceipt(bytes.buffer,{...receipt,continuity_fingerprint:[receipt.continuity_fingerprint]}),/proof format/);
  await assert.rejects(verifyMakeImageReceipt(bytes.buffer,{...receipt,output:{...receipt.output,sha256:[receipt.output.sha256]}}),/proof format/);
  await assert.rejects(verifyMakeImageReceipt(bytes.buffer,{...receipt,output:{...receipt.output,pixel_sha256:['c'.repeat(64)],full_decode:true}}),/pixel proof/);
});
