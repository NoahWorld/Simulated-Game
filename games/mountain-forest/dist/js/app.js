import * as THREE from 'three';
import {makeMap} from './map.js';
import {createAudio} from './audio.js';
import {createExteriorCamera} from './exterior-camera.js';

const $=id=>document.getElementById(id);
const canvas=$('world'),port=$('viewport'),manual=$('manual');
const sounds=createAudio(), markPoint=new THREE.Vector3(), dir=new THREE.Vector3();
const eye=new THREE.Vector3(), focus=new THREE.Vector3();
const outside=createExteriorCamera();
const keys=new Set(), touches=new Map();
const viewKey='north-ridge.camera';
const linkedView=new URL(location.href).searchParams.get('view');
function initialView(){
  if(linkedView==='first'||linkedView==='third'){
    try{localStorage.setItem(viewKey,linkedView);}catch{}
    return linkedView;
  }
  try{return localStorage.getItem(viewKey)==='third'?'third':'first';}catch{return 'first';}
}
const padVisibility={first:false,third:true};
let land, machines, sim, renderer, scene, camera, drawMap, state;
let inCab=initialView()==='first', yaw=0, pitch=-.12, viewYaw=0, viewPitch=-.12, fov=67, zoom=13;
let signed=false, latched=false, clock=0, hudTime=0, eventId, eventTimer, qualityTick=0, qualityFrames=0, qualitySamples=0;
let pixelRatio=1, basePixel=1, recoveryTime=0, lastManual=-10, autoLooking=false;
let pointer=null, firstFrame=true, resetArmed=false, resetTimer;
const orbitTouches=new Map();
const thumb={leftX:0,leftY:0,rightX:0,rightY:0,throttle:0,reverse:0};
const rc=new THREE.Raycaster(), ndc=new THREE.Vector2(), localTarget=new THREE.Vector3();
const pressed=(code)=>keys.has(code)||[...touches.values()].includes(code);
const axis=(positive,negative)=>Number(pressed(positive))-Number(pressed(negative));
const clamp=THREE.MathUtils.clamp;
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const damp=(a,b,k,dt)=>a+(b-a)*(1-Math.exp(-k*dt));
const angleDamp=(a,b,k,dt)=>a+wrap(b-a)*(1-Math.exp(-k*dt));
const text=(el,value)=>{const v=String(value);if(el.textContent!==v)el.textContent=v;};
function announce(msg){if(!msg)return;const el=$('toast');text(el,msg);el.classList.add('show');clearTimeout(eventTimer);eventTimer=setTimeout(()=>el.classList.remove('show'),3400);}
function icon(el,name){el.setAttribute('href','#i-'+name);}
function guide(show){if(!sim)return;clearInputs();if(show&&!manual.open)manual.showModal();else if(!show&&manual.open)manual.close();}
function clearViewPointers(){
  const ids=Array.from(orbitTouches.keys());
  if(pointer)ids.push(pointer.id);
  pointer=null;orbitTouches.clear();
  for(const id of ids)if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
  canvas.classList.remove('dragging','operable');
  Object.keys(thumb).forEach(k=>thumb[k]=0);
}
function clearInputs(){keys.clear();touches.clear();clearViewPointers();document.querySelectorAll('.down').forEach(e=>e.classList.remove('down'));}
function defaultView(){
  yaw=inCab?0:state?.vehicle==='forwarder'?.95:-1.23;
  if(inCab&&state?.vehicle==='harvester'&&state.target?.distance<12){
    const rig=machines.harvester,t=state.target;
    localTarget.set(t.x,land.height(t.x,t.z)+2,t.z);rig.root.worldToLocal(localTarget);localTarget.sub(rig.cabEye);
    yaw=Math.atan2(localTarget.x,localTarget.z)*(port.clientWidth/port.clientHeight<.95?.92:.36);
  }
  pitch=inCab?-.14:.46;viewYaw=yaw;viewPitch=pitch;lastManual=-10;autoLooking=false;firstFrame=true;
}
function syncViewControls(){
  $('cabViewBtn').setAttribute('aria-pressed',String(inCab));
  $('exteriorViewBtn').setAttribute('aria-pressed',String(!inCab));
  const padVisible=padVisibility[inCab?'first':'third'];
  if(!padVisible&&touches.size){
    touches.clear();
    $('pad').querySelectorAll('.down').forEach(button=>button.classList.remove('down'));
  }
  $('pad').hidden=!padVisible;
  $('padBtn').setAttribute('aria-pressed',String(padVisible));
}
function changeCamera(cab=!inCab){
  if(inCab===cab)return;
  clearViewPointers();inCab=cab;defaultView();syncViewControls();
  const mode=inCab?'first':'third';
  try{localStorage.setItem(viewKey,mode);}catch{}
  const url=new URL(location.href);url.searchParams.set('view',mode);
  try{history.replaceState(history.state,'',url);}catch{}
}
function activate(command){
  if(!sim||manual.open)return;
  const before=state.vehicle;sim.command(command);state=sim.getState();
  if(before!==state.vehicle){defaultView();announce('已换乘'+state.vehicleLabel);}
  if(command==='brake')announce(state.parked?'已拉起手刹':'手刹已释放');
  updateHud();
}
function toggleFold(btn,card,body){const fold=!body.hidden;body.hidden=fold;card.classList.toggle('folded',fold);btn.setAttribute('aria-expanded',String(!fold));}
$('orderToggle').onclick=()=>toggleFold($('orderToggle'),$('order'),$('orderBody'));
$('mapToggle').onclick=()=>toggleFold($('mapToggle'),$('mapCard'),$('mapBody'));
$('cabViewBtn').onclick=()=>changeCamera(true);
$('exteriorViewBtn').onclick=()=>changeCamera(false);
$('swapBtn').onclick=()=>activate('vehicle');$('workBtn').onclick=()=>activate('action');$('brakeBtn').onclick=()=>activate('brake');
$('guideBtn').onclick=()=>guide(true);$('closeGuide').onclick=$('resumeBtn').onclick=()=>guide(false);
manual.addEventListener('click',e=>{if(e.target===manual){const r=manual.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)guide(false);}});
manual.addEventListener('close',()=>{resetArmed=false;clearTimeout(resetTimer);text($('resetBtn'),'重开本班作业');clearInputs();latched=false;});
$('resetBtn').onclick=()=>{if(!resetArmed){resetArmed=true;text($('resetBtn'),'确认重开');resetTimer=setTimeout(()=>{resetArmed=false;text($('resetBtn'),'重开本班作业');},4500);return;}sim.reset();signed=false;$('receipt').hidden=true;state=sim.getState();eventId=state.eventId;defaultView();guide(false);updateHud();announce('已重新开班');};
$('soundBtn').onclick=async()=>{try{const on=await sounds.toggle();icon($('soundIcon'),on?'audio':'mute');$('soundBtn').setAttribute('aria-label',on?'关闭声音':'开启声音');$('soundBtn').title=on?'关闭声音':'开启声音';$('soundBtn').setAttribute('aria-pressed',String(on));}catch{announce('此浏览器暂时无法播放机械声音');}};
$('fullBtn').onclick=async()=>{try{if(!document.fullscreenElement)await document.documentElement.requestFullscreen();else await document.exitFullscreen();}catch{announce('当前窗口不支持全屏显示');}};
if(!document.fullscreenEnabled)$('fullBtn').hidden=true;
$('padBtn').onclick=()=>{
  padVisibility[inCab?'first':'third']=$('pad').hidden;
  syncViewControls();
};
syncViewControls();
$('retry').onclick=()=>location.reload();
for(const b of document.querySelectorAll('[data-hold]')){
  b.addEventListener('pointerdown',e=>{e.preventDefault();b.setPointerCapture(e.pointerId);touches.set(e.pointerId,b.dataset.hold);b.classList.add('down');});
  const up=e=>{touches.delete(e.pointerId);b.classList.remove('down');};
  b.addEventListener('pointerup',up);b.addEventListener('lostpointercapture',up);b.addEventListener('pointercancel',up);
}
const mapping={KeyE:'action',KeyP:'brake',Space:'brake',Tab:'vehicle'};
const axes=new Set(['KeyW','KeyS','KeyA','KeyD','KeyJ','KeyL','KeyI','KeyK','KeyR','KeyF']);
window.addEventListener('keydown',e=>{
  if(e.metaKey||e.ctrlKey||e.altKey||!sim||e.defaultPrevented)return;
  if(manual.open)return;
  if(e.code==='Escape'||e.key==='?'){e.preventDefault();if(!e.repeat)guide(true);return;}
  if(e.code==='Tab'&&e.shiftKey)return;
  if(e.code==='Space'&&document.activeElement?.tagName==='BUTTON')return;
  if(axes.has(e.code)){e.preventDefault();keys.add(e.code);return;}
  if(mapping[e.code]||e.code==='KeyV'||e.code==='KeyC'){e.preventDefault();if(!e.repeat){if(e.code==='KeyV')changeCamera();else if(e.code==='KeyC')defaultView();else activate(mapping[e.code]);}}
});
window.addEventListener('keyup',e=>keys.delete(e.code));window.addEventListener('blur',clearInputs);
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearInputs();clock=performance.now();});
function controlAt(e){
  if(!inCab||!state)return null;
  const controls=machines[state.vehicle].controls||[];if(!controls.length)return null;
  const r=canvas.getBoundingClientRect();ndc.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);
  rc.setFromCamera(ndc,camera);
  const hits=rc.intersectObjects(controls.map(c=>c.object),true);if(!hits.length)return null;
  let hit=hits[0].object;while(hit){const c=controls.find(v=>v.object===hit);if(c)return c.kind;hit=hit.parent;}return null;
}
canvas.addEventListener('pointerdown',e=>{
  if(!sim||e.button!==0)return;
  if(e.pointerType==='touch'&&!inCab){
    if(pointer||orbitTouches.size>=2)return;
    orbitTouches.set(e.pointerId,{x:e.clientX,y:e.clientY});
    canvas.setPointerCapture(e.pointerId);canvas.classList.add('dragging');return;
  }
  if(pointer||orbitTouches.size)return;
  const kind=controlAt(e);canvas.setPointerCapture(e.pointerId);
  pointer={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,kind};canvas.classList.add('dragging');
  if(kind==='brake')activate('brake');if(kind==='throttle'||kind==='reverse')thumb[kind]=1;
});
function orbitDrag(dx,dy){
  yaw-=dx*.005;
  pitch=clamp(pitch+(inCab?-1:1)*dy*.004,inCab?-1.18:.07,inCab?.95:1.28);
  lastManual=performance.now()/1000;
}
canvas.addEventListener('pointermove',e=>{
  const contact=orbitTouches.get(e.pointerId);
  if(contact){
    if(orbitTouches.size===1)orbitDrag(e.clientX-contact.x,e.clientY-contact.y);
    else{
      const other=Array.from(orbitTouches.values()).find(p=>p!==contact);
      const before=Math.hypot(other.x-contact.x,other.y-contact.y);
      const after=Math.hypot(other.x-e.clientX,other.y-e.clientY);
      if(before>4&&after>4)zoom=clamp(zoom*before/after,5.6,24);
    }
    contact.x=e.clientX;contact.y=e.clientY;return;
  }
  if(!pointer){if(e.pointerType==='mouse'&&e.buttons===0)canvas.classList.toggle('operable',!!controlAt(e));return;}
  if(pointer.id!==e.pointerId)return;const p=pointer;
  if(p.kind==='left'||p.kind==='right'){thumb[p.kind+'X']=clamp((e.clientX-p.sx)/43,-1,1);thumb[p.kind+'Y']=clamp((p.sy-e.clientY)/43,-1,1);}
  else if(!p.kind)orbitDrag(e.clientX-p.x,e.clientY-p.y);
  p.x=e.clientX;p.y=e.clientY;
});
const finishPointer=e=>{
  if(orbitTouches.delete(e.pointerId)){
    if(!orbitTouches.size)canvas.classList.remove('dragging');return;
  }
  if(pointer?.id!==e.pointerId)return;
  const p=pointer;
  if(p.kind==='right'&&Math.hypot(e.clientX-p.sx,e.clientY-p.sy)<5&&e.type==='pointerup')activate('action');
  Object.keys(thumb).forEach(k=>thumb[k]=0);pointer=null;canvas.classList.remove('dragging');
};
canvas.addEventListener('pointerup',finishPointer);canvas.addEventListener('pointercancel',finishPointer);canvas.addEventListener('lostpointercapture',finishPointer);
canvas.addEventListener('dblclick',e=>{if(!controlAt(e))defaultView();});
canvas.addEventListener('wheel',e=>{e.preventDefault();const delta=clamp(e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?port.clientHeight:1),-190,190);if(inCab)fov=clamp(fov*Math.exp(delta*.001),42,88);else zoom=clamp(zoom*Math.exp(delta*.0012),5.6,24);},{passive:false});
function sampleInput(){
  return {drive:clamp(axis('KeyW','KeyS')+thumb.throttle-thumb.reverse,-1,1),steer:axis('KeyD','KeyA'),slew:clamp(axis('KeyL','KeyJ')+thumb.leftX,-1,1),extend:clamp(axis('KeyI','KeyK')+thumb.leftY,-1,1),lift:clamp(axis('KeyR','KeyF')+thumb.rightY,-1,1),cabView:inCab,controls:{leftX:clamp(axis('KeyL','KeyJ')+thumb.leftX,-1,1),leftY:clamp(axis('KeyI','KeyK')+thumb.leftY,-1,1),rightX:thumb.rightX,rightY:clamp(axis('KeyR','KeyF')+thumb.rightY,-1,1),throttle:Math.max(Number(pressed('KeyW')),thumb.throttle),reverse:Math.max(Number(pressed('KeyS')),thumb.reverse)}};
}
function updateCamera(dt){
  const m=machines[state.vehicle];m.root.updateWorldMatrix(true,false);
  const want=inCab?fov:55;const next=firstFrame?want:damp(camera.fov,want,11,dt);
  if(Math.abs(next-camera.fov)>.001){camera.fov=next;camera.updateProjectionMatrix();}
  if(inCab){
    eye.copy(m.cabEye);m.root.localToWorld(eye);
    if(state.busy&&!pointer&&performance.now()/1000-lastManual>3.5){
      m.getTip(focus);localTarget.copy(focus);m.root.worldToLocal(localTarget);localTarget.sub(m.cabEye);
      if(localTarget.length()>1.2){
        // Stay high enough to keep the boom and the trunk's base in the windscreen together.
        yaw=angleDamp(yaw,Math.atan2(localTarget.x,localTarget.z),3,dt);
        pitch=damp(pitch,clamp(Math.atan2(localTarget.y+.45,Math.hypot(localTarget.x,localTarget.z)),-1,.72),3,dt);
        autoLooking=true;
      }
    }else if(autoLooking&&Math.abs(state.speed)>.3){yaw=0;pitch=-.12;autoLooking=false;}
    viewYaw=angleDamp(viewYaw,yaw,22,dt);viewPitch=damp(viewPitch,pitch,22,dt);
    camera.position.copy(eye);camera.rotation.set(viewPitch,Math.PI+viewYaw,0,'YXZ');camera.quaternion.premultiply(m.root.getWorldQuaternion(qBase));
  }else{
    viewYaw=angleDamp(viewYaw,yaw,16,dt);viewPitch=damp(viewPitch,pitch,16,dt);
    outside.update(camera,m,state,land,{yaw:viewYaw,pitch:viewPitch,zoom,dt,snap:firstFrame});
  }
  camera.updateMatrixWorld();firstFrame=false;
}
const qBase=new THREE.Quaternion();
function updateMarker(){
  const t=state.target,el=$('marker');
  if(!t||state.busy||state.completed){el.hidden=true;return;}
  const y=land.height(t.x,t.z)+(state.vehicle==='harvester'&&state.stage===0?2.5:.95);
  markPoint.set(t.x,y,t.z).project(camera);const visible=markPoint.z>=-1&&markPoint.z<1&&Math.abs(markPoint.x)<.96&&Math.abs(markPoint.y)<.92;
  el.hidden=!visible;if(visible){const x=Math.round((markPoint.x*.5+.5)*port.clientWidth),yPx=Math.round((.5-markPoint.y*.5)*port.clientHeight);el.style.transform='translate('+x+'px,'+yPx+'px)';text($('markerName'),t.label+' · '+Math.round(t.distance)+' m');}
}
const cardinals=['N','NE','E','SE','S','SW','W','NW'];
function updateHud(){
  if(!state)return;
  text($('machineName'),state.vehicleLabel);text($('speed'),(Math.abs(state.speed)*3.6).toFixed(1));const hauling=state.vehicle==='forwarder';text($('extraLabel'),hauling?'载木':'发动机');text($('extraUnit'),hauling?'/ '+state.capacity+' 根':'rpm');text($('rpm'),hauling?state.load:Math.round(state.rpm/10)*10);
  text($('stageLabel'),state.completed?'本班作业完成':state.stageLabel);
  text($('hint'),state.busy?state.objective:(state.hint||state.objective));text($('workText'),state.actionLabel);
  $('workBtn').disabled=!!state.busy;$('workProgress').style.transform='scaleX('+(state.busy?clamp(state.progress,0,1):0)+')';
  if($('orderCount').dataset.value!==state.delivered+'/'+state.goal){
    $('orderCount').dataset.value=state.delivered+'/'+state.goal;$('orderCount').replaceChildren(document.createTextNode(state.delivered+' '));
    const small=document.createElement('small');small.textContent='/ '+state.goal+' 根';$('orderCount').append(small);
    $('segments').replaceChildren(...Array.from({length:state.goal},(_,i)=>{const e=document.createElement('i');if(i<state.delivered)e.className='done';return e;}));
  }
  $('brakeBtn').setAttribute('aria-pressed',String(state.parked));text($('brakeLabel'),state.parked?'手刹已拉':'手刹已松');
  $('brakeBtn').title=state.parked?'释放手刹 (P)':'拉起手刹 (P)';
  camera.getWorldDirection(dir);const deg=(360+Math.atan2(-dir.x,dir.z)*180/Math.PI)%360;
  text($('compassText'),cardinals[Math.round(deg/45)%8]+' '+String(Math.round(deg)%360).padStart(3,'0')+'°');
  if(state.completed){
    text($('receiptDetail'),'交付 '+state.delivered+' 根，共 '+state.volume.toFixed(2)+' m³ · 已采伐 '+state.felled+' 棵');
    $('receipt').hidden=false;
    if(!signed){signed=true;guide(true);}
  }
  if(drawMap&&!$('mapBody').hidden)drawMap(state);
  if(eventId!==undefined&&eventId!==state.eventId&&state.hint)announce(state.hint);eventId=state.eventId;
}
function resize(){if(!renderer)return;const w=Math.max(1,port.clientWidth),h=Math.max(1,port.clientHeight);renderer.setPixelRatio(pixelRatio);renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
function adjustQuality(dt){
  if(dt>.25)return;qualityTick+=dt;qualityFrames++;qualitySamples+=Math.min(dt,.15);
  if(qualityTick<3)return;const mean=qualitySamples/qualityFrames;qualityTick=0;qualityFrames=0;qualitySamples=0;
  if(mean>.035&&pixelRatio>.78){pixelRatio=Math.max(.77,pixelRatio-.15);resize();recoveryTime=0;}
  else if(mean<.018&&pixelRatio<basePixel){if(++recoveryTime>=3){pixelRatio=Math.min(basePixel,pixelRatio+.1);resize();recoveryTime=0;}}else recoveryTime=0;
}
const step=1/60;let accumulated=0;
function render(now){
  const raw=clock?(now-clock)/1000:step;clock=now;
  if(document.hidden){requestAnimationFrame(render);return;}
  const dt=Math.min(.085,raw);
  if(!manual.open){
    const input=sampleInput();accumulated=Math.min(.09,accumulated+dt);
    while(accumulated>=step){sim.step(step,input);accumulated-=step;}
    state=sim.getState();updateCamera(dt);land.update(dt,camera);
  }else{accumulated=0;if(!latched){latched=true;clearInputs();}}
  renderer.render(scene,camera);if(!manual.open)updateMarker();
  hudTime+=dt;if(hudTime>.085){updateHud();sounds.update(state,manual.open);hudTime=0;}
  if(!manual.open)adjustQuality(raw);requestAnimationFrame(render);
}
async function boot(){
  try{
    renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
    renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.07;
    renderer.localClippingEnabled=true;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(67,1,.055,1200);
    basePixel=Math.min(window.devicePixelRatio||1,1.65,Math.sqrt(2500000/(port.clientWidth*port.clientHeight)));pixelRatio=basePixel;resize();
    new ResizeObserver(resize).observe(port);
    const [{createLandscape},{createMachines},{createForestry}]=await Promise.all([import('./landscape.js'),import('./machines.js'),import('./forestry.js')]);
    const readyMachines=createMachines(scene);
    land=await createLandscape(scene);machines=await readyMachines;sim=createForestry(scene,land,machines);sim.step(0,sampleInput());state=sim.getState();drawMap=makeMap($('chart'),land);
    defaultView();updateCamera(.1);land.update(0,camera);updateHud();updateMarker();renderer.render(scene,camera);$('loader').hidden=true;
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();$('loader').hidden=false;text($('loadText'),'图形设备连接已中断，重新载入可恢复林场。');$('loadLine').hidden=true;$('retry').hidden=false;});
    requestAnimationFrame(render);
  }catch(error){
    console.error(error);text($('loadText'),/webgl/i.test(String(error))?'当前浏览器无法建立 3D 视景。请在支持 WebGL 2 的浏览器中开启硬件加速后重新载入。':'林场资源加载失败，请重新载入。');$('retry').hidden=false;$('loadLine').hidden=true;
  }
}
boot();
