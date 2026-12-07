import * as THREE from 'three';

// The H26 handwheel turns 10.5 degrees per degree of front-axle steering.
const HANDWHEEL_TRAVEL = THREE.MathUtils.degToRad(34 * 10.5);
const clampSteer = value => THREE.MathUtils.clamp(value,-1,1);

export function setupTruckCabInput({model,camera,canvas,isActive,getSteer=()=>0}) {
  const controls={}, meshes=[], ownerOf=new Map(), held=new Map();
  const values={steer:0,throttle:0,brake:0};
  for(const [axis,name] of [['steer','SteeringWheel'],['throttle','GasPedal'],['brake','BrakePedal']]) {
    const node=model.getObjectByName(name);
    if(!node)throw new Error('卡车模型缺少 '+name);
    controls[axis]=node;
    node.traverse(child=>{if(child.isMesh){meshes.push(child);ownerOf.set(child,axis);}});
  }
  const wheel=controls.steer, frame=wheel.parent;
  const localAxis=new THREE.Vector3().fromArray(wheel.userData.gltfRotationAxis||[.77,-.64,0])
    .applyQuaternion(wheel.quaternion).normalize();
  const blockers=[];
  model.getObjectByName('HaulCab')?.traverse(node=>{
    if(!node.isMesh || ownerOf.has(node) || /glass|glazing/i.test(node.name))return;
    const materials=Array.isArray(node.material)?node.material:[node.material];
    if(materials.some(m=>m?.visible!==false&&(!m?.transparent||(m.opacity??1)>.6)))blockers.push(node);
  });
  const raycast=new THREE.Raycaster(),ndc=new THREE.Vector2(), plane=new THREE.Plane();
  const center=new THREE.Vector3(),worldNormal=new THREE.Vector3(),towardEye=new THREE.Vector3();
  const crossing=new THREE.Vector3(),cross=new THREE.Vector3(),current=new THREE.Vector3();
  const hits=[],obstacles=[];
  let oldCursor=null,lastHover=0;

  function cursor(value) {
    if(value){
      if(oldCursor===null)oldCursor=canvas.style.cursor;
      canvas.style.cursor=value;
    }else if(oldCursor!==null){canvas.style.cursor=oldCursor;oldCursor=null;}
  }
  function setRay(x,y,rect) {
    ndc.set((x-rect.left)*2/rect.width-1,1-(y-rect.top)*2/rect.height);
    raycast.setFromCamera(ndc,camera);
  }
  function pick(x,y,rect) {
    setRay(x,y,rect);hits.length=0;
    const first=raycast.intersectObjects(meshes,false,hits)[0];
    if(!first)return null;
    if(blockers.length) {
      obstacles.length=0;
      raycast.far=first.distance-.002;
      const blocked=raycast.intersectObjects(blockers,false,obstacles).length>0;
      raycast.far=Infinity;
      if(blocked)return null;
    }
    return ownerOf.get(first.object);
  }
  function hitControl(event,touchAssist=false) {
    if(!isActive())return null;
    const rect=canvas.getBoundingClientRect();
    if(!rect.width||!rect.height)return null;
    camera.updateWorldMatrix(true,false);
    for(const node of Object.values(controls))node.updateWorldMatrix(true,true);
    let axis=pick(event.clientX,event.clientY,rect);
    // A few pixels of tolerance help a fingertip catch the real, thin rim. Every
    // candidate must still hit visible model geometry; the open footwell is free look.
    if(!axis&&touchAssist&&event.pointerType==='touch'){
      for(const [dx,dy] of [[-5,0],[5,0],[0,-5],[0,5]]) {
        axis=pick(event.clientX+dx,event.clientY+dy,rect);
        if(axis)break;
      }
    }
    return axis;
  }
  function wheelVector(x,y,out) {
    camera.updateWorldMatrix(true,false);frame.updateWorldMatrix(true,false);
    wheel.getWorldPosition(center);
    worldNormal.copy(localAxis).transformDirection(frame.matrixWorld);
    plane.setFromNormalAndCoplanarPoint(worldNormal,center);
    setRay(x,y,canvas.getBoundingClientRect());
    if(!raycast.ray.intersectPlane(plane,crossing))return 0;
    frame.worldToLocal(out.copy(crossing)).sub(wheel.position);
    const magnitude=out.length();
    if(magnitude>1e-6)out.divideScalar(magnitude);
    return magnitude;
  }
  function consume(event) { event.preventDefault();event.stopImmediatePropagation(); }
  function down(event) {
    if(event.button>0||!isActive()||document.querySelector('dialog[open]'))return;
    const axis=hitControl(event,true);
    if(!axis)return;
    consume(event);
    if([...held.values()].some(gesture=>gesture.axis===axis))return;
    const gesture={axis,startX:event.clientX};
    if(axis==='steer'){
      gesture.steer=clampSteer(Number(getSteer())||0);
      gesture.previous=new THREE.Vector3();
      gesture.hub=wheelVector(event.clientX,event.clientY,gesture.previous)<.045;
      gesture.start=gesture.steer;
      camera.getWorldPosition(towardEye).sub(center);
      gesture.faceSign=worldNormal.dot(towardEye)>=0?1:-1;
      const rim=frame.localToWorld(current.copy(wheel.position).add(new THREE.Vector3(0,0,.20))).project(camera);
      const cp=center.clone().project(camera),rect=canvas.getBoundingClientRect();
      gesture.radius=Math.max(30,.5*Math.hypot((rim.x-cp.x)*rect.width,(rim.y-cp.y)*rect.height));
      values.steer=gesture.steer;cursor('grabbing');
    }else{values[axis]=1;cursor('pointer');}
    held.set(event.pointerId,gesture);
    canvas.setPointerCapture(event.pointerId);
  }
  function move(event) {
    const gesture=held.get(event.pointerId);
    if(!gesture) {
      if(event.pointerType==='mouse'&&!event.buttons&&!held.size){
        if(!isActive()){cursor(null);return;}
        const now=performance.now();if(now-lastHover<40)return;lastHover=now;
        const axis=hitControl(event);
        cursor(axis==='steer'?'grab':axis?'pointer':null);
      }
      return;
    }
    consume(event);
    if(!isActive()){reset();return;}
    if(gesture.axis!=='steer')return;
    if(gesture.hub){
      values.steer=clampSteer(gesture.start-(event.clientX-gesture.startX)/(gesture.radius*1.35));
    }else if(wheelVector(event.clientX,event.clientY,current)>.032){
      // Work in the non-spinning cab frame. Successive signed arc increments
      // cross the 180-degree seam and continue to work while the truck turns.
      cross.crossVectors(gesture.previous,current);
      const delta=Math.atan2(gesture.faceSign*localAxis.dot(cross),gesture.previous.dot(current));
      gesture.steer=clampSteer(gesture.steer+delta/HANDWHEEL_TRAVEL);
      gesture.previous.copy(current);values.steer=gesture.steer;
    }
  }
  function end(event) {
    const gesture=held.get(event.pointerId);
    if(!gesture)return;
    consume(event);
    held.delete(event.pointerId);values[gesture.axis]=0;
    if(!held.size)cursor(null);
  }
  function reset() {
    const ids=[...held.keys()];held.clear();
    values.steer=values.throttle=values.brake=0;
    for(const id of ids)if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
    cursor(null);
  }
  function leave() { if(!held.size)cursor(null); }
  function visibility() {if(document.hidden)reset();}
  const listeners=[['pointerdown',down],['pointermove',move],['pointerup',end],
    ['pointercancel',end],['lostpointercapture',end],['pointerleave',leave]];
  for(const [type,fn] of listeners)canvas.addEventListener(type,fn,true);
  window.addEventListener('blur',reset);
  window.addEventListener('sim-input-release',reset);
  document.addEventListener('visibilitychange',visibility);
  return {
    read(){if(!isActive()&&(held.size||oldCursor!==null))reset();return values;},
    activePointer:id=>held.has(id),
    reset,
    dispose(){
      reset();
      for(const [type,fn] of listeners)canvas.removeEventListener(type,fn,true);
      window.removeEventListener('blur',reset);window.removeEventListener('sim-input-release',reset);
      document.removeEventListener('visibilitychange',visibility);
    }
  };
}
