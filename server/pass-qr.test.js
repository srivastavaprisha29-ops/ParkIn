import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parkingPassQr} from './pass-qr.js';
import {PNG} from 'pngjs';
import jsQR from 'jsqr';
test('QR encodes exact opaque token and rejects invalid input',async()=>{
 const token='A'.repeat(43);
 const url=await parkingPassQr(token);
 assert.ok(url.startsWith('data:image/png;base64,'));
 const png=PNG.sync.read(Buffer.from(url.split(',')[1],'base64'));
 const decoded=jsQR(new Uint8ClampedArray(png.data),png.width,png.height);
 assert.equal(decoded?.data,token);
 await assert.rejects(parkingPassQr('invalid'),TypeError);
});
