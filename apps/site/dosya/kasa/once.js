'use strict';
/* Kasa betiklerinden önce yüklenir: scrollIntoView üst sayfayı da kaydırıyor, menü bağlantıları yanlış yerde duruyordu. */
// Örnek ekran kendi içinde kayar, dışındaki sayfayı yerinden oynatmaz
Element.prototype.scrollIntoView = function () {
  let k = this.parentElement; while (k && !/auto|scroll|hidden/.test(getComputedStyle(k).overflowY)) k = k.parentElement; if (!k) return;
  const a = this.getBoundingClientRect(), b = k.getBoundingClientRect(); k.scrollTop += a.top < b.top ? a.top - b.top : a.bottom > b.bottom ? a.bottom - b.bottom : 0;
};
