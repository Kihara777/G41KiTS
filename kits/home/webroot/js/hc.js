/* 首屏前读取高对比度偏好（CSP 不允许内联脚本，所以放在 head 的外部小文件）。
   系统强制颜色/prefers-contrast: more 或 localStorage g41-hc==='1' 时挂 g41-hc；
   localStorage 显式 '0' 可关掉系统自动切换。G41.js 的手动按钮复用 G41ApplyHC()。 */
(function(){
  var mq=window.matchMedia?window.matchMedia('(forced-colors: active), (prefers-contrast: more)'):null;
  function apply(){
    var pref=null;
    try{pref=localStorage.getItem('g41-hc');}catch(e){}
    var on=pref==='1'||(pref!=='0'&&!!(mq&&mq.matches));
    document.documentElement.classList.toggle('g41-hc',on);
  }
  window.G41ApplyHC=apply;
  apply();
  if(mq){
    if(mq.addEventListener)mq.addEventListener('change',apply);
    else if(mq.addListener)mq.addListener(apply);
  }
})();
