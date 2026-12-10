// Video de portada: lo primero que se ve al entrar al sistema (una vez por
// pestaña). Va como HTML plano en el layout raíz para que aparezca ANTES de que
// cargue la aplicación; un script mínimo lo reproduce, lo cierra al terminar
// (o con «Saltar» / Escape) y se elimina del DOM. Al cerrarse avisa con el
// evento «sc-intro-fin» (la presentación del login espera a que termine).
const SCRIPT = `(function(){
var r=document.getElementById('sc-intro');if(!r)return;
var visto=false;try{visto=!!sessionStorage.getItem('sc-intro')}catch(e){}
if(visto){r.remove();return}
document.documentElement.classList.add('sc-intro-activo');
var v=document.getElementById('sc-intro-video'),fin=false,t;
function cerrar(){if(fin)return;fin=true;clearTimeout(t);
try{sessionStorage.setItem('sc-intro','1')}catch(e){}
r.classList.add('sc-intro-fuera');document.documentElement.classList.remove('sc-intro-activo');
try{window.dispatchEvent(new Event('sc-intro-fin'))}catch(e){}
setTimeout(function(){try{v.pause()}catch(e){}r.remove()},650)}
document.getElementById('sc-intro-saltar').onclick=cerrar;
r.addEventListener('click',function(e){if(e.target===r)cerrar()});
document.addEventListener('keydown',function k(e){if(e.key==='Escape'||e.key==='Enter'||e.key===' '){document.removeEventListener('keydown',k);cerrar()}});
if(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches){t=setTimeout(cerrar,1200);return}
v.addEventListener('ended',cerrar);v.addEventListener('error',cerrar,true);
v.addEventListener('playing',function(){r.classList.add('sc-intro-play');clearTimeout(t);t=setTimeout(cerrar,9000)});
t=setTimeout(cerrar,5000);
var p=v.play();if(p&&p.catch)p.catch(function(){v.muted=true;var q=v.play();if(q&&q.catch)q.catch(cerrar)});
})();`;

export const INTRO_HTML = `<div id="sc-intro" aria-label="Presentación del sistema">
<video id="sc-intro-video" playsinline preload="auto" disablepictureinpicture>
<source src="/marca/portada.mp4" type="video/mp4" media="(min-width: 1000px)">
<source src="/marca/portada-720.mp4" type="video/mp4">
<source src="/marca/portada.webm" type="video/webm">
</video>
<button type="button" id="sc-intro-saltar">Saltar <span aria-hidden="true">→</span></button>
</div><script>${SCRIPT}</script>`;
