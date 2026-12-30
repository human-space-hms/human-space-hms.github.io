/* Finds the face, hair top and shoulders. Runs in a worker so that the page never freezes;
   the page can also load it directly when a browser has no usable worker. */
{
const inWorker=typeof document==='undefined';
if(inWorker){self.window=self;importScripts('vision.js')}
const W=1080,H=1920;let face,pose;
async function grab(list,tell){
  const total=list.reduce((a,f)=>a+f[1],0);let got=0,said=-1;
  return Promise.all(list.map(async([url])=>{
    const r=await fetch(url);if(!r.ok)throw Error(url+' '+r.status);
    if(!r.body)return new Uint8Array(await r.arrayBuffer());
    const rd=r.body.getReader(),parts=[];let n=0;
    for(;;){const{done,value}=await rd.read();if(done)break;parts.push(value);n+=value.length;got+=value.length;const p=Math.min(99,Math.round(got/total*100));if(p!==said)tell(said=p)}
    const o=new Uint8Array(n);let p=0;for(const b of parts){o.set(b,p);p+=b.length}return o}));
}
async function init(tell){
  const[wasm,fm,pm]=await grab([['engine.wasm',9574032],['face.task',3758596],['pose.task',5777746]],tell);
  const set={wasmLoaderPath:'engine.js',wasmBinaryPath:URL.createObjectURL(new Blob([wasm],{type:'application/wasm'}))};
  // CPU on purpose: phone GPUs are unreliable for these models
  const make=(K,buf,extra)=>K.createFromOptions(set,{baseOptions:{modelAssetBuffer:buf.slice(),delegate:'CPU'},runningMode:'VIDEO',...extra});
  try{face=await make(Vision.FaceLandmarker,fm,{numFaces:1})}
  catch(e){set.wasmBinaryPath='engine.wasm';face=await make(Vision.FaceLandmarker,fm,{numFaces:1})}
  pose=await make(Vision.PoseLandmarker,pm,{numPoses:1,outputSegmentationMasks:true});
}
function detect(img,stamp,withBody){
  const f=face.detectForVideo(img,stamp).faceLandmarks[0];if(!f)return null;
  const p=i=>[f[i].x*W,f[i].y*H],top=p(10),chin=p(152),a=p(33),b=p(263),F=Math.hypot(top[0]-chin[0],top[1]-chin[1]);
  const dx=b[0]-a[0],dy=b[1]-a[1],up=[(top[0]-chin[0])/F,(top[1]-chin[1])/F],lip=p(13);
  const T={F,up,top,chin,lip,roll:Math.atan2(dy*Math.sign(dx||1),Math.abs(dx)),mouth:Math.hypot(lip[0]-p(14)[0],lip[1]-p(14)[1])/F};
  if(withBody)pose.detectForVideo(img,stamp,r=>{T.body=body(r,T)});
  return T;
}
function body(r,T){
  const l=r.landmarks[0],mk=r.segmentationMasks?.[0],F=T.F,out={crown:null,shoulders:null};if(!l)return out;
  let m=null,mw=0,mh=0;try{if(mk){m=mk.getAsFloat32Array();mw=mk.width;mh=mk.height}}catch(e){}
  const solid=(x,y)=>x>=0&&y>=0&&x<W&&y<H&&m[(y/H*mh|0)*mw+(x/W*mw|0)]>.5;
  if(m&&!solid((T.top[0]+T.chin[0])/2,(T.top[1]+T.chin[1])/2))m=null; // the mask missed the face: don't trust it
  // hair top: climb from the forehead along the head's own axis until the person ends
  if(m){let d=0;while(d<F*.8&&solid(T.top[0]+T.up[0]*d,T.top[1]+T.up[1]*d))d+=F*.02;out.crown=Math.max(.12,Math.min(.8,d/F))}
  // shoulders, relative to the chin so that they ride along between body updates
  const s=[l[11],l[12]].map(q=>({x:q.x*W,y:q.y*H})).sort((a,b)=>a.x-b.x),mid=(s[0].x+s[1].x)/2;
  if(Math.abs(s[1].x-s[0].x)<F*.7)return out; // side view or a poor guess
  out.shoulders=s.map(q=>{const x=q.x+(mid-q.x)*.16;let y=q.y;
    if(m&&solid(x,y)){let d=0;while(d<F*.6&&solid(x,y-d))d+=F*.02;if(d<F*.6)y-=d}else y-=F*.12;
    return{x:(x-T.chin[0])/F,y:(y-T.chin[1])/F}});
  return out;
}
if(inWorker)onmessage=async({data:d})=>{
  try{
    if(d.init){await init(p=>postMessage({pct:p}));postMessage({ready:true})}
    else{const T=detect(d.img,d.stamp,d.body);d.img.close();postMessage({T})}
  }catch(e){if(d.img)postMessage({T:null,err:String(e?.message||e)});else postMessage({fail:String(e?.message||e)})}
};
else window.Tracker={init,detect};
}
