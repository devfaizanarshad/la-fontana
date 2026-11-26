/**
 * LA FONTANA — lightweight, framework-free front end.
 * Motion integration point: animateRing() and showPizzaPhoto().
 * Pizza prices and ingredients are transcribed from the supplied menu.
 * Optional toppings and their prices follow the confirmed reference.
 * IMPORTANT: demo basket does not process payments or transmit orders.
 */
const pizzas = [
  { id:'margherita', name:'Margherita (V)', price:10.00, ingredients:['Tomato sauce','Mozzarella'] },
  { id:'salamino', name:'Salamino', price:13.00, ingredients:['Pepperoni','Mozzarella','Tomato sauce'] },
  { id:'prosciutto-funghi', name:'Prosciutto e Funghi', price:13.80, ingredients:['Ham','Mushrooms','Mozzarella','Tomato sauce'] },
  { id:'calabrese', name:'La Calabrese', price:13.70, ingredients:['Nduja spicy sausage','Tomato sauce','Mozzarella'] },
  { id:'golosa', name:'La Golosa (V)', price:14.00, ingredients:['Gorgonzola cheese','Onion','Mozzarella','Tomato sauce'] },
  { id:'vegetariana', name:'Vegetariana (V)', price:13.70, ingredients:['Roasted bell pepper','Grilled courgette','Mushroom','Red onion','Mozzarella','Tomato sauce'] },
  { id:'bufalina', name:'Bufalina (V)', price:14.50, ingredients:['Tomato sauce','Buffalo mozzarella','Parmigiano','Fresh basil'] },
  { id:'quattro-formaggi', name:'Quattro Formaggi (V)', price:14.50, ingredients:['Gorgonzola','Goat cheese','Parmigiano','Mozzarella','Tomato sauce'] },
  { id:'fontana', name:'La Fontana', price:15.50, ingredients:['Tomato sauce','Mozzarella','Parma ham','Parmesan','Fresh rocket'] },
  { id:'calzone', name:'Calzone', price:16.50, ingredients:['Spinach','Ham','Mushrooms','Mozzarella','Tomato sauce'], note:'Folded pizza filled with' },
  { id:'napoletana', name:'Napoletana', price:15.00, ingredients:['Anchovies','Olives','Capers','Tomato sauce','Mozzarella'] },
  { id:'ghiotta', name:'La Ghiotta', price:17.00, ingredients:['Chilli beef','Garlic sausage','Pepperoni','Ham','Onion','Mozzarella','Tomato sauce'] },
  { id:'bianca', name:'Bianca', price:15.50, ingredients:['Ham','Mushroom','Spinach','Garlic','Mozzarella','White sauce','Parmesan shavings'] },
  { id:'bruschetta', name:'Bruschetta', price:8.50, ingredients:['Garlic bread','Fresh tomatoes','Basil'] },
  { id:'capricciosa', name:'Capricciosa', price:15.50, ingredients:['Ham','Mushrooms','Artichoke','Olives','Tomato sauce','Mozzarella'] }
];

const toppings = [
  'Extra Cheese','Black Olives','Fresh Chilli','Marinated Paneer Tikka',
  'Pineapple','Spring Onion','Bacon','Pepperoni','Spicy Pork',
  'Chinese Chicken','Plain Chicken','Anchovies'
];
let toppingPrice = 1;
const emptyToppings = () => toppings.map(()=>0);
const validToppings = selection => Array.isArray(selection) && selection.length===toppings.length &&
  selection.every(qty=>Number.isInteger(qty) && qty>=0 && qty<=2);
const toppingTotal = selection => selection.reduce((sum,qty)=>sum+qty*toppingPrice,0);
const toppingDescription = selection => selection.flatMap((qty,index)=>qty ? [`${toppings[index]} x${qty}`] : []).join(', ');
// Drinks and sides from the API. They sit outside the pizza ring and have no toppings or ingredients to remove.
const extras = [];
const pendingExtras = {}; // drinks/sides picked in the dropdown, added to the basket together with the pizza
const extrasTotal = () => extras.reduce((sum,e)=>sum+e.price*(pendingExtras[e.id]||0),0);
const menuItem = id => pizzas.find(p=>p.id===id) || extras.find(e=>e.id===id);
const itemUnitPrice = item => menuItem(item.id).price+toppingTotal(item.toppings);
const validRemovedIngredients = item => Array.isArray(item.removedIngredients) &&
  new Set(item.removedIngredients).size===item.removedIngredients.length &&
  item.removedIngredients.every(index=>Number.isInteger(index) && index>=0 && index<menuItem(item.id).ingredients.length);
const removedIngredientDescription = item => item.removedIngredients.map(index=>menuItem(item.id).ingredients[index]).join(', ');

const GBP = new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'});
const $ = (sel) => document.querySelector(sel);
const modulo = (n,m) => ((n % m) + m) % m;
const gallery = $('#pizza-gallery');
const arcLabels = $('#arc-labels');
const stage = $('.pizza-stage');
const disc = $('#pizza-disc');
const arcPath = $('#arc-path');
const arcNamePath = $('#arc-name-path');
const arcDots = $('#arc-dots');
const arcNames = $('#arc-names');
const SVG_NS = 'http://www.w3.org/2000/svg';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let selectedIndex = 0;
let quantity = 1;
let selectedToppings = emptyToppings();
let removedIngredients = [];
let basket = [];
let toastTimer = null;
// pos eases towards target; both are unwrapped so the ring can keep turning past the last pizza.
const ring = { items:[], geo:null, pos:selectedIndex, target:selectedIndex, anim:null, raf:0 };
const preloaded = new Set();
let pizzaScroll = null;

function loadBasket() {
  try {
    const raw = JSON.parse(localStorage.getItem('la_fontana_demo_cart') || '[]');
    if (Array.isArray(raw)) {
      basket = raw.filter(item => item && typeof item.id === 'string' && menuItem(item.id) &&
        Number.isInteger(item.qty) && item.qty > 0 && (item.toppings===undefined || validToppings(item.toppings)) &&
        (item.removedIngredients===undefined || validRemovedIngredients(item)))
        .map(item=>({...item,toppings:item.toppings ?? emptyToppings(),removedIngredients:[...(item.removedIngredients ?? [])].sort((a,b)=>a-b)}));
      if (basket.length!==raw.length) console.warn('Invalid saved basket items were discarded.');
    }
  } catch (_) { basket = []; }
}

// Menu comes from /api/menu (Supabase). The arrays above are the offline fallback, updated in place.
async function loadMenu() {
  try {
    const res = await fetch('/api/menu', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`menu ${res.status}`);
    const data = await res.json();
    const items = (data.items || []).filter(i => i.available !== false);
    const pizzaItems = items.filter(i => (i.category || 'pizza') === 'pizza');
    if (!pizzaItems.length) throw new Error('empty menu');
    pizzas.splice(0, pizzas.length, ...pizzaItems.map(({ id, name, price, ingredients, note }) => ({ id, name, price, ingredients, ...(note ? { note } : {}) })));
    extras.splice(0, extras.length, ...items.filter(i => i.category && i.category !== 'pizza')
      .map(({ id, name, price, category, ingredients }) => ({ id, name, price, category, ingredients: ingredients || [] })));
    if (data.toppings?.length) {
      toppings.splice(0, toppings.length, ...data.toppings.map(t => t.name));
      toppingPrice = data.toppings[0].price;
    }
    selectedToppings = emptyToppings();
  } catch (error) {
    console.info('Using built-in menu.', error.message);
  }
}

function makeImagePath(item, large=false) {
  if (item.category && item.category!=='pizza') return `assets/${item.category}.svg`;
  return `assets/${item.id}${large ? '-feature' : ''}.webp`;
}
// Drinks & sides dropdown (under Topping): each row adds straight to the basket and shows a +/- once added.
function renderExtras() {
  const picker=$('#extras-picker');
  if (!picker) return;
  picker.hidden=!extras.length;
  if (!extras.length) return;
  const list=$('#extras-list');list.replaceChildren();
  let count=0;
  for (const item of extras) {
    const row=pendingExtras[item.id]?{qty:pendingExtras[item.id]}:null;
    count+=row?row.qty:0;
    const line=document.createElement('div');line.className='extras-row';
    const name=document.createElement('span');name.className='extras-name';name.textContent=item.name;
    if (item.ingredients.length) { const small=document.createElement('small');small.textContent=item.ingredients.join(', ');name.append(small); }
    const price=document.createElement('span');price.className='topping-price';price.textContent=GBP.format(item.price);
    const change=delta=>{
      const qty=Math.max(0,Math.min(30,(pendingExtras[item.id]||0)+delta));
      if (qty) pendingExtras[item.id]=qty; else delete pendingExtras[item.id];
      renderExtras();
    };
    let control;
    if (row) {
      control=document.createElement('div');control.className='quantity-stepper';
      const minus=document.createElement('button');minus.type='button';minus.textContent='−';minus.setAttribute('aria-label','Remove one '+item.name);minus.addEventListener('click',()=>change(-1));
      const out=document.createElement('output');out.textContent=row.qty;
      const plus=document.createElement('button');plus.type='button';plus.textContent='+';plus.setAttribute('aria-label','Add one more '+item.name);plus.addEventListener('click',()=>change(1));
      control.append(minus,out,plus);
    } else {
      control=document.createElement('button');control.type='button';control.className='extras-add';control.textContent='Add';control.setAttribute('aria-label','Select '+item.name);
      control.addEventListener('click',()=>change(1));
    }
    line.append(name,price,control);list.append(line);
  }
  $('#extras-summary').textContent=count?`${count} selected · +${GBP.format(extrasTotal())}`:'Add to your order';
  updateAddPrice();
}

function renderGallery() {
  gallery.replaceChildren();
  pizzas.forEach((pizza,index) => {
    const button = document.createElement('button');
    button.type='button';
    button.className=`pizza-card${index===selectedIndex?' selected':''}`;
    button.dataset.index=String(index);
    button.setAttribute('aria-label',`Select ${pizza.name}, ${GBP.format(pizza.price)}`);
    button.setAttribute('aria-pressed',String(index === selectedIndex));
    const img=document.createElement('img');
    img.src=makeImagePath(pizza); img.alt=''; img.loading='lazy'; img.decoding='async';
    const label=document.createElement('span'); label.textContent=pizza.name;
    button.append(img,label);
    button.addEventListener('click',()=>selectPizza(index));
    gallery.append(button);
  });
}

// Pizza ring: names are SVG text laid along a circular rail above the pizza, each with its dot on
// the line. On a change the rail turns, the pizza rotates around its centre and the new photo
// cross-fades in. Geometry tokens (--arc-*, --pizza-turn) are set per breakpoint on .pizza-stage.
// Send the Figma prototype to match its easing and timing in animateRing().
function cssNumber(styles,name,fallback) {
  const value=parseFloat(styles.getPropertyValue(name));
  return Number.isFinite(value)?value:fallback;
}
// Angles are measured from the top of the circle, clockwise.
function ringPoint(angle,radius=ring.geo.radius) {
  return [ring.geo.cx+radius*Math.sin(angle),ring.geo.cy-radius*Math.cos(angle)];
}
function ringArc(radius,from,to) {
  const [x1,y1]=ringPoint(from,radius),[x2,y2]=ringPoint(to,radius);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${radius.toFixed(1)} ${radius.toFixed(1)} 0 ${to-from>Math.PI?1:0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}
function buildRing() {
  pizzas.forEach((pizza,index)=>{
    const halo=document.createElementNS(SVG_NS,'circle');halo.setAttribute('class','arc-halo');
    const dot=document.createElementNS(SVG_NS,'circle');dot.setAttribute('class','arc-dot');
    const text=document.createElementNS(SVG_NS,'text');text.setAttribute('class','arc-name');text.setAttribute('text-anchor','middle');
    const label=document.createElementNS(SVG_NS,'textPath');label.setAttribute('href','#arc-name-path');label.textContent=pizza.name;
    text.append(label);
    // Transparent button over the curved name and its dot, for mouse, touch and keyboard.
    const button=document.createElement('button');
    button.type='button';button.className='arc-item';
    button.setAttribute('aria-label',`Select ${pizza.name}`);
    button.addEventListener('click',()=>selectPizza(index));
    arcDots.append(halo,dot);arcNames.append(text);arcLabels.append(button);
    ring.items.push({halo,dot,text,label,button,length:0});
  });
}
function layoutRing() {
  const css=getComputedStyle(stage);
  const discRadius=disc.offsetWidth/2;
  const radius=discRadius*cssNumber(css,'--arc-flatness',1.3);
  const step=cssNumber(css,'--arc-spacing',118)/radius;
  const font=cssNumber(css,'--arc-font',11);
  const g=ring.geo={
    cx:stage.clientWidth/2,cy:disc.offsetTop-cssNumber(css,'--arc-gap',24)+radius,radius,step,perSide:1,textFrom:-Math.PI*.49,
    dot:cssNumber(css,'--arc-dot',8)/2,dotActive:cssNumber(css,'--arc-dot-active',18)/2,
    font,fontActive:cssNumber(css,'--arc-font-active',13),labelGap:cssNumber(css,'--arc-label-gap',6),turn:cssNumber(css,'--pizza-turn',24)
  };
  arcNamePath.setAttribute('d',ringArc(radius,g.textFrom,-g.textFrom));
  ring.items.forEach(item=>{
    item.text.style.display='';item.text.style.fontSize=`${font}px`;
    item.length=item.text.getComputedTextLength();
  });
  // An outer slot is usable if the longest name placed there stays inside the stage and clear of the arrow.
  const spread=cssNumber(css,'--arc-spread',45)*Math.PI/180;
  const arrow=$('#ring-prev');
  const arrowRight=arrow.offsetLeft+arrow.offsetWidth,arrowTop=arrow.offsetTop;
  const half=Math.max(...ring.items.map(item=>item.length))/2,lift=g.dot+g.labelGap;
  const fits=slot=>{
    const angle=slot*step,sin=Math.sin(angle),cos=Math.cos(angle);
    const left=g.cx-(radius+lift)*sin-half*cos;
    const bottom=g.cy-(radius+lift)*cos+half*sin+font*.3;
    return angle<=spread && left>=4 && (bottom<arrowTop-2 || left>arrowRight+6);
  };
  while (g.perSide<Math.floor((pizzas.length-1)/2) && fits(g.perSide+1)) g.perSide++;
  arcPath.setAttribute('d',ringArc(radius,-(g.perSide+.75)*step,(g.perSide+.75)*step));
  renderRing();
}
function renderRing() {
  const g=ring.geo;
  if (!g) return;
  const n=pizzas.length;
  ring.items.forEach((item,index)=>{
    const offset=modulo(index-ring.pos+n/2,n)-n/2;
    const distance=Math.abs(offset);
    const opacity=Math.min(1,Math.max(0,g.perSide+1-distance));
    const shown=opacity>0;
    item.text.style.display=item.dot.style.display=item.halo.style.display=shown?'':'none';
    item.text.classList.toggle('active',index===selectedIndex);
    item.button.hidden=opacity<.5;
    item.button.setAttribute('aria-pressed',String(index===selectedIndex));
    if (!shown) return;
    const angle=offset*g.step;
    const focus=Math.max(0,1-distance);
    const dotRadius=g.dot+(g.dotActive-g.dot)*focus;
    const fontSize=g.font+(g.fontActive-g.font)*focus;
    const lift=dotRadius+g.labelGap;
    const [x,y]=ringPoint(angle);
    for (const [circle,r] of [[item.dot,dotRadius],[item.halo,dotRadius+g.dotActive*.55]]) {
      circle.setAttribute('cx',x.toFixed(1));circle.setAttribute('cy',y.toFixed(1));circle.setAttribute('r',r.toFixed(2));
    }
    item.dot.style.opacity=item.text.style.opacity=opacity;
    item.halo.style.opacity=focus;
    item.text.style.fontSize=`${fontSize.toFixed(2)}px`;
    item.text.setAttribute('dy',(-lift).toFixed(2));
    item.label.setAttribute('startOffset',((angle-g.textFrom)*g.radius).toFixed(1));
    const inner=g.radius-dotRadius-5,outer=g.radius+lift+fontSize+5;
    const [bx,by]=ringPoint(angle,(inner+outer)/2);
    Object.assign(item.button.style,{
      left:`${bx.toFixed(1)}px`,top:`${by.toFixed(1)}px`,
      width:`${(item.length*fontSize/g.font+16).toFixed(1)}px`,height:`${(outer-inner).toFixed(1)}px`,
      transform:`translate(-50%,-50%) rotate(${(angle*180/Math.PI).toFixed(2)}deg)`
    });
  });
  turnPhotos();
}
const easeInOutCubic=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
const easeOutCubic=t=>1-Math.pow(1-t,3);
function animateRing() {
  const distance=Math.abs(ring.target-ring.pos);
  if (reducedMotion.matches || distance<.001) {
    if (ring.raf) cancelAnimationFrame(ring.raf);
    ring.raf=0;ring.anim=null;ring.pos=ring.target;renderRing();
    return;
  }
  // Already turning: continue at speed instead of easing in again from a standstill.
  ring.anim={from:ring.pos,to:ring.target,start:performance.now(),duration:Math.min(1200,650+150*(distance-1)),ease:ring.raf?easeOutCubic:easeInOutCubic};
  if (!ring.raf) ring.raf=requestAnimationFrame(stepRing);
}
function stepRing(now) {
  const {from,to,start,duration,ease}=ring.anim;
  const t=Math.min(1,Math.max(0,(now-start)/duration));
  ring.pos=from+(to-from)*ease(t);
  renderRing();
  if (t<1) ring.raf=requestAnimationFrame(stepRing);
  else {ring.raf=0;ring.anim=null;}
}
// Each photo layer remembers the ring position of its pizza: it is upright when the ring rests there and
// turns around the pizza's centre with the ring while it moves, so the outgoing pizza rotates away, the new
// one rotates in, and shapes that are not round (the calzone) always settle the right way up.
function turnPhotos() {
  const turn=reducedMotion.matches||!ring.geo?0:ring.geo.turn;
  for (const layer of disc.children) layer.style.transform=`rotate(${((Number(layer.dataset.pos)-ring.pos)*turn).toFixed(2)}deg)`;
}
function showPizzaPhoto(index) {
  const previous=[...disc.children];
  const layer=document.createElement('div');
  layer.className='pizza-photo';
  layer.dataset.pizza=pizzas[index].id;
  layer.dataset.pos=String(ring.target);
  layer.style.backgroundImage=`url("${makeImagePath(pizzas[index],true)}")`;
  if (reducedMotion.matches) {
    previous.forEach(old=>old.remove());
    disc.append(layer);
    return;
  }
  layer.style.opacity='0';
  disc.append(layer);
  turnPhotos();
  layer.getBoundingClientRect();
  layer.style.opacity='';
  // The photos underneath fade out a little later, so the pizza never looks see-through.
  previous.forEach(old=>{
    if (old.classList.contains('is-leaving')) return;
    old.classList.add('is-leaving');
    const remove=()=>old.remove();
    old.addEventListener('transitionend',remove,{once:true});
    setTimeout(remove,1200);
  });
}
function preloadAround(index) {
  [1,-1,2,-2].forEach(offset=>{
    const src=makeImagePath(pizzas[modulo(index+offset,pizzas.length)],true);
    if (preloaded.has(src)) return;
    preloaded.add(src);
    const img=new Image();img.decoding='async';img.src=src;
  });
}
function describePizza(p,removed=[]) {
  const joined=p.ingredients.filter((name,index)=>!removed.includes(index)).join(', ');
  if(!joined)return 'No base ingredients selected.';
  return p.note ? `${p.note.toLowerCase()} ${joined.charAt(0).toLowerCase()}${joined.slice(1)}.` : `${joined}.`;
}
function makeIngredientChip(name,index) {
  const chip=document.createElement('span');chip.className='ingredient-chip';
  const label=document.createElement('span');label.textContent=name;
  const remove=document.createElement('button');remove.type='button';remove.className='ingredient-remove';
  remove.setAttribute('aria-label',`Remove ingredient: ${name}`);
  const icon=document.createElement('span');icon.textContent='×';icon.setAttribute('aria-hidden','true');remove.append(icon);
  remove.addEventListener('click',()=>{
    removedIngredients.push(index);
    removedIngredients.sort((a,b)=>a-b);
    renderDetails();
    const next=$('#ingredient-list').querySelector('.ingredient-remove') || $('#reset-ingredients');
    next.focus({preventScroll:true});
    showToast(`${name} removed. Pizza price unchanged.`);
  });
  chip.append(label,remove);
  return chip;
}
function renderToppings() {
  const list=$('#topping-list');
  toppings.forEach((name,index)=>{
    const row=document.createElement('div');row.className='topping-row';
    const label=document.createElement('label');label.htmlFor=`topping-${index}`;label.textContent=name;
    const select=document.createElement('select');select.id=label.htmlFor;
    ['No','x1','x2'].forEach((text,qty)=>{
      const option=document.createElement('option');option.value=String(qty);option.textContent=text;select.append(option);
    });
    select.addEventListener('change',()=>{
      selectedToppings[index]=Number(select.value);
      updateToppingPrice();
    });
    const price=document.createElement('span');price.className='topping-price';price.textContent=GBP.format(toppingPrice);
    row.append(label,select,price);list.append(row);
  });
}
function positionToppingPanel() {
  document.querySelectorAll('.topping-picker').forEach(positionPicker);
}
function positionPicker(picker) {
  if(picker.hidden||!picker.open)return;
  const rect=picker.querySelector('summary').getBoundingClientRect();
  const above=rect.top-16,below=window.innerHeight-rect.bottom-16;
  picker.classList.toggle('opens-below',below>above);
  picker.querySelector('.topping-panel').style.maxHeight=`${Math.max(0,Math.min(360,Math.max(above,below)))}px`;
}
function updateAddPrice() {
  $('#add-price').textContent=GBP.format((pizzas[selectedIndex].price+toppingTotal(selectedToppings))*quantity+extrasTotal());
}
function updateToppingPrice() {
  const total=toppingTotal(selectedToppings);
  $('#topping-summary').textContent=total ? `+${GBP.format(total)} / pizza` : 'Choose extras';
  updateAddPrice();
  $('#topping-list').querySelectorAll('select').forEach((select,index)=>{
    select.value=String(selectedToppings[index]);
    select.closest('.topping-row').classList.toggle('is-selected',selectedToppings[index]>0);
  });
}
function renderDetails() {
  const p=pizzas[selectedIndex];
  stage.classList.toggle('calzone-selected',p.id==='calzone');
  $('#pizza-name').textContent=p.name;
  $('#pizza-price').textContent=GBP.format(p.price);
  $('#pizza-description').textContent=describePizza(p,removedIngredients);
  $('#details-number').textContent=`${String(selectedIndex+1).padStart(2,'0')} / ${pizzas.length}`;
  const list=$('#ingredient-list'); list.replaceChildren();
  p.ingredients.forEach((name,index) => {
    if(!removedIngredients.includes(index))list.append(makeIngredientChip(name,index));
  });
  if(!list.childElementCount){
    const empty=document.createElement('span');empty.className='ingredients-empty';empty.textContent='All base ingredients removed.';list.append(empty);
  }
  $('#reset-ingredients').hidden=removedIngredients.length===0;
  $('#quantity').textContent=quantity;
  updateToppingPrice();
  $('#pizza-disc').setAttribute('aria-label',`Illustrative overhead pizza image: ${p.name}`);
  gallery.querySelectorAll('.pizza-card').forEach((card,i)=>{
    card.classList.toggle('selected',i===selectedIndex);
    card.setAttribute('aria-pressed',String(i===selectedIndex));
  });
}
function stabilizePizzaDetails() {
  const details=$('.pizza-details');
  const probe=details.cloneNode(true);
  probe.removeAttribute('aria-live');
  probe.setAttribute('aria-hidden','true');
  probe.inert=true;
  probe.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
  Object.assign(probe.style,{
    position:'absolute',left:'-10000px',top:'0',visibility:'hidden',
    width:getComputedStyle(details).width   // layout width: unaffected when the pinned showcase is scaled down
  });
  const selectors=['.pizza-name-price','.pizza-description','.ingredient-list'];
  const blocks=selectors.map(selector=>probe.querySelector(selector));
  blocks.forEach(block=>block.style.minHeight='0');
  details.after(probe);
  const heights=blocks.map(()=>0);
  pizzas.forEach(pizza=>{
    probe.querySelector('h3').textContent=pizza.name;
    probe.querySelector('.pizza-name-price strong').textContent=GBP.format(pizza.price);
    blocks[1].textContent=describePizza(pizza);
    blocks[2].replaceChildren(...pizza.ingredients.map(makeIngredientChip));
    blocks.forEach((block,index)=>{
      heights[index]=Math.max(heights[index],Math.ceil(parseFloat(getComputedStyle(block).height)));
    });
  });
  probe.remove();
  selectors.forEach((selector,index)=>{
    details.querySelector(selector).style.minHeight=`${heights[index]}px`;
  });
}
function selectPizza(nextIndex,fromScroll=false) {
  const index=modulo(nextIndex,pizzas.length);
  if (!fromScroll && pizzaScroll) pizzaScroll.goTo(index);
  if (index===selectedIndex) return;
  // Turn the shortest way round, so the ring wraps from the last pizza to the first.
  let delta=modulo(index-selectedIndex,pizzas.length);
  if (!fromScroll && delta>pizzas.length/2) delta-=pizzas.length;
  if (fromScroll) delta=index-selectedIndex;
  selectedIndex=index;quantity=1;selectedToppings=emptyToppings();removedIngredients=[];
  document.querySelectorAll('.topping-picker').forEach(p=>{p.open=false;});
  renderDetails();
  ring.target+=delta;
  showPizzaPhoto(index);
  animateRing();
  preloadAround(index);
}
// Scroll-driven showcase: while you scroll through the section the pizza block stays pinned and each
// scroll step selects the next pizza. The layout is never resized or rearranged: if the block is taller
// than the screen it is scaled down evenly, so it looks the same and nothing (like Add to basket) is cut off.
// Desktop pins the whole showcase (pizza + details); phones pin the pizza column and the details follow below.
function initPizzaScroll() {
  const section=$('#pizzas');
  const showcase=section.querySelector('.showcase');
  const left=$('.pizza-left');
  const track=document.createElement('div');
  track.className='pizza-scroll-track';
  showcase.before(track);
  track.append(showcase);
  const panel=document.createElement('div');
  panel.className='pizza-scroll-panel';
  panel.append(...left.childNodes);
  left.append(panel);
  document.documentElement.classList.add('pizza-scroll-enabled');
  const phone=window.matchMedia('(max-width:860px)');
  const GAP=10;
  const details=showcase.querySelector('.pizza-details');
  let start=0,step=1,end=0,frame=0,wasActive=false,tight=false,naturalPad=0;
  // Short screens (desktop): tighten the spacing in the details and shorten the pizza area a little,
  // so everything fits at full width instead of shrinking the whole block.
  const setTight=on=>{
    if (on===tight) return;
    tight=on;
    document.documentElement.classList.toggle('pizza-scroll-tight',on);
    stage.style.height='';details.style.paddingTop='';
    stabilizePizzaDetails();
  };
  // Natural height of the pinned block, sized for its tallest state (Calzone makes the pizza area taller).
  const tallestOf=scene=>{
    const calzone=stage.classList.contains('calzone-selected');
    stage.classList.add('calzone-selected');
    const height=scene.offsetHeight;
    stage.classList.toggle('calzone-selected',calzone);
    return height;
  };
  const update=()=>{
    frame=0;
    const y=window.scrollY;
    const active=y>=start && y<=end;
    if (active || wasActive) {
      const index=Math.max(0,Math.min(pizzas.length-1,Math.floor((y-start)/step)));
      selectPizza(index,true);
    }
    wasActive=active;
  };
  const schedule=()=>{
    if (!frame) frame=requestAnimationFrame(update);
  };
  const measure=full=>{
    const scene=phone.matches?panel:showcase;      // what stays pinned
    const holder=phone.matches?left:track;          // its parent, made tall enough to scroll through every pizza
    (phone.matches?track:left).style.height='';
    const avail=window.innerHeight-GAP*2;
    if (phone.matches) setTight(false);
    else if (full===true || !tight) {
      setTight(false);
      naturalPad=parseFloat(getComputedStyle(details).paddingTop)||0;
      if (tallestOf(scene)>avail) setTight(true);
    }
    if (tight) {
      stage.style.height='';
      const calzone=stage.classList.contains('calzone-selected');
      stage.classList.remove('calzone-selected');
      const normal=stage.offsetHeight,over=panel.offsetHeight-avail;
      stage.classList.toggle('calzone-selected',calzone);
      stage.style.height=`${Math.max(240,normal-Math.max(0,over))}px`;   // same height for every pizza, Calzone included
      layoutRing();
      // Give back the space above the details that is not needed, so the block fills the screen height.
      details.style.paddingTop='';
      const spare=avail-details.offsetHeight;
      if (spare>0) details.style.paddingTop=`${Math.min(naturalPad,2+spare)}px`;
    }
    const tallest=tallestOf(scene);
    const height=scene.offsetHeight;
    const scale=Math.min(1,avail/tallest);   // only if it still does not fit (very short screens)
    const shown=tallest*scale;
    const top=Math.max(GAP,(window.innerHeight-shown)/2);
    section.style.setProperty('--scene-scale',String(scale));
    section.style.setProperty('--scene-top',`${top}px`);
    section.style.setProperty('--scene-pull',`${shown-height}px`);   // the scaled block only takes up its visible height
    step=Math.max(160,window.innerHeight*.4);
    const distance=step*pizzas.length;
    holder.style.height=`${shown+distance}px`;
    start=holder.getBoundingClientRect().top+window.scrollY-top;
    end=start+distance;
    schedule();
  };
  pizzaScroll={
    goTo(index){
      if (window.scrollY<start || window.scrollY>end) return;
      window.scrollTo({top:start+(index+.5)*step,behavior:'instant'});
    },
    get range(){ return {start,end,step}; }
  };
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',()=>measure(true));
  if ('ResizeObserver' in window) {
    const observer=new ResizeObserver(measure);
    observer.observe(panel);
    observer.observe(showcase);
  }
  measure();
}
function showToast(text) {
  const el=$('#toast');el.textContent=text;el.classList.add('show');
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>el.classList.remove('show'),2600);
}
function persistBasket() {
  try{localStorage.setItem('la_fontana_demo_cart',JSON.stringify(basket));}
  catch(error){console.error('Unable to save the demo basket.',error);showToast('Your basket could not be saved on this device.');}
}
function updateBasket() {
  let total=0,count=0;
  basket.forEach(item=>{total+=itemUnitPrice(item)*item.qty;count+=item.qty;});
  $('#cart-total').textContent=GBP.format(total);
  $('#basket-sum').textContent=GBP.format(total);
  $('#cart-count').textContent=count;
  $('#cart-count').hidden=count===0;
  const node=$('#basket-items');node.replaceChildren();
  if (!basket.length) {
    const p=document.createElement('p');p.className='basket-empty';p.textContent='Your basket is empty. Choose a pizza to start.';node.append(p);
  }
  // Pizzas first, then drinks and sides.
  [...basket].sort((a,b)=>((menuItem(a.id).category||'pizza')==='pizza'?0:1)-((menuItem(b.id).category||'pizza')==='pizza'?0:1)).forEach(item=>{
    const p=menuItem(item.id);
    const row=document.createElement('div');row.className='basket-row';
    const img=document.createElement('img');img.src=makeImagePath(p);img.alt='';
    const info=document.createElement('div');const title=document.createElement('strong');title.textContent=p.name;
    const sub=document.createElement('small');sub.textContent=`Qty ${item.qty} · ${GBP.format(itemUnitPrice(item))} each`;
    const extras=document.createElement('small');extras.textContent=toppingDescription(item.toppings);
    const without=document.createElement('small');
    if(item.removedIngredients.length)without.textContent=`Without: ${removedIngredientDescription(item)}`;
    const remove=document.createElement('button');remove.type='button';remove.textContent='Remove';remove.setAttribute('aria-label',`Remove ${p.name}`);
    remove.addEventListener('click',()=>{basket=basket.filter(row=>row!==item);updateBasket();});
    info.append(title,sub);
    if(extras.textContent)info.append(extras);
    if(without.textContent)info.append(without);
    info.append(remove);
    const price=document.createElement('span');price.className='basket-row-price';price.textContent=GBP.format(itemUnitPrice(item)*item.qty);
    row.append(img,info,price);node.append(row);
  });
  $('#copy-order').disabled=basket.length===0;
  $('#checkout-btn').disabled=basket.length===0;
  persistBasket();
  renderExtras();
}
function openBasket(){
  const bd=$('#drawer-backdrop');clearTimeout(bd._t);bd.hidden=false;requestAnimationFrame(()=>requestAnimationFrame(()=>bd.classList.add('show')));
  const d=$('#basket-drawer');d.inert=false;d.setAttribute('aria-hidden','false');d.classList.add('open');document.body.classList.add('drawer-open');
  $('#close-basket').focus();
}
function closeBasket(){
  const d=$('#basket-drawer');d.classList.remove('open');d.inert=true;d.setAttribute('aria-hidden','true');const bd=$('#drawer-backdrop');bd.classList.remove('show');clearTimeout(bd._t);bd._t=setTimeout(()=>{bd.hidden=true;},330);document.body.classList.remove('drawer-open');$('#cart-launch').focus();
}
function copyOrder(){
  if(!basket.length)return;
  const lines=['LA FONTANA — PRE-ORDER ENQUIRY',...basket.map(item=>{
    const extras=toppingDescription(item.toppings);
    const without=removedIngredientDescription(item);
    return `${item.qty} × ${menuItem(item.id).name}${without ? ` (without: ${without})` : ''}${extras ? ` (extras per pizza: ${extras})` : ''} — ${GBP.format(item.qty*itemUnitPrice(item))}`;
  }),`Total: ${$('#basket-sum').textContent}`,'Please confirm availability and collection time.'];
  const text=lines.join('\n');
  if(navigator.clipboard && window.isSecureContext){navigator.clipboard.writeText(text).then(()=>showToast('Order copied — call the restaurant to confirm.')).catch(()=>fallbackCopy(text));}
  else fallbackCopy(text);
}
// Hands the basket to the checkout page. The server re-prices everything, so this snapshot is for display only.
function goToCheckout(){
  if(!basket.length)return;
  const snapshot=basket.map(item=>{
    const m=menuItem(item.id);
    return {
      id:m.id,name:m.name,category:m.category||'pizza',qty:item.qty,unit:itemUnitPrice(item),
      removed:item.removedIngredients.map(i=>m.ingredients[i]),
      toppings:item.toppings.flatMap((qty,i)=>qty?[{name:toppings[i],qty}]:[])
    };
  });
  try{localStorage.setItem('la_fontana_checkout',JSON.stringify(snapshot));}
  catch(_){showToast('Could not open checkout on this device.');return;}
  window.location.href='checkout.html';
}
function fallbackCopy(text){
  const field=document.createElement('textarea');field.value=text;field.style.position='fixed';field.style.opacity='0';document.body.append(field);field.select();
  try{document.execCommand('copy');showToast('Order copied — call to confirm.');}catch(_){showToast('Please note down your order before calling.');}field.remove();
}
async function init(){
  await loadMenu();
  loadBasket();
  const photo=disc.firstElementChild;
  photo.dataset.pizza=pizzas[selectedIndex].id;
  photo.dataset.pos=String(ring.pos);
  photo.style.backgroundImage=`url("${makeImagePath(pizzas[selectedIndex],true)}")`;
  renderGallery();buildRing();layoutRing();renderToppings();renderDetails();updateBasket();
  initPizzaScroll();
  stabilizePizzaDetails();
  window.addEventListener('resize',stabilizePizzaDetails);
  if ('ResizeObserver' in window) {
    let width=0;
    const observer=new ResizeObserver(entries=>{
      const nextWidth=entries[0].contentRect.width;
      if (nextWidth===width) return;
      width=nextWidth;
      stabilizePizzaDetails();
    });
    observer.observe($('.pizza-details'));
  }
  document.fonts?.ready.then(stabilizePizzaDetails);
  preloadAround(selectedIndex);
  if('ResizeObserver' in window){const ro=new ResizeObserver(()=>layoutRing());ro.observe(stage);ro.observe(disc);}
  else window.addEventListener('resize',layoutRing);
  // Re-measure the names once the web font has replaced the fallback.
  document.fonts?.ready.then(layoutRing);
  $('#ring-prev').addEventListener('click',()=>selectPizza(selectedIndex-1));
  $('#ring-next').addEventListener('click',()=>selectPizza(selectedIndex+1));
  $('#qty-minus').addEventListener('click',()=>{quantity=Math.max(1,quantity-1);renderDetails();});
  $('#qty-plus').addEventListener('click',()=>{quantity=Math.min(30,quantity+1);renderDetails();});
  $('#reset-ingredients').addEventListener('click',()=>{
    removedIngredients=[];
    renderDetails();
    $('#ingredient-list .ingredient-remove').focus({preventScroll:true});
    showToast('Original ingredients restored.');
  });
  $('#add-to-basket').addEventListener('click',()=>{
    const pizzaId=pizzas[selectedIndex].id;
    const existing=basket.find(item=>item.id===pizzaId && item.toppings.every((qty,index)=>qty===selectedToppings[index]) &&
      item.removedIngredients.length===removedIngredients.length && item.removedIngredients.every((ingredient,index)=>ingredient===removedIngredients[index]));
    if(existing)existing.qty=Math.min(30,existing.qty+quantity);else basket.push({id:pizzaId,qty:quantity,toppings:[...selectedToppings],removedIngredients:[...removedIngredients]});
    $('#topping-picker').open=false;
    let extraCount=0;
    for (const [id,qty] of Object.entries(pendingExtras)) {
      const line=basket.find(b=>b.id===id);
      if (line) line.qty=Math.min(30,line.qty+qty); else basket.push({id,qty,toppings:emptyToppings(),removedIngredients:[]});
      extraCount+=qty;delete pendingExtras[id];
    }
    $('#extras-picker').open=false;
    updateBasket();renderExtras();
    showToast(`${quantity} × ${pizzas[selectedIndex].name}${extraCount?` + ${extraCount} drink/side${extraCount>1?'s':''}`:''} added to your basket`);
  });
  document.addEventListener('click',event=>{
    // Use the event path, not contains(): Add/+/− re-render the list, so event.target is already detached by now.
    const path=event.composedPath();
    document.querySelectorAll('.topping-picker').forEach(p=>{if(!path.includes(p))p.open=false;});
  });
  document.querySelectorAll('.topping-picker').forEach(p=>p.addEventListener('toggle',()=>{
    if(p.open)document.querySelectorAll('.topping-picker').forEach(o=>{if(o!==p)o.open=false;});
    positionPicker(p);
  }));
  window.addEventListener('resize',positionToppingPanel);
  window.addEventListener('scroll',positionToppingPanel,{passive:true});
  $('#cart-launch').addEventListener('click',openBasket);
  $('#close-basket').addEventListener('click',closeBasket);
  $('#drawer-backdrop').addEventListener('click',closeBasket);
  $('#copy-order').addEventListener('click',copyOrder);
  $('#checkout-btn').addEventListener('click',goToCheckout);
  document.addEventListener('keydown',event=>{
    const openPicker=document.querySelector('.topping-picker[open]');
    if(event.key==='Escape' && openPicker){
      openPicker.open=false;
      openPicker.querySelector('summary').focus({preventScroll:true});
    }
    if(event.key==='Escape' && $('#basket-drawer').classList.contains('open'))closeBasket();
    if(['ArrowLeft','ArrowRight'].includes(event.key) && (document.activeElement?.closest('.pizza-stage') || document.activeElement?.closest('.pizza-gallery'))){
      event.preventDefault();
      const ringFocused=document.activeElement.classList.contains('arc-item');
      selectPizza(selectedIndex+(event.key==='ArrowRight'?1:-1));
      // Keep keyboard focus on the selected name as the ring turns.
      if(ringFocused)ring.items[selectedIndex].button.focus({preventScroll:true});
    }
  });
  const menuBtn=$('#mobile-menu-btn'),mobileNav=$('#mobile-nav');
  menuBtn.addEventListener('click',()=>{
    const open=mobileNav.hidden;mobileNav.hidden=!open;menuBtn.setAttribute('aria-expanded',String(open));menuBtn.setAttribute('aria-label',open?'Close menu':'Open menu');
  });
  mobileNav.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{mobileNav.hidden=true;menuBtn.setAttribute('aria-expanded','false');}));
}
document.addEventListener('DOMContentLoaded',init);
