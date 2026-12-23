// Kod kutularına başlık ve Kopyala düğmesi ekler. Betik çalışmazsa kod yine okunur.
document.querySelectorAll('.kod').forEach(function (k) {
  var pre = k.querySelector('pre'), ust = document.createElement('div'), ad = document.createElement('span'), d = document.createElement('button'), z;
  ust.className = 'kod-ust';
  ad.textContent = k.dataset.ad;
  d.type = 'button';
  d.textContent = 'Kopyala';
  d.setAttribute('aria-label', 'Kopyala: ' + k.dataset.ad);
  d.setAttribute('aria-live', 'polite');
  pre.tabIndex = 0;
  pre.setAttribute('role', 'region');
  pre.setAttribute('aria-label', k.dataset.ad);
  function yaz(s) {
    d.textContent = s;
    d.setAttribute('aria-label', s + ': ' + k.dataset.ad);
    clearTimeout(z);
    z = setTimeout(function () { d.textContent = 'Kopyala'; d.setAttribute('aria-label', 'Kopyala: ' + k.dataset.ad); }, 2500);
  }
  function sec() { // pano kapalıysa metni seçip eski yolla dener
    var r = document.createRange(), s = getSelection(), oldu = false;
    r.selectNodeContents(pre);
    s.removeAllRanges();
    s.addRange(r);
    try { oldu = document.execCommand('copy'); } catch (e) { /* seçili kalır */ }
    if (oldu) s.removeAllRanges();
    yaz(oldu ? 'Kopyalandı' : 'Seçildi, elle kopyalayın');
  }
  d.addEventListener('click', function () {
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(pre.textContent).then(function () { yaz('Kopyalandı'); }, sec);
    else sec();
  });
  ust.append(ad, d);
  k.prepend(ust);
});
