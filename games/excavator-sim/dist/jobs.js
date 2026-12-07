import * as THREE from 'three';

const plans = [
  {id:'target', title:'一斗定点卸料', brief:'用同一斗土在黄色圆圈内卸下 0.20 m³，至少 75% 落在圈内。', goal:.20, accuracy:.75,
    areas:[{x:4.8, z:-3.4, radius:1.5}]},
  {id:'backfill', title:'两段精准回填', brief:'给 A、B 两格各回填 0.55 m³，至少 85% 落在两格内。', goal:.55, accuracy:.85,
    areas:[{x:2.35,z:-5.2,halfX:1.04,halfZ:1.18},{x:4.8,z:-5.2,halfX:1.04,halfZ:1.18}]},
  {id:'park', title:'驶入停车位', brief:'空斗驶入黄色车位，车头对准箭头，收住两条履带并停稳 3 秒。', goal:3,
    areas:[{x:8.15,z:3.15,halfX:3.35,halfZ:2.16}]}
];
const paths = {
  jobs:'M6 7h3v14H5V7h1Zm3 1 10-4v10L9 17m0-9v9',
  target:'M12 3v4m0 10v4M3 12h4m10 0h4m-3 0a6 6 0 1 1-12 0 6 6 0 1 1 12 0',
  backfill:'m3 9 9-5 9 5-9 5L3 9Zm0 4 9 5 9-5m-13-4 9-5',
  park:'M5 20V4h8a5 5 0 0 1 0 10H8m0 6V7h5a2 2 0 1 1 0 4H8',
  close:'m6 6 12 12M18 6 6 18', next:'m9 5 7 7-7 7', check:'m5 12 4 4L19 6'
};
const icon = name => '<svg class="job-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>';
const fixedVolume = n => n.toFixed(2)+' m³';
const clamp = THREE.MathUtils.clamp;
const wrap = angle => Math.atan2(Math.sin(angle),Math.cos(angle));

function contains(area,x,z) {
  const dx=x-area.x,dz=z-area.z;
  return area.radius ? dx*dx+dz*dz<=area.radius**2 : Math.abs(dx)<=area.halfX&&Math.abs(dz)<=area.halfZ;
}

// Survey paint follows the actual rendered heightfield. Small quads can conform to a fresh cut.
class SurveyPaint {
  constructor(scene,soil) {
    this.scene=scene;this.soil=soil;
    this.material=new THREE.MeshBasicMaterial({color:0xffce4d,side:THREE.DoubleSide,transparent:true,opacity:.93,
      depthWrite:false,polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-3});
  }
  clear() {
    if(!this.mesh)return;
    this.scene.remove(this.mesh);this.mesh.geometry.dispose();this.mesh=null;
  }
  mark(plan) {
    this.clear();this.material.color.setHex(0xffce4d);
    const coords=[],indices=[];
    function stripe(x0,z0,x1,z1,width=.092) {
      const dx=x1-x0,dz=z1-z0,length=Math.hypot(dx,dz);
      if(length<.001)return;
      const sides=Math.ceil(length/.15),ux=-dz/length*width*.5,uz=dx/length*width*.5;
      let first=coords.length/3;
      for(let j=0;j<=sides;j++){
        const x=x0+dx*j/sides,z=z0+dz*j/sides;
        coords.push(x-ux,0,z-uz,x+ux,0,z+uz);
        if(j<sides){const i=first+2*j;indices.push(i,i+1,i+2,i+1,i+3,i+2);}
      }
    }
    function dashes(x0,z0,x1,z1) {
      const n=Math.ceil(Math.hypot(x1-x0,z1-z0)/.82);
      for(let j=0;j<n;j++){
        const a=j/n,b=(j+.76)/n;
        stripe(x0+(x1-x0)*a,z0+(z1-z0)*a,x0+(x1-x0)*b,z0+(z1-z0)*b);
      }
    }
    for(const [i,area] of plan.areas.entries()){
      const {x,z,radius,halfX:w,halfZ:h}=area;
      if(radius){
        for(let j=0;j<64;j++){
          if(j%8>=6)continue;
          const a=2*Math.PI*j/64,b=2*Math.PI*(j+1)/64;
          stripe(x+radius*Math.cos(a),z+radius*Math.sin(a),x+radius*Math.cos(b),z+radius*Math.sin(b),.12);
        }
        stripe(x-.33,z,x+.33,z);stripe(x,z-.33,x,z+.33);
      }else{
        dashes(x-w,z-h,x+w,z-h);dashes(x+w,z-h,x+w,z+h);
        dashes(x+w,z+h,x-w,z+h);dashes(x-w,z+h,x-w,z-h);
        if(plan.id==='park'){
          stripe(x-.85,z,x+.88,z,.18);stripe(x+.88,z,x+.27,z+.52,.18);stripe(x+.88,z,x+.27,z-.52,.18);
        }else{
          // Ground-readable survey letters face the cab from the south side of the bays.
          const segments=i===0?[[0,-.40,-.32,.39],[0,-.40,.32,.39],[-.20,.10,.20,.10]]:
            [[-.26,-.4,-.26,.4],[-.26,-.4,.10,-.4],[.10,-.4,.26,-.25],[.26,-.25,.23,-.10],[.23,-.10,.08,0],[.08,0,-.26,0],[.08,0,.27,.12],[.27,.12,.27,.27],[.27,.27,.10,.4],[.10,.4,-.26,.4]];
          for(const [a,b,c,d] of segments)stripe(x+a,z+b,x+c,z+d,.075);
        }
      }
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(coords,3).setUsage(THREE.DynamicDrawUsage));
    geometry.setIndex(indices);
    this.mesh=new THREE.Mesh(geometry,this.material);this.mesh.name='Survey marking — '+plan.id;
    this.mesh.renderOrder=2;this.mesh.frustumCulled=false;this.scene.add(this.mesh);this.refresh();
  }
  refresh() {
    if(!this.mesh)return;
    const p=this.mesh.geometry.attributes.position;
    for(let i=0;i<p.count;i++)p.setY(i,this.soil.sample(p.getX(i),p.getZ(i))+.034);
    p.needsUpdate=true;
  }
}

function parkingState(area,telemetry,turnRate) {
  const {position,heading,travelSpeed,bucketLoad}=telemetry;
  const cs=Math.cos(heading),sn=Math.sin(heading);
  let inside=true;
  // This rectangle encloses the two shoe belts, including their front and rear tips.
  for(const dx of [-2.042,2.042])for(const dz of [-1.425,1.425]){
    if(!contains(area,position.x+dx*cs+dz*sn,position.z-dx*sn+dz*cs))inside=false;
  }
  const angle=wrap(heading),error=Math.abs(angle)*180/Math.PI;
  const still=Math.abs(travelSpeed)<.085&&turnRate<.055;
  const clear=bucketLoad<.025;
  return {ready:inside&&error<=12&&still&&clear,inside,angle,error,still,clear};
}

function direction(position,heading,area){
  const dx=area.x-position.x,dz=area.z-position.z,distance=Math.hypot(dx,dz);
  if(distance<.45)return '车体位于标线中央';
  const relative=wrap(Math.atan2(-dz,dx)-heading);
  const words=['前方','左前方','左侧','左后方','后方','右后方','右侧','右前方'];
  return words[(Math.round(relative/(Math.PI/4))+8)%8]+' '+distance.toFixed(1)+' m';
}

export function setupJobs({scene,soil}){
  if(!document.querySelector('link[data-job-style]')){
    const sheet=document.createElement('link');sheet.rel='stylesheet';sheet.dataset.jobStyle='';
    sheet.href=new URL('./jobs.css',import.meta.url).href;document.head.append(sheet);
  }
  const stage=document.getElementById('stage'),tools=stage.querySelector('.scene-tools');
  const opener=document.createElement('button');opener.type='button';opener.id='jobs-open';opener.className='scene-button job-launch';
  opener.title='选择现场任务';opener.setAttribute('aria-label','现场任务');opener.setAttribute('aria-haspopup','dialog');
  opener.innerHTML=icon('jobs')+'<span>任务</span>';tools.prepend(opener);
  const hud=document.createElement('button');hud.type='button';hud.className='job-hud';hud.hidden=true;hud.setAttribute('aria-haspopup','dialog');
  hud.innerHTML='<span class="job-hud-head"><span class="job-hud-name"></span><span class="job-state"></span></span><span class="job-hud-metric"></span><progress max="1" aria-label="任务进度"></progress><span class="job-hud-hint"></span>';
  stage.append(hud);
  const dialog=document.createElement('dialog');dialog.className='job-dialog';dialog.id='jobs-dialog';dialog.setAttribute('aria-labelledby','jobs-heading');
  dialog.innerHTML='<header><h2 id="jobs-heading">现场任务</h2><button type="button" class="job-close" aria-label="关闭">'+icon('close')+'</button></header><div class="job-sheet"><section class="job-current" hidden><h3></h3><p></p><p class="job-score"></p><div class="job-actions"><button type="button" data-job-action="play"></button><button type="button" data-job-action="free">自由作业</button></div></section><div class="job-list"></div></div>';
  document.body.append(dialog);
  const list=dialog.querySelector('.job-list'),currentBox=dialog.querySelector('.job-current');
  for(const plan of plans){
    const row=document.createElement('button');row.type='button';row.className='job-row';row.dataset.plan=plan.id;
    row.innerHTML='<span class="job-symbol">'+icon(plan.id)+'</span><span class="job-row-copy"><strong>'+plan.title+'</strong><small>'+plan.brief+'</small></span><span class="job-row-end">'+icon('next')+'</span>';list.append(row);
  }
  const paint=new SurveyPaint(scene,soil),finished=new Set();
  let run=null,telemetry=null,prevHeading=null,uiClock=0,paintClock=0;
  const title=hud.querySelector('.job-hud-name'),state=hud.querySelector('.job-state'),metric=hud.querySelector('.job-hud-metric'),hint=hud.querySelector('.job-hud-hint'),progress=hud.querySelector('progress');
  const set=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
  function start(plan){
    const oldAir=telemetry?.airborne||0;
    run={plan,volumes:plan.areas.map(()=>0),miss:0,hold:0,sinceDeposit:0,done:false,
      waiting:oldAir>.0001,lastLoad:telemetry?.bucketLoad??null,poured:false,refill:0,retaken:false};
    prevHeading=telemetry?.heading??null;paint.mark(plan);hud.hidden=false;stage.classList.add('job-running');paintClock=0;
    render();dialog.close();
  }
  function reset(){
    run=null;paint.clear();hud.hidden=true;stage.classList.remove('job-running');prevHeading=null;
    list.querySelectorAll('[aria-current]').forEach(row=>row.removeAttribute('aria-current'));
    if(dialog.open)dialog.close();render();
  }
  function complete(){
    run.done=true;finished.add(run.plan.id);paint.material.color.setHex(0x9de3a3);
    render();
  }
  function deposit(x,z,volume){
    if(!run||run.done||run.waiting||run.plan.id==='park'||!(volume>0)||!Number.isFinite(x+z+volume))return;
    const i=run.plan.areas.findIndex(area=>contains(area,x,z));
    if(i<0)run.miss+=volume;else run.volumes[i]+=volume;
    run.poured=true;run.sinceDeposit=0;
  }
  function accuracy(){
    const landed=run.volumes.reduce((a,b)=>a+b,0);
    return landed+run.miss>0?landed/(landed+run.miss):0;
  }
  function render(){
    currentBox.hidden=!run;
    for(const row of list.children){
      const active=row.dataset.plan===run?.plan.id;
      if(active)row.setAttribute('aria-current','true');else row.removeAttribute('aria-current');
      const end=row.querySelector('.job-row-end'),done=finished.has(row.dataset.plan);
      if(end.dataset.done!==String(done)){end.dataset.done=String(done);end.innerHTML=done?icon('check'):icon('next');}
      row.setAttribute('aria-label',(active?'重玩':'开始')+' '+plans.find(p=>p.id===row.dataset.plan).title+(done?'，已完成':''));
    }
    if(!run)return;
    const {plan,done,volumes,miss,hold}=run;let value,msg,ratio;
    if(plan.id==='park'){
      value='停稳 '+Math.min(3,hold).toFixed(1)+' / 3 秒';ratio=hold/3;
      const p=run.park;
      if(done)msg='空斗入位，车头已对正';
      else if(!p?.inside)msg=telemetry?'车位在'+direction(telemetry.position,telemetry.heading,plan.areas[0]):'将两条履带驶入标线';
      else if(!p.clear)msg='车身已入位，请先卸空铲斗';
      else if(p.error>12)msg='车头向'+(p.angle>0?'右':'左')+'修正 '+Math.round(p.error)+'°';
      else msg=p.still?'保持停稳':'松开行走踏板';
    }else{
      const frac=accuracy(),landed=volumes.reduce((a,b)=>a+b,0),pct=Math.floor(frac*100+.000001);
      ratio=volumes.reduce((s,n)=>s+Math.min(n/plan.goal,1),0)/volumes.length;
      value=plan.id==='target'?fixedVolume(volumes[0])+' / '+fixedVolume(plan.goal):
        'A '+volumes[0].toFixed(2)+'　B '+volumes[1].toFixed(2)+' / '+fixedVolume(plan.goal);
      if(done)msg='落区率 '+pct+'% · 区外 '+fixedVolume(miss);
      else if(run.waiting)msg='等上一斗土落稳后开始计量';
      else if(landed+miss>.008)msg='落区率 '+pct+'% · 区外 '+fixedVolume(miss);
      else if(run.retaken)msg='已开始新的一斗，黄圈内卸下 0.20 m³';
      else if(telemetry)msg=(plan.id==='target'?'圆圈在':'回填区在')+direction(telemetry.position,telemetry.heading,plan.areas[0]);
      else msg=plan.brief;
    }
    set(title,plan.title);set(state,done?'已完成':'进行中');set(metric,value);set(hint,msg);progress.value=clamp(ratio,0,1);
    hud.classList.toggle('is-complete',done);
    hud.setAttribute('aria-label',plan.title+'，'+(done?'已完成':'进行中')+'，'+value+'。打开任务面板');
    set(currentBox.querySelector('h3'),plan.title+(done?' · 已完成':' · 进行中'));
    set(currentBox.querySelector('p'),plan.brief);set(currentBox.querySelector('.job-score'),value+'　'+msg);
    set(currentBox.querySelector('[data-job-action="play"]'),done?'再做一次':'继续作业');
  }
  function update(dt,{position,heading,travelSpeed=0,bucketLoad=0,airborne=0}){
    telemetry={position,heading,travelSpeed,bucketLoad,airborne};
    if(!run)return;
    const turnRate=prevHeading===null||dt<=0?0:Math.abs(wrap(heading-prevHeading))/dt;
    prevHeading=heading;
    if(!run.done&&dt>0){
      if(run.plan.id==='park'){
        run.park=parkingState(run.plan.areas[0],telemetry,turnRate);
        run.hold=run.park.ready?Math.min(3,run.hold+dt):0;
        if(run.hold>=3)complete();
      }else if(run.waiting){
        if(airborne<.00001){run.waiting=false;run.lastLoad=bucketLoad;}
      }else{
        if(run.plan.id==='target'&&run.poured&&run.lastLoad!==null){
          run.refill+=Math.max(0,bucketLoad-run.lastLoad);
          if(run.refill>=.012){
            run.volumes[0]=0;run.miss=0;run.poured=false;run.refill=0;run.retaken=true;
            run.waiting=airborne>.0001;
          }
        }
        run.lastLoad=bucketLoad;run.sinceDeposit+=dt;
        if(run.sinceDeposit>.32&&airborne<.00001&&run.volumes.every(n=>n+1e-7>=run.plan.goal)&&accuracy()+1e-8>=run.plan.accuracy)complete();
      }
    }
    paintClock+=dt;uiClock+=dt;
    if(paintClock>.18){paint.refresh();paintClock=0;}
    if(uiClock>.15){render();uiClock=0;}
  }
  function open(){
    if(dialog.open)return;
    window.dispatchEvent(new CustomEvent('sim-input-release'));render();dialog.showModal();dialog.querySelector('.job-close').focus();
  }
  opener.addEventListener('click',open);hud.addEventListener('click',open);
  dialog.querySelector('.job-close').addEventListener('click',()=>dialog.close());
  dialog.querySelector('[data-job-action="free"]').addEventListener('click',reset);
  dialog.querySelector('[data-job-action="play"]').addEventListener('click',()=>run.done?start(run.plan):dialog.close());
  list.addEventListener('click',event=>{const row=event.target.closest('[data-plan]');if(row)start(plans.find(p=>p.id===row.dataset.plan));});
  dialog.addEventListener('click',event=>{
    if(event.target!==dialog)return;
    const box=dialog.getBoundingClientRect();
    if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close();
  });
  dialog.addEventListener('keydown',event=>event.stopPropagation());
  return {update,deposit,reset};
}
