import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';

const $=id=>document.getElementById(id);
const stage=$('stage'),canvas=$('view'),video=$('src'),guide=$('guide'),gctx=guide.getContext('2d');
const q=new URLSearchParams(location.search);
const clamp=THREE.MathUtils.clamp,lerp=THREE.MathUtils.lerp;
const isMobile=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.maxTouchPoints>1&&Math.min(screen.width,screen.height)<900);

/* ---------- state ---------- */
const TIERS={
  high:{msaa:4,dof:24,flare:16,bloomScale:1,maxFlock:320,size:1080},
  mid:{msaa:2,dof:12,flare:12,bloomScale:.75,maxFlock:160,size:1080},
  low:{msaa:2,dof:0,flare:8,bloomScale:.5,maxFlock:60,size:720}
};
const LENSES={
  '24':{f:24,ap:.28,dist:.06,ca:.0016,vig:.42,streak:.45,squash:1},
  '35':{f:35,ap:.55,dist:.03,ca:.0012,vig:.36,streak:.5,squash:1},
  '50':{f:50,ap:.95,dist:.012,ca:.0009,vig:.32,streak:.55,squash:1},
  '85':{f:85,ap:1.5,dist:-.01,ca:.0007,vig:.3,streak:.6,squash:1},
  'ana':{f:42,ap:1.15,dist:.085,ca:.0022,vig:.5,streak:1.9,squash:.55}
};
const LOOKS={
  copper:{sat:1.06,con:1.12,tone:.11,sh:[.40,.50,.56],hi:[.62,.52,.40],exp:1.08},
  teal:{sat:1.12,con:1.16,tone:.17,sh:[.34,.52,.58],hi:[.64,.53,.38],exp:1.05},
  bleach:{sat:.52,con:1.3,tone:.05,sh:[.47,.5,.53],hi:[.53,.51,.47],exp:1.1},
  clean:{sat:1,con:1.02,tone:0,sh:[.5,.5,.5],hi:[.5,.5,.5],exp:1}
};
const S={mode:'demo',tierName:q.get('tier')||'auto',tier:null,lens:'35',look:'copper',bloom:.55,flare:.55,dof:.6,grain:.28,trans:.6,
  count:14,behavior:'auto',aspect:'fill',size:1080,mirror:true,micRec:true,rear:false,guide:false,style:q.get('style')||'swarm',swarmCount:0,swColor:'blue'};
S.tier=TIERS[S.tierName]||(isMobile?TIERS.low:TIERS.high);
S.swarmCount=+(q.get('swarm')||0)||(S.tier===TIERS.high?650:S.tier===TIERS.mid?520:380);
if(q.get('size'))S.size=+q.get('size');else if(isMobile)S.size=720;

const stateEl=$('state'),detailEl=$('detail');
function status(s,d){stateEl.textContent=s;if(d!==undefined)detailEl.textContent=d}
let toastTimer=0;
function toast(msg,ms=4200){const el=$('toast');el.textContent=msg;el.classList.toggle('on',!!msg);clearTimeout(toastTimer);if(msg&&ms)toastTimer=setTimeout(()=>el.classList.remove('on'),ms)}
const boot=(p,m)=>{$('bootBar').style.width=Math.round(p*100)+'%';if(m)$('bootMsg').textContent=m};

/* ---------- renderer ---------- */
let renderer;
try{renderer=new THREE.WebGLRenderer({canvas,antialias:false,alpha:false,powerPreference:'high-performance',preserveDrawingBuffer:false})}
catch(e){boot(0,'This scene needs WebGL 2 with hardware graphics.');throw e}
renderer.setPixelRatio(1);renderer.setClearColor(0x000000,0);
renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.08;
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(38,1,.1,260);
const H0=4.35,FAR=140;                       // half frame height at z=0, depth normaliser
const hemi=new THREE.HemisphereLight(0xffe9dc,0x8f857e,1.1);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffc58f,4.2);sun.position.set(7,2.4,-9);scene.add(sun);     // back rim
const key=new THREE.DirectionalLight(0xffe4cc,1.7);key.position.set(-4,6,6);scene.add(key);
const fill=new THREE.DirectionalLight(0x9fc0e6,.55);fill.position.set(1,-3,5);scene.add(fill);
{const pm=new THREE.PMREMGenerator(renderer);scene.environment=pm.fromScene(new RoomEnvironment(),.04).texture;pm.dispose()}
scene.environmentIntensity=.45;

/* ---------- plate: live footage or procedural dusk sky ---------- */
const frameCanvas=document.createElement('canvas');frameCanvas.width=frameCanvas.height=2;const fctx=frameCanvas.getContext('2d',{alpha:false});
const videoTex=new THREE.CanvasTexture(frameCanvas);videoTex.colorSpace=THREE.SRGBColorSpace;videoTex.minFilter=THREE.LinearFilter;videoTex.magFilter=THREE.LinearFilter;videoTex.generateMipmaps=false;
let lastVideoT=-1,lastPump=0;
function pumpVideo(now){
  if(S.mode==='demo'||video.readyState<2||!video.videoWidth)return;
  if(video.currentTime===lastVideoT&&now-lastPump<200)return;lastVideoT=video.currentTime;lastPump=now;
  const k=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight)),w=Math.round(video.videoWidth*k),h=Math.round(video.videoHeight*k);
  if(frameCanvas.width!==w||frameCanvas.height!==h){frameCanvas.width=w;frameCanvas.height=h;videoTex.dispose()}
  try{fctx.drawImage(video,0,0,w,h);videoTex.needsUpdate=true}catch(e){}
}
const plateU={tVideo:{value:videoTex},uUse:{value:0},uScale:{value:new THREE.Vector2(1,1)},uMirror:{value:0},uTime:{value:0},uAspect:{value:1},uBoost:{value:.55}};
const plate=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({uniforms:plateU,depthTest:false,depthWrite:false,toneMapped:false,
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,1.,1.);}`,
  fragmentShader:`precision highp float;varying vec2 vUv;uniform sampler2D tVideo;uniform float uUse,uMirror,uTime,uAspect,uBoost;uniform vec2 uScale;
  float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
  float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
  float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
  void main(){vec3 c;
   if(uUse>.5){vec2 u=(vUv-.5)*uScale+.5;if(uMirror>.5)u.x=1.-u.x;c=texture2D(tVideo,u).rgb;
     float l=dot(c,vec3(.2126,.7152,.0722));c*=1.+uBoost*smoothstep(.72,1.,l);}
   else{float y=vUv.y;vec3 top=vec3(.035,.055,.11),mid=vec3(.30,.20,.20),hor=vec3(.62,.30,.14),low=vec3(.05,.035,.03);
     c=mix(low,hor,smoothstep(.0,.36,y));c=mix(c,mid,smoothstep(.34,.62,y));c=mix(c,top,smoothstep(.58,1.,y));
     vec2 p=vec2(vUv.x*uAspect,y);float cl=fbm(p*vec2(1.6,5.)+vec2(uTime*.012,0.));
     c=mix(c,c*.55+vec3(.5,.22,.1)*smoothstep(.2,.7,y)*.5,smoothstep(.48,.78,cl)*smoothstep(.25,.6,y));
     vec2 sp=vec2(.74*uAspect,.37);float d=distance(p,sp);
     c+=vec3(1.,.6,.28)*(9.*exp(-d*d*1400.)+.42*exp(-d*d*60.)+.07*exp(-d*3.5));}
   gl_FragColor=vec4(c,0.);}`}));
plate.frustumCulled=false;plate.renderOrder=-10;scene.add(plate);

/* ---------- creature material ---------- */
const maskCanvas=document.createElement('canvas');maskCanvas.width=256;maskCanvas.height=256;const mk=maskCanvas.getContext('2d');
const maskTex=new THREE.CanvasTexture(maskCanvas);maskTex.colorSpace=THREE.NoColorSpace;maskTex.minFilter=THREE.LinearFilter;maskTex.magFilter=THREE.LinearFilter;maskTex.generateMipmaps=false;
const shared={tMask:{value:maskTex},uInvRes:{value:new THREE.Vector2(1,1)},uSunV:{value:new THREE.Vector3(0,0,-1)},uSunCol:{value:new THREE.Color(1,.6,.36)},uTrans:{value:.6},uFar:{value:FAR}};
function creatureMaterial(src){
  const m=src.clone();m.side=THREE.DoubleSide;m.roughness=1;m.metalness=0;m.envMapIntensity=1;if(m.normalScale)m.normalScale.set(1.25,1.25);
  m.onBeforeCompile=sh=>{
    Object.assign(sh.uniforms,shared);
    sh.vertexShader=sh.vertexShader.replace('#include <common>',`#include <common>
attribute vec2 _wing;attribute vec4 flight;varying vec2 vWing;varying float vTone;varying float vDepthN;varying float vBehind;uniform float uFar;
float wingAngle(float a){float beat=sin(flight.x-.7*a);
  return .10+flight.y*(.50*beat+.26*smoothstep(.25,1.,a)*sin(flight.x-1.1))+.035*sin(flight.x*.47+flight.z*6.)*smoothstep(.1,1.,a);}
mat2 rot2(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}`)
    .replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
{float wA=_wing.x;float k=smoothstep(0.,.1,wA);if(k>0.)objectNormal.xy=rot2(sign(position.x)*wingAngle(wA)*k)*objectNormal.xy;}`)
    .replace('#include <begin_vertex>',`#include <begin_vertex>
vWing=_wing;vTone=flight.z;vBehind=flight.w;
{float wA=_wing.x;float k=smoothstep(0.,.1,wA);if(k>0.){vec2 sh=vec2(sign(position.x)*.15,.0);
  transformed.xy=rot2(sign(position.x)*wingAngle(wA)*k)*(position.xy-sh)+sh;
  transformed.y+=.07*flight.y*sin(flight.x-1.0*wA-1.3*_wing.y)*_wing.y*wA;}}`)
    .replace('#include <project_vertex>',`#include <project_vertex>
vDepthN=1.-clamp(-mvPosition.z/uFar,0.,.998);`);
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>
varying vec2 vWing;varying float vTone;varying float vDepthN;varying float vBehind;uniform vec3 uSunV;uniform vec3 uSunCol;uniform float uTrans;uniform sampler2D tMask;uniform vec2 uInvRes;`)
    .replace('#include <color_fragment>',`#include <color_fragment>
if(vBehind>.5&&texture2D(tMask,gl_FragCoord.xy*uInvRes).r>.42)discard;
diffuseColor.rgb*=mix(vec3(.86,.84,.83),vec3(1.12,1.05,.97),vTone);`)
    .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
roughnessFactor=max(roughnessFactor,.58);`)
    .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
{float back=max(dot(-normal,uSunV),0.);float rimv=pow(1.-abs(dot(normal,vec3(0.,0.,1.))),2.);
 totalEmissiveRadiance+=vWing.y*diffuseColor.rgb*uSunCol*uTrans*(.10+1.5*back+.25*rimv);}`)
    .replace('#include <dithering_fragment>',`#include <dithering_fragment>
gl_FragColor.a=vDepthN;`);
  };
  m.customProgramCacheKey=()=>'ptera-v2';
  return m;
}

/* ---------- post chain ---------- */
const DofShader=taps=>({defines:{TAPS:taps},uniforms:{tDiffuse:{value:null},uPx:{value:new THREE.Vector2()},uFocus:{value:10},uAp:{value:.5},uMaxR:{value:14},uFar:{value:FAR},uSquash:{value:1}},
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
  fragmentShader:`precision highp float;varying vec2 vUv;uniform sampler2D tDiffuse;uniform vec2 uPx;uniform float uFocus,uAp,uMaxR,uFar,uSquash;
  float coc(float a){if(a<=0.)return 0.;float d=(1.-a)*uFar;return clamp(abs(d-uFocus)/max(d,.5)*uAp,0.,1.)*uMaxR;}
  void main(){vec4 c0=texture2D(tDiffuse,vUv);float a0=max(max(c0.a,texture2D(tDiffuse,vUv+vec2(uPx.x,0.)).a),max(texture2D(tDiffuse,vUv-vec2(uPx.x,0.)).a,max(texture2D(tDiffuse,vUv+vec2(0.,uPx.y)).a,texture2D(tDiffuse,vUv-vec2(0.,uPx.y)).a)));c0.a=a0;float r0=coc(c0.a);vec3 acc=vec3(0.);float W=0.;
   float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2832;
   for(int i=0;i<TAPS;i++){float fi=float(i)+.5;float r=sqrt(fi/float(TAPS))*uMaxR;float th=fi*2.39996+jit;
     vec2 o=vec2(cos(th)*uSquash,sin(th))*r*uPx;vec4 s=texture2D(tDiffuse,vUv+o);float rs=coc(s.a);
     float behind=(s.a<=c0.a+.0005)?1.:0.;float front=(s.a>0.&&s.a>=c0.a-.0005)?1.:0.;float k=max(step(r,rs)*front,step(r,r0)*behind);
     float rr=max(max(rs,r0*behind),1.5);float w=k*min(1.,(uMaxR*uMaxR)/(rr*rr)/float(TAPS));acc+=s.rgb*w;W+=w;}
   vec3 col=(acc+c0.rgb*max(0.,1.-W))/max(W,1.);gl_FragColor=vec4(col,1.);}`});
const LensShader=taps=>({defines:{TAPS:taps},uniforms:{tDiffuse:{value:null},uAspect:{value:1},uDist:{value:.03},uCA:{value:.001},uVig:{value:.35},uStreak:{value:.5},uTime:{value:0}},
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
  fragmentShader:`precision highp float;varying vec2 vUv;uniform sampler2D tDiffuse;uniform float uAspect,uDist,uCA,uVig,uStreak,uTime;
  vec2 warp(vec2 d,float s){float r2=dot(d*vec2(uAspect,1.),d*vec2(uAspect,1.));float mx=(uAspect*uAspect+1.)*.25;float nrm=uDist>0.?1./(1.+uDist*mx):1.;return .5+d*(1.+uDist*r2)*nrm*s;}
  void main(){vec2 d=vUv-.5;float r=length(d*vec2(min(uAspect,1.6),1.));float e=smoothstep(.05,.75,r);
   vec3 c=vec3(texture2D(tDiffuse,warp(d,1.+uCA*e)).r,texture2D(tDiffuse,warp(d,1.)).g,texture2D(tDiffuse,warp(d,1.-uCA*e)).b);
   if(uStreak>0.){vec3 st=vec3(0.);float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy+uTime*60.,vec2(.06711056,.00583715))))-.5;vec2 base=warp(d,1.);
     for(int i=0;i<TAPS;i++){float t=(float(i)+.5+jit)/float(TAPS)*2.-1.;float w=(1.-abs(t));w*=w;
       vec3 s=texture2D(tDiffuse,base+vec2(t*.34/max(uAspect,.6),0.)).rgb;st+=min(max(s-vec3(1.15),0.),vec3(3.))*w;}
     c+=st/float(TAPS)*uStreak*vec3(.45,.78,1.25);}
   c*=mix(1.,smoothstep(1.02,.28,r*1.18),uVig);
   gl_FragColor=vec4(c,1.);}`});
const capCanvas=document.createElement('canvas');capCanvas.width=capCanvas.height=4;
const capCtx=capCanvas.getContext('2d');
const capTex=new THREE.CanvasTexture(capCanvas);capTex.colorSpace=THREE.NoColorSpace;capTex.minFilter=THREE.LinearFilter;capTex.generateMipmaps=false;capTex.premultiplyAlpha=true;
const FinalShader={uniforms:{tDiffuse:{value:null},tCap:{value:capTex},uCapOn:{value:0},uRes:{value:new THREE.Vector2()},uTime:{value:0},uGrain:{value:.35},uSat:{value:1},uCon:{value:1},uTone:{value:.1},uSh:{value:new THREE.Vector3(.5,.5,.5)},uHi:{value:new THREE.Vector3(.5,.5,.5)}},
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
  fragmentShader:`precision highp float;varying vec2 vUv;uniform sampler2D tDiffuse,tCap;uniform vec2 uRes;uniform float uCapOn,uTime,uGrain,uSat,uCon,uTone;uniform vec3 uSh,uHi;
  float h(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
  void main(){vec3 c=texture2D(tDiffuse,vUv).rgb;float l=dot(c,vec3(.2126,.7152,.0722));
   c=mix(vec3(l),c,uSat);c=(c-.5)*uCon+.5;
   c+=(uSh-.5)*uTone*(1.-smoothstep(0.,.55,l))+(uHi-.5)*uTone*smoothstep(.35,1.,l);
   vec2 gp=floor(vUv*uRes/1.5);float g=h(gp+fract(uTime)*vec2(113.,71.))+h(gp*1.7+fract(uTime*1.3)*vec2(37.,191.))-1.;
   c+=g*uGrain*.11*(1.-.55*l);
   if(uCapOn>.5){vec4 k=texture2D(tCap,vUv);c=c*(1.-k.a)+k.rgb;}
   gl_FragColor=vec4(clamp(c,0.,1.),1.);}`};
let composer,dofPass,bloomPass,lensPass,finalPass,W=2,H=2;
function buildComposer(){
  if(composer){composer.passes.forEach(p=>p.dispose&&p.dispose());composer.renderTarget1.dispose();composer.renderTarget2.dispose()}
  const rt=new THREE.WebGLRenderTarget(W,H,{type:THREE.HalfFloatType,samples:S.tier.msaa,depthBuffer:true});
  composer=new EffectComposer(renderer,rt);composer.setPixelRatio(1);composer.setSize(W,H);
  composer.addPass(new RenderPass(scene,camera));
  dofPass=S.tier.dof?new ShaderPass(DofShader(S.tier.dof)):null;if(dofPass)composer.addPass(dofPass);
  bloomPass=new UnrealBloomPass(new THREE.Vector2(W*S.tier.bloomScale,H*S.tier.bloomScale),.5,.7,.92);composer.addPass(bloomPass);
  lensPass=new ShaderPass(LensShader(S.tier.flare));composer.addPass(lensPass);
  composer.addPass(new OutputPass());
  finalPass=new ShaderPass(FinalShader);finalPass.uniforms.tCap.value=capTex;composer.addPass(finalPass);
  applyLook();
}
function applyLook(){
  const L=LENSES[S.lens],K=LOOKS[S.look];
  const vfov=2*Math.atan(12/L.f)*180/Math.PI;camera.fov=vfov;camera.position.set(0,0,H0/Math.tan(THREE.MathUtils.degToRad(vfov/2)));camera.updateProjectionMatrix();
  if(dofPass){dofPass.uniforms.uAp.value=L.ap*S.dof*1.3;dofPass.uniforms.uMaxR.value=Math.max(2,H*.0065*(.4+S.dof));dofPass.uniforms.uSquash.value=L.squash;dofPass.uniforms.uPx.value.set(1/W,1/H);dofPass.enabled=S.dof>.02}
  bloomPass.strength=S.bloom*.62;bloomPass.radius=.55;bloomPass.threshold=1.0;
  const u=lensPass.uniforms;u.uAspect.value=W/H;u.uDist.value=L.dist;u.uCA.value=L.ca;u.uVig.value=L.vig;u.uStreak.value=L.streak*S.flare*1.6;
  const f=finalPass.uniforms;f.uRes.value.set(W,H);f.uGrain.value=S.grain;f.uSat.value=K.sat;f.uCon.value=K.con;f.uTone.value=K.tone;f.uSh.value.fromArray(K.sh);f.uHi.value.fromArray(K.hi);
  renderer.toneMappingExposure=K.exp;shared.uTrans.value=S.trans*1.4;
  if(S.style==='swarm'){renderer.toneMapping=THREE.NoToneMapping;bloomPass.enabled=false;if(dofPass)dofPass.enabled=false;
    u.uDist.value=0;u.uCA.value=0;u.uStreak.value=0;u.uVig.value=.12;f.uGrain.value=S.grain*.25;f.uSat.value=1.03;f.uCon.value=1.03;f.uTone.value=0;
    const C=swColors[S.swColor]||swColors.blue;swMat.uniforms.uDark.value.set(...C[0]);swMat.uniforms.uLight.value.set(...C[1]);}
  else{renderer.toneMapping=THREE.ACESFilmicToneMapping;bloomPass.enabled=true}
}

/* ---------- frame sizing ---------- */
function frameAspect(){
  if(S.aspect==='9:16')return 9/16;if(S.aspect==='16:9')return 16/9;if(S.aspect==='1:1')return 1;
  if(S.aspect==='clip'&&video.videoWidth)return video.videoWidth/video.videoHeight;
  return stage.clientWidth/Math.max(1,stage.clientHeight);
}
function resize(){
  const sw=stage.clientWidth,sh=stage.clientHeight,a=frameAspect();
  let cw=sw,ch=sw/a;if(ch>sh){ch=sh;cw=sh*a}
  Object.assign(canvas.style,{left:(sw-cw)/2+'px',top:(sh-ch)/2+'px',width:cw+'px',height:ch+'px'});
  Object.assign(guide.style,{left:(sw-cw)/2+'px',top:(sh-ch)/2+'px',width:cw+'px',height:ch+'px'});guide.width=Math.round(cw);guide.height=Math.round(ch);
  const short=S.size,nw=a>=1?Math.round(short*a/2)*2:short,nh=a>=1?short:Math.round(short/a/2)*2;
  let w=nw,h=nh;
  if(S.aspect==='fill'&&!rec){const dpr=Math.min(window.devicePixelRatio||1,2),k=Math.min(1,(short*Math.max(a,1/a))/(Math.max(cw,ch)*dpr));w=Math.round(cw*dpr*k/2)*2;h=Math.round(ch*dpr*k/2)*2}
  if(w===W&&h===H)return;W=Math.max(2,w);H=Math.max(2,h);
  renderer.setSize(W,H,false);camera.aspect=W/H;camera.updateProjectionMatrix();
  plateU.uAspect.value=W/H;shared.uInvRes.value.set(1/W,1/H);{const mh=Math.max(64,Math.round(256*H/W));if(maskCanvas.height!==mh){maskCanvas.height=mh;maskTex.dispose();maskDirty=true}}buildComposer();updatePlateFit();caps.dirty=true;
}
function updatePlateFit(){
  const va=video.videoWidth?video.videoWidth/video.videoHeight:W/H,fa=W/H;
  if(va>fa)plateU.uScale.value.set(fa/va,1);else plateU.uScale.value.set(1,va/fa);
}
window.addEventListener('resize',()=>{if(!rec)resize()});video.addEventListener('resize',()=>{if(!rec)resize();updatePlateFit()});

/* ---------- flock ---------- */
const CAP=320,HERO=6;let hi=null,lo=null;
let seed=251019;const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
const animals=Array.from({length:CAP},(_,i)=>{
  const depth=i===0?2.4:i<4?-3-i*1.9:i<HERO?-9-i*1.2:-12-rnd()*40;
  const scale=i===0?1.6:i<4?1.0+rnd()*.38:.52+rnd()*.9;
  return{depth,scale,phase:rnd()*6.28,rate:(2.3+rnd()*.9)/Math.sqrt(scale),orbit:i===0?2.2:i===1?.37:i===2?3.75:i===3?1.3:i*2.39996,
    rateOrbit:.095+rnd()*.11,radius:.29+rnd()*.58,x:0,y:0,yaw:-.72,bank:0,init:false,tone:rnd(),zNear:-5-rnd()*17,dir:rnd()<.5?-1:1,tilt:.35+rnd()*.55,zr:.6+rnd()*1.2}});
const ORDER=[8,4,12,16,20,6,10,14,18,2,5,9,13,17,0,7,11,15,19,3,1];
const xf=new THREE.Object3D();xf.rotation.order='YXZ';
function batch(geo,mat,cap){
  const g=geo.clone(),flight=new THREE.InstancedBufferAttribute(new Float32Array(cap*4),4);flight.setUsage(THREE.DynamicDrawUsage);g.setAttribute('flight',flight);
  const mesh=new THREE.InstancedMesh(g,mat,cap);mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;mesh.count=0;scene.add(mesh);return{mesh,flight};
}
const pointer={x:0,y:0,gesture:'orbit',last:-1e5};let releaseUntil=0,hands=[],lastTrackAt=-1e5,clock=0,heroDist=10;
const GF={pinch:.32,fist:.55,point:.5,open:1.0,orbit:.8};
function simulate(now,dt){
  clock+=dt;const live=now-lastTrackAt<620?hands:[];const interactive=live.length||now-pointer.last<3800;
  const count=Math.min(S.count,S.tier.maxFlock),asp=camera.aspect,camZ=camera.position.z,tanH=Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
  const H=live.length,sdt=Math.max(dt,.004);
  for(let i=0;i<count;i++){
    const a=animals[i],hero=i===0,t=clock*a.rateOrbit+a.orbit;let px,py,pz,handMode=false,behind=0;
    if(H&&S.behavior==='auto'){
      // live hands: every animal flies a tilted 3D orbit around a palm or a fingertip
      handMode=true;const hd=live[i%H],j=Math.floor(i/H),pts=hd.pts;
      const size=clamp(Math.hypot((pts[9].x-pts[0].x)*asp,pts[9].y-pts[0].y),.1,.7);
      const g=now<releaseUntil?'open':hd.gesture,gf=GF[g]??.8;
      const onPalm=!hero&&(g==='fist'||g==='pinch'||j%5<2);
      const c=g==='pinch'?hd.pinch:onPalm?hd:(hero||g==='point')?pts[8]:hd.tips[j%5];
      const zc=hero?-1.5:a.zNear,hh=(camZ-zc)*tanH,w=clock*a.rateOrbit*7.5*a.dir+a.orbit;
      const R=size*hh*(onPalm?1.25:.5)*(.65+a.radius*.7)*gf;
      px=c.x*hh*asp+Math.cos(w)*R;py=c.y*hh+Math.sin(w)*R*a.tilt+.25*R*Math.sin(w*2.3+a.orbit);pz=zc+Math.sin(w)*R*a.zr;a.zc=zc;
    }else{
      const target=pointer;
      const g=S.behavior==='auto'?(now<releaseUntil?'release':interactive?target.gesture:'orbit'):S.behavior;
      const spread=({gather:.19,pinch:.19,fist:.27,point:.34,follow:.36,release:1.32,open:1.32})[g]??.82;
      const ctr=H?live[i%H]:target,cx=(interactive||H)?ctr.x:0,cy=(interactive||H)?ctr.y:.10,radius=hero?.21:a.radius;
      const tx=cx+Math.cos(t)*radius*spread*(interactive?.89:1.18),ty=cy+Math.sin(t+.53)*radius*spread*.71+(hero?-.065:.08*Math.sin(a.orbit));
      pz=a.depth+Math.sin(t*.8)*.55;const hh=(camZ-pz)*tanH;px=tx*hh*asp;py=ty*hh;
    }
    if(!a.init){a.wx=px;a.wy=py;a.wz=pz;a.vx=a.vy=a.vz=0;a.init=true}
    const ease=1-Math.exp(-dt*(handMode?3.2:interactive?2:.95)),ez=1-Math.exp(-dt*1.6);
    const ox=a.wx,oy=a.wy,oz=a.wz;a.wx+=(px-a.wx)*ease;a.wy+=(py-a.wy)*ease;a.wz+=(pz-a.wz)*ez;
    const kv=1-Math.exp(-dt*6);a.vx+=((a.wx-ox)/sdt-a.vx)*kv;a.vy+=((a.wy-oy)/sdt-a.vy)*kv;a.vz+=((a.wz-oz)/sdt-a.vz)*kv;
    if(handMode&&a.wz<a.zc)behind=1;
    const halfH=(camZ-a.wz)*tanH;xf.position.set(a.wx,a.wy+.055*Math.sin(a.phase),a.wz);
    const sp=Math.hypot(a.vx,a.vy,a.vz);let yawT,pitchT,bankT;
    if(handMode||sp>1.2){const hz=Math.hypot(a.vx,a.vz);yawT=sp>.15?Math.atan2(a.vx,a.vz):a.yaw;pitchT=clamp(-Math.atan2(a.vy,hz+.001)*.75,-.7,.7)}
    else{const dx=(px-a.wx)/(halfH*asp);yawT=hero?-.67+.26*Math.sin(t*.63)+.33*Math.tanh(dx*3):Math.atan2(-Math.sin(t)*.95+dx*.8,.49+.56*Math.cos(t));pitchT=-.10+.07*Math.sin(t+.8)}
    const dyaw=Math.atan2(Math.sin(yawT-a.yaw),Math.cos(yawT-a.yaw)),ky=1-Math.exp(-dt*(handMode?5:1.45));a.yaw+=dyaw*ky;
    bankT=handMode||sp>1.2?clamp(-dyaw*ky/sdt*.4,-1.15,1.15):(hero?.09:.2)*Math.sin(t);
    a.bank+=(bankT-a.bank)*(1-Math.exp(-dt*4));a.pitch=(a.pitch||0)+(pitchT-(a.pitch||0))*(1-Math.exp(-dt*4));
    xf.rotation.set(a.pitch,a.yaw,a.bank,'YXZ');
    xf.scale.setScalar(a.scale*Math.min(1,hero?halfH*asp*.44:1));xf.updateMatrix();
    const B=i<HERO?hi:lo,slot=i<HERO?i:i-HERO;B.mesh.setMatrixAt(slot,xf.matrix);
    // flap hard when climbing or turning, glide when level or descending
    const effort=clamp(.35+a.vy*.22+Math.abs(a.bank)*.5,0,1),cruise=THREE.MathUtils.smoothstep(Math.sin(clock*.48+a.orbit),-.62,.26);
    const glide=handMode||sp>1.2?effort:cruise;a.amp=(a.amp??.5)+(glide-(a.amp??.5))*(1-Math.exp(-dt*3));
    a.phase+=dt*a.rate*(.8+.35*a.amp);B.flight.setXYZW(slot,a.phase,.09+.67*a.amp,a.tone,behind);
    if(hero)heroDist=lerp(heroDist,camZ-a.wz,1-Math.exp(-dt*3));
  }
  hi.mesh.count=Math.min(HERO,count);lo.mesh.count=Math.max(0,count-HERO);
  for(const B of[hi,lo]){B.mesh.instanceMatrix.needsUpdate=true;B.flight.needsUpdate=true}
}

/* ---------- pointer ---------- */
function steer(e){
  if(e.target!==canvas&&e.target!==stage)return;const r=canvas.getBoundingClientRect();
  pointer.x=2*clamp((e.clientX-r.left)/r.width,0,1)-1;pointer.y=1-2*clamp((e.clientY-r.top)/r.height,0,1);pointer.last=performance.now();
}
stage.addEventListener('pointermove',steer);
stage.addEventListener('pointerdown',e=>{if(e.target!==canvas&&e.target!==stage)return;steer(e);releaseUntil=performance.now()+620;closeSheet()});

/* ---------- hand tracking ---------- */
let detector=null,epoch=0,polling=false,prevHands=new Map(),stream=null,clipURL=null,trackerReady=false;
function gestureOf(p){
  const ext=[8,12,16,20].map((tip,i)=>{const pip=[6,10,14,18][i];return Math.hypot(p[tip].x-p[0].x,p[tip].y-p[0].y)>Math.hypot(p[pip].x-p[0].x,p[pip].y-p[0].y)*1.11});
  const pinch=Math.hypot(p[4].x-p[8].x,p[4].y-p[8].y)/(Math.hypot(p[5].x-p[17].x,p[5].y-p[17].y)+1e-6),n=ext.filter(Boolean).length;
  if(pinch<.4)return'pinch';if(n>=3)return'open';if(ext[0]&&n<=2)return'point';if(n===0)return'fist';return'orbit';
}
function toFrame(p){                         // video-normalised point -> frame NDC, honouring cover crop and mirror
  const sc=plateU.uScale.value;let x=(p.x-.5)/sc.x+.5,y=(p.y-.5)/sc.y+.5;if(plateU.uMirror.value>.5)x=1-x;return{x:2*x-1,y:1-2*y};
}
class Euro{constructor(){this.x=null;this.dx=0}
  f(v,dt){if(this.x===null){this.x=v;return v}const al=c=>1/(1+1/(6.2832*c*dt));const dv=(v-this.x)/dt;this.dx+=al(1)*(dv-this.dx);this.x+=al(1.8+3.2*Math.abs(this.dx))*(v-this.x);return this.x}}
const handFilters=new Map();
function onResults(res){
  if(S.mode==='demo')return;const now=performance.now(),tracks=[],used=new Set();
  (res.multiHandLandmarks||[]).slice(0,2).forEach((p,i)=>{
    if(!p||p.length<21)return;
    // the tracker labels hands as if the image were mirrored; we feed the raw frame, so the label is swapped
    const raw=res.multiHandedness?.[i]?.label;let side=raw==='Left'?'Right':raw==='Right'?'Left':(i?'Left':'Right');
    if(used.has(side))side=side==='Right'?'Left':'Right';used.add(side);
    let F=handFilters.get(side);const old=prevHands.get(side);
    if(!F||!old||now-old.ts>450){F=Array.from({length:63},()=>new Euro());handFilters.set(side,F)}
    const dt=old&&now-old.ts<450?Math.max((now-old.ts)/1000,.008):.033;
    const pts=p.map((q,k)=>{const f=toFrame(q);const x=F[2*k].f(f.x,dt),y=F[2*k+1].f(f.y,dt),z=F[42+k].f(-(q.z||0)*2,dt);return{x,y,z,vx:clamp(F[2*k].dx,-8,8),vy:clamp(F[2*k+1].dx,-8,8)}});
    const ids=[0,5,9,13,17],x=ids.reduce((a,k)=>a+pts[k].x,0)/5,y=ids.reduce((a,k)=>a+pts[k].y,0)/5;
    const e={id:side,x,y,tipX:pts[8].x,tipY:pts[8].y,gesture:gestureOf(p),ts:now,pts,tips:[4,8,12,16,20].map(k=>pts[k]),pinch:{x:(pts[4].x+pts[8].x)/2,y:(pts[4].y+pts[8].y)/2},score:res.multiHandedness?.[i]?.score??1};
    tracks.push(e);prevHands.set(side,e);
  });
  for(const[side,old]of prevHands)if(!used.has(side)&&now-old.ts<240)tracks.push(old);   // bridge single dropped frames
  window.__res=(window.__res||0)+1;
  hands=tracks;if(tracks.length)lastTrackAt=now;else if(now-lastTrackAt>240)lastTrackAt=now-700;trackerReady=true;
  status(tracks.length?`${tracks.length} hand${tracks.length===1?'':'s'} · ${tracks.length*21} points`:'No hand in frame',tracks.length?tracks.map(t=>t.id+' '+t.gesture).join(' + '):(S.mode==='clip'?'Flock cruising over your clip':'Show a hand to guide the flock'));
}
async function track(ep){
  if(polling)return;polling=true;
  try{
    if(!detector){if(!window.Hands)throw new Error('tracker missing');
      detector=new window.Hands({locateFile:f=>'vendor/hands/'+f.split('/').pop()});
      detector.setOptions({maxNumHands:2,modelComplexity:1,minDetectionConfidence:.6,minTrackingConfidence:.6});detector.onResults(r=>onResults(r))}
    let prevT=-1,lastMs=-1e9;const gap=isMobile?30:0;
    while(S.mode!=='demo'&&ep===epoch){
      await new Promise(requestAnimationFrame);if(ep!==epoch)break;
      if(video.readyState<2||video.currentTime===prevT||performance.now()-lastMs<gap)continue;
      prevT=video.currentTime;lastMs=performance.now();await detector.send({image:video});
    }
  }catch(e){console.warn('tracker',e);if(ep===epoch){status('Tracker failed','Drag to guide the flock');toast('Hand tracker could not start: '+(e&&e.message||e)+'. Reload the page and try again.',8000)}}
  finally{polling=false;if(ep!==epoch&&S.mode!=='demo')track(epoch)}
}

const BONES=[[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
let guideDirty=false,maskDirty=false,maskStamp=0;
// tracker results describe a frame that is already old: push every point forward along its own velocity
function predicted(hd,now){if(hd._pt===now)return hd._pp;const lead=Math.min(.12,(now-hd.ts)/1000+.045);
  hd._pp=hd.pts.map(q=>({x:q.x+q.vx*lead,y:q.y+q.vy*lead,z:q.z}));hd._pt=now;return hd._pp}
function drawMask(now){
  const live=now-lastTrackAt<620?hands:[];
  if(!live.length||S.mode==='demo'){if(maskDirty){mk.clearRect(0,0,maskCanvas.width,maskCanvas.height);mk.fillStyle='#000';mk.fillRect(0,0,maskCanvas.width,maskCanvas.height);maskTex.needsUpdate=true;maskDirty=false}return}
  maskDirty=true;
  const w=maskCanvas.width,h=maskCanvas.height,X=q=>(q.x*.5+.5)*w,Y=q=>(.5-q.y*.5)*h;
  mk.filter='none';mk.fillStyle='#000';mk.fillRect(0,0,w,h);try{mk.filter='blur(1.5px)'}catch(e){}
  mk.fillStyle=mk.strokeStyle='#fff';mk.lineCap=mk.lineJoin='round';
  for(const hd of live){if(!hd.pts)continue;const P=predicted(hd,now);const d=Math.max(2,Math.hypot(X(P[5])-X(P[9]),Y(P[5])-Y(P[9])));
    mk.beginPath();[0,1,2,5,9,13,17].forEach((k,n)=>n?mk.lineTo(X(P[k]),Y(P[k])):mk.moveTo(X(P[k]),Y(P[k])));mk.closePath();mk.fill();mk.lineWidth=d*.95;mk.stroke();
    for(const[ch,wd]of[[[1,2,3,4],1.15],[[5,6,7,8],1.02],[[9,10,11,12],1.02],[[13,14,15,16],.98],[[17,18,19,20],.86]]){mk.lineWidth=d*wd;mk.beginPath();ch.forEach((k,n)=>n?mk.lineTo(X(P[k]),Y(P[k])):mk.moveTo(X(P[k]),Y(P[k])));mk.stroke()}
    // forearm: continues from the wrist, away from the knuckles
    const wx=X(P[0]),wy=Y(P[0]),kx=(X(P[5])+X(P[17]))/2,ky=(Y(P[5])+Y(P[17]))/2,pw=Math.hypot(X(P[5])-X(P[17]),Y(P[5])-Y(P[17]));
    mk.lineWidth=Math.max(d*2.2,pw*1.05);mk.lineCap='butt';mk.beginPath();mk.moveTo(wx,wy);mk.lineTo(wx+(wx-kx)*2.4,wy+(wy-ky)*2.4);mk.stroke();mk.lineCap='round'}
  mk.filter='none';maskTex.needsUpdate=true;
}
function drawGuide(now){
  const live=now-lastTrackAt<620?hands:[];if(!live.length||!S.guide||S.mode==='demo'){if(guideDirty){gctx.clearRect(0,0,guide.width,guide.height);guideDirty=false}return}
  const w=guide.width,h=guide.height,X=p=>(p.x*.5+.5)*w,Y=p=>(.5-p.y*.5)*h;gctx.clearRect(0,0,w,h);guideDirty=true;
  for(const hd of live){if(!hd.pts)continue;const col=hd.id==='Right'?'#e8a56c':'#9ad6e6';
    gctx.lineWidth=2;gctx.strokeStyle=hd.id==='Right'?'rgba(232,165,108,.75)':'rgba(154,214,230,.75)';gctx.beginPath();
    for(const[a,b]of BONES){gctx.moveTo(X(hd.pts[a]),Y(hd.pts[a]));gctx.lineTo(X(hd.pts[b]),Y(hd.pts[b]))}gctx.stroke();
    hd.pts.forEach((q,k)=>{const tip=k%4===0&&k>0;gctx.fillStyle=tip?'#fff':col;gctx.beginPath();gctx.arc(X(q),Y(q),tip?5.5:3.6,0,6.283);gctx.fill();gctx.strokeStyle='rgba(15,12,10,.8)';gctx.lineWidth=1;gctx.stroke()});
    gctx.font='800 13px Inter,sans-serif';gctx.textAlign='center';gctx.fillStyle='rgba(15,12,10,.75)';const wx=X(hd.pts[0]),wy=Y(hd.pts[0])+24;gctx.beginPath();gctx.roundRect(wx-34,wy-11,68,22,11);gctx.fill();
    gctx.fillStyle=col;gctx.textBaseline='middle';gctx.fillText((hd.id==='Right'?'RIGHT':'LEFT')+' 21',wx,wy+1)}
}
/* ---------- sources ---------- */
function endMode(){
  epoch++;if(rec)stopRec();
  if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}
  video.pause();video.srcObject=null;video.removeAttribute('src');video.load();
  if(clipURL){URL.revokeObjectURL(clipURL);clipURL=null}
  S.mode='demo';hands=[];prevHands.clear();lastTrackAt=-1e5;plateU.uUse.value=0;plateU.uMirror.value=0;
  $('camBtn').classList.remove('on');$('camBtn').textContent='Camera';$('demoBtn').classList.add('on');
}
function demo(){endMode();resize();status('Pointer','Drag to steer, tap to release')}
async function startCamera(){
  if(S.mode==='camera'){demo();return}
  endMode();const ep=epoch;status('Camera','Waiting for permission');
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('no camera api');
    const got=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:S.rear?'environment':'user'},width:{ideal:1280},height:{ideal:720}},audio:false});
    if(ep!==epoch){got.getTracks().forEach(t=>t.stop());return}
    stream=got;video.srcObject=got;video.muted=true;video.loop=false;await video.play();if(ep!==epoch)return;
    S.mode='camera';plateU.uUse.value=1;plateU.uMirror.value=(S.mirror&&!S.rear)?1:0;$('camBtn').classList.add('on');$('camBtn').textContent='Stop camera';$('demoBtn').classList.remove('on');
    resize();updatePlateFit();status('Camera',trackerReady?'Show a hand to guide the flock':'Loading hand tracker, the first time takes a moment');track(ep);
  }catch(e){if(ep===epoch){demo();toast('Camera unavailable. Allow camera access for this site, or load a video.')}}
}
async function loadClip(file){
  if(!file)return;endMode();const ep=epoch;status('Loading video',file.name);
  try{
    clipURL=URL.createObjectURL(file);video.src=clipURL;video.loop=true;video.muted=true;await video.play();if(ep!==epoch)return;
    S.mode='clip';plateU.uUse.value=1;plateU.uMirror.value=0;$('demoBtn').classList.remove('on');
    resize();updatePlateFit();status('Clip','Preparing hand detection');caps.restart();track(ep);
  }catch(e){if(ep===epoch){demo();toast('This clip could not play. Try an H.264 MP4.')}}
}

/* ---------- light match from the plate ---------- */
const meter=document.createElement('canvas');meter.width=12;meter.height=8;const mctx=meter.getContext('2d',{willReadFrequently:true});
const sky=new THREE.Color();let lastMeter=-1e9;const sunV=new THREE.Vector3();
function matchLight(now){
  if(S.mode==='demo'){hemi.color.setHex(0xffe0cc);hemi.intensity=.95;key.intensity=1.5;sun.intensity=4.4;sun.position.set(7,2.2,-9);sun.color.setHex(0xffb878);scene.environmentIntensity=.42}
  else if(now-lastMeter>350&&video.readyState>=2){lastMeter=now;
    try{mctx.drawImage(video,0,0,12,8);const px=mctx.getImageData(0,0,12,8).data,top=[0,0,0];let L=0,R=0;
      for(let i=0;i<96;i++){const j=i*4,l=(.22*px[j]+.7*px[j+1]+.08*px[j+2])/255;if(i%12<6)L+=l;else R+=l;if(i<48)for(let c=0;c<3;c++)top[c]+=px[j+c]/(48*255)}
      const mean=(L+R)/96,grad=(R-L)/48*(plateU.uMirror.value>.5?-1:1);
      sky.setRGB(.5+top[0]*.45,.5+top[1]*.45,.5+top[2]*.45);hemi.color.lerp(sky,.35);hemi.intensity=.45+.6*mean;key.intensity=.6+1.1*mean;
      sun.intensity=2.0+2.4*mean;sun.color.setRGB(1,.72+.2*top[1],.5+.35*top[2]);sun.position.x=lerp(sun.position.x,Math.tanh(grad*6)*8,.25);scene.environmentIntensity=.2+.3*mean;
    }catch(e){}}
  sunV.copy(sun.position).normalize().transformDirection(camera.matrixWorldInverse);shared.uSunV.value.copy(sunV);
  shared.uSunCol.value.copy(sun.color).multiplyScalar(sun.intensity*.2);
}

/* ---------- captions ---------- */
const AR=/[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;
const caps={on:false,src:'text',lang:'ar-EG',style:'clean',fontAr:'IBM Plex Sans Arabic',fontEn:'Inter',size:1,y:.74,dirty:true,
  cues:[],timed:false,t0:performance.now(),manual:-1,words:[],active:-1,lastKey:'',sr:null,srWant:false,micText:'',micAt:0,
  parse(txt){
    txt=(txt||'').replace(/\r/g,'').trim();this.cues=[];
    const ts=s=>{const m=s.trim().match(/(?:(\d+):)?(\d+):(\d+)[.,](\d+)/);return m?(+(m[1]||0))*3600+(+m[2])*60+(+m[3])+(+('0.'+m[4])):0};
    if(/-->/.test(txt)){this.timed=true;
      for(const blk of txt.split(/\n\s*\n/)){const ls=blk.split('\n').filter(l=>l.trim()&&l.trim()!=='WEBVTT');const k=ls.findIndex(l=>l.includes('-->'));if(k<0)continue;
        const[a,b]=ls[k].split('-->');const text=ls.slice(k+1).join(' ').replace(/<[^>]+>/g,'').trim();if(text)this.cues.push({s:ts(a),e:ts(b),text})}}
    else{this.timed=false;let t=0;for(const l of txt.split('\n').map(l=>l.trim()).filter(Boolean)){const d=Math.max(1.2,l.split(/\s+/).length*.42+.5);this.cues.push({s:t,e:t+d,text:l});t+=d+.15}}
    this.manual=-1;this.restart();
  },
  restart(){this.t0=performance.now();this.manual=-1;this.lastKey=''},
  next(){if(!this.cues.length)return;this.manual=(this.manual+1)%this.cues.length;this.t0=performance.now()},
  time(){return(this.timed&&S.mode==='clip')?video.currentTime:(performance.now()-this.t0)/1000},
  update(now){
    let words=[],active=-1;
    if(this.on){
      if(this.src==='mic'){if(now-this.micAt<3200&&this.micText){words=this.micText.split(/\s+/).filter(Boolean).slice(-7);active=words.length-1}}
      else if(this.cues.length){
        let cue=null,p=0;
        if(this.manual>=0){cue=this.cues[this.manual];p=clamp((now-this.t0)/1000/Math.max(.4,cue.e-cue.s),0,1)}
        else{let t=this.time();const end=this.cues[this.cues.length-1].e;if(!this.timed&&end>0)t=t%(end+.6);cue=this.cues.find(c=>t>=c.s&&t<c.e);if(cue)p=(t-cue.s)/Math.max(.2,cue.e-cue.s)}
        if(cue){words=cue.text.split(/\s+/).filter(Boolean);active=Math.min(words.length-1,Math.floor(p*words.length))}
      }
    }
    const key=this.on?words.join(' ')+'|'+active+'|'+this.style+this.fontAr+this.fontEn+this.size+this.y:'';
    if(key!==this.lastKey||this.dirty){this.lastKey=key;this.dirty=false;this.words=words;this.active=active;this.draw()}
    finalPass.uniforms.uCapOn.value=this.on&&words.length?1:0;
  },
  draw(){
    const cw=Math.min(W,1440),chh=Math.round(cw*H/W);if(capCanvas.width!==cw||capCanvas.height!==chh){capCanvas.width=cw;capCanvas.height=chh;capTex.dispose()}
    const c=capCtx;c.clearRect(0,0,cw,chh);const words=this.words;
    if(words.length){
      const text=words.join(' '),rtl=AR.test(text),portrait=chh>cw;
      const px=Math.round((portrait?cw*.074:chh*.07)*this.size),weight=this.fontEn==='Anton'?400:800;
      const upper=this.style==='box'&&!rtl,show=words.map(w=>upper?w.toUpperCase():w);
      c.font=`${weight} ${px}px "${this.fontEn}","${this.fontAr}",sans-serif`;c.textBaseline='middle';c.direction=rtl?'rtl':'ltr';c.textAlign=rtl?'right':'left';c.lineJoin='round';
      const space=c.measureText(' ').width*(this.style==='box'?1.5:1.05),maxW=cw*.86,lines=[[]];let lw=0;
      show.forEach((w,i)=>{const ww=c.measureText(w).width;if(lw&&lw+space+ww>maxW){lines.push([]);lw=0}lines[lines.length-1].push({w,ww,i});lw+=(lw?space:0)+ww});
      const use=lines.length>3?lines.slice(Math.max(0,Math.min(lines.length-3,lines.findIndex(l=>l.some(o=>o.i===this.active))-1))).slice(0,3):lines;
      const lh=px*1.28,y0=chh*this.y-(use.length-1)*lh/2;
      use.forEach((ln,li)=>{
        const tw=ln.reduce((s,o)=>s+o.ww,0)+space*(ln.length-1);let x=rtl?(cw+tw)/2:(cw-tw)/2;const y=y0+li*lh;
        for(const o of ln){const left=rtl?x-o.ww:x,on=o.i===this.active,past=o.i<=this.active;
          if(this.style==='box'&&on){c.fillStyle='#e8a56c';const pad=px*.2;c.beginPath();c.roundRect(left-pad,y-px*.6,o.ww+pad*2,px*1.2,px*.2);c.fill()}
          c.shadowColor='rgba(0,0,0,.55)';c.shadowBlur=px*.28;c.shadowOffsetY=px*.05;
          c.lineWidth=px*.16;c.strokeStyle='rgba(10,8,7,.82)';
          if(!(this.style==='box'&&on))c.strokeText(o.w,x,y);
          c.shadowColor='transparent';
          c.fillStyle=this.style==='box'?(on?'#14100d':'#fff'):this.style==='karaoke'?(past?'#fff':'rgba(255,255,255,.42)'):(on?'#ffd9b0':'#fff');
          c.fillText(o.w,x,y);x+=rtl?-(o.ww+space):(o.ww+space)}
      });
    }
    capTex.needsUpdate=true;
  },
  mic(start){
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;this.srWant=start;
    if(!start){try{this.sr&&this.sr.stop()}catch(e){}return}
    if(!SR){toast('Live mic captions are not supported in this browser. Use typed text or SRT.');setSeg('capSrc','text');this.src='text';return}
    try{this.sr&&this.sr.abort()}catch(e){}
    const r=this.sr=new SR();r.lang=this.lang;r.continuous=true;r.interimResults=true;
    r.onresult=ev=>{let s='';for(let i=ev.resultIndex;i<ev.results.length;i++)s+=ev.results[i][0].transcript+' ';this.micText=s.trim();this.micAt=performance.now()};
    r.onerror=ev=>{if(ev.error==='not-allowed'||ev.error==='service-not-allowed'){this.srWant=false;toast('Microphone permission was blocked. Allow it for this site, or use typed captions.')}};
    r.onend=()=>{if(this.srWant&&this.on&&this.src==='mic')setTimeout(()=>{try{r.start()}catch(e){}},250)};
    try{r.start()}catch(e){}
  }
};

/* ---------- recording ---------- */
let rec=null,audioCtx=null,audioDest=null,clipNode=null,micStream=null,micNode=null;
function pickMime(){return['video/mp4;codecs=avc1.640028,mp4a.40.2','video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(t=>window.MediaRecorder&&MediaRecorder.isTypeSupported(t))}
async function startRec(){
  if(rec)return stopRec();
  if(!window.MediaRecorder||!canvas.captureStream){toast('This browser cannot record the canvas. Use Chrome or a recent Safari.');return}
  try{
    resize();const out=canvas.captureStream(30);
    const wantAudio=S.mode==='clip'||S.micRec;
    if(wantAudio){
      if(!audioCtx){const AC=window.AudioContext||window.webkitAudioContext;audioCtx=new AC();audioDest=audioCtx.createMediaStreamDestination()}
      await audioCtx.resume();
      if(S.mode==='clip'){if(!clipNode){clipNode=audioCtx.createMediaElementSource(video);clipNode.connect(audioDest);clipNode.connect(audioCtx.destination)}video.muted=false;video.loop=false;try{video.currentTime=0}catch(e){}video.play().catch(()=>{});caps.restart()}
      if(S.micRec){try{micStream=await navigator.mediaDevices.getUserMedia({audio:true});micNode=audioCtx.createMediaStreamSource(micStream);micNode.connect(audioDest)}catch(e){toast('Microphone unavailable, recording without it.')}}
      audioDest.stream.getAudioTracks().forEach(t=>out.addTrack(t));
    }
    const mime=pickMime(),bits=Math.round(clamp(W*H*30*.11,5e6,4.2e7));
    const mr=new MediaRecorder(out,{...(mime?{mimeType:mime}:{}),videoBitsPerSecond:bits,audioBitsPerSecond:160000}),chunks=[];
    mr.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data)};
    mr.onstop=()=>{out.getTracks().forEach(t=>t.kind==='video'&&t.stop());
      if(micStream){micStream.getTracks().forEach(t=>t.stop());micStream=null;try{micNode.disconnect()}catch(e){}}
      if(S.mode==='clip'){video.muted=true;video.loop=true;video.play().catch(()=>{})}
      const type=(mr.mimeType||mime||'video/webm').split(';')[0],blob=new Blob(chunks,{type});if(blob.size)offer(blob,type.includes('mp4')?'mp4':'webm');else toast('Nothing was recorded.')};
    mr.onerror=()=>{toast('Recording failed in this browser.');stopRec()};
    mr.start(500);rec={mr,t0:performance.now()};$('recBtn').classList.add('on');$('recTime').hidden=false;document.body.classList.add('recording');
    if(caps.on&&caps.src==='text'&&S.mode!=='clip')caps.restart();
  }catch(e){console.warn(e);toast('Could not start recording. '+(e.message||''));rec=null}
}
function stopRec(){if(!rec)return;const r=rec;rec=null;try{r.mr.state!=='inactive'&&r.mr.stop()}catch(e){}$('recBtn').classList.remove('on');$('recTime').hidden=true;document.body.classList.remove('recording')}
function offer(blob,ext){
  const url=URL.createObjectURL(blob),d=new Date(),p=n=>String(n).padStart(2,'0');
  const name=`hand-swarm-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
  const a=document.createElement('a');a.href=url;a.download=name;a.innerHTML=`<span>${name}</span><span>${(blob.size/1048576).toFixed(1)} MB</span>`;
  $('downloads').prepend(a);window.__lastExport={size:blob.size,type:blob.type,name};
  try{a.click()}catch(e){}
  openSheet('record');toast('Export ready: '+name+'. If it did not download, tap it in the Export panel.',6000);
}
video.addEventListener('ended',()=>{if(rec&&S.mode==='clip')stopRec()});

/* ---------- UI ---------- */
let openTab=null,idleTimer=0;
function openSheet(tab){openTab=tab;$('sheet').hidden=false;document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('on',p.dataset.panel===tab));document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab));wake()}
function closeSheet(){if(!openTab)return;openTab=null;$('sheet').hidden=true;document.querySelectorAll('.tabs button').forEach(b=>b.classList.remove('on'))}
function wake(){document.body.classList.remove('idle');clearTimeout(idleTimer);idleTimer=setTimeout(()=>{if(!openTab)document.body.classList.add('idle')},3800)}
['pointermove','pointerdown','keydown','touchstart'].forEach(ev=>window.addEventListener(ev,wake,{passive:true}));
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>openTab===b.dataset.tab?closeSheet():openSheet(b.dataset.tab));
function setSeg(id,v){$(id).querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.v===v))}
function seg(id,fn){$(id).addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;setSeg(id,b.dataset.v);fn(b.dataset.v)})}
const pct=id=>+$(id).value/100;
seg('behavior',v=>S.behavior=v);
seg('lens',v=>{S.lens=v;applyLook()});seg('look',v=>{S.look=v;applyLook()});
seg('aspect',v=>{S.aspect=v;resize()});seg('size',v=>{S.size=+v;if(+v>1080&&S.tier!==TIERS.high)toast('4K is heavy on this device. Expect a lower frame rate.');resize()});
seg('capSrc',v=>{caps.src=v;caps.mic(v==='mic'&&caps.on);caps.dirty=true});
seg('capLang',v=>{caps.lang=v;if(caps.src==='mic'&&caps.on)caps.mic(true)});
seg('capStyle',v=>{caps.style=v;caps.dirty=true});
$('count').max=S.tier.maxFlock;
$('count').oninput=e=>{const v=+e.target.value;if(S.style==='swarm')S.swarmCount=v;else S.count=v;$('countOut').textContent=v};
seg('style',v=>setStyle(v));seg('swColor',v=>{S.swColor=v;applyLook()});
$('trans').oninput=()=>{S.trans=pct('trans');applyLook()};
for(const k of['bloom','flare','dof','grain'])$(k).oninput=()=>{S[k]=pct(k);applyLook()};
$('tier').value=S.tierName;$('tier').onchange=e=>setTier(e.target.value);
$('mirror').onchange=e=>{S.mirror=e.target.checked;if(S.mode==='camera')plateU.uMirror.value=(S.mirror&&!S.rear)?1:0};
$('rear').checked=S.rear;$('rear').onchange=e=>{S.rear=e.target.checked;if(S.mode==='camera'){S.mode='x';startCamera()}};
$('guideOn').onchange=e=>{S.guide=e.target.checked};
$('micRec').checked=S.micRec;$('guideOn').checked=S.guide;$('micRec').onchange=e=>S.micRec=e.target.checked;
$('camBtn').onclick=startCamera;$('demoBtn').onclick=demo;$('clipInput').onchange=e=>{loadClip(e.target.files[0]);e.target.value=''};
$('capOn').onchange=e=>{caps.on=e.target.checked;if(caps.on&&!caps.cues.length&&caps.src==='text'){if(!$('capText').value)$('capText').value=caps.lang==='ar-EG'?'السرب بيتبع إيدك\nافتح كفك وسيبهم يطيروا':'The flock follows your hand\nOpen your palm and let them go';caps.parse($('capText').value)}caps.mic(caps.on&&caps.src==='mic');caps.restart();caps.dirty=true};
$('capText').oninput=e=>caps.parse(e.target.value);
$('srtInput').onchange=async e=>{const f=e.target.files[0];if(!f)return;const t=await f.text();$('capText').value=t;caps.parse(t);e.target.value='';toast(caps.cues.length+' caption lines loaded')};
$('capPlay').onclick=()=>caps.restart();$('capNext').onclick=()=>caps.next();
$('fontAr').onchange=e=>{caps.fontAr=e.target.value;caps.dirty=true};$('fontEn').onchange=e=>{caps.fontEn=e.target.value;caps.dirty=true};
$('capSize').oninput=e=>{caps.size=+e.target.value/100;caps.dirty=true};$('capY').oninput=e=>{caps.y=+e.target.value/100;caps.dirty=true};
$('recBtn').onclick=startRec;
function setTier(name){S.tierName=name;S.tier=TIERS[name]||(isMobile?TIERS.low:TIERS.high);$('count').max=S.tier.maxFlock;if(S.count>S.tier.maxFlock){S.count=S.tier.maxFlock;$('count').value=S.count;$('countOut').textContent=S.count}buildComposer()}
function toggleFs(){
  const d=document,el=d.documentElement,on=d.fullscreenElement||d.webkitFullscreenElement;
  if(on){(d.exitFullscreen||d.webkitExitFullscreen).call(d);return}
  const req=el.requestFullscreen||el.webkitRequestFullscreen;
  if(req){try{const p=req.call(el,{navigationUI:'hide'});if(p&&p.catch)p.catch(()=>cleanMode())}catch(e){cleanMode()}}else cleanMode();
}
function cleanMode(){const on=document.body.classList.toggle('clean');if(on)toast('Controls hidden. Tap twice to bring them back. For true full screen on iPhone, use Share then Add to Home Screen.',5200)}
$('fsBtn').onclick=toggleFs;
let lastTap=0;stage.addEventListener('pointerup',e=>{if(!document.body.classList.contains('clean'))return;const n=performance.now();if(n-lastTap<350)document.body.classList.remove('clean');lastTap=n});
window.addEventListener('keydown',e=>{
  if(e.target.closest&&e.target.closest('textarea,select,input'))return;const k=e.key.toLowerCase();
  if(k==='f')toggleFs();else if(k==='r')startRec();else if(k==='h')document.body.classList.toggle('clean');else if(e.code==='Space'){releaseUntil=performance.now()+620;e.preventDefault()}else if(k==='n')caps.next();
});
document.fonts&&document.fonts.addEventListener&&document.fonts.addEventListener('loadingdone',()=>caps.dirty=true);


/* ---------- swarm: hundreds of small flyers streaming in ribbons around the hands ---------- */
function miniFlyerGeometry(){
  const P=[],A=[];const tri=(a,b,c,wa,wb,wc)=>{P.push(...a,...b,...c);A.push(...wa,...wb,...wc)};const B=[0,0];
  const N=[0,0,.62],L=[-.07,0,.18],R=[.07,0,.18],T=[0,0,-.34],U=[0,.05,.12],D=[0,-.04,.12],CT=[0,.035,-.02],HD=[0,.03,.30];
  tri(N,L,U,B,B,B);tri(N,U,R,B,B,B);tri(L,T,U,B,B,B);tri(U,T,R,B,B,B);tri(N,D,L,B,B,B);tri(N,R,D,B,B,B);tri(L,D,T,B,B,B);tri(D,R,T,B,B,B);tri(HD,U,CT,B,B,B);
  for(const sg of[1,-1]){const v=(x,y,z)=>[x*sg,y,z],w=x=>[Math.max(0,(x-.06)/.56),sg];
    const S1=v(.06,0,.24),S2=v(.06,0,.02),E=v(.30,.02,.20),W=v(.62,0,-.10),M=v(.28,0,-.04);
    tri(S1,E,S2,w(.06),w(.30),w(.06));tri(S2,E,M,w(.06),w(.30),w(.28));tri(E,W,M,w(.30),w(.62),w(.28))}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('aWing',new THREE.Float32BufferAttribute(A,2));return g;
}
const SW_MAX=1500,SW_HN=240,SW_H=1/60;
const swAnim=new THREE.InstancedBufferAttribute(new Float32Array(SW_MAX*4),4);swAnim.setUsage(THREE.DynamicDrawUsage);
const swGeo=miniFlyerGeometry();swGeo.setAttribute('aAnim',swAnim);
const swColors={blue:[[.012,.11,.58],[.16,.47,.93]],bone:[[.16,.09,.05],[.92,.78,.6]],ink:[[.005,.005,.008],[.05,.05,.06]],gold:[[.25,.09,.01],[1.,.62,.18]]};
const swMat=new THREE.ShaderMaterial({side:THREE.DoubleSide,
  uniforms:{tMask:shared.tMask,uInvRes:shared.uInvRes,uDark:{value:new THREE.Vector3(...swColors.blue[0])},uLight:{value:new THREE.Vector3(...swColors.blue[1])}},
  vertexShader:`attribute vec2 aWing;attribute vec4 aAnim;varying vec3 vView;varying float vBehind;varying float vShade;
  void main(){vec3 p=position;float w=aWing.x,sg=aWing.y;
    if(w>0.){float ang=aAnim.y*sin(aAnim.x-1.1*w)*(.8+.55*w);float dx=p.x-sg*.06;p.x=sg*.06+dx*cos(ang);p.y+=abs(dx)*sin(ang);}
    vec4 mv=viewMatrix*modelMatrix*instanceMatrix*vec4(p,1.);vView=mv.xyz;vBehind=aAnim.z;vShade=aAnim.w;gl_Position=projectionMatrix*mv;}`,
  fragmentShader:`precision highp float;varying vec3 vView;varying float vBehind;varying float vShade;uniform sampler2D tMask;uniform vec2 uInvRes;uniform vec3 uDark,uLight;
  void main(){if(vBehind>.5&&texture2D(tMask,gl_FragCoord.xy*uInvRes).r>.42)discard;
    vec3 n=normalize(cross(dFdx(vView),dFdy(vView)));if(n.z<0.)n=-n;
    float lit=clamp(dot(n,normalize(vec3(-.35,.75,.55))),0.,1.);vec3 c=mix(uDark,uLight,.28+.72*lit);
    c=mix(c,uDark,pow(1.-n.z,2.)*.55);c*=.86+.28*vShade;gl_FragColor=vec4(c,1.);}`});
const swarmMesh=new THREE.InstancedMesh(swGeo,swMat,SW_MAX);swarmMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);swarmMesh.frustumCulled=false;swarmMesh.count=0;swarmMesh.visible=false;scene.add(swarmMesh);
const ANCH=[4,8,12,16,20,4,8,12,16,20,4,8,12,16,20,3,7,11,15,19,2,6,10,14,18,0,5,9,13,17,-1,-1,-1];
const swP=[];
for(let g=0;g<SW_MAX/10;g++){                     // groups of 10 share an anchor and an orbit, so they fly as streams
  const anchor=ANCH[Math.floor(rnd()*ANCH.length)],nz=rnd()*2-1,na=rnd()*6.283,n=new THREE.Vector3(Math.sqrt(1-nz*nz)*Math.cos(na),Math.sqrt(1-nz*nz)*Math.sin(na),nz*.6).normalize();
  const e1=new THREE.Vector3().crossVectors(n,Math.abs(n.y)<.9?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0)).normalize(),e2=new THREE.Vector3().crossVectors(n,e1);
  const r=anchor<0?.55+rnd()*.7:anchor%4===0&&anchor>0?.14+Math.pow(rnd(),1.4)*.55:.2+rnd()*.5,ph=rnd()*6.283,spd=2.6+rnd()*1.6;
  for(let j=0;j<10;j++)swP.push({anchor,e1,e2,r:r*(.85+rnd()*.3),th:ph-j*(.16+rnd()*.06),spd:spd*(.92+rnd()*.16),wob:rnd()*6.283,
    x:new THREE.Vector3((rnd()-.5)*8,(rnd()-.5)*8,(rnd()-.5)*3),v:new THREE.Vector3(),f:new THREE.Vector3(0,0,1),bank:0,
    scale:.2+rnd()*.13,phase:rnd()*6.28,rate:13+rnd()*7,shade:rnd(),thrust:.5,anchorZ:0})}
let swClock=0,wasRel=false;const swT=new THREE.Vector3(),swTV=new THREE.Vector3(),swD=new THREE.Vector3(),swAcc=new THREE.Vector3(),swR=new THREE.Vector3(),swU=new THREE.Vector3(),UP=new THREE.Vector3(0,1,0);
const GEST={open:{rk:1.35,ok:1},orbit:{rk:1,ok:1},point:{rk:1.05,ok:1.2},pinch:{rk:.45,ok:1.5},fist:{rk:.5,ok:1.4},idle:{rk:1,ok:.8}};
function swarmUpdate(now,dt){
  swClock+=dt;const live=now-lastTrackAt<620?hands:[],asp=camera.aspect,WX=H0*asp,WY=H0;
  const slots=[null,null];for(const hd of live){const k=hd.id==='Left'?1:0;if(!slots[k])slots[k]=hd;else if(!slots[1-k])slots[1-k]=hd}
  const anyLive=slots[0]||slots[1],rel=now<releaseUntil,burst=rel&&!wasRel;wasRel=rel;
  // per-hand frame: predicted landmarks in world units, hand size, palm centre, velocity
  const H=[0,1].map(k=>{const hd=slots[k]||anyLive;if(!hd)return null;const P=predicted(hd,now).map(q=>({x:q.x*WX,y:q.y*WY,z:q.z*WX,vx:0,vy:0}));
    hd.pts.forEach((q,i)=>{P[i].vx=q.vx*WX;P[i].vy=q.vy*WY});
    const s=clamp(Math.hypot(P[9].x-P[0].x,P[9].y-P[0].y),.3,3),pc={x:0,y:0,z:0,vx:0,vy:0};for(const j of[0,5,9,13,17]){pc.x+=P[j].x/5;pc.y+=P[j].y/5;pc.z+=P[j].z/5;pc.vx+=P[j].vx/5;pc.vy+=P[j].vy/5}
    const g=rel?'open':hd.gesture;return{P,s,pc,g,pinch:{x:(P[4].x+P[8].x)/2,y:(P[4].y+P[8].y)/2,z:(P[4].z+P[8].z)/2,vx:(P[4].vx+P[8].vx)/2,vy:(P[4].vy+P[8].vy)/2}}});
  const idle=!anyLive,ic={x:(now-pointer.last<3800?pointer.x:Math.sin(swClock*.23)*.35)*WX,y:(now-pointer.last<3800?pointer.y:Math.sin(swClock*.31)*.28-.1)*WY,z:0,vx:0,vy:0};
  const count=Math.min(S.swarmCount,SW_MAX),arr=swarmMesh.instanceMatrix.array,an=swAnim.array,h=Math.min(dt,1/30);
  for(let i=0;i<count;i++){const p=swP[i];
    const hh=idle?null:(H[(Math.floor(i/10))&1]||H[0]||H[1]),g=hh?hh.g:'idle',G=GEST[g]||GEST.orbit,s=hh?hh.s:1.3;
    let A;if(!hh)A=ic;else if(g==='pinch')A=hh.pinch;else if(g==='fist'||p.anchor<0)A=hh.pc;else if(g==='point')A=hh.P[[5,6,7,8,8,8][(p.anchor+5)%6]||8];else A=hh.P[p.anchor];
    // personal orbit around the anchor: constant linear speed, so tight loops spin faster
    const R=p.r*s*G.rk*(idle?2.4:1)*(1+.12*Math.sin(swClock*1.3+p.wob)),om=p.spd*s*G.ok/Math.max(R,.08)*(idle?.55:1);p.th+=om*h;
    const c=Math.cos(p.th),sn=Math.sin(p.th);
    swT.set(A.x+R*(c*p.e1.x+sn*p.e2.x),A.y+R*(c*p.e1.y+sn*p.e2.y),(A.z||0)+R*(c*p.e1.z+sn*p.e2.z));
    swTV.set(A.vx+R*om*(-sn*p.e1.x+c*p.e2.x),A.vy+R*om*(-sn*p.e1.y+c*p.e2.y),R*om*(-sn*p.e1.z+c*p.e2.z));
    // steer: feed-forward on the orbit velocity plus a spring toward the orbit point, with speed and force limits
    swD.subVectors(swT,p.x).multiplyScalar(7).add(swTV);const vmax=s*(idle?5:9);if(swD.length()>vmax)swD.setLength(vmax);
    swAcc.subVectors(swD,p.v).multiplyScalar(9);const amax=s*(idle?40:85);if(swAcc.length()>amax)swAcc.setLength(amax);
    swAcc.x+=Math.sin(swClock*2.1+p.wob)*s*1.6;swAcc.y+=Math.cos(swClock*1.7+p.wob*1.3)*s*1.6;
    if(burst){swD.subVectors(p.x,A).setZ(0);swD.normalize().multiplyScalar(s*(6+rnd()*5));p.v.add(swD)}
    p.v.addScaledVector(swAcc,h);p.x.addScaledVector(p.v,h);
    // orientation follows velocity; bank into the turn from sideways acceleration
    const sp=p.v.length();if(sp>.05){swD.copy(p.v).multiplyScalar(1/sp);p.f.lerp(swD,1-Math.exp(-dt*14)).normalize()}
    swR.crossVectors(UP,p.f);if(swR.lengthSq()<1e-6)swR.set(1,0,0);swR.normalize();swU.crossVectors(p.f,swR);
    const bankT=clamp(-swAcc.dot(swR)/(s*14),-1.2,1.2);p.bank+=(bankT-p.bank)*(1-Math.exp(-dt*8));
    const cr=Math.cos(p.bank),sr=Math.sin(p.bank),rx=swR.x*cr+swU.x*sr,ry=swR.y*cr+swU.y*sr,rz=swR.z*cr+swU.z*sr,ux=swU.x*cr-swR.x*sr,uy=swU.y*cr-swR.y*sr,uz=swU.z*cr-swR.z*sr;
    const sc=p.scale*clamp(.6+.32*s,.6,1.4)*clamp((camera.position.z)/(camera.position.z-p.x.z),.75,1.4),o=i*16;
    arr[o]=rx*sc;arr[o+1]=ry*sc;arr[o+2]=rz*sc;arr[o+3]=0;arr[o+4]=ux*sc;arr[o+5]=uy*sc;arr[o+6]=uz*sc;arr[o+7]=0;
    arr[o+8]=p.f.x*sc;arr[o+9]=p.f.y*sc;arr[o+10]=p.f.z*sc;arr[o+11]=0;arr[o+12]=p.x.x;arr[o+13]=p.x.y;arr[o+14]=p.x.z;arr[o+15]=1;
    // flap hard when accelerating or climbing, glide when coasting
    const thr=clamp(.25+swAcc.dot(p.f)/(s*30)+Math.max(0,p.f.y)*.6,0,1);p.thrust+=(thr-p.thrust)*(1-Math.exp(-dt*6));
    p.phase+=dt*p.rate*(.55+.7*p.thrust);
    an[i*4]=p.phase;an[i*4+1]=.2+.7*p.thrust;an[i*4+2]=hh&&p.x.z<(A.z||0)-.02?1:0;an[i*4+3]=p.shade;
  }
  swarmMesh.count=count;swarmMesh.instanceMatrix.needsUpdate=true;swAnim.needsUpdate=true;
}
function setStyle(v){
  S.style=v;const sw=v==='swarm';swarmMesh.visible=sw;if(hi){hi.mesh.visible=!sw;lo.mesh.visible=!sw}
  const c=$('count');if(sw){c.max=SW_MAX;c.value=S.swarmCount;$('countOut').textContent=S.swarmCount}else{c.max=S.tier.maxFlock;c.value=S.count;$('countOut').textContent=S.count}
  applyLook();
}

/* ---------- loop ---------- */
let last=performance.now(),slow=0,fpsT=0,frames=0;
function frame(now){
  requestAnimationFrame(frame);if(!hi)return;
  const dt=Math.max(0,Math.min(.08,(now-last)/1000));last=now;
  pumpVideo(now);if(S.style==='swarm')swarmUpdate(now,dt);else simulate(now,dt);matchLight(now);
  plateU.uTime.value=clock;lensPass.uniforms.uTime.value=clock;finalPass.uniforms.uTime.value=clock;
  if(dofPass)dofPass.uniforms.uFocus.value=heroDist;
  caps.update(now);drawGuide(now);drawMask(now);
  if(rec){const s=Math.floor((now-rec.t0)/1000);$('recTime').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')}
  composer.render();
  frames++;if(now-fpsT>2000){const fps=frames*1000/(now-fpsT);fpsT=now;frames=0;window.__fps=fps;
    if(S.tierName==='auto'&&!rec&&document.visibilityState==='visible'){if(fps<22)slow++;else slow=0;
      if(slow>=2){slow=0;const next=S.tier===TIERS.high?TIERS.mid:S.tier===TIERS.mid?TIERS.low:null;if(next){S.tier=next;$('count').max=next.maxFlock;S.count=Math.min(S.count,next.maxFlock);buildComposer();toast('Quality lowered to keep motion smooth.')}}}}
}

/* ---------- boot ---------- */
async function init(){
  resize();buildComposer();
  const loader=new GLTFLoader();boot(.1,'Loading model');
  const [gh,gl]=await Promise.all([loader.loadAsync('ptera_hi.glb',e=>e.total&&boot(.1+.6*e.loaded/e.total)),loader.loadAsync('ptera_lo.glb')]);
  let mh,ml;gh.scene.traverse(o=>{if(o.isMesh)mh=o});gl.scene.traverse(o=>{if(o.isMesh)ml=o});
  const mat=creatureMaterial(mh.material);
  for(const t of[mat.map,mat.normalMap,mat.roughnessMap])if(t)t.anisotropy=Math.min(isMobile?2:8,renderer.capabilities.getMaxAnisotropy());
  hi=batch(mh.geometry,mat,HERO);lo=batch(ml.geometry,mat,CAP-HERO);
  boot(.9,'Warming shaders');
  try{await renderer.compileAsync(scene,camera)}catch(e){}
  if(document.fonts&&document.fonts.load){['800 20px Inter','800 20px Montserrat','400 20px Anton','700 20px "IBM Plex Sans Arabic"','800 20px Alexandria','800 20px Tajawal'].forEach(f=>document.fonts.load(f,'Aaعربي').catch(()=>{}))}
  if(q.get('count')){S.count=Math.min(+q.get('count'),S.tier.maxFlock);$('count').value=S.count;$('countOut').textContent=S.count}
  if(q.get('lens')&&LENSES[q.get('lens')]){S.lens=q.get('lens');setSeg('lens',S.lens);applyLook()}
  if(q.get('look')&&LOOKS[q.get('look')]){S.look=q.get('look');setSeg('look',S.look);applyLook()}
  if(q.get('size'))setSeg('size',String(S.size));else if(isMobile)setSeg('size','720');
  if(q.get('aspect')){S.aspect=q.get('aspect');setSeg('aspect',S.aspect);resize()}
  setStyle(S.style);setSeg('style',S.style);
  boot(1,'Ready');$('boot').classList.add('off');setTimeout(()=>$('boot').remove(),700);
  demo();wake();requestAnimationFrame(frame);
  if(!q.has('demo'))startCamera();
  window.app={S,caps,fakeHands:onResults,resize,applyLook,startRec,stopRec,loadClip,pointer,get size(){return[W,H]}};
}
init().catch(e=>{console.error(e);boot(0,'Could not start: '+(e.message||e))});
