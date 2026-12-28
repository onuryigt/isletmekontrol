/*
 * Sürecin gördüğü takvim saatini SAAT_FARKI saniye kaydırır (LD_PRELOAD,
 * bkz. saat-taramasi.sh). Yalnız takvim saati değişir: bekleme ve zaman aşımı
 * tek yönlü saatle ölçüldüğü için gerçek süresinde kalır. Hazır "faketime"
 * paketi PostgreSQL'in sorgu süre sınırını bozduğu için kullanılmadı.
 */
#define _GNU_SOURCE
#include <stdlib.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

static long fark;
__attribute__((constructor)) static void oku(void) {
  const char *v = getenv("SAAT_FARKI");
  fark = v ? atol(v) : 0;
}

int clock_gettime(clockid_t saat, struct timespec *t) {
  int r = (int)syscall(SYS_clock_gettime, saat, t);
  if (r == 0 && (saat == CLOCK_REALTIME || saat == CLOCK_REALTIME_COARSE)) t->tv_sec += fark;
  return r;
}

int gettimeofday(struct timeval *t, void *dilim) {
  (void)dilim;
  struct timespec s;
  int r = clock_gettime(CLOCK_REALTIME, &s);
  t->tv_sec = s.tv_sec;
  t->tv_usec = s.tv_nsec / 1000;
  return r;
}

time_t time(time_t *t) {
  struct timespec s;
  clock_gettime(CLOCK_REALTIME, &s);
  if (t) *t = s.tv_sec;
  return s.tv_sec;
}
