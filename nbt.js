'use strict';
// Minimal NBT reader (gzip aware). Long arrays are returned as Uint32Array of little-endian 32-bit words (a contiguous bit stream).
const zlib=require('zlib');
function parse(buf){
  if(buf.length>2&&buf[0]===0x1f&&buf[1]===0x8b)buf=zlib.gunzipSync(buf);
  let p=0;
  const rd={
    1:()=>buf.readInt8(p++),
    2:()=>{const v=buf.readInt16BE(p);p+=2;return v},
    3:()=>{const v=buf.readInt32BE(p);p+=4;return v},
    4:()=>{const v=buf.readBigInt64BE(p);p+=8;return Number(v)},
    5:()=>{const v=buf.readFloatBE(p);p+=4;return v},
    6:()=>{const v=buf.readDoubleBE(p);p+=8;return v},
    7:()=>{const n=buf.readInt32BE(p);p+=4;const v=buf.subarray(p,p+n);p+=n;return v},
    8:()=>{const n=buf.readUInt16BE(p);p+=2;const v=buf.toString('utf8',p,p+n);p+=n;return v},
    9:()=>{const t=buf[p++],n=buf.readInt32BE(p);p+=4;const a=new Array(Math.max(0,n));for(let i=0;i<n;i++)a[i]=rd[t]();return a},
    10:()=>{const o={};for(;;){const t=buf[p++];if(t===0||t===undefined)break;const k=rd[8]();o[k]=rd[t]()}return o},
    11:()=>{const n=buf.readInt32BE(p);p+=4;const a=new Int32Array(n);for(let i=0;i<n;i++){a[i]=buf.readInt32BE(p);p+=4}return a},
    12:()=>{const n=buf.readInt32BE(p);p+=4;const a=new Uint32Array(n*2);for(let i=0;i<n;i++){a[2*i+1]=buf.readUInt32BE(p);a[2*i]=buf.readUInt32BE(p+4);p+=8}return a}
  };
  const t=buf[p++];if(t!==10)throw new Error('This is not a valid NBT / schematic file');
  rd[8]();return rd[10]();
}
module.exports={parse};
