/* =====================================================================
   KREIS e-Office v38 — main.js
   ಎಲ್ಲಾ ಫೈಲ್‌ಗಳು ಲೋಡ್ ಆದ ನಂತರ ಆ್ಯಪ್ ಪ್ರಾರಂಭಿಸುತ್ತದೆ / Starts the app after every file has loaded
   ===================================================================== */
(function(){
  var need=["assets","core","common","students-staff","stock-assets","finance","correspondence","teacher","consolidate","attendance-salary","administration","documents","warden","meetings","fda","principal","staff-inbox","home","training-cert","training-materials","certimport","other"];
  var got=window.__LOADED||[];
  var miss=need.filter(function(n){ return got.indexOf(n)<0; });
  if(miss.length){
    // ತಾಂತ್ರಿಕ ವಿವರ (ಯಾವ ಫೈಲ್ ಲೋಡ್ ಆಗಿಲ್ಲ ಇತ್ಯಾದಿ) ಬಳಕೆದಾರರಿಗೆ ಪರದೆಯ ಮೇಲೆ ತೋರಿಸುವ ಬದಲು ಕನ್ಸೋಲ್‌ನಲ್ಲಿ ಮಾತ್ರ ಲಾಗ್ ಮಾಡಿ — ಇಂಟರ್ನಲ್ ಫೈಲ್/ಫೋಲ್ಡರ್ ಹೆಸರು, GitHub ಉಲ್ಲೇಖ ಇತ್ಯಾದಿ ಸಾರ್ವಜನಿಕ ಪರದೆಯಲ್ಲಿ ತೋರಿಸುವುದು ಸುರಕ್ಷತಾ ದೃಷ್ಟಿಯಿಂದ ಸರಿಯಲ್ಲ
    try{ console.error('App failed to load — missing modules:', miss); }catch(e){}
    document.body.innerHTML='<div style="font-family:sans-serif;max-width:520px;margin:12vh auto;padding:24px;border:1px solid #e6b3ae;background:#fdeceb;border-radius:10px;color:#7a1f1a;">'+
      '<b>ಪುಟ ಲೋಡ್ ಆಗುವಲ್ಲಿ ಸಮಸ್ಯೆ ಆಗಿದೆ.</b><br><br>ದಯವಿಟ್ಟು <b>Ctrl+Shift+R</b> ಒತ್ತಿ ಪುಟವನ್ನು ಮತ್ತೆ ಲೋಡ್ ಮಾಡಿ. ಸಮಸ್ಯೆ ಮುಂದುವರಿದರೆ ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಆಡಳಿತವನ್ನು ಸಂಪರ್ಕಿಸಿ.</div>';
    return;
  }
  init();
})();
