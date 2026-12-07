import * as THREE from 'three';

const clamp = v => Math.min(1,Math.max(-1,v));
const rockerAxis = new THREE.Vector3(0,0,1);
const names = {left:'左履带', right:'右履带'};

export function setupPedals({machine,camera,canvas,stage,onInput}) {
  const layer = document.createElement('div');
  layer.className = 'cab-pedals';
  layer.hidden = true;
  stage.appendChild(layer);
  const pedals = {}, owners = new Map();
  const ray = new THREE.Raycaster(), cursor = new THREE.Vector2(), point = new THREE.Vector3();
  const rotate = new THREE.Quaternion();
  let inCab = false;

  function command(side,value) {
    const pedal = pedals[side];
    const next = clamp(value);
    if (pedal.value === next) return;
    pedal.value = next;
    pedal.dom.dataset.input = next > .01 ? 'forward' : next < -.01 ? 'reverse' : '';
    pedal.hint.textContent = names[side]+(next > .01 ? '前进' : next < -.01 ? '倒车' : '踏板');
    onInput(side,next);
  }
  function cancelPulse(pedal) {
    window.clearTimeout(pedal.timer);
    pedal.timer = 0;
  }
  function start(event, side, direction) {
    if (!inCab || event.button > 0 || owners.has(event.pointerId)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const pedal = pedals[side];
    if (pedal.owner !== null) return;
    cancelPulse(pedal);
    pedal.owner = event.pointerId;
    const target = event.currentTarget;
    owners.set(event.pointerId, {
      side,target,x:event.clientX,y:event.clientY,direction,start:performance.now(),
      ax:pedal.ax, ay:pedal.ay, length:pedal.length, dragged:false
    });
    target.setPointerCapture(event.pointerId);
    command(side,direction);
  }
  function move(event) {
    const gesture = owners.get(event.pointerId);
    if (!gesture) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const along = (event.clientX-gesture.x)*gesture.ax+(event.clientY-gesture.y)*gesture.ay;
    if (!gesture.dragged && Math.abs(along) < 4) return;
    gesture.dragged = true;
    command(gesture.side, gesture.direction + 2*along/Math.max(48,gesture.length));
  }
  function release(event) {
    const gesture = owners.get(event.pointerId);
    if (!gesture) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    owners.delete(event.pointerId);
    const pedal = pedals[gesture.side];
    pedal.owner = null;
    // Let a short tap span a physics frame. Long holds, cancellations and drag releases stop at once.
    const remain = 105-(performance.now()-gesture.start);
    if (event.type === 'pointerup' && !gesture.dragged && remain>0) {
      pedal.timer = window.setTimeout(() => { pedal.timer=0; command(gesture.side,0); }, remain);
    } else command(gesture.side,0);
  }
  function captureEvents(el) {
    el.addEventListener('pointermove',move,true);
    for (const name of ['pointerup','pointercancel','lostpointercapture']) el.addEventListener(name,release,true);
  }
  for (const [side,nodeName] of [['left','PedalL'],['right','PedalR']]) {
    const node = machine.getObjectByName(nodeName);
    if (!node) throw new Error('模型缺少行走踏板 '+nodeName);
    const dom = document.createElement('div');
    dom.className = 'pedal-area';
    dom.dataset.side = side;
    const hint = document.createElement('span');
    hint.className = 'pedal-hint';
    hint.textContent = names[side]+'踏板';
    const pedal = pedals[side] = {
      node,dom,hint,rest:node.quaternion.clone(),owner:null,keyboard:null,timer:0,value:0,
      ax:0,ay:-1,length:65,lastAngle:NaN
    };
    for (const [direction,label,mark] of [[1,'前进','▴'],[-1,'倒车','▾']]) {
      const button = document.createElement('button');
      button.type = 'button'; button.className='pedal-half';
      button.dataset.direction = direction===1 ? 'forward' : 'reverse';
      button.title = names[side]+label+'（按住或前后拖动）';
      button.setAttribute('aria-label',names[side]+label+'踏板');
      const indicator = document.createElement('span');
      indicator.textContent=mark; indicator.setAttribute('aria-hidden','true'); button.appendChild(indicator);
      button.addEventListener('pointerdown',e=>start(e,side,direction));
      button.addEventListener('pointerenter',()=>{ if(!pedal.value)hint.textContent=names[side]+label; });
      captureEvents(button);
      button.addEventListener('keydown',event=>{
        if (!['Space','Enter'].includes(event.code) || !inCab || pedal.owner!==null) return;
        event.preventDefault();
        if(event.repeat)return;
        cancelPulse(pedal); pedal.keyboard=button; command(side,direction);
      });
      const releaseKey=()=>{if(pedal.keyboard===button){pedal.keyboard=null;command(side,0);}};
      button.addEventListener('keyup',event=>{if(['Space','Enter'].includes(event.code)){event.preventDefault();releaseKey();}});
      button.addEventListener('blur',releaseKey);
      dom.appendChild(button);
    }
    dom.appendChild(hint);
    layer.appendChild(dom);
  }
  function hitPedal(event) {
    const rect=canvas.getBoundingClientRect();
    cursor.set((event.clientX-rect.left)*2/rect.width-1,1-(event.clientY-rect.top)*2/rect.height);
    ray.setFromCamera(cursor,camera);
    const hit = ray.intersectObjects([pedals.left.node,pedals.right.node],true)[0];
    if (!hit) return null;
    for(let n=hit.object;n;n=n.parent) {
      for(const side of ['left','right']) if(n===pedals[side].node) {
        const x=n.worldToLocal(point.copy(hit.point)).x;
        return {side,direction:x>=0 ? 1 : -1};
      }
    }
    return null;
  }
  canvas.addEventListener('pointerdown',event=>{
    if(!inCab || event.button>0)return;
    const hit=hitPedal(event);
    if(hit)start(event,hit.side,hit.direction);
  },true);
  captureEvents(canvas);

  function reset() {
    const captures = [...owners.entries()];
    owners.clear();
    for(const [id,gesture] of captures) {
      if(gesture.target.hasPointerCapture(id))gesture.target.releasePointerCapture(id);
    }
    for(const [side,pedal] of Object.entries(pedals)) {
      cancelPulse(pedal);
      pedal.owner=null;
      pedal.keyboard=null;
      command(side,0);
    }
  }
  window.addEventListener('blur',reset);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();});
  function update(left,right) {
    for(const [side,value] of [['left',left],['right',right]]) {
      const pedal=pedals[side];
      const angle=-THREE.MathUtils.degToRad(16)*clamp(Number(value)||0);
      if(Math.abs(angle-pedal.lastAngle)<.0001)continue;
      pedal.lastAngle=angle;
      pedal.node.quaternion.copy(pedal.rest).multiply(rotate.setFromAxisAngle(rockerAxis,angle));
    }
  }
  const toe = new THREE.Vector3(), heel = new THREE.Vector3(), edgeA=new THREE.Vector3(), edgeB=new THREE.Vector3();
  function project(view) {
    if(view!=='cab'){if(inCab)reset();inCab=false;layer.hidden=true;return;}
    inCab=true;layer.hidden=false;
    const width=canvas.clientWidth,height=canvas.clientHeight;
    if (!width||!height)return;
    for(const p of Object.values(pedals)) {
      const projectPoint=(out,x,z)=>p.node.localToWorld(out.set(x,.045,z)).project(camera);
      projectPoint(toe,.183,0); projectPoint(heel,-.163,0);
      projectPoint(edgeA,.01,-.081); projectPoint(edgeB,.01,.081);
      const cx=((toe.x+heel.x)*.25+.5)*width, cy=(.5-(toe.y+heel.y)*.25)*height;
      p.dom.hidden=toe.z< -1||toe.z>1||heel.z< -1||heel.z>1||cx<0||cx>width||cy<0||cy>height;
      if(p.dom.hidden)continue;
      const dx=(toe.x-heel.x)*width/2,dy=(heel.y-toe.y)*height/2;
      const length=Math.max(1,Math.hypot(dx,dy));
      p.ax=dx/length; p.ay=dy/length; p.length=length;
      const across=Math.hypot((edgeA.x-edgeB.x)*width/2,(edgeA.y-edgeB.y)*height/2);
      p.dom.style.left=cx+'px';p.dom.style.top=cy+'px';
      p.dom.style.height=Math.min(140,Math.max(46,length+5))+'px';
      p.dom.style.width=Math.min(85,Math.max(24,across+4))+'px';
      p.dom.style.transform='translate(-50%,-50%) rotate('+Math.atan2(dx,-dy)+'rad)';
    }
  }
  return {update,project,reset,activePointer:id=>owners.has(id)};
}
