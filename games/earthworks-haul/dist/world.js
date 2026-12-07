import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { YardGround } from './yard-ground.js';
import { setupTracks } from './tracks.js';
import { setupPedals } from './pedals.js';
import { CrawlerDrive, Powertrain } from './drivetrain.js';
import { createEarthmoving } from './earthmoving.js';
import { Exhaust } from './exhaust.js';
import { Photography } from './photography.js';
import { CabInstruments } from './cab-instruments.js';
import { BucketLinkage } from './bucket-linkage.js';
import { HaulTruck } from './haul-truck.js';
import { HaulDispatch } from './dispatch.js';
import { setupTruckCabInput } from './truck-cab-input.js';
import { CameraMount, WheelZoom } from './vehicle-camera.js';

const DEG = THREE.MathUtils.degToRad, clamp = THREE.MathUtils.clamp;
const canvas = document.querySelector('#viewport');
const axisX = new THREE.Vector3(1,0,0);
const point = () => new THREE.Vector3();
const state = {vehicle:'excavator',view:'exterior',rear:false,swing:0,boom:38,stick:-108,bucket:73,load:0,moved:0,action:'待机'};
const input = {swing:0,stick:0,boom:0,bucket:0,travel:0,steer:0,brake:0,tip:0};
const handles = {left:{x:0,y:0},right:{x:0,y:0}};
const engine = new Powertrain();
const player = new THREE.Group();
const scene = new THREE.Scene();
const sunVector=new THREE.Vector3(24.7,19.45,14.65);
const camera = new THREE.PerspectiveCamera(40,1,.045,410);
let renderer, orbit, yard, machine, truckModel, truck, soil, earth, drive, pedals, exhaust, truckExhaust, photography, dispatch;
let rig={}, hydraulics=[], grips, aimYaw=0, aimPitch=0, uiClock=0, obstacleBoxes=[];
let redraw=true, alive=false, lastTime=0, requestId=0, accumulator=0, shadowAge=0, frameAge=0;
const target=point(),prevPlayer=point(),tip=point(),aim=point(),pos=point();
const axisDirection=point(),pinA=point(),pinB=point(),step=point(),previousOrientation=new THREE.Quaternion();
const shadowPose={position:point(),crawler:point(),truck:point(),orientation:new THREE.Quaternion(),truckRotation:new THREE.Quaternion(),
  swing:Infinity,boom:0,stick:0,bucket:0,bed:0,gate:0,terrainVersion:-1,cargoVersion:-1};
let shadowSoil=false,maxPixelRatio=1,slowTime=0,fastTime=0,frameMean=1/60;
let defaultRotations,tracks,directSun,instruments,bucketLink;
let truckCabInput;
const cameraMount=new CameraMount();
let wheelZoom,orbitDirty=false;
const isTrucking=()=>state.vehicle==='truck';
const subject=()=>isTrucking()&&truck?truck.root:player;
const lessonButton=document.getElementById('loading-lesson');
let lessonIndex=-1,lessonTime=0,lessonCommand={};
// Each stage drives the same hydraulic valves as the manual controls. The lesson
// advances on measured joint angles, captured soil and real flight time.
const lesson=[
  ['打开铲斗',{bucket:-1},()=>state.bucket>=112],
  ['降臂接地',{boom:-1},()=>state.boom<22],
  ['切土装斗',{boom:-1,bucket:1,stick:-1},()=>earth.load>.37||(state.bucket<34&&earth.load>.24)],
  ['收斗留土',{bucket:1},()=>state.bucket<28],
  ['抬过车厢',{boom:1},()=>state.boom>52],
  ['伸出斗杆',{stick:1},()=>state.stick>-92],
  ['左回转对位',{swing:1},()=>state.swing>21],
  ['等待回转停稳',{},()=>lessonTime>=1.34],
  ['开斗装车',{bucket:-1},()=>earth.load<.00001],
  ['等待土方落稳',{},()=>lessonTime>1&&earth.airborne<.00001]
];
function stopLesson(){lessonIndex=-1;lessonCommand={};}
function canDemonstrate(){
  return alive&&!isTrucking()&&Math.abs(state.boom-38)<1&&Math.abs(state.bucket-73)<1&&Math.abs(state.stick+108)<1&&
    Math.abs(state.swing)<1&&earth.excavated<.002&&Math.hypot(player.position.x,player.position.z)<.24&&Math.abs(drive.heading)<.035&&
    Math.hypot(truck.loadingPoint.x-4.8,truck.loadingPoint.z+3.4)<.25&&Math.abs(truck.heading)<.06&&truck.bedAngle<1;
}
function stepLesson(dt){
  if(lessonIndex<0)return;
  lessonTime+=dt;
  if(lesson[lessonIndex][2]()){
    if(++lessonIndex===lesson.length){stopLesson();return;}
    lessonTime=0;
  }else if(lessonTime>8){stopLesson();return;}
  lessonCommand=lesson[lessonIndex][1];
}
function report() {
  dispatch?.update(player,truck,state.vehicle,state.rear);
  const teaching=lessonIndex>=0;
  lessonButton.hidden=!teaching&&!canDemonstrate();
  const caption=teaching?'停止示范 · '+lesson[lessonIndex][0]:'▷  示范装一斗';
  if(lessonButton.textContent!==caption)lessonButton.textContent=caption;
  window.simUI?.update({vehicle:state.vehicle,view:state.view,rear:state.rear,swing:isTrucking()?truck.heading/DEG(1):state.swing,bucketLoad:state.load/(earth?.capacity||.82),
    truckLoad:truck?.load,truckCapacity:truck?.capacity,speed:truck?.speed||0,bedAngle:truck?.bedAngle,
    parkingBrake:!!(isTrucking()?truck:drive)?.parkingBrake,
    movedVolume:dispatch?.total||0,action:state.action,boom:state.boom,stick:state.stick,bucket:state.bucket,
    engineRpm:isTrucking()?truck.rpm:engine.rpm,engineLoad:isTrucking()?truck.engineLoad:engine.load,pressureMPa:engine.pressure,soot:engine.smoke,
    leftTrack:drive?.left||0,rightTrack:drive?.right||0,heading:drive?.heading||0,
    pitch:drive?Math.asin(clamp(2*(player.quaternion.x*player.quaternion.y+player.quaternion.w*player.quaternion.z),-1,1))/DEG(1):0,
    trackPenetration:drive?.penetration||0,
    position:[player.position.x,player.position.y,player.position.z],payloadKg:earth?.massKg||0});
}
function getNamed(root,name) {
  const n=root.getObjectByName(name);
  if (!n) throw new Error('模型缺少节点 '+name);
  return n;
}
function getMesh(root,name) {
  const n=getNamed(root,name);
  if(n.isMesh) return n;
  let mesh;
  n.traverse(v=>{if(!mesh && v.isMesh) mesh=v});
  if(!mesh) throw new Error('模型表面缺失 '+name);
  return mesh;
}
function setupRenderer() {
  renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance',alpha:false});
  maxPixelRatio=Math.min(devicePixelRatio,innerWidth < 800 ? 1.55 : 1.7);
  renderer.setPixelRatio(maxPixelRatio);
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.03;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.autoUpdate=false; renderer.shadowMap.needsUpdate=true;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.setClearColor(0xb6c9d0);
  scene.background=new THREE.Color(0xb6c9d0);
  scene.fog=new THREE.FogExp2(0xc8c7be,.0035);
  const sun=new THREE.DirectionalLight(0xffe6cb,2.45);
  directSun=sun;
  sun.position.copy(sunVector);
  sun.castShadow=true;
  const shadow=sun.shadow;
  shadow.mapSize.setScalar(2048);
  Object.assign(shadow.camera,{left:-24,right:24,top:22,bottom:-22,near:1,far:85});
  shadow.normalBias=.016;
  shadow.bias=-.00010;
  sun.target.position.set(0,0,0);
  scene.add(sun,sun.target,new THREE.HemisphereLight(0xe1eaf5,0x987251,.31));
  photography=new Photography(renderer);
  orbit=new OrbitControls(camera,canvas);
  orbit.enableDamping=true;
  orbit.dampingFactor=.1;
  orbit.minDistance=4.5; orbit.maxDistance=57;
  orbit.maxPolarAngle=Math.PI*.483;
  orbit.minPolarAngle=.22;
  orbit.enablePan=false;
  orbit.rotateSpeed=.56; orbit.zoomSpeed=.8;
  orbit.addEventListener('change',()=>{orbitDirty=true;});
  wheelZoom=new WheelZoom(canvas,camera,orbit,()=>alive&&state.view==='exterior');
  scene.add(player);
  canvas.style.touchAction='none';
}
function resize(fit=false) {
  redraw=true;
  const w=canvas.clientWidth || innerWidth, h=canvas.clientHeight || innerHeight;
  renderer.setSize(w,h,false); photography.resize();camera.aspect=w/h;
  camera.fov=state.view==='cab' ? (w/h < .8 ? 84 : 73) : (w/h<.85 ? 49 : 36);
  camera.clearViewOffset();
  if(state.view!=='cab') camera.setViewOffset(w,h,0,Math.round(h*(w/h<.85 ? .055 : .008)),w,h);
  camera.updateProjectionMatrix();
  if(fit && state.view!=='cab') fitExterior();
}
function fitExterior() {
  redraw=true;
  wheelZoom?.reset();
  const width=isTrucking()?8.7:12.8;
  const distance=Math.max(isTrucking()?13.2:18.4,width/(2*Math.tan(DEG(camera.fov/2))*camera.aspect*.82));
  const focus=subject();
  orbit.target.copy(focus.position);
  const direction=new THREE.Vector3();
  if(isTrucking()){
    orbit.target.y+=1.5;
    direction.set(-.91,.44,.47).applyAxisAngle(THREE.Object3D.DEFAULT_UP,truck.heading);
  }else{
    orbit.target.add(new THREE.Vector3(2.6,1.65,-1.15));
    direction.set(-.64,.35,-.86);
  }
  direction.normalize().multiplyScalar(distance);
  camera.position.copy(orbit.target).add(direction);
  orbit.update();
}
function lighting(hdr,photo) {
  hdr.mapping=THREE.EquirectangularReflectionMapping;
  scene.environment=hdr;scene.environmentRotation.y=.09;scene.environmentIntensity=1.02;
  // Keep the photographed horizon at its original panoramic resolution without allocating an 8K cubemap.
  photo.colorSpace=THREE.SRGBColorSpace;
  photo.wrapS=THREE.RepeatWrapping;photo.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
  const dome=new THREE.Mesh(new THREE.SphereGeometry(1,48,24),new THREE.ShaderMaterial({
    uniforms:{panorama:{value:photo}},side:THREE.BackSide,depthWrite:false,
    vertexShader:`varying vec3 ray;void main(){ray=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position=p.xyww;}`,
    fragmentShader:`uniform sampler2D panorama;varying vec3 ray;
    void main(){vec3 d=normalize(ray);float a=atan(d.z,d.x)+.09;
    float elev=asin(clamp(d.y,-1.,1.));
    // The street frontage is beyond the playable yard. Project its low-elevation
    // band at the setback of the modelled perimeter, preserving the sky and sun.
    float band=1.-smoothstep(.10,.55,abs(elev));
    float mapped=atan(tan(clamp(elev,-1.5707,1.5707))*(1.+.77*band));
    vec3 c=texture2D(panorama,vec2(fract(.5+a/6.2831853),.5+mapped/3.14159265)).rgb;
    gl_FragColor=vec4(mix(c,vec3(.46,.50,.54),.055*band),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`
  }));
  // Draw the distant panorama after solid surfaces so the depth buffer rejects covered pixels.
  dome.frustumCulled=false;dome.renderOrder=10000;scene.add(dome);
}
function prepareMeshes(root,isMachine) {
  const seen=new Set();
  root.traverse(o=>{
    if(!o.isMesh) return;
    o.castShadow=isMachine || !/soil|ground|land|horizon|terrain|clod|tree|vegetation/i.test(o.name);
    o.receiveShadow=true;
    const mats=Array.isArray(o.material)?o.material:[o.material];
    for(const m of mats) {
      if(seen.has(m)) continue;
      seen.add(m);
      if(m.map) m.map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
      if(/Tree canopy atlas|scanned leaf sprays/i.test(m.name)){
        m.transparent=false; m.alphaTest=.38; m.alphaToCoverage=true; m.depthWrite=true; m.side=THREE.DoubleSide;
      }
      if(/glass|glazing|windscreen/i.test(m.name)) {
        if('transmission' in m) m.transmission=0;
        m.transparent=true; m.opacity=Math.min(m.opacity,.20); m.depthWrite=false;
      }
    }
  });
}

function aimLocal(o,otherPin) {
  o.parent.worldToLocal(axisDirection.copy(otherPin)).sub(o.position).normalize();
  o.quaternion.setFromUnitVectors(axisX,axisDirection);
}
function setRig() {
  rig.Swing.rotation.y=DEG(state.swing);
  rig.Boom.rotation.z=DEG(state.boom);
  rig.Stick.rotation.z=DEG(state.stick);
  rig.Bucket.rotation.z=DEG(state.bucket);
  bucketLink?.solve(DEG(state.bucket),true);
}
function updateStruts() {
  for(const h of hydraulics){
    h.a.getWorldPosition(pinA);h.b.getWorldPosition(pinB);
    aimLocal(h.barrel,pinB);aimLocal(h.rod,pinA);
    if(h.shaft){
      const d=pinB.distanceTo(pinA);
      const {gland,overlap,eye_offset}=h.shaft.userData;
      h.shaft.scale.x=Math.max(.02,d-gland-eye_offset+overlap);
    }
  }

}
function setupRig() {
  if(machine.getObjectByName('BucketRocker'))bucketLink=new BucketLinkage(machine);
  for(const name of ['Swing','Boom','Stick','Bucket','BucketTip','JoystickL','JoystickR','CabEye','CabLook']) rig[name]=getNamed(machine,name);
  for(const prefix of ['Boom','Stick','Bucket']) {
    hydraulics.push({joint:rig[prefix],a:getNamed(machine,prefix+'HydA'),b:getNamed(machine,prefix+'HydB'),
      barrel:getNamed(machine,prefix+'Barrel'),rod:getNamed(machine,prefix+'Rod'),shaft:machine.getObjectByName(prefix+'Shaft')});
  }

  jointLimits.bucket=[rig.Bucket.userData.min_angle_deg,rig.Bucket.userData.max_angle_deg];
  defaultRotations=[rig.JoystickL.quaternion.clone(),rig.JoystickR.quaternion.clone()];
  tracks=setupTracks(machine);
  if(machine.getObjectByName('CabMirror'))instruments=new CabInstruments(machine);
  setRig(); updateStruts();
}
const travelPedal={left:0,right:0};
const limitState={boom:false,stick:false,bucket:false};
const jointLimits={boom:[6,69],stick:[-146,-37],bucket:[-30,134]};
const axisZ=new THREE.Vector3(0,0,1);
const tmpQuat=new THREE.Quaternion();
const gravity=new THREE.Vector3(0,-9.81,0);
const workCOM=Array.from({length:4},point);
const kinematic={boom:{},stick:{},bucket:{}};
const probes=[[0,0,0],[-.74,-.79,-.49],[-.74,-.79,.49],[.30,-.80,0],[.53,-.51,-.47],[.53,-.51,.47]];
const starts=Array.from({length:3},point),normal=point(),radial=point(),line=point(),moment=point();
const pivot=point(),ballast=point(),armMass=[1980,1040,650,0],jointKeys=['boom','stick','bucket'];
const lastGeometry={rotation:new THREE.Quaternion(),boom:NaN,stick:NaN,bucket:NaN,swing:NaN,mass:NaN};
const probePoints=Array.from({length:probes.length+3},point);
function armGeometry() {
  const g=lastGeometry,kg=earth.massKg;
  if(drive.stationary&&g.boom===state.boom&&g.stick===state.stick&&g.bucket===state.bucket&&
    g.swing===state.swing&&g.mass===kg&&g.rotation.equals(player.quaternion))return kinematic;
  g.boom=state.boom;g.stick=state.stick;g.bucket=state.bucket;g.swing=state.swing;g.mass=kg;g.rotation.copy(player.quaternion);
  rig.Boom.getWorldPosition(starts[0]);rig.Stick.getWorldPosition(starts[1]);rig.Bucket.getWorldPosition(starts[2]);
  workCOM[0].lerpVectors(starts[0],starts[1],.48);
  workCOM[1].lerpVectors(starts[1],starts[2],.47);
  workCOM[2].set(.02,-.42,0);rig.Bucket.localToWorld(workCOM[2]);
  workCOM[3].set(-.04,-.46,0);rig.Bucket.localToWorld(workCOM[3]);
  const mass=armMass;mass[3]=earth.massKg;
  for(const [i,key] of jointKeys.entries()){
    const h=hydraulics[i],origin=starts[i];
    normal.copy(axisZ).applyQuaternion(h.joint.getWorldQuaternion(tmpQuat));
    h.a.getWorldPosition(pinA);h.b.getWorldPosition(pinB);
    radial.subVectors(pinB,origin);line.subVectors(pinB,pinA).normalize();
    const g=kinematic[key];g.jac=(key==='bucket'&&bucketLink)?bucketLink.momentArm(DEG(state.bucket)):line.dot(moment.crossVectors(normal,radial));g.gravityTorque=0;
    for(let j=i;j<4;j++)g.gravityTorque+=moment.subVectors(workCOM[j],origin).cross(gravity).dot(normal)*mass[j];
    g.soilLever=[.90,.66,.39][i];
  }
  rig.Swing.getWorldPosition(pivot);
  rig.Swing.localToWorld(ballast.set(-1.49,.64,.33));
  let mx=3530*(ballast.x-pivot.x),mz=3530*(ballast.z-pivot.z),inertia=17300;
  for(let j=0;j<4;j++){
    const dx=workCOM[j].x-pivot.x,dz=workCOM[j].z-pivot.z;
    inertia+=mass[j]*(dx*dx+dz*dz);
    if(j<3){mx+=mass[j]*dx;mz+=mass[j]*dz;}
  }
  kinematic.momentX=mx;kinematic.momentZ=mz;kinematic.slewInertia=inertia;
  return kinematic;
}
function obstacleDepth(){
  const points=probePoints;
  for(let i=0;i<probes.length;i++)rig.Bucket.localToWorld(points[i].fromArray(probes[i]));
  rig.Stick.localToWorld(points[6].set(1.3,0,0));rig.Stick.getWorldPosition(points[7]);
  rig.Boom.localToWorld(points[8].set(2.4,.45,0));
  let maximum=0;
  for(const c of obstacleBoxes){
    for(const p of points){
      const x=p.x-c.x,z=p.z-c.z;
      if(Math.abs(x)>c.radius||Math.abs(z)>c.radius||Math.abs(p.y-c.y)>c.hy+.06)continue;
      const u=x*c.cos-z*c.sin,v=x*c.sin+z*c.cos;
      maximum=Math.max(maximum,Math.min(c.hx+.06-Math.abs(u),c.hy+.06-Math.abs(p.y-c.y),c.hz+.06-Math.abs(v)));
    }
  }
  return Math.max(maximum,truck?.obstacleDepth(points)||0);
}
function setupYard() {
  const workNode=getNamed(yard,'WorkSoil'), groundMesh=getMesh(yard,'WorkSoil');
  const tiles=[groundMesh];
  yard.traverse(node=>{if(/^WorkSoilTile_\d+_\d+$/.test(node.name))tiles.push(getMesh(node,node.name));});
  soil=new YardGround(tiles);
  const colliders=JSON.parse(workNode.userData.colliders_json||groundMesh.userData.colliders_json||'[]');
  obstacleBoxes=colliders.map(o=>({x:o.center[0],y:o.center[2],z:-o.center[1],hx:o.size[0]/2,hy:o.size[2]/2,
    hz:o.size[1]/2,cos:Math.cos(o.yaw),sin:Math.sin(o.yaw),radius:Math.hypot(o.size[0],o.size[1])*.5+.1}));
  drive=new CrawlerDrive(player,soil,colliders);
  dispatch=new HaulDispatch(soil);
  earth=createEarthmoving({scene,soil,bucket:rig.Bucket,tip:rig.BucketTip,fillPrototype:getMesh(yard,'BucketFill'),clodPrototype:getMesh(yard,'SoilClod')});
  truck=new HaulTruck({model:truckModel,scene,soil,earth,drive,onUnload:(x,z,v)=>dispatch.deposit(x,z,v)});
  truck.attachExcavator(rig);
  truckCabInput=setupTruckCabInput({model:truckModel,camera,canvas,
    isActive:()=>alive&&isTrucking()&&state.view==='cab'&&!state.rear,
    getSteer:()=>truck.steering/DEG(34)});
  exhaust=new Exhaust(scene,getNamed(machine,'ExhaustOutlet'));
  truckExhaust=new Exhaust(scene,getNamed(truckModel,'ExhaustTip'));
  pedals=setupPedals({machine,camera,canvas,stage:canvas.parentElement,onInput:(side,value)=>{if(value)stopLesson();travelPedal[side]=value;}});
}
function readControl(id) {
  if(isTrucking())return 0;
  if(lessonIndex>=0)return lessonCommand[id]||0;
  const h= id==='swing' ? -handles.left.x : id==='stick' ? -handles.left.y :
    id==='boom' ? handles.right.y : id==='bucket' ? -handles.right.x : 0;
  return clamp(input[id]+h,-1,1);
}
function simulate(dt) {
  stepLesson(dt);
  const command={swing:readControl('swing'),boom:readControl('boom'),bucket:readControl('bucket'),stick:readControl('stick')};
  const requestedLeft=isTrucking()?0:input.travel-.74*input.steer+travelPedal.left;
  const requestedRight=isTrucking()?0:input.travel+.74*input.steer+travelPedal.right;
  const mix=Math.max(1,Math.abs(requestedLeft),Math.abs(requestedRight));
  command.left=requestedLeft/mix;command.right=requestedRight/mix;
  const before={boom:state.boom,stick:state.stick,bucket:state.bucket,swing:state.swing};
  const rates=engine.step(dt,command,armGeometry(),earth,drive,limitState);
  rig.BucketTip.getWorldPosition(tip);
  const previousDepth=soil.sample(tip.x,tip.z)-tip.y;
  const activeJoints=Math.max(...Object.values(rates).map(Math.abs))>.02;
  const oldSolid=activeJoints?obstacleDepth():0;
  for(const key of ['boom','stick','bucket']){
    const [low,high]=jointLimits[key],target=state[key]+rates[key]*dt;
    state[key]=clamp(target,low,high);limitState[key]=target!==state[key];
  }
  state.swing=(state.swing+rates.swing*dt)%360;
  setRig();rig.BucketTip.getWorldPosition(tip);
  const depth=soil.sample(tip.x,tip.z)-tip.y;
  const allowed=command.bucket>.025||command.stick<-.08?.37:.17;
  const solid=activeJoints?obstacleDepth():0;
  let portion=1;
  if(depth>allowed && depth>previousDepth+.00001)portion=clamp((allowed-previousDepth)/(depth-previousDepth),0,1);
  if(solid>.02 && solid>oldSolid+.00001)portion=Math.min(portion,clamp((.02-oldSolid)/(solid-oldSolid),0,1));
  if(portion<.999){
    for(const key of ['boom','stick','bucket','swing']){
      if(key==='swing' && solid<=.02)continue;
      const next=THREE.MathUtils.lerp(before[key],state[key],portion);
      if(key!=='swing'&&Math.abs(next-state[key])>.0001)limitState[key]=true;
      state[key]=next;
    }
    setRig();rig.BucketTip.getWorldPosition(tip);
  }
  const cutting=earth.step(dt,{curl:engine.valves.bucket,stick:engine.valves.stick,boom:engine.valves.boom,swing:engine.valves.swing,bucketAngle:state.bucket});
  state.load=earth.load;state.moved=earth.moved;
  prevPlayer.copy(subject().position);previousOrientation.copy(subject().quaternion);
  cameraMount.beforeStep(subject());
  const pushing=command.boom<-.15 && depth>.035;
  if(isTrucking()){
    const cab=truckCabInput.read();
    truck.preStep(dt,{
      throttle:input.travel<0?input.travel:Math.max(input.travel,cab.throttle),
      steer:clamp(input.steer+cab.steer,-1,1),
      brake:Math.max(input.brake,cab.brake),tip:input.tip
    });
  }else truck.preStep(dt);
  drive.step(dt,command.left,command.right,clamp(.40+.60*engine.rpm/1800,.48,1),{
    geometry:kinematic,slewReaction:engine.slewReaction,bucketPosition:tip,loadKg:earth.massKg,cutResistance:pushing?Math.max(earth.resistance,limitState.boom?.5:0):earth.resistance,pressing:pushing});
  truck.postStep(dt);dispatch.step(dt,truck);
  step.subVectors(subject().position,prevPlayer);
  visualControls.left=command.left;visualControls.right=command.right;
  exhaust.step(dt,engine,drive.body.velocity);
  truckExhaust.step(dt,{fuel:truck.engineLoad,smoke:.016+truck.engineLoad**2*.5},truck.body.velocity);
  const differential=(command.right-command.left)/2;
  const values={swing:engine.valves.swing,stick:engine.valves.stick,boom:engine.valves.boom,bucket:engine.valves.bucket,
    travel:(command.left+command.right)/2,steer:differential};
  const labels={swing:['向右回转','向左回转'],stick:['斗杆回收','斗杆伸出'],boom:['动臂下降','动臂抬升'],
    bucket:['铲斗展开','铲斗内收'],travel:['履带后退','履带前进'],steer:['向右转向','向左转向']};
  const key=Object.keys(values).reduce((a,b)=>Math.abs(values[a])>=Math.abs(values[b])?a:b);
  state.action=Math.abs(values[key])<.07?'待机':labels[key][values[key]>0?1:0];
  if(earth.cutting)state.action='正在挖土';
  if(earth.dumping||earth.airborne>.025)state.action='正在卸土';
  if(earth.blockedDump)state.action='返回作业面卸土';
  return Boolean(truck.active||activeJoints||cutting||earth.active||Math.abs(drive.left)+Math.abs(drive.right)>.015||
    step.lengthSq()>1e-7||1-Math.abs(previousOrientation.dot(subject().quaternion))>1e-9);
}
const visualControls={left:0,right:0},leverEuler=new THREE.Euler();
const lastStruts={boom:NaN,stick:NaN,bucket:NaN};
function poseControls(){
  if(lastStruts.boom!==state.boom||lastStruts.stick!==state.stick||lastStruts.bucket!==state.bucket){
    updateStruts();lastStruts.boom=state.boom;lastStruts.stick=state.stick;lastStruts.bucket=state.bucket;
  }
  tracks.update(drive.leftPhase,drive.rightPhase);
  pedals.update(visualControls.left,visualControls.right);
  rig.JoystickL.quaternion.copy(defaultRotations[0]).multiply(tmpQuat.setFromEuler(leverEuler.set(-engine.valves.swing*.19,0,-engine.valves.stick*.22)));
  rig.JoystickR.quaternion.copy(defaultRotations[1]).multiply(tmpQuat.setFromEuler(leverEuler.set(-engine.valves.bucket*.19,0,engine.valves.boom*.22)));
}

const pointers=new Map();
const cast=new THREE.Raycaster();
function releasePointer(id){
  const drag=pointers.get(id); if(!drag)return;
  if(drag.side!=='look'){
    handles[drag.side].x=0; handles[drag.side].y=0;
    grips[drag.side].dataset.active='false';
  }
  pointers.delete(id);
}
function beginDrag(e,side){
  if(state.view!=='cab'||!alive||e.button>0)return;
  if([...pointers.values()].some(p=>p.side===side))return;
  if(side!=='look')stopLesson();
  e.preventDefault();
  pointers.set(e.pointerId,{side,x:e.clientX,y:e.clientY,yaw:aimYaw,pitch:aimPitch});
  e.currentTarget.setPointerCapture(e.pointerId);
  if(side!=='look')grips[side].dataset.active='true';
}
function moveDrag(e){
  const drag=pointers.get(e.pointerId);
  if(!drag)return;
  e.preventDefault();
  const x=e.clientX-drag.x, y=e.clientY-drag.y;
  if(drag.side==='look'){
    redraw=true;
    aimYaw=clamp(drag.yaw-x*.004,-1.38,1.38);
    aimPitch=clamp(drag.pitch+y*.0036,-.58,.65);
  }else{
    const r=e.pointerType==='touch'?38:49;
    handles[drag.side].x=clamp(x/r,-1,1); handles[drag.side].y=clamp(y/r,-1,1);
  }
}
function gripEvents(el){
  el.addEventListener('pointermove',moveDrag);
  for(const evt of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(evt,e=>releasePointer(e.pointerId));
}
function createGrips() {
  const box=document.createElement('div');
  box.className='cab-grips'; box.hidden=true;
  canvas.parentElement.appendChild(box);
  grips={box};
  for(const [side,label] of [['left','左拨杆'],['right','右拨杆']]){
    const b=document.createElement('button'); b.type='button'; b.className='grip-tag';
    b.setAttribute('aria-label',label+'，按住并拖动'); b.innerHTML='<span>'+label+'</span>';
    b.addEventListener('pointerdown',e=>beginDrag(e,side));
    gripEvents(b);box.appendChild(b);grips[side]=b;
  }
  canvas.addEventListener('pointerdown',e=>{
    if(state.view!=='cab'||!alive||pedals?.activePointer(e.pointerId))return;
    if(isTrucking()){if(!state.rear)beginDrag(e,'look');return;}
    const r=canvas.getBoundingClientRect();
    const pointer=new THREE.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height);
    cast.setFromCamera(pointer,camera);
    const hit=cast.intersectObjects([rig.JoystickL,rig.JoystickR],true)[0];
    let node=hit?.object,side='look';
    while(node){
      if(node===rig.JoystickL){side='left';break;}
      if(node===rig.JoystickR){side='right';break;}
      node=node.parent;
    }
    beginDrag(e,side);
  });
  gripEvents(canvas);
}
function poseCab() {
  const chassis=subject(),stableFrame=cameraMount.toStableFrame(chassis);
  if(state.rear&&isTrucking()){
    truck.root.localToWorld(pos.set(-3.72,2.05,0));truck.root.localToWorld(aim.set(-12,-.25,0));
  }else{
    (isTrucking()?truck.cabEye:rig.CabEye).getWorldPosition(pos);(isTrucking()?truck.cabLook:rig.CabLook).getWorldPosition(aim);
  }
  pos.applyMatrix4(stableFrame);aim.applyMatrix4(stableFrame).sub(pos).normalize();
  const yaw=Math.atan2(-aim.z,aim.x)+aimYaw;
  const pitch=Math.asin(clamp(aim.y,-1,1))+aimPitch;
  target.set(Math.cos(pitch)*Math.cos(yaw),Math.sin(pitch),-Math.cos(pitch)*Math.sin(yaw)).add(pos);
  camera.position.copy(pos);camera.up.set(0,1,0).applyQuaternion(cameraMount.rotation);camera.lookAt(target);camera.updateMatrixWorld(true);
  if(isTrucking())return;
  pedals?.project('cab');
  for(const [side,node] of [['left',rig.JoystickL],['right',rig.JoystickR]]){
    // The control hotspot follows the top of the physical grip.
    const p=node.localToWorld(pos.set(0,.34,0)).project(camera);
    const el=grips[side];
    const x=(p.x+1)*.5, y=(1-p.y)*.5;
    el.hidden=p.z>1||p.z<0||x<.015||x>.985||y<.02||y>.985;
    if(!el.hidden){el.style.left=(x*100)+'%';el.style.top=(y*100)+'%';}
  }
}
function clearInput(){
  stopLesson();
  wheelZoom?.reset();
  for(const k in input)input[k]=0;
  truckCabInput?.reset();
  pedals?.reset();travelPedal.left=0;travelPedal.right=0;
  for(const id of [...pointers.keys()])releasePointer(id);
}
const savedViews={excavator:{position:point(),target:point(),valid:false},truck:{position:point(),target:point(),valid:false}};
function saveOrbit(){
  const s=savedViews[state.vehicle],p=subject().position;
  s.position.copy(camera.position).sub(p);s.target.copy(orbit.target).sub(p);s.valid=true;
}
function restoreOrbit(){
  const s=savedViews[state.vehicle],p=subject().position;
  camera.up.set(0,1,0);
  if(s.valid){camera.position.copy(p).add(s.position);orbit.target.copy(p).add(s.target);orbit.update();}
  else fitExterior();
}
function setCabControls(){
  const excavatorCab=state.view==='cab'&&!isTrucking();
  grips.box.hidden=!excavatorCab;pedals.project(excavatorCab?'cab':'exterior');
}
function changeView(view){
  if(!alive||!['cab','exterior'].includes(view)||(view===state.view&&!state.rear))return;
  if(state.view==='exterior')saveOrbit();
  clearInput();state.view=view;state.rear=false;
  cameraMount.reset(subject());
  orbit.enabled=view==='exterior';setCabControls();
  resize();
  if(view==='exterior')restoreOrbit();else{aimYaw=0;aimPitch=0;poseCab();}
  report();
}
function changeVehicle(kind){
  if(!alive||!['truck','excavator'].includes(kind)||state.vehicle===kind)return;
  if(state.view==='exterior')saveOrbit();
  clearInput();state.vehicle=kind;state.rear=false;aimYaw=aimPitch=0;setCabControls();
  cameraMount.reset(subject());
  if(state.view==='exterior')restoreOrbit();else poseCab();
  shadowSoil=true;redraw=true;report();
}
function rearView(){
  if(!alive||!isTrucking())return;
  const next=!state.rear;
  if(state.view!=='cab'){window.dispatchEvent(new CustomEvent('sim-input-release'));changeView('cab');}
  truckCabInput?.reset();
  state.rear=next;aimPitch=aimYaw=0;poseCab();redraw=true;report();
}
function reset(){
  if(!alive)return;
  redraw=true;
  clearInput();engine.reset();drive.reset();exhaust.reset();truckExhaust.reset();tracks.update(0,0);
  for(const k of Object.keys(limitState))limitState[k]=false;
  Object.assign(state,{swing:0,boom:38,stick:-108,bucket:73,load:0,moved:0,action:'待机'});
  setRig();earth.reset();truck.reset();dispatch.reset();state.rear=false;shadowSoil=true;visualControls.left=visualControls.right=0;poseControls();
  cameraMount.reset(subject());
  for(const saved of Object.values(savedViews))saved.valid=false;
  if(state.view==='cab'){aimYaw=0;aimPitch=0;poseCab();}else fitExterior();
  report();
}
function updateShadows(){
  if(shadowAge<.080)return;
  const p=shadowPose,focus=subject().position;
  if(!shadowSoil&&p.position.distanceToSquared(focus)<.0012&&
      p.crawler.distanceToSquared(player.position)<.0012&&p.truck.distanceToSquared(truck.position)<.0012&&
      Math.abs(p.orientation.dot(player.quaternion))>.999996&&Math.abs(p.truckRotation.dot(truck.root.quaternion))>.999996&&
      Math.abs(p.bed-truck.bedAngle)<.35&&Math.abs(p.gate-truck.gate)<.012&&
      p.terrainVersion===earth.groundVersion&&p.cargoVersion===truck.cargo.renderVersion&&
      Math.abs(p.swing-state.swing)<.35&&Math.abs(p.boom-state.boom)<.24&&
      Math.abs(p.stick-state.stick)<.35&&Math.abs(p.bucket-state.bucket)<.55)return;
  directSun.target.position.copy(focus);directSun.position.copy(focus).add(sunVector);
  p.position.copy(focus);p.orientation.copy(player.quaternion);
  p.crawler.copy(player.position);p.truck.copy(truck.position);p.truckRotation.copy(truck.root.quaternion);
  p.bed=truck.bedAngle;p.gate=truck.gate;p.terrainVersion=earth.groundVersion;p.cargoVersion=truck.cargo.renderVersion;
  p.swing=state.swing;p.boom=state.boom;p.stick=state.stick;p.bucket=state.bucket;
  renderer.shadowMap.needsUpdate=true;shadowAge=0;shadowSoil=false;
}
function balanceResolution(elapsed,moving){
  if(!moving||elapsed<=0||elapsed>.14){slowTime=fastTime=0;return;}
  frameMean+=(elapsed-frameMean)*(1-Math.exp(-elapsed*2.5));
  slowTime=frameMean>.0205?slowTime+elapsed:0;
  fastTime=frameMean<.0178?fastTime+elapsed:0;
  const current=renderer.getPixelRatio(),floor=Math.min(maxPixelRatio,.85);
  let next=current;
  if(slowTime>1.15)next=Math.max(floor,current-.15);
  if(fastTime>7)next=Math.min(maxPixelRatio,current+.10);
  if(Math.abs(current-next)<.01)return;
  renderer.setPixelRatio(next);photography.resize();slowTime=fastTime=0;frameMean=1/60;
}
function animate(now){
  requestId=requestAnimationFrame(animate);
  const elapsed=clamp((now-lastTime)*.001,0,.16);lastTime=now;
  accumulator=Math.min(accumulator+elapsed,4/60);shadowAge+=elapsed;frameAge+=elapsed;
  let active=false;
  while(accumulator>=1/60){ active=simulate(1/60)||active;accumulator-=1/60; }
  const exterior=state.view==='exterior',machineDrive=isTrucking()?truck:drive;
  let cameraChanged=cameraMount.update(subject(),machineDrive.stationary,exterior?accumulator*60:1);
  if(exterior){
    orbit.target.add(cameraMount.delta);camera.position.add(cameraMount.delta);
    if(isTrucking()&&cameraMount.yawDelta)
      camera.position.sub(orbit.target).applyAxisAngle(THREE.Object3D.DEFAULT_UP,cameraMount.yawDelta).add(orbit.target);
    const zooming=wheelZoom.step(elapsed);
    if(zooming||cameraChanged||orbitDirty){orbitDirty=false;orbit.update(elapsed);cameraChanged=true;}
  }
  if((uiClock+=elapsed)>.10){report();uiClock=0;}
  if(active||cameraChanged||redraw||frameAge>.065){
    balanceResolution(elapsed,active||cameraChanged||redraw);
    if(active||redraw)poseControls();
    if(!exterior&&(active||cameraChanged||redraw))poseCab();
    updateShadows();
    exhaust.render(camera);truckExhaust.render(camera);instruments?.update(renderer,scene,isTrucking()?'exterior':state.view,engine,now*.001);
    photography.render(scene,camera);redraw=false;frameAge=0;
  }
}
function wire(){
  addEventListener('sim-control',({detail})=>{
    if(alive && Object.hasOwn(input,detail?.id)){
      const value=clamp(Number(detail.value)||0,-1,1);if(value)stopLesson();input[detail.id]=value;
    }
  });
  lessonButton.addEventListener('click',()=>{
    if(lessonIndex>=0)stopLesson();
    else if(canDemonstrate()){clearInput();lessonIndex=0;lessonTime=0;lessonCommand=lesson[0][1];}
    report();
  });
  addEventListener('sim-view',({detail})=>changeView(detail?.view));
  addEventListener('sim-vehicle',({detail})=>changeVehicle(detail?.vehicle));
  addEventListener('sim-rear',rearView);
  addEventListener('sim-parking-toggle',({detail})=>{
    if(!alive||detail?.vehicle!==state.vehicle)return;
    const vehicle=isTrucking()?truck:drive;
    vehicle.setParkingBrake(!vehicle.parkingBrake);redraw=true;report();
  });
  addEventListener('sim-reset',reset);
  addEventListener('sim-input-release',clearInput);
  document.addEventListener('focusin',e=>{if(e.target.closest('dialog[open]'))clearInput();});
  addEventListener('sim-fit',()=>{if(state.view==='exterior') fitExterior();else {aimYaw=0;aimPitch=0;redraw=true;}});
  addEventListener('blur',clearInput);
  document.addEventListener('visibilitychange',()=>{
    clearInput();
    if(document.hidden){cancelAnimationFrame(requestId);requestId=0;}
    else if(alive&&!requestId){lastTime=performance.now();requestId=requestAnimationFrame(animate);}
  });
  new ResizeObserver(()=>{if(renderer)resize()}).observe(canvas);
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();alive=false;cancelAnimationFrame(requestId);
    window.simUI?.fail('图形上下文已暂停。请重新加载现场。')});
}
async function start(){
  setupRenderer();createGrips();wire();resize(true);
  const manager=new THREE.LoadingManager();
  const loader=new GLTFLoader(manager);
  const progress={machine:0,yard:0,truck:0,sky:0,panorama:0}; let best=0;
  function loading(key,finished=false){
    return e=>{
      progress[key]=finished?1:e.total?clamp(e.loaded/e.total,0,.98):.30;
      const n=Math.max(best,Math.round(6+88*(progress.machine*.20+progress.yard*.43+progress.truck*.16+progress.sky*.11+progress.panorama*.10)));
      if(n>best){best=n;window.simUI?.progress?.(n);}
    };
  }
  const asset=async(key,name)=>{const result=await loader.loadAsync('./assets/'+name,loading(key));loading(key,true)();return result.scene;};
  const hdr=new RGBELoader().loadAsync('./assets/yard-light.hdr',loading('sky')).then(t=>{loading('sky',true)();return t;});
  const background=renderer.capabilities.maxTextureSize<8192 || matchMedia('(pointer:coarse)').matches?'yard-horizon-4k.webp':'yard-horizon.webp';
  const photo=new THREE.TextureLoader().loadAsync('./assets/'+background).then(t=>{loading('panorama',true)();return t;});
  const assets=await Promise.all([asset('machine','machine.glb'),asset('yard','yard.glb'),asset('truck','haul-truck.glb'),hdr,photo]);
  [machine,yard,truckModel]=assets;lighting(assets[3],assets[4]);
  prepareMeshes(machine,true);prepareMeshes(truckModel,true);prepareMeshes(yard,false);
  player.add(machine);scene.add(yard);
  setupRig();setupYard();cameraMount.reset(subject());resize(true);report();
  await renderer.compileAsync(scene,camera);
  photography.render(scene,camera);
  alive=true;window.simUI?.progress?.(100);window.simUI?.ready();report();
  lastTime=performance.now();requestId=requestAnimationFrame(animate);
}
start().catch(error=>{console.error(error);window.simUI?.fail('现场加载失败：'+error.message);});
