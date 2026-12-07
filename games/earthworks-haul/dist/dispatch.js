// Meter the transported soil only after particles from the tipping body reach the receiving ground.
const road=[[6,-3.4],[22,-3.4],[39,-2.5],[54,1],[71,8.5],[86,10],[100,6.5],[113,0]];
const receiver={minX:108,maxX:125,minZ:-7,maxZ:5};
const stages=['装载','运输','卸料'];
const get=id=>document.getElementById(id);
const inside=(x,z)=>x>=receiver.minX&&x<=receiver.maxX&&z>=receiver.minZ&&z<=receiver.maxZ;

export class HaulDispatch {
  constructor(soil){
    this.soil=soil;
    this.panel=get('route-card');this.map=get('route-map');
    this.stageNodes=[...get('haul-stages').children];
    this.title=get('haul-stage');this.hint=get('haul-hint');this.number=get('trip-number');
    const toggle=get('map-button');
    const show=open=>{
      this.panel.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
      if(open&&this.last)this.draw(...this.last);
    };
    toggle.addEventListener('click',()=>show(this.panel.hidden));
    get('map-close').addEventListener('click',()=>{show(false);toggle.focus();});
    this.makeMap();this.reset();
  }
  reset(){this.total=0;this.completed=0;this.tripAmount=0;this.spilled=0;this.lastDrop=-10;this.clock=0;this.inTrip=false;this.wasDelivered=false;this.last=null;}
  deposit(x,z,v){
    if(!(v>0))return;
    this.lastDrop=this.clock;
    if(inside(x,z)){this.total+=v;this.tripAmount+=v;}else{this.spilled+=v;}
  }
  step(dt,truck){
    this.clock+=dt;
    if(!this.inTrip && truck.load>.0001){this.inTrip=true;this.wasDelivered=false;this.tripAmount=this.spilled=0;}
    if(this.inTrip && truck.load<.0001 && this.clock-this.lastDrop>1.4 && this.tripAmount+this.spilled>.0001){
      if(this.tripAmount>.0001){this.completed++;this.wasDelivered=true;}
      this.inTrip=false;
    }
  }
  update(player,truck,vehicle,viewRear){
    if(!truck)return;
    const pos=truck.position,dist=Math.hypot(pos.x-116.5,pos.z+1);
    const nearSite=Math.hypot(pos.x-5.85,pos.z+3.4)<13;
    let phase=0,title='装载自卸车',hint='从面前取土，向左回转，在车厢上方开斗。';
    if(this.wasDelivered && !this.inTrip){
      phase=3;title='本趟已签收';hint='实收 '+this.tripAmount.toFixed(2)+' m³。'+
        (truck.parkingBrake?'落厢后按 P 松开手刹，再返回装车点。':'降下车厢，可返回装车点继续。');
    }else if(this.inTrip || truck.load>.0001){
      if(dist<16 || truck.bedAngle>6){
        phase=2;title='驶入卸土区';
        hint=dist<14?(truck.parkingBrake?'按住 R 举厢卸土，卸完按 F 落厢。':'将车尾停入标线，按 P 驻车，再按住 R 举厢。'):'车尾未到卸土区，落在标线外的土会留在原地。';
        if(truck.bedAngle>6)title='举升卸土';
      }else{
        phase=1;title='运往东侧卸土区';
        hint=vehicle==='excavator'?'车厢已接土。可继续装车，或按 V 驾驶自卸车。':
          truck.parkingBrake?'手刹已拉起。准备出发时按 P 松开。':'沿运土路行驶，距卸土区约 '+Math.round(dist)+' m。';
      }
    }else if(vehicle==='truck'){
      title=nearSite?'等待装车':'返回装车点';
      hint=nearSite?'切到挖掘机向敞口车厢装土。':'装车点在西侧，可打开运输图查看两车位置。';
    }
    if(viewRear && vehicle==='truck' && !this.wasDelivered)hint='车尾视角 · 按 C 返回驾驶位。';
    if(this.title.textContent!==title)this.title.textContent=title;
    if(this.hint.textContent!==hint)this.hint.textContent=hint;
    const num=String(Math.max(1,this.completed+(this.wasDelivered&&!this.inTrip?0:1))).padStart(2,'0');
    if(this.number.textContent!==num)this.number.textContent=num;
    this.stageNodes.forEach((el,i)=>{const target=i<phase?'done':i===phase?'current':'';if(el.className!==target)el.className=target;el.title=stages[i];});
    this.last=[player.position,pos,truck.heading];
    if(!this.panel.hidden)this.draw(...this.last);
  }
  makeMap(){
    const base=document.createElement('canvas');base.width=this.map.width;base.height=this.map.height;this.mapBase=base;
    const c=base.getContext('2d'),w=base.width,h=base.height;
    const scale=w/182;
    this.toMap=(x,z)=>[(x+35)*scale,(z+37)*scale];
    for(let py=0;py<h;py+=4)for(let px=0;px<w;px+=4){
      const x=px/scale-35,z=py/scale-37,v=this.soil.sample(x,z);
      const k=Math.max(0,Math.min(5,Math.floor(v/.7)))*4;
      c.fillStyle='rgb('+(37+k)+' '+(56+k)+' '+(47+k)+')';c.fillRect(px,py,4,4);
    }
    c.strokeStyle='#78806b35';c.lineWidth=1;
    for(let i=-30;i<=140;i+=10){const [x]=this.toMap(i,0);c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();}
    for(let i=-30;i<=30;i+=10){const [,y]=this.toMap(0,i);c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke();}
    c.lineCap='round';c.lineJoin='round';
    for(const [width,color] of [[39,'#6c715a'],[33,'#565e4a'],[2,'#b9b48a']]){
      c.beginPath();c.lineWidth=width;c.strokeStyle=color;c.setLineDash(width===2?[8,6]:[]);
      road.forEach(([x,z],i)=>{const p=this.toMap(x,z);if(i)c.lineTo(...p);else c.moveTo(...p);});c.stroke();
    }
    const [x,y]=this.toMap(receiver.minX,receiver.minZ),rw=(receiver.maxX-receiver.minX)*scale,rh=(receiver.maxZ-receiver.minZ)*scale;
    c.fillStyle='#bc9f5866';c.fillRect(x,y,rw,rh);c.strokeStyle='#e7c882';c.lineWidth=2;c.setLineDash([6,4]);c.strokeRect(x,y,rw,rh);c.setLineDash([]);
    c.fillStyle='#edf0dc';c.font='600 19px system-ui';let p=this.toMap(-7,12);c.fillText('装车点',...p);p=this.toMap(105,16);c.fillText('卸土区',...p);
  }
  draw(machine,truck,heading){
    const c=this.map.getContext('2d');c.drawImage(this.mapBase,0,0);
    const [mx,my]=this.toMap(machine.x,machine.z);c.strokeStyle='#192920';c.lineWidth=3;c.fillStyle='#ffd084';c.beginPath();c.arc(mx,my,7,0,2*Math.PI);c.fill();c.stroke();
    const [x,y]=this.toMap(truck.x,truck.z);c.save();c.translate(x,y);c.rotate(-heading);c.fillStyle='#aff5c4';c.beginPath();c.moveTo(13,0);c.lineTo(-7,-7);c.lineTo(-4,0);c.lineTo(-7,7);c.closePath();c.fill();c.stroke();c.restore();
  }
}
