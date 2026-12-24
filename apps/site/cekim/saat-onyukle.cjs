// Prisma motoru RTLD_DEEPBIND ile açılınca kaydırılmış saati görmüyor, now() alanlarına asıl günü yazıyor. Bayrak kaldırılır.
const { constants } = require('node:os');
const asil = process.dlopen;
process.dlopen = function (modul, dosya, bayrak = constants.dlopen.RTLD_LAZY) { return asil.call(this, modul, dosya, bayrak & ~constants.dlopen.RTLD_DEEPBIND); };
