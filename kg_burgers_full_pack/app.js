(() => {
  const cfg = window.KG_CONFIG || {};
  if (!window.supabase || !cfg.supabaseUrl || !cfg.supabasePublishableKey) {
    alert('Supabase config missing. Check config.js.'); return;
  }
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey);
  const $ = id => document.getElementById(id);
  let currentUser = null, cachedDrivers = [], lastReportRows = [];
  let liveMap = null, historyMap = null, historyRoute = null;
  const liveMarkers = new Map();
  let trackingTimer = null, firstLiveFit = true;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const val = id => $(id)?.value?.trim() || '';
  const say = (id, text, bad=false) => { if ($(id)) { $(id).textContent=text; $(id).style.color=bad?'#ff7777':'#f1c232'; } };
  const dateText = v => v ? new Date(v).toLocaleString() : '-';
  const dateInput = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

  function mapBase(id, current) {
    if (current || !window.L || !$(id)) return current;
    const map = L.map(id).setView([7.8731,80.7718],8);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
    return map;
  }
  function initializeMaps(){ liveMap=mapBase('liveMap',liveMap); historyMap=mapBase('historyMap',historyMap); }

  async function showDashboard(){
    const {data:{session}} = await sb.auth.getSession();
    if(!session){ $('loginCard')?.classList.remove('hidden'); $('dashboard')?.classList.add('hidden'); return; }
    currentUser=session.user;
    const {data:profile,error}=await sb.from('profiles').select('role,is_active').eq('id',currentUser.id).maybeSingle();
    if(error || !profile || profile.role!=='admin' || profile.is_active!==true){ await sb.auth.signOut(); currentUser=null; say('message','Admin account එකෙන් Login වන්න.',true); $('loginCard')?.classList.remove('hidden'); $('dashboard')?.classList.add('hidden'); return; }
    $('loginCard')?.classList.add('hidden'); $('dashboard')?.classList.remove('hidden');
    initializeMaps(); await refresh(); await loadLiveTracking();
    setTimeout(()=>{liveMap?.invalidateSize();historyMap?.invalidateSize();},150);
    if(trackingTimer) clearInterval(trackingTimer);
    trackingTimer=setInterval(()=>{loadLiveTracking().catch(e=>say('trackingMessage',e.message,true));},10000);
  }
  $('loginBtn')?.addEventListener('click',async()=>{
    const email=val('email'),password=$('password')?.value||'';
    if(!email||!password){say('message','Email සහ Password ඇතුළත් කරන්න.',true);return;}
    $('loginBtn').disabled=true;say('message','Logging in...');
    try{const {error}=await sb.auth.signInWithPassword({email,password});if(error)throw error;await showDashboard();}
    catch(e){say('message',e.message||'Login failed.',true);}finally{$('loginBtn').disabled=false;}
  });
  $('logoutBtn')?.addEventListener('click',async()=>{if(trackingTimer)clearInterval(trackingTimer);await sb.auth.signOut();location.reload();});

  async function refresh(){await loadDrivers();await loadDeliveries();await loadStats();}
  async function loadStats(){
    const [{count:drivers},{count:active},{count:open}] = await Promise.all([
      sb.from('drivers').select('*',{count:'exact',head:true}).eq('is_active',true),
      sb.from('duty_sessions').select('*',{count:'exact',head:true}).eq('status','active'),
      sb.from('deliveries').select('*',{count:'exact',head:true}).in('status',['assigned','accepted','picked_up'])
    ]);
    if($('driverCount'))$('driverCount').textContent=drivers??'—';
    if($('activeCount'))$('activeCount').textContent=active??'—';
    if($('deliveryCount'))$('deliveryCount').textContent=open??'—';
  }
  async function loadDrivers(){
    const {data,error}=await sb.from('drivers').select('id,profile_id,vehicle_id,is_active,created_at,profiles(full_name,phone,is_active),vehicles(vehicle_number)').order('created_at',{ascending:false});
    if(error){say('driverMessage',error.message,true);$('driversList').textContent='Drivers load කිරීමට නොහැකි විය.';return;}
    cachedDrivers=data||[];
    const active=cachedDrivers.filter(d=>d.is_active!==false&&d.profiles?.is_active!==false);
    const opts='<option value="">Choose rider</option>'+active.map(d=>`<option value="${esc(d.id)}">${esc(d.profiles?.full_name||'Unknown Driver')}</option>`).join('');
    if($('driverSelect'))$('driverSelect').innerHTML=opts;
    if($('historyDriver'))$('historyDriver').innerHTML=opts;
    $('driversList').innerHTML=cachedDrivers.length?`<table><thead><tr><th>Name</th><th>Phone</th><th>Vehicle</th><th>Status</th><th>Action</th></tr></thead><tbody>${cachedDrivers.map(d=>{
      const isActive=d.is_active!==false&&d.profiles?.is_active!==false;
      return `<tr><td>${esc(d.profiles?.full_name||'-')}</td><td>${esc(d.profiles?.phone||'-')}</td><td>${esc(d.vehicles?.vehicle_number||'-')}</td><td>${isActive?'Active':'Inactive'}</td><td>${isActive?`<button class="deactivateDriver" data-id="${esc(d.id)}" data-profile-id="${esc(d.profile_id)}">Deactivate</button>`:`<button class="activateDriver" data-id="${esc(d.id)}" data-profile-id="${esc(d.profile_id)}">Activate</button>`}</td></tr>`;
    }).join('')}</tbody></table>`:'<p>No drivers added yet.</p>';
  }
  $('driversList')?.addEventListener('click',async e=>{
    const b=e.target.closest('.activateDriver,.deactivateDriver');if(!b)return;
    const activate=b.classList.contains('activateDriver'),id=b.dataset.id,pid=b.dataset.profileId;
    if(!confirm(activate?'මෙම Driver නැවත Active කරන්නද?':'මෙම Driver Deactivate කරන්නද?'))return;
    b.disabled=true;
    try{
      const {error:pErr}=await sb.from('profiles').update({is_active:activate}).eq('id',pid);if(pErr)throw pErr;
      const {error:dErr}=await sb.from('drivers').update({is_active:activate,archived_at:activate?null:new Date().toISOString()}).eq('id',id);
      if(dErr){await sb.from('profiles').update({is_active:!activate}).eq('id',pid);throw dErr;}
      await refresh();
    }catch(err){alert('Error: '+err.message);b.disabled=false;}
  });

  $('addDriverBtn')?.addEventListener('click',async()=>{
    const full_name=val('driverName'),phone=val('driverPhone'),email=val('driverEmail'),password=$('driverPassword')?.value||'',preferred_language=val('driverLanguage')||'en';
    if(!full_name||!phone||!email||!password){say('driverMessage','සියලු විස්තර ඇතුළත් කරන්න.',true);return;}
    if(password.length<8){say('driverMessage','Password එක අවම වශයෙන් අකුරු 8ක් විය යුතුයි.',true);return;}
    const b=$('addDriverBtn');b.disabled=true;say('driverMessage','Driver account එක සාදමින්...');
    try{
      const {data,error}=await sb.functions.invoke('create-driver',{body:{full_name,phone,email,password,preferred_language}});
      if(error)throw new Error(error.message||'Create driver function failed.');
      if(data?.error)throw new Error(data.error);
      say('driverMessage','Driver account එක සාර්ථකව සාදන ලදී. දැන් එම email/password වලින් Driver App එකට login විය හැක.');
      ['driverName','driverPhone','driverEmail','driverPassword'].forEach(id=>$(id).value='');await refresh();
    }catch(e){say('driverMessage',e.message||'Driver add කිරීම අසාර්ථකයි.',true);}finally{b.disabled=false;}
  });

  async function loadLiveTracking(){
    if(!currentUser)return;initializeMaps();if(!liveMap)return;
    const {data:points,error}=await sb.from('location_points').select('driver_id,latitude,longitude,recorded_at,received_at,speed_kmh,accuracy_m').order('recorded_at',{ascending:false}).limit(3000);
    if(error){say('trackingMessage','Tracking Error: '+error.message,true);return;}
    const latest=new Map();(points||[]).forEach(p=>{if(!latest.has(p.driver_id))latest.set(p.driver_id,p);});
    const bounds=[];const now=Date.now();
    $('liveDriverList').innerHTML=cachedDrivers.map(d=>{
      const p=latest.get(d.id),name=d.profiles?.full_name||'Unknown Driver';
      if(!p)return `<p><b>${esc(name)}</b> — <span class="status-offline">No GPS data</span></p>`;
      const lat=Number(p.latitude),lng=Number(p.longitude);if(!Number.isFinite(lat)||!Number.isFinite(lng))return `<p>${esc(name)} — Invalid GPS data</p>`;
      const age=(now-new Date(p.recorded_at).getTime())/1000;const status=age<=45?'Online':age<=180?'Last seen recently':'Offline';const cls=age<=45?'status-online':age<=180?'status-stale':'status-offline';
      bounds.push([lat,lng]);let marker=liveMarkers.get(d.id);
      if(!marker){marker=L.marker([lat,lng]).addTo(liveMap);liveMarkers.set(d.id,marker);}else marker.setLatLng([lat,lng]);
      marker.bindPopup(`<b>${esc(name)}</b><br>${status}<br>Last GPS: ${esc(dateText(p.recorded_at))}<br>Speed: ${esc(p.speed_kmh??'-')} km/h`);
      return `<p><b>${esc(name)}</b> — <span class="${cls}">${status}</span><br><small>Last GPS: ${esc(dateText(p.recorded_at))} · Speed: ${esc(p.speed_kmh??'-')} km/h</small></p>`;
    }).join('')||'<p>No drivers registered.</p>';
    for(const [id,m] of liveMarkers){if(!latest.has(id)){liveMap.removeLayer(m);liveMarkers.delete(id);}}
    if(bounds.length&&firstLiveFit){liveMap.fitBounds(bounds,{padding:[30,30],maxZoom:15});firstLiveFit=false;}
    say('trackingMessage',bounds.length?'Driver locations refresh automatically every 10 seconds.':'No GPS locations received yet.');
  }

  $('loadHistoryBtn')?.addEventListener('click',async()=>{
    const driverId=val('historyDriver'),start=val('historyStart'),end=val('historyEnd');
    if(!driverId||!start||!end){say('historyMessage','Driver සහ date range තෝරන්න.',true);return;}
    if(start>end){say('historyMessage','Start date එක End date එකට පෙර විය යුතුයි.',true);return;}
    const b=$('loadHistoryBtn');b.disabled=true;say('historyMessage','GPS history load කරමින්...');
    try{
      const from=new Date(start+'T00:00:00').toISOString(),to=new Date(end+'T00:00:00');to.setDate(to.getDate()+1);
      const {data,error}=await sb.from('location_points').select('latitude,longitude,recorded_at,speed_kmh,accuracy_m').eq('driver_id',driverId).gte('recorded_at',from).lt('recorded_at',to.toISOString()).order('recorded_at',{ascending:true}).limit(10000);
      if(error)throw error;
      const rows=data||[],coords=rows.map(p=>[Number(p.latitude),Number(p.longitude)]).filter(c=>Number.isFinite(c[0])&&Number.isFinite(c[1]));
      if(historyRoute){historyMap.removeLayer(historyRoute);historyRoute=null;}historyMap=mapBase('historyMap',historyMap);
      if(coords.length){historyRoute=L.polyline(coords,{color:'#e2b52b',weight:4}).addTo(historyMap);historyMap.fitBounds(historyRoute.getBounds(),{padding:[25,25]});if(coords.length===1)L.marker(coords[0]).addTo(historyMap);}
      $('historyList').innerHTML=rows.length?`<table><thead><tr><th>Recorded at</th><th>Latitude</th><th>Longitude</th><th>Speed km/h</th><th>Accuracy m</th></tr></thead><tbody>${rows.slice().reverse().map(p=>`<tr><td>${esc(dateText(p.recorded_at))}</td><td>${esc(p.latitude)}</td><td>${esc(p.longitude)}</td><td>${esc(p.speed_kmh??'-')}</td><td>${esc(p.accuracy_m??'-')}</td></tr>`).join('')}</tbody></table>`:'<p>No GPS history found for this period.</p>';
      say('historyMessage',`${rows.length} GPS points loaded.`);setTimeout(()=>historyMap?.invalidateSize(),100);
    }catch(e){say('historyMessage',e.message,true);}finally{b.disabled=false;}
  });

  async function loadDeliveries(){
    const {data,error}=await sb.from('deliveries').select('id,customer_name,customer_phone,delivery_address,status,driver_id,created_at,drivers(profiles(full_name))').order('created_at',{ascending:false}).limit(150);
    if(error){$('deliveriesList').textContent=error.message;return;}
    const rows=data||[];$('deliveriesList').innerHTML=rows.length?`<table><thead><tr><th>Customer</th><th>Phone</th><th>Address</th><th>Driver</th><th>Status</th><th>Date</th></tr></thead><tbody>${rows.map(d=>`<tr><td>${esc(d.customer_name)}</td><td>${esc(d.customer_phone)}</td><td>${esc(d.delivery_address)}</td><td>${esc(d.drivers?.profiles?.full_name||'-')}</td><td>${esc(d.status)}</td><td>${esc(dateText(d.created_at))}</td></tr>`).join('')}</tbody></table>`:'<p>No deliveries yet.</p>';
  }
  $('createDelivery')?.addEventListener('click',async()=>{
    const customer_name=val('customerName'),customer_phone=val('customerPhone'),delivery_address=val('deliveryAddress'),driver_id=val('driverSelect');
    if(!customer_name||!customer_phone||!delivery_address||!driver_id){say('deliveryMessage','Customer විස්තර සහ Driver තෝරන්න.',true);return;}
    const b=$('createDelivery');b.disabled=true;say('deliveryMessage','Creating delivery...');
    try{const {error}=await sb.from('deliveries').insert({customer_name,customer_phone,delivery_address,driver_id,status:'assigned',created_by:currentUser.id});if(error)throw error;say('deliveryMessage','Delivery එක සාර්ථකව සාදන ලදී.');['customerName','customerPhone','deliveryAddress'].forEach(id=>$(id).value='');$('driverSelect').value='';await refresh();}
    catch(e){say('deliveryMessage',e.message,true);}finally{b.disabled=false;}
  });

  function setReportDates(){const period=val('reportPeriod')||'daily',now=new Date();let start=new Date(now),end=new Date(now);if(period==='weekly'){const monday=(now.getDay()+6)%7;start.setDate(now.getDate()-monday);}else if(period==='monthly')start=new Date(now.getFullYear(),now.getMonth(),1);if(period!=='custom'){$('reportStart').value=dateInput(start);$('reportEnd').value=dateInput(end);} $('reportStart').disabled=period!=='custom';$('reportEnd').disabled=period!=='custom';}
  $('reportPeriod')?.addEventListener('change',setReportDates);setReportDates();
  $('generateReport')?.addEventListener('click',async()=>{
    const start=val('reportStart'),end=val('reportEnd');if(!start||!end||start>end){say('reportMessage','නිවැරදි Start Date සහ End Date තෝරන්න.',true);return;}
    say('reportMessage','Report එක සකස් කරමින්...');const from=new Date(start+'T00:00:00'),to=new Date(end+'T00:00:00');to.setDate(to.getDate()+1);
    const {data,error}=await sb.from('deliveries').select('id,customer_name,customer_phone,delivery_address,status,driver_id,created_at,drivers(profiles(full_name))').gte('created_at',from.toISOString()).lt('created_at',to.toISOString()).order('created_at',{ascending:false});
    if(error){say('reportMessage',error.message,true);return;}lastReportRows=data||[];const total=lastReportRows.length,delivered=lastReportRows.filter(d=>d.status==='delivered').length,cancelled=lastReportRows.filter(d=>d.status==='cancelled').length,pending=total-delivered-cancelled;
    $('reportRange').textContent=`${start} to ${end}`;$('reportTotal').textContent=total;$('reportDelivered').textContent=delivered;$('reportPending').textContent=pending;$('reportCancelled').textContent=cancelled;$('exportReport').disabled=!total;
    const counts={};lastReportRows.forEach(d=>{const n=d.drivers?.profiles?.full_name||'Unassigned';counts[n]=(counts[n]||0)+1;});
    $('driverReport').innerHTML=Object.keys(counts).length?`<table><thead><tr><th>Driver</th><th>Total Deliveries</th></tr></thead><tbody>${Object.entries(counts).map(([n,c])=>`<tr><td>${esc(n)}</td><td>${c}</td></tr>`).join('')}</tbody></table>`:'<p>No driver records for this period.</p>';
    $('orderReport').innerHTML=total?`<table><thead><tr><th>Customer</th><th>Phone</th><th>Driver</th><th>Status</th><th>Date</th></tr></thead><tbody>${lastReportRows.map(d=>`<tr><td>${esc(d.customer_name)}</td><td>${esc(d.customer_phone)}</td><td>${esc(d.drivers?.profiles?.full_name||'Unassigned')}</td><td>${esc(d.status)}</td><td>${esc(dateText(d.created_at))}</td></tr>`).join('')}</tbody></table>`:'<p>No deliveries found for this period.</p>';
    say('reportMessage','Report එක සාර්ථකව සකස් කළා.');
  });
  $('exportReport')?.addEventListener('click',()=>{
    if(!lastReportRows.length)return;const headings=['Customer Name','Customer Phone','Delivery Address','Driver','Status','Date'];const rows=lastReportRows.map(d=>[d.customer_name,d.customer_phone,d.delivery_address,d.drivers?.profiles?.full_name||'Unassigned',d.status,dateText(d.created_at)]);
    const csv=[headings,...rows].map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`KG_BURGERS_Report_${dateInput(new Date())}.csv`;a.click();URL.revokeObjectURL(url);
  });
  sb.auth.getSession().then(({data})=>{if(data.session)showDashboard();});
})();
