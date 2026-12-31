/**
 * The client script that starts a viewer on every `figure.model` the first time it nears the viewport: a flat-shaded canvas drawing of the triangles, turned by dragging or the arrow keys, and turning by itself unless reduced motion is requested. Without scripts the figure keeps its caption and description. Emitted once per document.
 */
export const modelViewerScript = `(function(){
var reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function start(figure){
var data=JSON.parse(figure.querySelector('.model-data').textContent);
var v=data.vertices;
var f=data.faces;
var canvas=document.createElement('canvas');
canvas.className='model-canvas';
canvas.tabIndex=0;
canvas.setAttribute('role','img');
canvas.setAttribute('aria-label',figure.querySelector('figcaption').textContent+'. Drag or use the arrow keys to turn it.');
figure.insertBefore(canvas,figure.firstChild);
var ctx=canvas.getContext('2d');
var yaw=0.6;
var pitch=0.4;
var drag=null;
function ink(){var m=getComputedStyle(canvas).color.match(/[\\d.]+/g)||['0','0','0'];return [Number(m[0]),Number(m[1]),Number(m[2])];}
function draw(){
var ratio=window.devicePixelRatio||1;
var w=canvas.clientWidth;
var h=canvas.clientHeight;
if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
ctx.setTransform(ratio,0,0,ratio,0,0);
ctx.clearRect(0,0,w,h);
var cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
var size=Math.min(w,h)*0.42;
var p=[];
for(var i=0;i<v.length;i+=3){
var x=v[i]*cy+v[i+2]*sy;
var z0=-v[i]*sy+v[i+2]*cy;
var y=v[i+1]*cp-z0*sp;
var z=v[i+1]*sp+z0*cp;
p.push([w/2+x*size,h/2-y*size,z]);
}
var colour=ink();
var tris=[];
for(var t=0;t<f.length;t+=3){
var a=p[f[t]],b=p[f[t+1]],c=p[f[t+2]];
var nx=(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]);
var ny=(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]);
var nz=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
var len=Math.hypot(nx,ny,nz)||1;
tris.push({a:a,b:b,c:c,depth:a[2]+b[2]+c[2],light:Math.abs(nz/len)});
}
tris.sort(function(l,r){return l.depth-r.depth;});
tris.forEach(function(tri){
var k=0.3+0.7*tri.light;
var fill='rgb('+Math.round(colour[0]*k)+','+Math.round(colour[1]*k)+','+Math.round(colour[2]*k)+')';
ctx.beginPath();
ctx.moveTo(tri.a[0],tri.a[1]);
ctx.lineTo(tri.b[0],tri.b[1]);
ctx.lineTo(tri.c[0],tri.c[1]);
ctx.closePath();
ctx.fillStyle=fill;
ctx.strokeStyle=fill;
ctx.fill();
ctx.stroke();
});
}
canvas.addEventListener('pointerdown',function(e){drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);});
canvas.addEventListener('pointermove',function(e){if(!drag){return;}yaw+=(e.clientX-drag[0])*0.01;pitch+=(e.clientY-drag[1])*0.01;drag=[e.clientX,e.clientY];draw();});
canvas.addEventListener('pointerup',function(){drag=null;});
canvas.addEventListener('keydown',function(e){
var turn={ArrowLeft:[-0.1,0],ArrowRight:[0.1,0],ArrowUp:[0,-0.1],ArrowDown:[0,0.1]}[e.key];
if(turn){e.preventDefault();yaw+=turn[0];pitch+=turn[1];draw();}
});
window.addEventListener('resize',draw);
draw();
if(!reduce){
var visible=true;
new IntersectionObserver(function(entries){visible=entries[0].isIntersecting;}).observe(canvas);
(function spin(){if(visible&&!drag){yaw+=0.005;draw();}window.requestAnimationFrame(spin);})();
}
}
var figures=document.querySelectorAll('figure.model');
if(!('IntersectionObserver' in window)){return;}
var observer=new IntersectionObserver(function(entries){
entries.forEach(function(entry){if(entry.isIntersecting){observer.unobserve(entry.target);start(entry.target);}});
},{rootMargin:'200px'});
figures.forEach(function(figure){observer.observe(figure);});
})();`;
