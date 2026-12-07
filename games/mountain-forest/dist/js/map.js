export function makeMap(canvas, land) {
  const ctx = canvas.getContext('2d');
  const base = document.createElement('canvas');
  base.width=canvas.width; base.height=canvas.height;
  const w=base.width, h=base.height, g=base.getContext('2d');
  const scale=h/70;
  const toX=x=>w*.5-x*scale, toY=z=>h*.81-z*scale;
  const wx=x=>(w*.5-x)/scale, wz=y=>(h*.81-y)/scale;
  const stride=8, cols=Math.ceil(w/stride)+1, rows=Math.ceil(h/stride)+1;
  const samples=Array.from({length:rows},(_,j)=>Array.from({length:cols},(_,i)=>land.height(wx(i*stride),wz(j*stride))));
  const min=Math.min(...samples.map(r=>Math.min(...r))), max=Math.max(...samples.map(r=>Math.max(...r)));
  g.fillStyle='#344b39';g.fillRect(0,0,w,h);
  for(let band=Math.floor(min*2)/2;band<=max;band+=.5) {
    g.beginPath();g.strokeStyle=Number.isInteger(band)?'#718469':'#5c7358';g.lineWidth=Number.isInteger(band)?1.1:.65;
    for(let y=0;y<rows-1;y++)for(let x=0;x<cols-1;x++){
      const v=[samples[y][x],samples[y][x+1],samples[y+1][x+1],samples[y+1][x]];
      const pts=[[x*stride,y*stride],[(x+1)*stride,y*stride],[(x+1)*stride,(y+1)*stride],[x*stride,(y+1)*stride]];
      let start;
      for(let k=0;k<4;k++){
        const b=(k+1)%4;if((v[k]>band)===(v[b]>band))continue;
        const t=(band-v[k])/(v[b]-v[k]), px=pts[k][0]+(pts[b][0]-pts[k][0])*t, py=pts[k][1]+(pts[b][1]-pts[k][1])*t;
        if(start){g.moveTo(start[0],start[1]);g.lineTo(px,py);start=null;}else start=[px,py];
      }
    }
    g.stroke();
  }
  g.strokeStyle='#a1b89b22';g.lineWidth=1;g.beginPath();
  for(let x=0;x<w;x+=35){g.moveTo(x,0);g.lineTo(x,h);}for(let y=0;y<h;y+=35){g.moveTo(0,y);g.lineTo(w,y);}g.stroke();
  g.beginPath();
  for(let z=-16;z<=57;z++){const x=land.roadX?.(z)??0; z===-16?g.moveTo(toX(x),toY(z)):g.lineTo(toX(x),toY(z));}
  g.lineWidth=7;g.strokeStyle='#aaac86';g.stroke();g.lineWidth=3;g.strokeStyle='#6d7961';g.stroke();
  g.font='600 20px monospace';g.textAlign='center';g.fillStyle='#e9efda';g.fillText('N',w-23,26);g.beginPath();g.moveTo(w-23,33);g.lineTo(w-29,47);g.lineTo(w-23,44);g.lineTo(w-17,47);g.closePath();g.fill();
  return function draw(s){
    ctx.drawImage(base,0,0);const dx=toX(s.depot.x),dy=toY(s.depot.z);
    ctx.fillStyle='#273d30';ctx.strokeStyle='#e1e6ca';ctx.lineWidth=2.8;ctx.fillRect(dx-11,dy-7,22,14);ctx.strokeRect(dx-11,dy-7,22,14);
    for(const t of s.trees){if(t.status!=='standing')continue;ctx.beginPath();ctx.arc(toX(t.x),toY(t.z),2.8,0,Math.PI*2);ctx.fillStyle='#b5ce94';ctx.fill();}
    if(s.target){const x=toX(s.target.x),y=toY(s.target.z);ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);ctx.fillStyle='#f3bb70';ctx.strokeStyle='#27382c';ctx.lineWidth=1.8;ctx.fillRect(-4,-4,8,8);ctx.strokeRect(-4,-4,8,8);ctx.restore();}
    for(const [id,m] of Object.entries(s.vehicles)){const active=id===s.vehicle;ctx.save();ctx.translate(toX(m.x),toY(m.z));ctx.rotate(-m.heading);ctx.beginPath();ctx.moveTo(0,-(active?9:6));ctx.lineTo(6,7);ctx.lineTo(0,4);ctx.lineTo(-6,7);ctx.closePath();ctx.fillStyle=active?'#e2f59a':'#96c7c2';ctx.strokeStyle='#142b20';ctx.lineWidth=2;ctx.fill();ctx.stroke();ctx.restore();}
  };
}
