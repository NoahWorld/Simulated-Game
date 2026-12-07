import * as THREE from 'three';

const DEPOT = Object.freeze({ x: 0, z: 38 });
const GOAL = 6;
const CAPACITY = 6;
const LENGTH = 3.6;
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const X = new THREE.Vector3(1, 0, 0);
const clamp = THREE.MathUtils.clamp;
const ease = t => (t = clamp(t, 0, 1), t * t * (3 - 2 * t));
const mix = THREE.MathUtils.lerp;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const stationNames = { harvester: '采伐机', forwarder: '集材机' };
const operationNames = { fell: '夹持伐倒', process: '去枝截段', load: '吊装原木', unload: '交付原木' };
const stageNames = ['选择立木', '去枝截段', '集材装车', '运往楞场', '卸车交材'];
const turntables = { harvester: [.72, 1.20], forwarder: [.68, .22] };

function makeTimberMaterials(barkScan) {
  function texture(size, rings) {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let seed = rings ? 9781 : 97333;
    const rnd = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
    if (rings) {
      ctx.fillStyle = '#c19362'; ctx.fillRect(0, 0, size, size);
      const cx = size * .485, cy = size * .515;
      for (let i = 1; i < 58; i++) {
        const r = i * size * .012;
        ctx.beginPath();
        for (let p = 0; p <= 100; p++) {
          const a = p * Math.PI / 50;
          const rr = r * (1 + .035 * Math.sin(a * 3 + i / 25) + .014 * Math.sin(a * 7)) + rnd() * .8;
          const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
          if (!p) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = i % 4 === 0 ? '#92653f' : '#ad8053'; ctx.lineWidth = .5 + rnd(); ctx.stroke();
      }
      for (let k = 0; k < 6; k++) {
        const a = rnd() * Math.PI * 2;
        ctx.strokeStyle = '#745034'; ctx.lineWidth = .8; ctx.beginPath();
        for (let j = 0; j < 5; j++) {
          const r = size * (.51 - .038 * j), t = a + rnd() * .035;
          const x = cx + Math.cos(t) * r, y = cy + Math.sin(t) * r;
          if (!j) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = '#665342'; ctx.fillRect(0, 0, size, size);
      const shades = ['#443d32','#534535','#796956','#8b7860','#594b3a','#ac9a79'];
      for (let i = 0; i < 5200; i++) {
        const x = rnd() * size, y = rnd() * size, h = 3 + rnd() * 32, w = .4 + rnd() * 3;
        ctx.fillStyle = shades[Math.floor(rnd() * shades.length)];
        ctx.fillRect(x, y, w, h);
        if (y + h > size) ctx.fillRect(x, y - size, w, h);
      }
    }
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    if (!rings) map.repeat.set(1.5, 2);
    map.anisotropy = 4;
    return map;
  }
  const bark = barkScan || texture(256, false), rings = texture(256, true);
  const outer = new THREE.MeshStandardMaterial({ color: barkScan ? 0xe5dccb : bark ? 0xffffff : 0x685340, map: bark, roughness: .96, bumpMap: bark, bumpScale: .065 });
  const wood = new THREE.MeshStandardMaterial({ color: rings ? 0xffffff : 0xc29866, map: rings, roughness: .93 });
  return [outer, wood, wood];
}

// All stems share the same timber mesh. Ring faces remain visible at the saw cut.
export function createForestry(scene, landscape, machines) {
  const timber = makeTimberMaterials(landscape.barkTexture);
  const timberGeometry = new THREE.CylinderGeometry(.94, 1, 1, 16, 1).rotateX(Math.PI / 2);
  if(landscape.barkTexture) {
    // Cylinder caps use their own UV islands. Leave the rings intact.
    const uv=timberGeometry.attributes.uv;
    for(let i=0;i<34;i++) uv.setXY(i,uv.getX(i)*1.25,uv.getY(i)*2.05);
  }
  const stumpGeometry = new THREE.CylinderGeometry(.96, 1.20, 1, 16);
  const looseGroup = new THREE.Group();
  looseGroup.name = '林班原木与伐根';
  scene.add(looseGroup);
  const trees = landscape.trees.map(data => ({
    ...data, original: data.root.position.clone(), originalQ: data.root.quaternion.clone(),
    originalScale: data.root.scale.clone(), status: 'standing', stump: null
  }));
  const logs = [];
  const stations = {};
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const parking = { harvester: [0, 0], forwarder: [-5, 2] };
  let active = 'harvester', activity = null, heldTree = null, event = '', eventId = 0;
  let felled = 0, processed = 0, delivered = 0, volume = 0, manualTime = 0;
  let note = '', noteTime = 0;
  const notify = (message, type) => { note = message; noteTime = 2.25; if (type) { event = type; eventId++; } };
  const ground = (x,z) => landscape.height(x,z);
  const chips = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1,0), new THREE.MeshStandardMaterial({color:0xcbb087,roughness:1}), 55);
  chips.name = '切削木屑'; chips.frustumCulled = false; chips.count = 0; scene.add(chips);
  const chipPool = [], chipDummy = new THREE.Object3D();
  let chipTimer = 0;

  for (const key of Object.keys(parking)) {
    stations[key] = {key, rig:machines[key], speed:0, heading:0, parked:true, distance:0, rpm:800, workLoad:0,
      pose:{yaw:key === 'harvester' ? .15 : -.65, reach:4.7, lift:1.3, grip:0, roll:0, steer:0, target:null},
      focus:new THREE.Vector3(), x:parking[key][0], z:parking[key][1], steer:0};
  }
  function timberContact(x,z) {
    const terrain=ground(x,z);
    let top=terrain;
    for(const log of logs) {
      if(log.status!=='ground' || Math.abs(log.mesh.position.z-z)>log.length*.6+.5 || Math.abs(log.mesh.position.x-x)>log.length*.6+.5) continue;
      const dir=c.copy(Z).applyQuaternion(log.mesh.quaternion),p=log.mesh.position;
      const along=clamp((x-p.x)*dir.x+(z-p.z)*dir.z,-log.length*.5,log.length*.5);
      const side=Math.hypot(x-p.x-dir.x*along,z-p.z-dir.z*along);
      const r=log.rad;
      if(side>r+.34) continue;
      // A pneumatic tire begins rising before its center reaches the billet.
      const contact=clamp((r+.34-side)/.34,0,1);
      top=Math.max(top,terrain+contact*Math.max(0,p.y+along*dir.y+r-terrain));
    }
    return top-terrain;
  }
  function rootPose(s, dt, snap = false) {
    const {x,z,heading} = s, r = s.rig.root;
    const dx = Math.sin(heading), dz = Math.cos(heading);
    const riseZ = (ground(x + dx * 1.8, z + dz * 1.8) - ground(x - dx * 1.8, z - dz * 1.8)) / 3.6;
    const riseX = (ground(x + dz, z - dx) - ground(x - dz, z + dx)) / 2;
    const follow = snap ? 1 : 1 - Math.exp(-10 * dt);
    let front=0,rear=0,left=0,right=0;
    if(logs.length) {
      const frontLeft=timberContact(x+dx*1.8+dz,z+dz*1.8-dx), frontRight=timberContact(x+dx*1.8-dz,z+dz*1.8+dx);
      const rearLeft=timberContact(x-dx*1.8+dz,z-dz*1.8-dx), rearRight=timberContact(x-dx*1.8-dz,z-dz*1.8+dx);
      front=(frontLeft+frontRight)*.5; rear=(rearLeft+rearRight)*.5;
      left=(frontLeft+rearLeft)*.5; right=(frontRight+rearRight)*.5;
    }
    const wantedY=ground(x,z)+(front+rear)*.37;
    r.position.set(x,mix(r.position.y,wantedY,follow),z);
    r.rotation.order = 'YXZ'; r.rotation.y = heading;
    r.rotation.x = mix(r.rotation.x, -clamp(Math.atan(riseZ+(front-rear)*.24), -.35,.35), follow);
    r.rotation.z = mix(r.rotation.z, clamp(Math.atan(riseX+(left-right)*.34), -.3,.3), follow);
    r.updateWorldMatrix(true,false);
  }
  function boomOrigin(s, out) {
    const [x,z] = turntables[s.key]; return s.rig.root.localToWorld(out.set(x,0,z));
  }
  function lookAtPoint(s, point) {
    s.pose.target = s.focus.copy(point);
  }
  function springArm(s) {
    if (!s.pose.target) return;
    const [x,z] = turntables[s.key];
    const local = s.rig.root.worldToLocal(a.copy(s.pose.target));
    s.pose.yaw = Math.atan2(local.x - x, local.z - z);
    s.pose.reach = clamp(Math.hypot(local.x-x,local.z-z),1.3,7.5);
    s.pose.lift = clamp(local.y,.28,5.6);
    s.pose.target = null;
  }
  function bedCount() { let n=0; for(const log of logs) if(log.status === 'cargo') n++; return n; }
  function depotNear() {
    const s=stations.forwarder;
    if (Math.hypot(s.x-DEPOT.x,s.z-DEPOT.z)>5.1) return false;
    // Both the nearest and farthest billet in this load must be reachable.
    const cargo=bedCount();
    for(let n=0;n<cargo;n++) if(clearRadius(s,depotPoint(delivered+n,.25,a))>7.55) return false;
    return true;
  }
  function clearRadius(s, point) {
    boomOrigin(s, b);
    return Math.hypot(point.x - b.x, point.z - b.z);
  }
  function chooseTarget(s) {
    if (activity) return {kind:activity.kind, point:activity.marker, object:activity.object, label:operationNames[activity.kind], reachable:true};
    if (s.key === 'harvester' && heldTree) return {kind:'process',point:heldTree.anchor,object:heldTree,label:'伐倒木',reachable:true};
    const cargo = bedCount();
    if (s.key === 'forwarder' && cargo && (depotNear() || cargo === CAPACITY || !logs.some(l=>l.status==='ground' || l.status==='falling') || delivered+cargo>=GOAL)) {
      return {kind:'unload',point:DEPOT,object:null,label:'交材区',reachable:depotNear()};
    }
    const isHarvester = s.key === 'harvester';
    const candidates = isHarvester ? trees : logs;
    let best = null, bestScore = Infinity, bestReach = false;
    const tip = s.rig.getTip(c) || c;
    for (const item of candidates) {
      if (isHarvester ? item.status!=='standing' : item.status!=='ground' && item.status!=='falling') continue;
      const p = isHarvester ? item.original : item.mesh.position;
      const r = clearRadius(s,p), reachable = r<=7.55;
      // Always prefer a candidate inside the boom envelope. Slewing the physical tool
      // explicitly shifts selection toward the object at the grapple.
      const score = (reachable ? 0 : 80) + r * (manualTime>0?.16:.85) + distance(tip,p) * (manualTime>0 ? 1.1:.28);
      if (score<bestScore) {best=item; bestScore=score; bestReach=reachable;}
    }
    if (best) return {kind:isHarvester?'fell':'load',point:isHarvester?best.original:best.mesh.position,object:best,
      label:isHarvester?'作业木 '+best.id:'原木 '+best.number, reachable:bestReach};
    if (s.key === 'forwarder' && cargo) return {kind:'unload',point:DEPOT,object:null,label:'交材区',reachable:depotNear()};
    return null;
  }
  function makeLog(rad, size, tree, scale=1) {
    const mesh = new THREE.Mesh(timberGeometry, timber);
    mesh.castShadow=true; mesh.receiveShadow=true; mesh.scale.set(rad,rad,size*scale); looseGroup.add(mesh);
    return { mesh, number:logs.length+1, tree:tree.id, rad, length:size, volume: Math.PI*rad*rad*size*.94,
      status:'feeding',fall:0,spin:0,driftX:0,driftZ:0 };
  }
  function orient(mesh, dir) { mesh.quaternion.setFromUnitVectors(Z,dir); }
  function pointOnFloor(log, out) {
    const p = log.mesh.position;
    const dir = a.copy(Z).applyQuaternion(log.mesh.quaternion);
    const len = log.length*.38, ax = p.x + dir.x*len, az=p.z + dir.z*len, bx=p.x-dir.x*len,bz=p.z-dir.z*len;
    const ha=ground(ax,az), hb=ground(bx,bz);
    out.set(ax-bx, ha-hb, az-bz).normalize();
    return Math.max(ground(p.x,p.z), (ha+hb)/2) + log.rad * .97;
  }
  function particles(p, dt, power=1) {
    chipTimer += dt * 52 * power;
    while (chipTimer>=1 && chipPool.length<55) {
      chipTimer--; const theta = Math.random()*6.28;
      chipPool.push({ p:p.clone(), vx:Math.cos(theta)*(1+Math.random()*2.4), vy:.8+Math.random()*2.0,
        vz:Math.sin(theta)*(1+Math.random()*2.4), life:.33+Math.random()*.36, angle:Math.random()*6, size:.009+Math.random()*.019 });
    }
    chipTimer=Math.min(chipTimer,1);
  }
  function updateChips(dt) {
    for(let i=chipPool.length-1;i>=0;i--) {
      const chip=chipPool[i]; chip.life-=dt; if(chip.life<=0) { chipPool.splice(i,1); continue; }
      chip.vy-=8*dt; chip.p.x+=chip.vx*dt; chip.p.y+=chip.vy*dt; chip.p.z+=chip.vz*dt; chip.angle+=dt*8;
    }
    chips.count=chipPool.length;
    for(let i=0;i<chipPool.length;i++) {
      const chip=chipPool[i]; chipDummy.position.copy(chip.p); chipDummy.rotation.set(chip.angle,chip.angle*.7,0);
      chipDummy.scale.set(chip.size*2.3,chip.size*.55,chip.size); chipDummy.updateMatrix();
      chips.setMatrixAt(i,chipDummy.matrix);
    }
    if(chips.count) chips.instanceMatrix.needsUpdate=true;
  }
  function inContact(x,z,ox,oz,r) { return (x-ox)**2+(z-oz)**2 < r*r; }
  function canOccupy(s, x,z,heading, includeOther=true) {
    if (x < -58 || x > 58 || z < -40 || z > 74) return false;
    const fx=Math.sin(heading), fz=Math.cos(heading);
    const other = stations[s.key==='harvester'?'forwarder':'harvester'];
    const centers = s.key==='harvester' ? [-1.45,1.45] : [-2.5,.1,2.1];
    for(const offset of centers) {
      const cx=x+fx*offset, cz=z+fz*offset;
      for(const tree of trees) if(tree.status==='standing' && inContact(cx,cz,tree.original.x,tree.original.z,1.19+tree.radius)) return false;
      for(const obstacle of landscape.obstacles || []) if(inContact(cx,cz,obstacle.x,obstacle.z,.99+obstacle.radius)) return false;
      for(const log of logs) if(log.status==='delivered') {
        const p=log.mesh.position,nearestZ=clamp(cz,p.z-log.length*.5,p.z+log.length*.5);
        if(inContact(cx,cz,p.x,nearestZ,1.05+log.rad)) return false;
      }
      if(includeOther) {
        for(const oo of other.key==='harvester'?[-1.55,1.5]:[-2.6,.1,2.05]) {
          if(inContact(cx,cz,other.x+Math.sin(other.heading)*oo,other.z+Math.cos(other.heading)*oo,2.13)) return false;
        }
      }
    }
    return true;
  }
  function drive(s,dt,throttle,steer) {
    const n=s.key==='harvester'?0:bedCount()/CAPACITY;
    const working = (activity && active===s.key) || (s.key==='harvester' && !!heldTree);
    const fx=Math.sin(s.heading), fz=Math.cos(s.heading), slope=(ground(s.x+fx,s.z+fz)-ground(s.x-fx,s.z-fz))*.5;
    if(s.parked || working) s.speed=0;
    else {
      const v=s.speed, opposite=v*throttle<-.08;
      let acceleration = throttle*(opposite?4.7:(s.key==='harvester'?2.05:2.4)/(1+n*.45));
      const grade=-6.3*slope;
      if(Math.abs(throttle)>.01 || Math.abs(v)>.04 || Math.abs(grade)>.72) acceleration+=grade;
      const drag=.40+Math.abs(v)*.22;
      if(Math.abs(v)>.0001) {
        if(!throttle && Math.abs(v)<drag*dt && Math.abs(grade)<drag) s.speed=0;
        else s.speed=v+(acceleration-Math.sign(v)*drag)*dt;
      } else s.speed=acceleration*dt;
      if(!throttle && Math.abs(s.speed)<.045 && Math.abs(grade)<.72) s.speed=0;
      s.speed=clamp(s.speed,-2.65,(s.key==='harvester'?4.35:4.85)/(1+n*.19));
    }
    s.steer=mix(s.steer,steer,1-Math.exp(-5*dt));
    const steeringRate=-s.steer*s.speed*.26;
    const nh=s.heading+steeringRate*dt, nx=s.x+Math.sin(nh)*s.speed*dt, nz=s.z+Math.cos(nh)*s.speed*dt;
    if(Math.abs(s.speed)>.001) {
      if(canOccupy(s,nx,nz,nh)) { s.x=nx; s.z=nz; s.heading=wrap(nh); s.distance+=s.speed*dt; }
      else {
        const other=stations[s.key==='harvester'?'forwarder':'harvester'];
        const canPush = !other.parked && !working && Math.abs(s.speed)>1.2 && canOccupy(s,nx,nz,nh,false);
        const massRatio=s.key==='harvester'?1.16/(1+bedCount()*.05):(.86+bedCount()*.035);
        const push=Math.min(2,Math.abs(s.speed)*massRatio*.58)*dt;
        const px=other.x+Math.sign(s.speed)*fx*push, pz=other.z+Math.sign(s.speed)*fz*push;
        if(canPush && canOccupy(other,px,pz,other.heading,false)) { other.x=px; other.z=pz; s.speed*=.91; }
        else s.speed=0;
      }
    }
    const demand=working ? (activity?.kind==='process'?.95:.72) : Math.min(1,Math.abs(throttle)*.64+Math.abs(s.speed)*.045+n*.12*Math.abs(throttle));
    s.workLoad=mix(s.workLoad,demand,1-Math.exp(-4*dt));
    s.rpm=Math.round(760+s.workLoad*1250);
    rootPose(s,dt);
  }
  function begin(kind, object, marker, duration) {
    const s=stations[active];
    activity = {kind,object,marker,elapsed:0,duration,entry:s.rig.getTip(new THREE.Vector3()),
      startGrip:s.pose.grip || 0,startRoll:s.pose.roll || 0};
    if(!activity.entry) activity.entry = s.rig.root.localToWorld(new THREE.Vector3(0,1.5,4));
    s.speed=0; noteTime=0; event=kind; eventId++;
    return activity;
  }
  function makeStump(tree) {
    const mesh = new THREE.Mesh(stumpGeometry,timber); const h=.31;
    mesh.scale.set(tree.radius*1.18,h,tree.radius*1.18);
    mesh.position.copy(tree.original); mesh.position.y+=h*.5;
    mesh.castShadow=true; mesh.receiveShadow=true; looseGroup.add(mesh); tree.stump=mesh;
  }
  function act() {
    if(activity) return;
    const s=stations[active], t=chooseTarget(s);
    if(!t) {notify(active==='forwarder'?'先用采伐机制作原木':'本林班的作业木已全部采伐'); return;}
    if(!t.reachable) {notify(t.kind==='unload'?'请把集材机开进交材区':'目标在工作半径外，请靠近后作业'); return;}
    if(Math.abs(s.speed)>.3) {notify('请先停稳车辆再作业'); return;}
    if(t.kind==='fell') {
      const tree=t.object, h=tree.height;
      const relativeX=tree.original.x-s.x;
      // Stage the timber across the road so its processed butt lands on the extraction side.
      const dir=new THREE.Vector3(relativeX>=-.25?1:-1,0,.26).normalize();
      const base=tree.original.clone(); base.y+=.29;
      tree.status='cutting';
      const data=begin('fell',tree,tree.original,3.1);
      Object.assign(data,{dir,base,axis:new THREE.Vector3().crossVectors(Y,dir).normalize(),length:h});
    } else if(t.kind==='process') {
      const tree=heldTree, count=clamp(Math.floor((tree.height*.86-.35)/LENGTH),1,6);
      prepareKnife(tree);
      const data=begin('process',tree,tree.anchor,1.6*count+.48); Object.assign(data,{count,created:0,live:null});
    } else if(t.kind==='load') {
      const log=t.object;
      if(bedCount()>=CAPACITY) {notify('货架已满，请前往交材区'); return;}
      const data=begin('load',log,log.mesh.position.clone(),3.4);
      const axis=b.copy(Z).applyQuaternion(log.mesh.quaternion);
      const offset=manualTime>0 ? clamp(a.copy(data.entry).sub(log.mesh.position).dot(axis),-.85,.85) : .20;
      Object.assign(data,{from:log.mesh.position.clone().addScaledVector(axis,offset),fromQ:log.mesh.quaternion.clone(),
        seat:cargoSeat(bedCount(),log.rad),slot:bedCount(),offset,tilt:0,tiltSpeed:0});
      log.status='lifting';
    } else {
      const cargo=logs.filter(l=>l.status==='cargo');
      if(!cargo.length) return;
      const data=begin('unload',cargo[cargo.length-1],DEPOT,2.85*cargo.length);
      Object.assign(data,{queue:cargo.reverse(),removed:0,cycle:null});
    }
  }
  function cargoSeat(slot, rad) {
    const find=n=>logs.find(log=>log.status==='cargo' && log.slot===n);
    if(slot<3) {
      const prev=find(slot-1);
      const x=prev?prev.mesh.position.x+prev.rad+rad+.006:-1.015+rad;
      return new THREE.Vector3(x,1.48+rad,-2.25);
    }
    // A second course rests in the trough between two actual loaded diameters.
    const bases=slot===3?[0,1]:slot===4?[1,2]:[3,4];
    const left=find(bases[0]), right=find(bases[1]);
    const lp=left.mesh.position,rp=right.mesh.position;
    const dx=rp.x-lp.x,dy=rp.y-lp.y,d=Math.hypot(dx,dy);
    const r1=left.rad+rad,r2=right.rad+rad;
    const s=(r1*r1-r2*r2+d*d)/(2*d),h=Math.sqrt(Math.max(0,r1*r1-s*s));
    return new THREE.Vector3(lp.x+(s*dx-h*dy)/d,lp.y+(s*dy+h*dx)/d,-2.25);
  }
  function depotPoint(index, rad, out) {
    const stack=Math.floor(index/12), row=index%4, layer=Math.floor(index%12/4);
    const offsetZ=[0,4.2,-4.2][stack%3];
    const x=4+Math.floor(stack/3)*2.4+(row-1.5)*.66+(layer%2)*.12, z=38+offsetZ;
    return out.set(x,ground(x,z)+.33+rad+layer*.47,z);
  }
  function toolPose(s,point,grip,roll,yaw) {
    lookAtPoint(s,point); s.pose.grip=grip; s.pose.roll=roll; s.pose.toolYaw=yaw;
  }
  function prepareKnife(tree) {
    const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(tree.dir,tree.anchor);
    const materials=new Map(), originals=new Map();
    const clipped=source=>{
      if(materials.has(source)) return materials.get(source);
      const material=source.clone();
      material.clippingPlanes=[plane]; material.clipShadows=true;
      materials.set(source,material);
      return material;
    };
    tree.root.traverse(mesh=>{
      if(!mesh.isMesh) return;
      originals.set(mesh,mesh.material);
      mesh.material=Array.isArray(mesh.material)?mesh.material.map(clipped):clipped(mesh.material);
    });
    tree.knife={plane,materials,originals};
  }
  function feedJob(job,s,dt) {
    const tree=job.object, t=job.elapsed, processedTime=Math.min(job.count, t/1.6);
    const want=Math.min(job.count-1,Math.floor(processedTime));
    function finishLive() {
      const log=job.live;
      if(!log) return;
      log.mesh.scale.z=log.length;
      log.status='falling'; log.fall=-.12; log.spin=.7;
      processed++; event='crosscut'; eventId++; job.created++; job.live=null;
    }
    if(job.live && job.live.index!==want) finishLive();
    const fed = Math.min(job.count, processedTime);
    const index=Math.min(job.count-1,Math.floor(fed)), phase=clamp(fed-index,0,1);
    const travel=ease((phase-.08)/.73);
    const lane=tree.lane, spacing=.56;
    const side=Math.min(job.count-1,Math.max(0,fed-.72));
    tree.anchor.copy(tree.feedStart).addScaledVector(lane,side*spacing);
    tree.anchor.y=ground(tree.anchor.x,tree.anchor.z)+1.02;
    if(job.created<job.count && !job.live) {
      const rad=Math.max(.115,tree.radius*(1-.45*index/(job.count+.5)));
      job.live=makeLog(rad,LENGTH,tree,.001); job.live.index=index; logs.push(job.live);
      orient(job.live.mesh,tree.dir);
    }
    if(job.live) {
      const log=job.live, length=Math.max(.013,log.length*travel);
      log.mesh.scale.z=length; log.mesh.position.copy(tree.anchor).addScaledVector(tree.dir,-length*.5);
      if(phase>.79 && phase<.96) particles(tree.anchor,dt);
    }
    // The feed rolls draw the intact stem past a stationary knife. Its crown and
    // branch spacing move with it; the cut plane exposes only the unprocessed length.
    tree.root.position.copy(tree.anchor).addScaledVector(tree.dir,-(index+travel)*LENGTH);
    tree.knife.plane.setFromNormalAndCoplanarPoint(tree.dir,tree.anchor);
    toolPose(s,tree.anchor,.95,Math.PI*.5,tree.toolYaw);
    if(processedTime>=job.count && job.live) finishLive();
    if(t>=job.duration) {
      tree.status='slash'; tree.root.position.y=ground(tree.anchor.x,tree.anchor.z)+.13;
      heldTree=null; activity=null; s.pose.grip=.06;
      notify('已截成 '+job.count+' 根原木，可切换集材机装车','processed');
    }
  }
  function manoeuvre(from,to,p,out) {
    const h=Math.max(from.y,to.y,stations.forwarder.rig.root.position.y+2.6)+1.65;
    if(p<.27) return out.copy(from).setY(mix(from.y,h,ease(p/.27)));
    if(p>.76) return out.copy(to).setY(mix(h,to.y,ease((p-.76)/.24)));
    return out.lerpVectors(from,to,ease((p-.27)/.49)).setY(h);
  }
  function updateJob(dt) {
    if(!activity) return;
    const job=activity, s=stations[active];
    job.elapsed=Math.min(job.duration,job.elapsed+dt);
    const t=job.elapsed/job.duration;
    if(job.kind==='fell') {
      const tree=job.object, tilt=ease((t-.43)/.55)*Math.PI*.5;
      const contact = b.copy(job.base).addScaledVector(Y, Math.cos(tilt)*.57).addScaledVector(job.dir,Math.sin(tilt)*Math.cos(tilt)*.57);
      if(t<.32) contact.lerpVectors(job.entry,contact,ease(t/.32));
      if(t>.32 && t<.48) particles(contact,dt);
      if(t>=.43) {
        if(!tree.stump) makeStump(tree);
        tree.root.position.copy(job.base);
        tree.root.quaternion.copy(q.setFromAxisAngle(job.axis,tilt)).multiply(tree.originalQ);
        tree.root.position.y+=Math.sin(tilt)*.73;
      }
      contact.y+=Math.sin(tilt)*.73;
      const azimuth=Math.atan2(job.dir.x,job.dir.z);
      toolPose(s,contact,ease((t-.20)/.15),tilt,azimuth);
      if(t>=1) {
        tree.status='felled'; tree.dir=job.dir; tree.feedStart=tree.root.position.clone(); tree.anchor=tree.feedStart.clone();
        tree.lane=new THREE.Vector3(-job.dir.z,0,job.dir.x);
        // Stack parallel billets on the side toward the extraction vehicle.
        if(tree.lane.z>0) tree.lane.negate();
        tree.toolYaw=azimuth; heldTree=tree; felled++; activity=null; notify('树干已放平，可启动送料与截段','felled');
      }
    } else if(job.kind==='process') feedJob(job,s,dt);
    else if(job.kind==='load') {
      const log=job.object, place=s.rig.root.localToWorld(c.copy(job.seat).addScaledVector(Z,job.offset));
      if(t<.30) {
        const dir=b.copy(Z).applyQuaternion(job.fromQ);
        a.lerpVectors(job.entry,job.from,ease(t/.30)); toolPose(s,a,ease((t-.23)/.07),Math.PI*.5,Math.atan2(dir.x,dir.z));
      } else {
        const p=(t-.30)/.70, pos=manoeuvre(job.from,place,p,a);
        const suspended=ease(p/.16)*(1-ease((p-.65)/.25));
        const balance=clamp((job.offset+.12)*.66,-.58,.58)*suspended;
        job.tiltSpeed+=((balance-job.tilt)*34-job.tiltSpeed*6.5)*dt;
        job.tilt+=job.tiltSpeed*dt;
        log.mesh.quaternion.copy(job.fromQ).slerp(s.rig.root.quaternion,ease((p-.08)/.69))
          .multiply(q.setFromAxisAngle(X,-job.tilt*(1-ease((p-.85)/.15))));
        const dir=b.copy(Z).applyQuaternion(log.mesh.quaternion);
        log.mesh.position.copy(pos).addScaledVector(dir,-job.offset);
        toolPose(s,pos,1-ease((t-.93)/.07),Math.PI*.5,Math.atan2(dir.x,dir.z));
      }
      if(t>=1) {
        s.rig.root.attach(log.mesh); log.mesh.position.copy(job.seat);
        log.mesh.quaternion.identity(); log.status='cargo'; log.slot=job.slot; activity=null;
        notify('原木入架，已装 '+bedCount()+' / '+CAPACITY+' 根','loaded');
      }
    } else if(job.kind==='unload') {
      const i=Math.min(job.queue.length-1,Math.floor(job.elapsed/2.85)), p=clamp(job.elapsed/2.85-i,0,1);
      function finishUnloading() {
        const cycle=job.cycle;
        if(!cycle) return;
        const log=cycle.log;
        looseGroup.attach(log.mesh); log.mesh.position.copy(cycle.to); log.mesh.quaternion.identity();
        log.status='delivered'; delivered++; volume+=log.volume; job.removed++; job.cycle=null;
      }
      if(job.cycle && job.cycle.index!==i) finishUnloading();
      if(!job.cycle && job.removed<job.queue.length) {
        const log=job.queue[i];
        job.cycle={index:i,log,from:log.mesh.getWorldPosition(new THREE.Vector3()),fromQ:log.mesh.getWorldQuaternion(new THREE.Quaternion()),
          to:depotPoint(delivered,log.rad,new THREE.Vector3()),entry:s.rig.getTip(new THREE.Vector3()), lifted:false};
      }
      const cycle=job.cycle;
      if(cycle) {
        const {log,from,fromQ,to}=cycle;
        if(p<.25) {
          a.lerpVectors(cycle.entry,from,ease(p/.25)); toolPose(s,a,ease((p-.17)/.08),Math.PI*.5,s.heading);
        } else {
          if(!cycle.lifted) { looseGroup.attach(log.mesh); cycle.lifted=true; log.status='unloading'; }
          const f=(p-.25)/.75, pos=manoeuvre(from,to,f,a); log.mesh.position.copy(pos);
          log.mesh.quaternion.copy(fromQ).slerp(q.identity(),ease((f-.12)/.62));
          const dir=b.copy(Z).applyQuaternion(log.mesh.quaternion);
          toolPose(s,pos,1-ease((p-.91)/.09),Math.PI*.5,Math.atan2(dir.x,dir.z));
        }
      }
      if(t>=1) {
        finishUnloading(); activity=null;
        notify(delivered>=GOAL?'本班交材完成，可继续采运或重开林班':'已交付 '+delivered+' 根原木','delivered');
      }
    }
  }
  function settleLogs(dt) {
    for(const log of logs) {
      if(log.status!=='falling') continue;
      const floor=pointOnFloor(log,b);
      log.fall-=9.81*dt; log.mesh.position.y+=log.fall*dt;
      if(log.mesh.position.y<=floor+.002) {
        log.mesh.position.y=floor;
        if(Math.abs(log.fall)>.48) log.fall=-log.fall*.17;
        else { log.fall=0; log.status='ground'; }
        log.mesh.quaternion.slerp(q.setFromUnitVectors(Z,b),1-Math.exp(-18*dt));
        if(log.status==='ground') orient(log.mesh,b);
      }
    }
  }
  function command(name) {
    const s=stations[active];
    if(name==='action') act();
    else if(name==='vehicle') {
      if(activity) {notify('当前作业完成后可换车'); return;}
      s.parked=true; s.speed=0; active=active==='harvester'?'forwarder':'harvester'; manualTime=0;
      notify('已进入'+stationNames[active],'vehicle');
    } else if(name==='brake') {
      if(activity || (active==='harvester'&&heldTree)) {notify('作业期间保持驻车'); return;}
      s.parked=!s.parked; if(s.parked) s.speed=0;
      notify(s.parked?'驻车制动已接合':'手刹已松开','brake');
    } else if(name==='reset') reset();
  }
  function step(dt,input={}) {
    dt=clamp(Number.isFinite(dt)?dt:0,0,.08);
    noteTime=Math.max(0,noteTime-dt); manualTime=Math.max(0,manualTime-dt);
    for(const s of Object.values(stations)) {
      const selected=s.key===active;
      drive(s,dt,selected?Number(input.drive)||0:0, selected?Number(input.steer)||0:0);
      if(selected && !activity && !(active==='harvester'&&heldTree)) {
        const {slew=0,extend=0,lift=0}=input;
        if(slew || extend || lift) {
          springArm(s); s.pose.yaw=wrap(s.pose.yaw-slew*dt*1.05); s.pose.reach=clamp(s.pose.reach+extend*dt*2.3,1.35,7.6);
          s.pose.lift=clamp(s.pose.lift+lift*dt*1.9,.23,5.8); manualTime=5;
        } else if(s.pose.target && Math.abs(s.speed)>.01) springArm(s);
      }
    }
    updateJob(dt); settleLogs(dt); updateChips(dt);
    for(const s of Object.values(stations)) {
      Object.assign(s.pose,{speed:s.speed,steer:s.steer,distance:s.distance,parked:s.parked,active:s.key===active,cabView:!!input.cabView && s.key===active,controls:s.key===active?(input.controls||null):null});
      s.rig.update(s.pose,dt);
    }
  }
  function reset() {
    for(const log of logs) log.mesh.removeFromParent();
    logs.length=0;
    for(const tree of trees) {
      if(tree.knife) {
        for(const [mesh,source] of tree.knife.originals) mesh.material=source;
        for(const material of tree.knife.materials.values()) material.dispose();
        tree.knife=null;
      }
      tree.root.position.copy(tree.original); tree.root.quaternion.copy(tree.originalQ); tree.root.scale.copy(tree.originalScale);
      tree.status='standing'; tree.root.visible=true; if(tree.stump) {tree.stump.removeFromParent(); tree.stump=null;}
    }
    active='harvester'; activity=null; heldTree=null; note=''; noteTime=0; manualTime=0;
    felled=processed=delivered=volume=0; chipPool.length=0; chips.count=0; event='reset'; eventId++;
    for(const s of Object.values(stations)) {
      [s.x,s.z]=parking[s.key]; s.heading=s.speed=s.distance=s.steer=s.workLoad=0; s.rpm=760; s.parked=true;
      Object.assign(s.pose,{yaw:s.key==='harvester'?.21:-.58,reach:s.key==='harvester'?4.6:4.15,lift:1.25,roll:0,grip:.08,toolYaw:0,
        target:null,controls:null,parked:true,active:s.key===active,cabView:false,speed:0,distance:0,steer:0});
      rootPose(s,0,true); s.rig.update(s.pose,0);
    }
  }
  const snapshots={ harvester:{},forwarder:{} };
  const treePositions=trees.map(tree=>({x:tree.original.x,z:tree.original.z,id:tree.id,status:'standing'}));
  const logPositions=[];
  function getState() {
    const s=stations[active], cargo=bedCount(), t=chooseTarget(s);
    for(const key of Object.keys(stations)) { const v=stations[key]; Object.assign(snapshots[key],{x:v.x,z:v.z,heading:v.heading}); }
    for(let i=0;i<trees.length;i++) treePositions[i].status=trees[i].status;
    logPositions.length=logs.length;
    for(let i=0;i<logs.length;i++) {
      const l=logs[i], p=l.mesh.getWorldPosition(a); const item=logPositions[i]||(logPositions[i]={});
      Object.assign(item,{x:p.x,z:p.z,status:l.status});
    }
    let stage=0;
    if(activity) stage={fell:0,process:1,load:2,unload:4}[activity.kind];
    else if(heldTree && active==='harvester') stage=1;
    else if(active==='forwarder' && cargo && t?.kind==='unload') stage=depotNear()?4:3;
    else if(active==='forwarder' || (processed>0 && logs.some(l=>l.status==='ground'||l.status==='falling'))) stage=2;
    let objective='',actionLabel='',hint='';
    if(activity) {
      objective={fell:'夹紧树干，控制倒向',process:'送料辊去枝，按材长截段',load:'起吊并放入集材机货架',unload:'将原木平码到交材架'}[activity.kind];
      actionLabel=operationNames[activity.kind]+'中'; hint='作业机具运行中';
    } else if(active==='harvester') {
      if(heldTree) {objective='将放倒的树干加工为 3.6 米原木'; actionLabel='送料截段'; hint='启动送料辊，自动去枝、量长与截段';}
      else if(t) {
        const onFloor=logs.some(l=>l.status==='ground'||l.status==='falling');
        objective=onFloor?'切换集材机装运，或继续采伐':'对准标记树，夹持并伐倒'; actionLabel='夹持伐倒';
        hint=t.reachable?(onFloor?'可换到集材机，吊装已截下的原木':'目标已在工作半径内，可以夹持'):'松开手刹，将采伐机开近作业木';
      } else { objective='这片林班已采完，请换集材机运材'; actionLabel='采伐完成'; hint='切换集材机收集原木'; }
    } else if(t?.kind==='unload') {
      objective=t.reachable?'在交材架卸下本车原木':'沿林道驶向交材区'; actionLabel='卸车交材';
      hint=t.reachable?'停稳后启动卸车作业':'松开手刹，将集材机开到交材区';
    } else if(t) {
      objective='抓取散落原木并码进货架'; actionLabel='抓取装车';
      hint=t.reachable?'原木在抓斗范围内，可以吊装':'松开手刹，将车辆靠近原木';
    } else {objective='切换采伐机，准备待运原木'; actionLabel='抓取装车'; hint='此处暂时没有可装运的原木';}
    const target=t?{x:t.point.x,z:t.point.z,distance:distance(s,t.point),bearing:wrap(s.heading-Math.atan2(t.point.x-s.x,t.point.z-s.z)),
      label:t.label, reachable:t.reachable}:null;
    return {vehicle:active,vehicleLabel:stationNames[active],speed:s.speed,parked:s.parked,rpm:s.rpm,workLoad:s.workLoad,
      load:cargo,capacity:CAPACITY,delivered,volume,targetVolume:null,goal:GOAL,felled,processed,
      stage,stageLabel:stageNames[stage],objective,actionLabel,hint:noteTime>0?note:hint,taskHint:hint,busy:!!activity,
      progress:activity?activity.elapsed/activity.duration:0,completed:delivered>=GOAL,event,eventId,target,
      vehicles:snapshots,machine:snapshots[active],trees:treePositions,logs:logPositions,depot:DEPOT,
      actionReady:!activity&&!!t?.reachable&&Math.abs(s.speed)<=.3};
  }
  reset();
  return {step,command,getState,reset};
}
