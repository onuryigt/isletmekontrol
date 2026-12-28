// Prisma sorgu motorunu RTLD_DEEPBIND ile yükler; o zaman motor sahte saati
// görmez ve yeni kayıtlara bugünün tarihini yazar.
const { constants } = require('node:os');
const dlopen = process.dlopen;
process.dlopen = (module, file) => dlopen.call(process, module, file, constants.dlopen.RTLD_LAZY);
