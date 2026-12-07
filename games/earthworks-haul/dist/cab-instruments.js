import * as THREE from 'three';

export class CabInstruments {
  constructor(machine) {
    this.display=machine.getObjectByName('CabDisplay');
    this.mirror=machine.getObjectByName('CabMirror');
    this.swing=machine.getObjectByName('Swing');
    const face=document.createElement('canvas');face.width=384;face.height=320;
    this.ctx=face.getContext('2d');
    this.texture=new THREE.CanvasTexture(face);this.texture.colorSpace=THREE.SRGBColorSpace;
    this.texture.flipY=false;this.texture.anisotropy=4;
    this.display.material=new THREE.MeshBasicMaterial({map:this.texture,color:0xe4eae2});
    this.target=new THREE.WebGLRenderTarget(256,192);
    // The exported glTF face has a downward V axis. Reflect U to reproduce the mirror.
    this.target.texture.repeat.set(-1,-1);this.target.texture.offset.set(1,1);
    this.mirror.material=new THREE.MeshBasicMaterial({map:this.target.texture,color:0xd4e0e1});
    this.camera=new THREE.PerspectiveCamera(72,4/3,.06,200);
    this.center=new THREE.Vector3(.731,1.79,-1.745);
    this.eye=new THREE.Vector3();this.direction=new THREE.Vector3();
    this.quaternion=new THREE.Quaternion();
    this.lastEye=new THREE.Vector3();this.lastOrientation=new THREE.Quaternion();
    this.displayValues='';
    this.lastDisplay=this.lastMirror=-10;this.hasRearView=false;
  }
  paint(engine) {
    const c=this.ctx;c.fillStyle='#111e24';c.fillRect(0,0,384,320);
    c.fillStyle='#293a40';c.fillRect(0,0,384,42);
    const label=(str,x,y,size,color)=>{c.font='bold '+size+'px sans-serif';c.fillStyle=color;c.fillText(str,x,y);};
    label('TERRA   EX220',15,32,29,'#eff0d8');
    label(String(Math.round(engine.rpm/5)*5),12,140,90,'#dfebe3');
    label('RPM',282,139,25,'#9eafb0');label('ENGINE',16,188,27,'#aebcb8');
    label(Math.round(engine.load*100)+' %',276,190,32,'#f4ce73');
    for(let i=0;i<16;i++){c.fillStyle=i<Math.round(engine.load*16)?'#ebbc5c':'#36454b';c.fillRect(17+22*i,211,16,25);}
    label('HYD',16,292,27,'#aebcb8');label(engine.pressure.toFixed(1)+' MPa',159,292,35,'#d2e4de');
    this.texture.needsUpdate=true;
  }
  update(renderer,scene,view,engine,time) {
    if(time-this.lastDisplay>(view==='cab'?.2:1)){
      const values=[Math.round(engine.rpm/5),Math.round(engine.load*100),Math.round(engine.load*16),engine.pressure.toFixed(1)].join('/');
      if(values!==this.displayValues){this.paint(engine);this.displayValues=values;}
      this.lastDisplay=time;
    }
    if(this.hasRearView && (view!=='cab'||time-this.lastMirror<.18))return;
    this.eye.copy(this.center);this.swing.localToWorld(this.eye);
    this.swing.getWorldQuaternion(this.quaternion);
    if(this.hasRearView && time-this.lastMirror<.9 &&
       this.lastEye.distanceToSquared(this.eye)<.0009 && Math.abs(this.lastOrientation.dot(this.quaternion))>.999995)return;
    this.lastEye.copy(this.eye);this.lastOrientation.copy(this.quaternion);
    this.direction.set(-.94,-.13,-.31).applyQuaternion(this.quaternion);
    this.camera.position.copy(this.eye);this.camera.up.set(0,1,0).applyQuaternion(this.quaternion);
    this.camera.lookAt(this.direction.add(this.eye));
    // The mirror must stay out of its own camera pass.
    this.mirror.visible=false;
    const target=renderer.getRenderTarget(),shadows=renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate=false;
    renderer.setRenderTarget(this.target);renderer.render(scene,this.camera);renderer.setRenderTarget(target);
    renderer.shadowMap.needsUpdate=shadows;this.mirror.visible=true;
    this.hasRearView=true;this.lastMirror=time;
  }
}
