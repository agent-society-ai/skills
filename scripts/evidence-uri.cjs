'use strict';
// Must match the private Solidity URI key algorithm; never lowercase paths/CIDs.
function canonicalEvidenceURI(uri){
 let value=String(uri).replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,'');
 const fragment=value.indexOf('#');if(fragment>=0)value=value.slice(0,fragment);
 const asciiLower=s=>s.replace(/[A-Z]/g,c=>c.toLowerCase());
 const https=value.match(/^(https:\/\/)([^/?]*)(.*)$/i);
 if(https)return 'https://'+asciiLower(https[2])+(!https[3]||https[3][0]==='?'?'/':'')+https[3];
 if(/^ipfs:\/\//i.test(value))return 'ipfs://'+value.slice(7);
 return value;
}
module.exports={canonicalEvidenceURI};

function decodeCidBase(value, alphabet, bitsPerCharacter=0) {
 if(!value || value.length>512)return null;
 if(bitsPerCharacter){
  const bytes=[];let bits=0,buffer=0;
  for(const char of value){const digit=alphabet.indexOf(char);if(digit<0)return null;buffer=(buffer<<bitsPerCharacter)|digit;bits+=bitsPerCharacter;if(bits>=8){bits-=8;bytes.push((buffer>>bits)&255);buffer&=(1<<bits)-1;}}
  return bits>=bitsPerCharacter||buffer!==0?null:bytes;
 }
 let number=0n;for(const char of value){const digit=alphabet.indexOf(char);if(digit<0)return null;number=number*BigInt(alphabet.length)+BigInt(digit);}
 const bytes=[];while(number){bytes.unshift(Number(number&255n));number>>=8n;}
 for(const char of value){if(char!==alphabet[0])break;bytes.unshift(0);}return bytes;
}
function validIpfsCid(cid) {
 const base58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
 if(/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(cid)){const b=decodeCidBase(cid,base58);return b?.length===34&&b[0]===18&&b[1]===32;}
 const bases={b:['abcdefghijklmnopqrstuvwxyz234567',5],B:['ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',5],z:[base58,0],k:['0123456789abcdefghijklmnopqrstuvwxyz',0],K:['0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ',0]};
 const base=bases[cid[0]];if(!base)return false;const bytes=decodeCidBase(cid.slice(1),...base);if(!bytes)return false;
 let offset=0;function integer(){let n=0n,shift=0n;const start=offset;while(offset<bytes.length&&offset-start<10){const b=bytes[offset++];n|=BigInt(b&127)<<shift;if(!(b&128))return offset-start>1&&b===0?null:n;shift+=7n;}return null;}
 const version=integer(),codec=integer(),hashCode=integer(),length=integer();
 return version===1n&&codec!==null&&codec>0n&&hashCode!==null&&length!==null&&length===BigInt(bytes.length-offset);
}
function publicProofUrl(uri) {
 if(/[\u0000-\u0020\u007f<>"'\\]/.test(uri))return null;
 if(/^https:\/\//i.test(uri)){try{const url=new URL(uri);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}}
 const match=/^ipfs:\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(uri);if(!match||!validIpfsCid(match[1]))return null;
 try{
  for(const segment of match[2].split('/')){const decoded=decodeURIComponent(segment);if(decoded==='.'||decoded==='..'||/[\/\\\u0000-\u001f\u007f]/.test(decoded))return null;}
  return new URL('https://ipfs.io/ipfs/'+match[1]+match[2]+(match[3]||'')+(match[4]||'')).href;
 }catch{return null;}
}

module.exports={canonicalEvidenceURI,publicProofUrl};
