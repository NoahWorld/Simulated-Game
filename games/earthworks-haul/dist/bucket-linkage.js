import * as THREE from 'three';

// The upper assembly branch of the crank and push-link circles, in the stick's local plane.
export class BucketLinkage {
  constructor(machine){
    this.rocker=machine.getObjectByName('BucketRocker');
    this.link=machine.getObjectByName('BucketLink');
    this.coupler=machine.getObjectByName('BucketCouplerPin');
    this.pivot=machine.getObjectByName('Bucket').position;
    this.anchor=machine.getObjectByName('BucketHydA').position;
    this.crank=this.link.position.x;
    this.span=this.link.userData.span;
  }
  solve(theta,apply=false) {
    const b=this.coupler.position,o=this.pivot,p=this.rocker.position,a=this.anchor;
    const c=Math.cos(theta),s=Math.sin(theta);
    const bx=o.x+b.x*c-b.y*s,by=o.y+b.x*s+b.y*c;
    const dx=bx-p.x,dy=by-p.y,d=Math.hypot(dx,dy);
    const phi=Math.atan2(dy,dx)+Math.acos(THREE.MathUtils.clamp((d*d+this.crank*this.crank-this.span*this.span)/(2*d*this.crank),-1,1));
    const cx=p.x+this.crank*Math.cos(phi),cy=p.y+this.crank*Math.sin(phi);
    if(apply){this.rocker.rotation.z=phi;this.link.rotation.z=Math.atan2(by-cy,bx-cx)-phi;}
    return Math.hypot(cx-a.x,cy-a.y);
  }
  momentArm(theta){
    const delta=.0001;
    return (this.solve(theta+delta)-this.solve(theta-delta))/(2*delta);
  }
}
