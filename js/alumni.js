/* =====================================================================
   KREIS e-Office — alumni.js
   ಹಳೆ ವಿದ್ಯಾರ್ಥಿಗಳ ನೋಂದಣಿ (Alumni Registration — public form)
   ===================================================================== */

function openAlumniNewTab(){
  const base=location.href.split('#')[0];
  window.open(base+'#alumni','_blank','noopener');
}

/* ===== ಇ-ಮೇಲ್ OTP ಪರಿಶೀಲನೆ (Alumni ನೋಂದಣಿ ಫಾರ್ಮ್) ===== */
let AL_EMAIL_CID='', AL_EMAIL_OID='', AL_EMAIL_VERIFIED_FOR='', AL_EMAIL_PROOF='';
const AL_EMAIL_RE=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function alCfGet(path){
  try{
    const base=(typeof CF_API==='string'?CF_API:'').replace(/\/+$/,'');
    const r=await fetch(base+path+'?_='+Date.now());
    let j={}; try{ j=await r.json(); }catch(e){}
    if(!r.ok) return Object.assign({ok:false},j);
    return j;
  }catch(e){ return {ok:false,error:String((e&&e.message)||e)}; }
}

function alumniEmailChanged(){
  const email=document.getElementById('al_email').value.trim();
  if(AL_EMAIL_VERIFIED_FOR && AL_EMAIL_VERIFIED_FOR!==email){
    AL_EMAIL_VERIFIED_FOR=''; AL_EMAIL_PROOF='';
    document.getElementById('al_email_verified_badge').style.display='none';
    document.getElementById('al_email_otp_btn').style.display='';
    document.getElementById('al_email_otp_box').style.display='none';
  }
}

async function alumniOpenEmailOtp(){
  const email=document.getElementById('al_email').value.trim();
  if(!AL_EMAIL_RE.test(email)){ showToast('⚠ ಮೊದಲು ಮಾನ್ಯ ಇ-ಮೇಲ್ ವಿಳಾಸ ನಮೂದಿಸಿ'); return; }
  document.getElementById('al_email_otp_box').style.display='';
  document.getElementById('al_email_captcha_stage').style.display='';
  document.getElementById('al_email_code_stage').style.display='none';
  document.getElementById('al_email_otp_msg').textContent='';
  await alumniLoadEmailCaptcha();
}

async function alumniLoadEmailCaptcha(){
  const img=document.getElementById('al_email_captcha_img');
  const r=await alCfGet('/api/otp/captcha');
  if(!r.ok){ document.getElementById('al_email_otp_msg').textContent='⚠ ಕ್ಯಾಪ್ಚಾ ಲೋಡ್ ಆಗಲಿಲ್ಲ, ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ'; return; }
  AL_EMAIL_CID=r.cid;
  img.src='data:image/svg+xml;utf8,'+encodeURIComponent(r.svg);
  document.getElementById('al_email_captcha_ans').value='';
}

async function alumniSendEmailOtp(){
  const email=document.getElementById('al_email').value.trim();
  const cans=document.getElementById('al_email_captcha_ans').value.trim();
  const msg=document.getElementById('al_email_otp_msg');
  if(!AL_EMAIL_RE.test(email)){ showToast('⚠ ಮಾನ್ಯ ಇ-ಮೇಲ್ ವಿಳಾಸ ನಮೂದಿಸಿ'); return; }
  if(!cans){ showToast('⚠ ಕ್ಯಾಪ್ಚಾ ಅಂಕಿ ನಮೂದಿಸಿ'); return; }
  msg.textContent='ಕಳುಹಿಸುತ್ತಿದ್ದೇವೆ...';
  const r=await cfSessionCall('/api/email-otp/send',{email,cid:AL_EMAIL_CID,cans});
  if(!r.ok){
    msg.textContent='⚠ '+(r.error||'ಕಳುಹಿಸಲು ವಿಫಲ');
    if(r.code==='bad_captcha') await alumniLoadEmailCaptcha();
    return;
  }
  AL_EMAIL_OID=r.oid;
  document.getElementById('al_email_captcha_stage').style.display='none';
  document.getElementById('al_email_code_stage').style.display='';
  msg.textContent='✅ OTP ಕಳುಹಿಸಲಾಗಿದೆ — ನಿಮ್ಮ ಇ-ಮೇಲ್ ಇನ್‌ಬಾಕ್ಸ್ ನೋಡಿ (5 ನಿಮಿಷ ಮಾನ್ಯ)';
}

async function alumniResendEmailOtp(){
  document.getElementById('al_email_code_stage').style.display='none';
  document.getElementById('al_email_captcha_stage').style.display='';
  document.getElementById('al_email_otp_msg').textContent='';
  await alumniLoadEmailCaptcha();
}

async function alumniVerifyEmailOtp(){
  const code=document.getElementById('al_email_otp_code').value.trim();
  const msg=document.getElementById('al_email_otp_msg');
  if(!/^\d{6}$/.test(code)){ showToast('⚠ 6 ಅಂಕಿಯ OTP ನಮೂದಿಸಿ'); return; }
  const r=await cfSessionCall('/api/email-otp/verify',{oid:AL_EMAIL_OID,code});
  if(!r.ok){ msg.textContent='⚠ '+(r.error||'ಪರಿಶೀಲನೆ ವಿಫಲ'); return; }
  AL_EMAIL_VERIFIED_FOR=document.getElementById('al_email').value.trim();
  AL_EMAIL_PROOF=r.proof||'';
  document.getElementById('al_email_otp_box').style.display='none';
  document.getElementById('al_email_otp_btn').style.display='none';
  document.getElementById('al_email_verified_badge').style.display='';
  msg.textContent='';
  showToast('✅ ಇ-ಮೇಲ್ ಪರಿಶೀಲಿಸಲಾಗಿದೆ');
}

function alumniResetForm(){
  ['al_name','al_father','al_mother','al_gender','al_dob','al_aadhar','al_sats','al_admyear','al_admclass','al_passyear',
   'al_address','al_mobile','al_whatsapp','al_email',
   'al_qualification','al_college','al_course','al_gradyear','al_status','al_designation','al_orgname',
   'al_worklocation','al_assoc','al_event','al_suggestion','al_place'
  ].forEach(id=>{ const e=document.getElementById(id); if(e) e.value=''; });
  const err=document.getElementById('alumniErr'); if(err) err.textContent='';
  AL_EMAIL_VERIFIED_FOR=''; AL_EMAIL_CID=''; AL_EMAIL_OID=''; AL_EMAIL_PROOF='';
  const badge=document.getElementById('al_email_verified_badge'); if(badge) badge.style.display='none';
  const otpBtn=document.getElementById('al_email_otp_btn'); if(otpBtn) otpBtn.style.display='';
  const otpBox=document.getElementById('al_email_otp_box'); if(otpBox) otpBox.style.display='none';
  alumniStatusChange();
}

function alumniStatusChange(){
  const status=document.getElementById('al_status').value;
  const isStudent=(status==='ವಿದ್ಯಾರ್ಥಿ');
  ['al_designation','al_orgname','al_worklocation'].forEach(id=>{
    const e=document.getElementById(id);
    if(!e) return;
    e.disabled=isStudent;
    if(isStudent) e.value='';
  });
}

function alumniValidate(){
  const g=id=>document.getElementById(id).value.trim();
  const req=[
    ['al_name','ಹಳೆ ವಿದ್ಯಾರ್ಥಿಯ ಪೂರ್ಣ ಹೆಸರು'],['al_father','ತಂದೆಯ ಹೆಸರು'],['al_mother','ತಾಯಿಯ ಹೆಸರು'],
    ['al_gender','ಲಿಂಗ'],['al_dob','ಜನ್ಮ ದಿನಾಂಕ'],['al_admyear','ಶಾಲೆಗೆ ದಾಖಲಾದ ವರ್ಷ'],['al_admclass','ಯಾವ ತರಗತಿಯಲ್ಲಿ ದಾಖಲಾತಿ'],
    ['al_passyear','ಶಾಲೆಯಿಂದ ವರ್ಗವಾಗಿ ಹೋದ ವರ್ಷ'],
    ['al_address','ಪ್ರಸ್ತುತ ವಾಸದ ವಿಳಾಸ'],['al_mobile','ಮೊಬೈಲ್ ಸಂಖ್ಯೆ'],['al_status','ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ'],
    ['al_assoc','ಹಳೆ ವಿದ್ಯಾರ್ಥಿಗಳ ಸಂಘದ ಸದಸ್ಯತ್ವ'],['al_event','ಕಾರ್ಯಕ್ರಮ ಭಾಗವಹಿಸುವಿಕೆ'],['al_place','ಸ್ಥಳ']
  ];
  for(const [id,label] of req){ if(!g(id)) return 'ದಯವಿಟ್ಟು "'+label+'" ನಮೂದಿಸಿ.'; }
  if(!/^\d{10}$/.test(g('al_mobile'))) return 'ಮೊಬೈಲ್ ಸಂಖ್ಯೆ 10 ಅಂಕಿ ಇರಬೇಕು.';
  if(!g('al_email')) return 'ದಯವಿಟ್ಟು "ಇ-ಮೇಲ್ ವಿಳಾಸ" ನಮೂದಿಸಿ.';
  if(!AL_EMAIL_RE.test(g('al_email'))) return 'ಮಾನ್ಯ ಇ-ಮೇಲ್ ವಿಳಾಸ ನಮೂದಿಸಿ.';
  if(AL_EMAIL_VERIFIED_FOR!==g('al_email')) return 'ದಯವಿಟ್ಟು ಇ-ಮೇಲ್ ವಿಳಾಸವನ್ನು OTP ಮೂಲಕ ಪರಿಶೀಲಿಸಿ (📧 ಇ-ಮೇಲ್ ಪರಿಶೀಲಿಸಿ ಬಟನ್ ಒತ್ತಿ).';
  if(g('al_whatsapp') && !/^\d{10}$/.test(g('al_whatsapp'))) return 'ವಾಟ್ಸಾಪ್ ಸಂಖ್ಯೆ 10 ಅಂಕಿ ಇರಬೇಕು.';
  if(g('al_aadhar') && !/^\d{12}$/.test(g('al_aadhar'))) return 'ಆಧಾರ್ ಸಂಖ್ಯೆ 12 ಅಂಕಿ ಇರಬೇಕು (ಅಥವಾ ಖಾಲಿ ಬಿಡಿ).';
  const status=g('al_status');
  if(status!=='ವಿದ್ಯಾರ್ಥಿ'){
    if(!g('al_designation')) return 'ದಯವಿಟ್ಟು "ಹುದ್ದೆ / ಉದ್ಯೋಗದ ಹೆಸರು" ನಮೂದಿಸಿ.';
    if(!g('al_orgname')) return 'ದಯವಿಟ್ಟು "ಸಂಸ್ಥೆ / ಕಚೇರಿಯ ಹೆಸರು" ನಮೂದಿಸಿ.';
  }
  return '';
}

function alumniCollect(){
  const g=id=>document.getElementById(id).value.trim();
  return {
    name:g('al_name'), father:g('al_father'), mother:g('al_mother'), gender:g('al_gender'), dob:g('al_dob'), aadhar:g('al_aadhar'),
    sats:g('al_sats'), admyear:g('al_admyear'), admclass:g('al_admclass'), passyear:g('al_passyear'),
    address:g('al_address'), mobile:g('al_mobile'), whatsapp:g('al_whatsapp')||g('al_mobile'), email:g('al_email'),
    qualification:g('al_qualification'), college:g('al_college'), course:g('al_course'), gradyear:g('al_gradyear'),
    status:g('al_status'), designation:g('al_designation'), orgname:g('al_orgname'), worklocation:g('al_worklocation'),
    assoc:g('al_assoc'), event:g('al_event'), suggestion:g('al_suggestion'), place:g('al_place')
  };
}

function alumniPreviewRow(label,val){
  return '<div style="display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid var(--border);font-size:13px;">'
    +'<span class="small-muted">'+esc(label)+'</span><b style="text-align:right;">'+(esc(val)||'—')+'</b></div>';
}

function alumniPreview(){
  const err=alumniValidate();
  const errEl=document.getElementById('alumniErr');
  if(err){ errEl.textContent=err; showToast('⚠ '+err); return; }
  errEl.textContent='';
  const d=alumniCollect();
  let html='<h4 style="margin:6px 0 10px;">👁 ಪರಿಶೀಲಿಸಿ — ಸಲ್ಲಿಸುವ ಮೊದಲು ಎಲ್ಲಾ ಮಾಹಿತಿ ಸರಿಯಾಗಿದೆಯೇ ಎಂದು ಖಚಿತಪಡಿಸಿಕೊಳ್ಳಿ:</h4>';
  html+=alumniPreviewRow('ಹೆಸರು',d.name)+alumniPreviewRow('ತಂದೆಯ ಹೆಸರು',d.father)+alumniPreviewRow('ತಾಯಿಯ ಹೆಸರು',d.mother);
  html+=alumniPreviewRow('ಲಿಂಗ',d.gender)+alumniPreviewRow('ಜನ್ಮ ದಿನಾಂಕ',fmtDate?fmtDate(d.dob):d.dob)+alumniPreviewRow('ಆಧಾರ್ ಸಂಖ್ಯೆ',d.aadhar);
  html+=alumniPreviewRow('SATS ಸಂಖ್ಯೆ',d.sats)+alumniPreviewRow('ದಾಖಲಾದ ವರ್ಷ',d.admyear)+alumniPreviewRow('ಯಾವ ತರಗತಿಯಲ್ಲಿ ದಾಖಲಾತಿ',d.admclass)+alumniPreviewRow('ಶಾಲೆಯಿಂದ ವರ್ಗವಾಗಿ ಹೋದ ವರ್ಷ',d.passyear);
  html+=alumniPreviewRow('ವಿಳಾಸ',d.address)+alumniPreviewRow('ಮೊಬೈಲ್',d.mobile)+alumniPreviewRow('ವಾಟ್ಸಾಪ್',d.whatsapp)+alumniPreviewRow('ಇ-ಮೇಲ್',d.email);
  html+=alumniPreviewRow('ಪ್ರಸ್ತುತ ವಿದ್ಯಾರ್ಹತೆ',d.qualification)+alumniPreviewRow('ಕಾಲೇಜು/ಸಂಸ್ಥೆ',d.college)+alumniPreviewRow('ಕೋರ್ಸ್/ಪದವಿ',d.course)+alumniPreviewRow('ಪದವಿ ಪೂರ್ಣ ವರ್ಷ',d.gradyear);
  html+=alumniPreviewRow('ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ',d.status);
  if(d.status!=='ವಿದ್ಯಾರ್ಥಿ'){ html+=alumniPreviewRow('ಹುದ್ದೆ',d.designation)+alumniPreviewRow('ಸಂಸ್ಥೆ',d.orgname)+alumniPreviewRow('ಕಾರ್ಯಸ್ಥಳ',d.worklocation); }
  html+=alumniPreviewRow('ಸಂಘದ ಸದಸ್ಯತ್ವ ಆಸಕ್ತಿ',d.assoc)+alumniPreviewRow('ಕಾರ್ಯಕ್ರಮ ಭಾಗವಹಿಸುವಿಕೆ',d.event);
  if(d.suggestion) html+=alumniPreviewRow('ಸಲಹೆ',d.suggestion);
  html+=alumniPreviewRow('ಸ್ಥಳ',d.place)+alumniPreviewRow('ದಿನಾಂಕ',fmtDate?fmtDate(todayStr()):todayStr());
  document.getElementById('alumniPreviewContent').innerHTML=html;
  document.getElementById('alumniFormView').style.display='none';
  document.getElementById('alumniPreviewView').style.display='';
}

function alumniBackToForm(){
  document.getElementById('alumniFormView').style.display='';
  document.getElementById('alumniPreviewView').style.display='none';
}

async function alumniFinalSubmit(){
  const d=alumniCollect();
  if(AL_EMAIL_VERIFIED_FOR!==d.email || !AL_EMAIL_PROOF){ showToast('⚠ ಮೊದಲು ಇ-ಮೇಲ್ OTP ಪರಿಶೀಲಿಸಿ'); alumniBackToForm(); return; }
  const btn=document.querySelector('#alumniPreviewView .btn-primary');
  if(btn){ btn.disabled=true; btn.textContent='ಸಲ್ಲಿಸುತ್ತಿದ್ದೇವೆ...'; }
  const r=await cfSessionCall('/api/alumni/submit', Object.assign({}, d, {proof:AL_EMAIL_PROOF}));
  if(btn){ btn.disabled=false; btn.textContent='✅ ಸಲ್ಲಿಸಿ (Submit)'; }
  if(!r.ok){
    showToast('⚠ ಸಲ್ಲಿಕೆ ವಿಫಲ: '+(r.error||'ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ'));
    if(r.code==='no_proof'){ AL_EMAIL_VERIFIED_FOR=''; AL_EMAIL_PROOF=''; alumniBackToForm(); }
    return;
  }
  document.getElementById('alumniFormView').style.display='none';
  document.getElementById('alumniPreviewView').style.display='none';
  document.getElementById('alumniDoneAppNo').textContent=r.appNo;
  document.getElementById('alumniDoneView').style.display='';
  try{ alumniPrintSubmitted(d, r.appNo); }catch(e){}
}

function alumniBackToNewForm(){
  alumniResetForm();
  document.getElementById('alumniDoneView').style.display='none';
  document.getElementById('alumniFormView').style.display='';
  document.getElementById('alumniPreviewView').style.display='none';
}

// ===== FDA/Principal — Alumni Registrations list (view / Excel / A4 Landscape PDF print) =====
function renderAlumniReg(){
  const rows=(DB.alumni||[]).slice().sort((a,b)=>(b.submittedTs||0)-(a.submittedTs||0));
  document.getElementById('content').innerHTML=`
    <div class="page-head"><h2>🎓 ಹಳೆ ವಿದ್ಯಾರ್ಥಿಗಳ ನೋಂದಣಿ ಪಟ್ಟಿ (Alumni Registrations)</h2>
    <div class="desc">ಸಾರ್ವಜನಿಕ ಅರ್ಜಿ ಫಾರ್ಮ್‌ನಿಂದ ಸಲ್ಲಿಸಿದ ಎಲ್ಲಾ ಹಳೆ ವಿದ್ಯಾರ್ಥಿಗಳ ನೋಂದಣಿ ಅರ್ಜಿಗಳು (ಒಟ್ಟು ${rows.length})</div></div>
    <div class="panel">
      <div class="form-actions" style="margin-bottom:10px;">
        <button class="btn btn-primary" onclick="alumniExportExcel()">📊 Excel ಡೌನ್‌ಲೋಡ್</button>
        <button class="btn btn-gold" onclick="alumniPrintAll()">🖨️ PDF Print — ಎಲ್ಲಾ ಪಟ್ಟಿ (A4 Landscape)</button>
      </div>
      <div class="table-wrap"><table><thead><tr>
        <th>ಕ್ರ</th><th>ಅರ್ಜಿ ಸಂ.</th><th>ಸಲ್ಲಿಸಿದ ದಿನಾಂಕ</th><th>ಹೆಸರು</th><th>ತಂದೆಯ ಹೆಸರು</th><th>ತಾಯಿಯ ಹೆಸರು</th><th>ಲಿಂಗ</th><th>ಜನ್ಮ ದಿನಾಂಕ</th><th>ಆಧಾರ್ ಸಂಖ್ಯೆ</th>
        <th>SATS ಸಂಖ್ಯೆ</th><th>ದಾಖಲಾದ ವರ್ಷ</th><th>ಯಾವ ತರಗತಿಯಲ್ಲಿ ದಾಖಲಾತಿ</th><th>ವರ್ಗವಾಗಿ ಹೋದ ವರ್ಷ</th>
        <th>ವಿಳಾಸ</th><th>ಮೊಬೈಲ್</th><th>ವಾಟ್ಸಾಪ್</th><th>ಇ-ಮೇಲ್</th><th>ಪ್ರಸ್ತುತ ವಿದ್ಯಾರ್ಹತೆ</th><th>ಕಾಲೇಜು/ಸಂಸ್ಥೆ</th><th>ಕೋರ್ಸ್/ಪದವಿ</th><th>ಪದವಿ ಪೂರ್ಣ ವರ್ಷ</th>
        <th>ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ</th><th>ಹುದ್ದೆ</th><th>ಸಂಸ್ಥೆ</th><th>ಕಾರ್ಯಸ್ಥಳ</th><th>ಸಂಘದ ಸದಸ್ಯತ್ವ</th><th>ಕಾರ್ಯಕ್ರಮ ಭಾಗವಹಿಸುವಿಕೆ</th><th>ಸಲಹೆ</th><th>ಸ್ಥಳ</th>
        <th>Action</th></tr></thead>
      <tbody>${rows.map((r,i)=>`<tr>
        <td>${i+1}</td><td>${esc(r.appNo)}</td><td>${fmtDate(r.submittedAt)}</td><td>${esc(r.name)}</td><td>${esc(r.father)}</td><td>${esc(r.mother)}</td><td>${esc(r.gender)}</td><td>${fmtDate(r.dob)}</td><td>${esc(r.aadhar)}</td>
        <td>${esc(r.sats)}</td><td>${esc(r.admyear)}</td><td>${esc(r.admclass)}</td><td>${esc(r.passyear)}</td>
        <td>${esc(r.address)}</td><td>${esc(r.mobile)}</td><td>${esc(r.whatsapp)}</td><td>${esc(r.email)}</td><td>${esc(r.qualification)}</td><td>${esc(r.college)}</td><td>${esc(r.course)}</td><td>${esc(r.gradyear)}</td>
        <td>${esc(r.status)}</td><td>${esc(r.designation)}</td><td>${esc(r.orgname)}</td><td>${esc(r.worklocation)}</td><td>${esc(r.assoc)}</td><td>${esc(r.event)}</td><td>${esc(r.suggestion)}</td><td>${esc(r.place)}</td>
        <td style="white-space:nowrap;"><button class="btn btn-sm btn-outline" onclick="alumniViewOne('${r.id}')">👁 View</button> <button class="btn btn-sm btn-gold" onclick="alumniPrintOne('${r.id}')">🖨️ Print</button> ${CURRENT_USER.role==='fda'?`<button class="btn btn-sm btn-red" onclick="alumniDeleteOne('${r.id}')">🗑️ Delete</button>`:''}</td>
      </tr>`).join('') || '<tr class="empty-row"><td colspan="28">ಯಾವುದೇ ನೋಂದಣಿ ಇಲ್ಲ.</td></tr>'}
      </tbody></table></div>
    </div>
    <div id="alumniRegViewWrap"></div>`;
}

function alumniViewOne(id){
  const r=(DB.alumni||[]).find(x=>x.id===id); if(!r) return;
  const wrap=document.getElementById('alumniRegViewWrap');
  let html='<div class="panel"><h3>👁 ಅರ್ಜಿ ಸಂ. '+esc(r.appNo)+' — '+esc(r.name)+'</h3>';
  html+=alumniPreviewRow('ಹೆಸರು',r.name)+alumniPreviewRow('ತಂದೆಯ ಹೆಸರು',r.father)+alumniPreviewRow('ತಾಯಿಯ ಹೆಸರು',r.mother);
  html+=alumniPreviewRow('ಲಿಂಗ',r.gender)+alumniPreviewRow('ಜನ್ಮ ದಿನಾಂಕ',fmtDate(r.dob))+alumniPreviewRow('ಆಧಾರ್ ಸಂಖ್ಯೆ',r.aadhar);
  html+=alumniPreviewRow('SATS ಸಂಖ್ಯೆ',r.sats)+alumniPreviewRow('ದಾಖಲಾದ ವರ್ಷ',r.admyear)+alumniPreviewRow('ಯಾವ ತರಗತಿಯಲ್ಲಿ ದಾಖಲಾತಿ',r.admclass)+alumniPreviewRow('ಶಾಲೆಯಿಂದ ವರ್ಗವಾಗಿ ಹೋದ ವರ್ಷ',r.passyear);
  html+=alumniPreviewRow('ವಿಳಾಸ',r.address)+alumniPreviewRow('ಮೊಬೈಲ್',r.mobile)+alumniPreviewRow('ವಾಟ್ಸಾಪ್',r.whatsapp)+alumniPreviewRow('ಇ-ಮೇಲ್',r.email);
  html+=alumniPreviewRow('ಪ್ರಸ್ತುತ ವಿದ್ಯಾರ್ಹತೆ',r.qualification)+alumniPreviewRow('ಕಾಲೇಜು/ಸಂಸ್ಥೆ',r.college)+alumniPreviewRow('ಕೋರ್ಸ್/ಪದವಿ',r.course)+alumniPreviewRow('ಪದವಿ ಪೂರ್ಣ ವರ್ಷ',r.gradyear);
  html+=alumniPreviewRow('ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ',r.status);
  if(r.status!=='ವಿದ್ಯಾರ್ಥಿ'){ html+=alumniPreviewRow('ಹುದ್ದೆ',r.designation)+alumniPreviewRow('ಸಂಸ್ಥೆ',r.orgname)+alumniPreviewRow('ಕಾರ್ಯಸ್ಥಳ',r.worklocation); }
  html+=alumniPreviewRow('ಸಂಘದ ಸದಸ್ಯತ್ವ ಆಸಕ್ತಿ',r.assoc)+alumniPreviewRow('ಕಾರ್ಯಕ್ರಮ ಭಾಗವಹಿಸುವಿಕೆ',r.event);
  if(r.suggestion) html+=alumniPreviewRow('ಸಲಹೆ',r.suggestion);
  html+=alumniPreviewRow('ಸ್ಥಳ',r.place)+alumniPreviewRow('ಸಲ್ಲಿಸಿದ ದಿನಾಂಕ',fmtDate(r.submittedAt));
  html+='</div>';
  wrap.innerHTML=html;
  wrap.scrollIntoView({behavior:'smooth'});
}

function alumniDeleteOne(id){
  if(CURRENT_USER.role!=='fda'){ showToast('⚠ ಈ ಕ್ರಿಯೆಗೆ ಅನುಮತಿ ಇಲ್ಲ'); return; }
  const r=(DB.alumni||[]).find(x=>x.id===id); if(!r) return;
  if(!confirm('"'+r.name+'" (ಅರ್ಜಿ ಸಂ. '+r.appNo+') ಅರ್ಜಿಯನ್ನು ಅಳಿಸಬೇಕೇ? ಈ ಕ್ರಿಯೆಯನ್ನು ರದ್ದುಗೊಳಿಸಲಾಗುವುದಿಲ್ಲ.')) return;
  DB.alumni=(DB.alumni||[]).filter(x=>x.id!==id);
  if(!DB.deletedIds) DB.deletedIds={};
  DB.deletedIds['alumni:'+id]=Date.now();
  saveDB();
  const wrap=document.getElementById('alumniRegViewWrap'); if(wrap) wrap.innerHTML='';
  showToast('✅ ಅರ್ಜಿ ಅಳಿಸಲಾಗಿದೆ');
  renderAlumniReg();
}

function alumniExportExcel(){
  if(typeof XLSX==='undefined'){ showToast('⚠ Excel library ಲೋಡ್ ಆಗಿಲ್ಲ'); return; }
  const rows=(DB.alumni||[]).slice().sort((a,b)=>(a.submittedTs||0)-(b.submittedTs||0));
  if(!rows.length){ showToast('⚠ Download ಮಾಡಲು ಯಾವುದೇ ನೋಂದಣಿ ಇಲ್ಲ'); return; }
  const header=['Sl.','ಅರ್ಜಿ ಸಂ.','ಸಲ್ಲಿಸಿದ ದಿನಾಂಕ','ಹೆಸರು','ತಂದೆಯ ಹೆಸರು','ತಾಯಿಯ ಹೆಸರು','ಲಿಂಗ','ಜನ್ಮ ದಿನಾಂಕ','ಆಧಾರ್ ಸಂಖ್ಯೆ',
    'SATS ಸಂಖ್ಯೆ','ದಾಖಲಾದ ವರ್ಷ','ಯಾವ ತರಗತಿಯಲ್ಲಿ ದಾಖಲಾತಿ','ಶಾಲೆಯಿಂದ ವರ್ಗವಾಗಿ ಹೋದ ವರ್ಷ',
    'ವಿಳಾಸ','ಮೊಬೈಲ್','ವಾಟ್ಸಾಪ್','ಇ-ಮೇಲ್','ಪ್ರಸ್ತುತ ವಿದ್ಯಾರ್ಹತೆ','ಕಾಲೇಜು/ಸಂಸ್ಥೆ','ಕೋರ್ಸ್/ಪದವಿ','ಪದವಿ ಪೂರ್ಣ ವರ್ಷ',
    'ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ','ಹುದ್ದೆ','ಸಂಸ್ಥೆ','ಕಾರ್ಯಸ್ಥಳ','ಸಂಘದ ಸದಸ್ಯತ್ವ','ಕಾರ್ಯಕ್ರಮ ಭಾಗವಹಿಸುವಿಕೆ','ಸಲಹೆ','ಸ್ಥಳ'];
  const dataRows=rows.map((r,i)=>[
    i+1, r.appNo, r.submittedAt, r.name, r.father, r.mother, r.gender, r.dob, r.aadhar,
    r.sats, r.admyear, r.admclass, r.passyear,
    r.address, r.mobile, r.whatsapp, r.email, r.qualification, r.college, r.course, r.gradyear,
    r.status, r.designation, r.orgname, r.worklocation, r.assoc, r.event, r.suggestion, r.place
  ]);
  const wb=XLSX.utils.book_new();
  const ws=XLSX.utils.aoa_to_sheet([
    ['ಕರ್ನಾಟಕ ವಸತಿ ಶಿಕ್ಷಣ ಸಂಸ್ಥೆಗಳ ಸಂಘ (KREIS) — ಮೊರಾರ್ಜಿ ದೇಸಾಯಿ ವಸತಿ ಶಾಲೆ, ಶೇಡಬರಿ, ಭಟ್ಕಳ (BC-265) — ಹಳೆ ವಿದ್ಯಾರ್ಥಿಗಳ ನೋಂದಣಿ'],
    [], header, ...dataRows
  ]);
  ws['!cols']=header.map(()=>({wch:18}));
  XLSX.utils.book_append_sheet(wb,ws,'Alumni');
  XLSX.writeFile(wb,'Alumni_Registrations_'+todayStr()+'.xlsx');
  showToast('✅ Excel Download ಆಯಿತು');
}

function alumniPrintAll(){
  const rows=(DB.alumni||[]).slice().sort((a,b)=>(a.submittedTs||0)-(b.submittedTs||0)).map((r,i)=>({...r, sl:i+1}));
  if(!rows.length){ showToast('⚠ ಮುದ್ರಿಸಲು ಯಾವುದೇ ನೋಂದಣಿ ಇಲ್ಲ'); return; }
  const PER=22; const chunks=[]; for(let i=0;i<rows.length;i+=PER) chunks.push(rows.slice(i,i+PER));
  const html='<style>.al-tb th,.al-tb td{padding:4px 5px!important;}</style><div class="reg-wrap">'+chunks.map((ch,ci)=>`<div class="reg-sheet" style="${ci<chunks.length-1?'page-break-after:always;':''}"><div class="reg-body">
    ${regHead('ಹಳೆ ವಿದ್ಯಾರ್ಥಿಗಳ ನೋಂದಣಿ ಪಟ್ಟಿ (Alumni Registration List)','ಮುದ್ರಿತ ದಿನಾಂಕ: '+fmtDate(todayStr()))}
    <table class="reg-tb al-tb" style="table-layout:auto;margin-top:10px;font-size:8.5pt;">
      <thead><tr>
        <th style="width:4%">ಕ್ರ</th><th style="width:7%">ಅರ್ಜಿ ಸಂ.</th><th style="width:8%">ದಿನಾಂಕ</th>
        <th>ಹೆಸರು</th><th>ತಂದೆಯ ಹೆಸರು</th><th style="width:9%">ಮೊಬೈಲ್</th>
        <th style="width:8%">ದಾಖಲಾದ ವರ್ಷ</th><th style="width:8%">ವರ್ಗವಾಗಿ ಹೋದ ವರ್ಷ</th><th>ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ</th><th>ಕಾಲೇಜು/ಉದ್ಯೋಗ</th>
      </tr></thead>
      <tbody>${ch.map(r=>`<tr>
        <td>${r.sl}</td><td>${esc(r.appNo)}</td><td>${fmtDate(r.submittedAt)}</td>
        <td style="text-align:left;">${esc(r.name)}</td><td style="text-align:left;">${esc(r.father)}</td><td>${esc(r.mobile)}</td>
        <td>${esc(r.admyear)}</td><td>${esc(r.passyear)}</td><td>${esc(r.status)}</td>
        <td style="text-align:left;">${esc(r.status==='ವಿದ್ಯಾರ್ಥಿ'?(r.college||'—'):(r.orgname||'—'))}</td>
      </tr>`).join('')}</tbody>
    </table>
  </div>${regFoot(ci+1,chunks.length)}</div>`).join('')+'</div>';
  regPrint(html,true);
}

function alumniPrintOne(id){
  const r=(DB.alumni||[]).find(x=>x.id===id); if(!r) return;
  const rows=[
    ['ಹೆಸರು',r.name,'ತಂದೆಯ ಹೆಸರು',r.father],
    ['ತಾಯಿಯ ಹೆಸರು',r.mother,'ಲಿಂಗ',r.gender],
    ['ಜನ್ಮ ದಿನಾಂಕ',fmtDate(r.dob),'ಆಧಾರ್ ಸಂಖ್ಯೆ',r.aadhar||'—'],
    ['SATS ಸಂಖ್ಯೆ',r.sats||'—','ದಾಖಲಾದ ವರ್ಷ',r.admyear],
    ['ಯಾವ ತರಗತಿಯಲ್ಲಿ ದಾಖಲಾತಿ',r.admclass,'ಶಾಲೆಯಿಂದ ವರ್ಗವಾಗಿ ಹೋದ ವರ್ಷ',r.passyear],
    ['ಮೊಬೈಲ್',r.mobile,'ವಾಟ್ಸಾಪ್',r.whatsapp||'—'],
    ['ಇ-ಮೇಲ್',r.email||'—','ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ',r.status],
    ['ಪ್ರಸ್ತುತ ವಿದ್ಯಾರ್ಹತೆ',r.qualification||'—','ಕಾಲೇಜು/ಸಂಸ್ಥೆ',r.college||'—'],
    ['ಕೋರ್ಸ್/ಪದವಿ',r.course||'—','ಪದವಿ ಪೂರ್ಣ ವರ್ಷ',r.gradyear||'—'],
    ['ಹುದ್ದೆ',r.designation||'—','ಸಂಸ್ಥೆ',r.orgname||'—'],
    ['ಕಾರ್ಯಸ್ಥಳ',r.worklocation||'—','ಸಂಘದ ಸದಸ್ಯತ್ವ',r.assoc],
    ['ಕಾರ್ಯಕ್ರಮ ಭಾಗವಹಿಸುವಿಕೆ',r.event,'ವಿಳಾಸ',r.address],
  ];
  const html=`<div class="reg-wrap"><div class="reg-sheet"><div class="reg-body">
    ${regHead('ಹಳೆ ವಿದ್ಯಾರ್ಥಿಗಳ ನೋಂದಣಿ ಅರ್ಜಿ (Alumni Registration — App No. '+esc(r.appNo)+')','ಸಲ್ಲಿಸಿದ ದಿನಾಂಕ: '+fmtDate(r.submittedAt))}
    <table class="reg-tb" style="table-layout:fixed;margin-top:10px;font-size:10pt;">
      <tbody>${rows.map(row=>`<tr><td style="width:18%;font-weight:600;text-align:left;">${esc(row[0])}</td><td style="width:32%;text-align:left;">${esc(row[1])}</td><td style="width:18%;font-weight:600;text-align:left;">${esc(row[2])}</td><td style="width:32%;text-align:left;">${esc(row[3])}</td></tr>`).join('')}
      ${r.suggestion?`<tr><td style="font-weight:600;text-align:left;">ಸಲಹೆ</td><td colspan="3" style="text-align:left;">${esc(r.suggestion)}</td></tr>`:''}
      </tbody>
    </table>
    <div class="reg-sg" style="margin-top:34px;display:flex;justify-content:space-between;font-size:10.5pt;">
      <div>ಸ್ಥಳ: ${esc(r.place)}</div>
      <div>ಹಳೆ ವಿದ್ಯಾರ್ಥಿಯ ಸಹಿ: ___________________</div>
    </div>
    ${regFoot(1,1)}
  </div></div></div>`;
  regPrint(html,true);
}

/* ಸಾರ್ವಜನಿಕ ನೋಂದಣಿ ಫಾರ್ಮ್‌ನಿಂದ — ಸಲ್ಲಿಕೆಯಾದ ತಕ್ಷಣ ಅರ್ಜಿಯ ಪ್ರಿಂಟ್/PDF (ಸ್ಥಳೀಯ DB ಅಗತ್ಯವಿಲ್ಲ) */
function alumniPrintSubmitted(d, appNo){
  const rows=[
    ['ಹೆಸರು',d.name,'ತಂದೆಯ ಹೆಸರು',d.father],
    ['ತಾಯಿಯ ಹೆಸರು',d.mother,'ಲಿಂಗ',d.gender],
    ['ಜನ್ಮ ದಿನಾಂಕ',fmtDate(d.dob),'ಆಧಾರ್ ಸಂಖ್ಯೆ',d.aadhar||'—'],
    ['SATS ಸಂಖ್ಯೆ',d.sats||'—','ದಾಖಲಾದ ವರ್ಷ',d.admyear],
    ['ಯಾವ ತರಗತಿಯಲ್ಲಿ ದಾಖಲಾತಿ',d.admclass,'ಶಾಲೆಯಿಂದ ವರ್ಗವಾಗಿ ಹೋದ ವರ್ಷ',d.passyear],
    ['ಮೊಬೈಲ್',d.mobile,'ವಾಟ್ಸಾಪ್',d.whatsapp||'—'],
    ['ಇ-ಮೇಲ್',d.email||'—','ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ',d.status],
    ['ಪ್ರಸ್ತುತ ವಿದ್ಯಾರ್ಹತೆ',d.qualification||'—','ಕಾಲೇಜು/ಸಂಸ್ಥೆ',d.college||'—'],
    ['ಕೋರ್ಸ್/ಪದವಿ',d.course||'—','ಪದವಿ ಪೂರ್ಣ ವರ್ಷ',d.gradyear||'—'],
    ['ಹುದ್ದೆ',d.designation||'—','ಸಂಸ್ಥೆ',d.orgname||'—'],
    ['ಕಾರ್ಯಸ್ಥಳ',d.worklocation||'—','ಸಂಘದ ಸದಸ್ಯತ್ವ',d.assoc],
    ['ಕಾರ್ಯಕ್ರಮ ಭಾಗವಹಿಸುವಿಕೆ',d.event,'ವಿಳಾಸ',d.address],
  ];
  const html=`<div class="reg-wrap"><div class="reg-sheet"><div class="reg-body">
    ${regHead('ಹಳೆ ವಿದ್ಯಾರ್ಥಿಗಳ ನೋಂದಣಿ ಅರ್ಜಿ (Alumni Registration — App No. '+esc(appNo)+')','ಸಲ್ಲಿಸಿದ ದಿನಾಂಕ: '+fmtDate(todayStr()))}
    <table class="reg-tb" style="table-layout:fixed;margin-top:10px;font-size:10pt;">
      <tbody>${rows.map(row=>`<tr><td style="width:18%;font-weight:600;text-align:left;">${esc(row[0])}</td><td style="width:32%;text-align:left;">${esc(row[1])}</td><td style="width:18%;font-weight:600;text-align:left;">${esc(row[2])}</td><td style="width:32%;text-align:left;">${esc(row[3])}</td></tr>`).join('')}
      ${d.suggestion?`<tr><td style="font-weight:600;text-align:left;">ಸಲಹೆ</td><td colspan="3" style="text-align:left;">${esc(d.suggestion)}</td></tr>`:''}
      </tbody>
    </table>
    <div class="reg-sg" style="margin-top:34px;display:flex;justify-content:space-between;font-size:10.5pt;">
      <div>ಸ್ಥಳ: ${esc(d.place)}</div>
      <div>ಹಳೆ ವಿದ್ಯಾರ್ಥಿಯ ಸಹಿ: ___________________</div>
    </div>
    ${regFoot(1,1)}
  </div></div></div>`;
  regPrint(html,true);
}

;(window.__LOADED=window.__LOADED||[]).push('alumni');
