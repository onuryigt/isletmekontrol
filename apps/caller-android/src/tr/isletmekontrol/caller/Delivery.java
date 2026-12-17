package tr.isletmekontrol.caller;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.Bundle;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public final class Delivery extends JobService {
    private static final ExecutorService WORKER = Executors.newFixedThreadPool(2);
    private final Set<JobParameters> running = new HashSet<>();

    private boolean current(Bundle b) {
        return Store.active(this) && b.getString("epoch", "").equals(Store.prefs(this).getString("epoch", null))
            && Policy.fresh(System.currentTimeMillis(), b.getLong("at"));
    }

    @Override public boolean onStartJob(JobParameters job) {
        Bundle b = job.getTransientExtras();
        if (!current(b)) return false;
        running.add(job);
        WORKER.execute(() -> {
            int status;
            try {
                JSONObject session = Store.session(this);
                JSONObject event = Store.open(b.getString("sealed"));
                if (session == null || !current(b)) status = 400;
                else { Api.deliver(session, event); status = 200; }
            } catch (Api.Failure e) { status = e.status; }
            catch (IOException e) { status = 0; }
            catch (Exception e) { status = 400; }
            final int outcome = status;
            getMainExecutor().execute(() -> {
                if (!running.remove(job)) return;
                boolean valid = current(b);
                boolean retry = valid && Policy.retry(outcome);
                if (valid) {
                    String msg = outcome == 200 ? "Son çağrı kasaya iletildi."
                        : outcome == 401 ? "Bağlantı iptal edildi. Yeniden eşleyin."
                        : outcome == 403 ? "Şubede telefon siparişleri kapalı."
                        : retry ? "Bağlantı bekleniyor. Kısa süre içinde yeniden denenecek."
                        : "Çağrı iletilemedi.";
                    if (outcome == 401) Store.prefs(this).edit().clear().putString("last", msg).apply();
                    else Store.prefs(this).edit().putString("last", msg).apply();
                }
                jobFinished(job, retry);
            });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters job) {
        running.remove(job);
        return current(job.getTransientExtras());
    }
}
