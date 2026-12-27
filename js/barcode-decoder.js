// AssetAudit v0.4.9 - browser-independent 1D barcode reader.
// Safari/iOS usually has no enabled BarcodeDetector. Decode frames locally;
// no image, camera frame or barcode is sent to a third-party service.
// Only successful reads (valid parity/check digit or symbology guards) are returned.
import {CODE128_WIDTHS, CODE39_WIDTHS} from './barcode-patterns.js';

const L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
const R = L.map(v=>[...v].map(c=>c==='1'?'0':'1').join(''));
const EAN13_PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
const UPC_E_PARITY_ZERO = ['GGGLLL','GGLGLL','GGLLGL','GGLLLG','GLGGLL','GLLGGL','GLLLGG','GLGLGL','GLGLLG','GLLGLG'];
const ITF_WIDTHS = ['11331','31113','13113','33111','11313','31311','13311','11133','31131','13131'];
const readRuns=(bits,startValue=1)=>{
 const out=[];let value=bits[0],count=1;
 for(let i=1;i<bits.length;i++){
  if(bits[i]===value)count++;
  else{out.push({bit:value,length:count});value=bits[i];count=1;}
 }
 out.push({bit:value,length:count});
 return out;
};
const widths=(runs,i,len)=>runs.slice(i,i+len).map(r=>r.length);
function scoreWidths(runs,i,pattern){
 if(i<0||i+pattern.length>runs.length)return Infinity;
 const expected=typeof pattern==='string'?[...pattern].map(Number):pattern;
 const observed=widths(runs,i,expected.length);
 const modules=expected.reduce((a,b)=>a+b,0);
 const span=observed.reduce((a,b)=>a+b,0);
 if(span<modules*.7)return Infinity;
 const unit=span/modules;
 return observed.reduce((s,w,k)=>s+Math.abs(w-unit*expected[k]),0)/span;
}
const patternRuns = pattern => {
 let prev=pattern[0],count=1;const result=[];
 for(const b of pattern.slice(1)){
  if(b===prev)count++;
  else{result.push(count);count=1;prev=b;}
 }
 result.push(count);return result;
};
const EAN_DIGITS = ['L','G','R'].flatMap((type,i)=>{
 const source=i===0?L:i===1?G:R;
 return source.map((p,d)=>({type,d,runs:patternRuns(p)}));
});
function readDigit(runs,start,types){
 let best=null,score=Infinity;
 for(const item of EAN_DIGITS){
  if(!types.includes(item.type))continue;
  const s=scoreWidths(runs,start,item.runs);
  if(s<score){score=s;best=item;}
 }
 return score<=0.20?best:null;
}
function validCheckDigit(value){
 if(!/^\d+$/.test(value)||value.length<2)return false;
 let total=0;
 for(let i=0;i<value.length-1;i++)total+=Number(value[i])*(((value.length-i)%2===0)?3:1);
 return Number(value.at(-1))===(10-total%10)%10;
}
function readEan(runs,i,kind){
 const leftCount=kind===13?6:4;
 const rightCount=kind===13?6:4;
 const mid=i+3+4*leftCount;
 const right=mid+5;
 const end=right+4*rightCount;
 if(end+3>runs.length||scoreWidths(runs,mid,[1,1,1,1,1])>0.38||scoreWidths(runs,end,[1,1,1])>0.35)return null;
 let parity='',digits='';
 for(let d=0;d<leftCount;d++){
  const read=readDigit(runs,i+3+4*d,kind===13?['L','G']:['L']);
  if(!read)return null;
  parity+=read.type;digits+=read.d;
 }
 for(let d=0;d<rightCount;d++){
  const read=readDigit(runs,right+4*d,['R']);
  if(!read)return null;
  digits+=read.d;
 }
 if(kind===13){
  const leading=EAN13_PARITY.indexOf(parity);
  if(leading<0)return null;
  digits=String(leading)+digits;
 }
 if(!validCheckDigit(digits))return null;
 const isUpc=kind===13&&digits.startsWith('0');
 return {rawValue:isUpc?digits.slice(1):digits,format:isUpc?'upc_a':kind===13?'ean_13':'ean_8'};
}
function expandUpce(ns,d,check){
 const [a,b,c,e,f,g]=[...d];
 let left;
 if('012'.includes(g))left=ns+a+b+g+'0000'+c+e+f;
 else if(g==='3')left=ns+a+b+c+'00000'+e+f;
 else if(g==='4')left=ns+a+b+c+e+'00000'+f;
 else left=ns+a+b+c+e+f+'0000'+g;
 return left+check;
}
function readUpce(runs,i){
 const end=i+3+4*6;
 if(end+6>runs.length||scoreWidths(runs,end,[1,1,1,1,1,1])>0.35)return null;
 let parity='',digits='';
 for(let d=0;d<6;d++){
  const read=readDigit(runs,i+3+4*d,['L','G']);
  if(!read)return null;
  parity+=read.type;digits+=read.d;
 }
 for(let check=0;check<=9;check++){
  for(const ns of ['0','1']){
   const mask=UPC_E_PARITY_ZERO[check];
   const pattern=ns==='0'?mask:[...mask].map(c=>c==='L'?'G':'L').join('');
   if(pattern===parity&&validCheckDigit(expandUpce(ns,digits,String(check))))return {rawValue:ns+digits+check,format:'upc_e'};
  }
 }
 return null;
}
const CODE128 = Object.entries(CODE128_WIDTHS).map(([n,p])=>({code:Number(n),pattern:[...p].map(Number)}));
function bestPattern(runs,i,patterns,limit){
 let best=null,bestScore=limit;
 for(const row of patterns){
  const s=scoreWidths(runs,i,row.pattern);
  if(s<bestScore){best=row;bestScore=s;}
 }
 return best;
}
function code128Text(start,values){
 let mode=start===103?'A':start===104?'B':'C',text='',shift=false;
 for(const code of values){
  if(code===102){continue;} // FNC1: not a product-code character
  // In Code Set C, 96–99 are literal digit pairs, not A/B control codes.
  if(mode==='C'){
   if(code<=99){text+=String(code).padStart(2,'0');continue;}
   if(code===100){mode='B';continue;}
   if(code===101){mode='A';continue;}
   return null;
  }
  if(code===98){shift=true;continue;}
  if(code===99){mode='C';continue;}
  if(mode==='A'&&code===100){mode='B';continue;}
  if(mode==='B'&&code===101){mode='A';continue;}
  if(code>=96){if(code===97||code===96)continue;return null;}
  const target=shift?(mode==='A'?'B':'A'):mode;
  const charCode=target==='B'?code+32:(code<64?code+32:code-64);
  if(charCode<32||charCode>126)return null;
  text+=String.fromCharCode(charCode);shift=false;
 }
 return text.length>=2?text:null;
}
function readCode128(runs,i){
 const start=bestPattern(runs,i,CODE128.filter(p=>p.code>=103&&p.code<=105),0.18);
 if(!start)return null;
 let pos=i+6;const values=[];
 while(pos+7<=runs.length&&values.length<80){
  if(values.length>=3&&scoreWidths(runs,pos,[...CODE128_WIDTHS[106]].map(Number))<0.12){
   const sum=values.slice(0,-1).reduce((a,n,k)=>a+n*(k+1),start.code);
   if(sum%103===values.at(-1)){
    const value=code128Text(start.code,values.slice(0,-1));
    if(value)return {rawValue:value,format:'code_128'};
   }
  }
  const match=bestPattern(runs,pos,CODE128.filter(p=>p.code<106),0.17);
  if(!match)return null;
  values.push(match.code);pos+=6;
 }
 return null;
}
const CODE39 = Object.entries(CODE39_WIDTHS).map(([char,p])=>({char,pattern:[...p].map(Number)}));
function readCode39(runs,i){
 const star=CODE39_WIDTHS['*'].split('').map(Number);
 if(scoreWidths(runs,i,star)>0.22)return null;
 let pos=i+10,text='';
 while(pos+9<=runs.length&&text.length<64){
  const match=bestPattern(runs,pos,CODE39,0.18);
  if(!match)return null;
  if(match.char==='*')return text.length>=2?{rawValue:text,format:'code_39'}:null;
  text+=match.char;
  // Every Code39 character is followed by a one-module white separator.
  if(pos+9>=runs.length||runs[pos+9].bit!==0)return null;
  const unit=runs.slice(pos,pos+9).reduce((a,b)=>a+b.length,0)/15;
  if(runs[pos+9].length>unit*2.2)return null;
  pos+=10;
 }
 return null;
}
function readItf(runs,i){
 if(scoreWidths(runs,i,[1,1,1,1])>0.25)return null;
 let pos=i+4,text='';
 while(pos+3<=runs.length&&text.length<48){
  if(text.length>=6&&text.length%2===0&&scoreWidths(runs,pos,[3,1,1])<0.21){
   return {rawValue:text,format:'itf'};
  }
  if(pos+10>runs.length)return null;
  const bars=[],spaces=[];
  for(let d=0;d<5;d++){bars.push(runs[pos+2*d].length);spaces.push(runs[pos+2*d+1].length);}
  const matchDigit=v=>{
   let best=-1,score=0.24;
   ITF_WIDTHS.forEach((p,d)=>{
    const len=v.reduce((a,b)=>a+b,0),unit=len/9;
    const err=v.reduce((a,n,k)=>a+Math.abs(n-unit*Number(p[k])),0)/len;
    if(err<score){score=err;best=d;}
   });
   return best;
  };
  const a=matchDigit(bars),b=matchDigit(spaces);
  if(a<0||b<0)return null;
  text+=String(a)+b;pos+=10;
 }
 return null;
}
function decodeLine(bits){
 if(bits.length<60)return null;
 const runs=readRuns(bits);
 for(let i=0;i<runs.length-25;i++){
  if(runs[i].bit!==1)continue;
  const before=runs[i-1]?.length||0;
  // Distinguish a genuine guard from a random narrow texture.
  if(scoreWidths(runs,i,[1,1,1])<=0.30){
   const unit=(runs[i].length+runs[i+1].length+runs[i+2].length)/3;
   if(before>=unit*1.5||i===0){
    const ean=readEan(runs,i,13)||readEan(runs,i,8)||readUpce(runs,i);
    if(ean)return ean;
   }
  }
  if(before>=runs[i].length*1.6||i===0){
   const code128=readCode128(runs,i);
   if(code128)return code128;
   const code39=readCode39(runs,i);
   if(code39)return code39;
   const itf=readItf(runs,i);
   if(itf)return itf;
  }
 }
 return null;
}
function thresholdLines(values){
 const histogram=new Uint32Array(256);
 for(const n of values)histogram[n]++;
 let sum=0,low=0,high=255;
 for(let i=0;i<256;i++){sum+=histogram[i];if(sum>=values.length*.01){low=i;break;}}
 sum=0;for(let i=255;i>=0;i--){sum+=histogram[i];if(sum>=values.length*.01){high=i;break;}}
 if(high-low<45)return [];
 return [.43,.55,.67].map(f=>{
  const threshold=low+(high-low)*f;
  return Uint8Array.from(values,n=>n<threshold?1:0);
 });
}
function decodeGrayLine(values){
 for(const bits of thresholdLines(values)){
  const found=decodeLine(bits)||decodeLine(bits.slice().reverse());
  if(found)return found;
 }
 return null;
}
// Exported for deterministic tests and for still images (future attachment scanning).
export function decodeBarcodePixels({data,width,height}){
 if(!data||!width||!height)return null;
 const samples=[.5,.43,.57,.36,.64,.29,.71,.22,.78];
 for(const fraction of samples){
  const y=Math.min(height-1,Math.max(0,Math.floor(height*fraction)));
  const row=new Uint8Array(width);
  for(let x=0;x<width;x++){
   const k=(y*width+x)*4;
   row[x]=(data[k]*77+data[k+1]*150+data[k+2]*29)>>8;
  }
  const found=decodeGrayLine(row);
  if(found)return found;
 }
 // Handle a barcode held at 90 degrees to the phone's video frame.
 for(const fraction of [.5,.4,.6]){
  const x=Math.min(width-1,Math.max(0,Math.floor(width*fraction)));
  const row=new Uint8Array(height);
  for(let y=0;y<height;y++){
   const k=(y*width+x)*4;
   row[y]=(data[k]*77+data[k+1]*150+data[k+2]*29)>>8;
  }
  const found=decodeGrayLine(row);
  if(found)return found;
 }
 return null;
}
// Native decoding remains the primary Android route. Use the local pixel decoder
// only where BarcodeDetector is missing or actually throws; never make native
// Chrome decode every frame twice.
function createNativeDetector(){
 if(typeof globalThis.BarcodeDetector!=='function')return null;
 try{return new globalThis.BarcodeDetector({formats:['ean_13','ean_8','code_128','code_39','upc_a','upc_e','itf']});}
 catch{try{return new globalThis.BarcodeDetector();}catch{return null;}}
}

export function createBarcodeVideoDecoder(){
 let native=createNativeDetector();
 const canvas=document.createElement('canvas');
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 return {
  get engine(){return native?'native':'javascript'},
  async detect(video){
   if(!video||video.readyState<2||!video.videoWidth||!video.videoHeight)return [];
   if(native){
    try{return (await native.detect(video)||[]).filter(row=>row?.rawValue);}
    catch{native=null;} // Experimental API exists but does not work in this browser.
   }
   if(!ctx)return [];
   const scale=Math.min(1,1600/video.videoWidth,1600/video.videoHeight);
   const w=Math.max(1,Math.round(video.videoWidth*scale));
   const h=Math.max(1,Math.round(video.videoHeight*scale));
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
   try{
    ctx.drawImage(video,0,0,w,h);
    const result=decodeBarcodePixels(ctx.getImageData(0,0,w,h));
    return result?[result]:[];
   }catch{return [];} // Interrupted camera/video, Safari may transiently fail a frame.
  }
 };
}

// On iOS an ordinary image-capture input is a useful fallback if Safari cannot
// keep a live camera stream (for example, inside an embedded browser). The image
// stays on the device: no frame is uploaded or sent to a third party.
export async function decodeBarcodePhoto(file){
 if(!file||!file.type?.startsWith('image/'))throw Error('Izvēlies attēla failu.');
 if(file.size>25*1024*1024)throw Error('Attēls ir pārāk liels (maksimums 25 MB).');
 let image=null,objectUrl=null;
 try{
  if(typeof createImageBitmap==='function'){try{image=await createImageBitmap(file);}catch{}}
  if(!image){
   objectUrl=URL.createObjectURL(file);
   image=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('Neizdevās atvērt attēlu.'));img.src=objectUrl;});
  }
  const w0=image.width||image.naturalWidth,h0=image.height||image.naturalHeight;
  if(!w0||!h0)throw Error('Attēls nav izmantojams.');
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw Error('Attēla nolasīšana pārlūkā nav pieejama.');
  const scale=Math.min(1,2000/w0,2000/h0);
  canvas.width=Math.max(1,Math.round(w0*scale));canvas.height=Math.max(1,Math.round(h0*scale));
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const native=createNativeDetector();
  if(native){try{const rows=await native.detect(canvas);if(rows?.[0]?.rawValue)return rows[0].rawValue;}catch{}}
  let found=decodeBarcodePixels(ctx.getImageData(0,0,canvas.width,canvas.height));
  if(!found){
   // A small barcode may become illegible in a full photograph. Try the central
   // crop at higher resolution without interpolating the original pixels.
   const cw=Math.floor(w0*.7),ch=Math.floor(h0*.6);
   const cropScale=Math.min(1,1800/cw,1800/ch);
   canvas.width=Math.max(1,Math.round(cw*cropScale));canvas.height=Math.max(1,Math.round(ch*cropScale));
   ctx.drawImage(image,Math.floor((w0-cw)/2),Math.floor((h0-ch)/2),cw,ch,0,0,canvas.width,canvas.height);
   found=decodeBarcodePixels(ctx.getImageData(0,0,canvas.width,canvas.height));
  }
  return found?.rawValue||null;
 }finally{
  if(typeof image?.close==='function')image.close();
  if(objectUrl)URL.revokeObjectURL(objectUrl);
 }
}
