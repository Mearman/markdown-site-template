import { maxIdleSeconds } from './cast';

/**
 * The client script that adds a play control to every `figure.cast`: it replays the timeline into the transcript, shortening idle gaps. With reduced motion requested it adds nothing, so the full transcript stays as it is. Emitted once per document.
 */
export const castPlayerScript = `(function(){
if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){return;}
document.querySelectorAll('figure.cast').forEach(function(figure){
var screen=figure.querySelector('.cast-screen');
var timeline=JSON.parse(figure.querySelector('.cast-timeline').textContent);
var full=screen.textContent;
var bar=document.createElement('div');
bar.className='cast-controls';
var button=document.createElement('button');
button.type='button';
button.textContent='Play';
bar.appendChild(button);
figure.insertBefore(bar,screen);
var next=0;
var timer=0;
function stop(label){window.clearTimeout(timer);timer=0;screen.removeAttribute('aria-busy');button.textContent=label;}
function step(){
screen.textContent+=timeline[next][1];
screen.scrollTop=screen.scrollHeight;
next+=1;
if(next>=timeline.length){screen.textContent=full;next=0;stop('Replay');return;}
timer=window.setTimeout(step,Math.min(${String(maxIdleSeconds)},timeline[next][0]-timeline[next-1][0])*1000);
}
button.addEventListener('click',function(){
if(timer!==0){stop('Resume');return;}
if(next===0){screen.textContent='';}
screen.setAttribute('aria-busy','true');
button.textContent='Pause';
timer=window.setTimeout(step,Math.min(${String(maxIdleSeconds)},timeline[next][0]-(next===0?0:timeline[next-1][0]))*1000);
});
});
})();`;
