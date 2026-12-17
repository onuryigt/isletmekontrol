package tr.isletmekontrol.caller;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.net.Uri;
import android.os.Bundle;
import android.telecom.Call;
import android.telecom.CallScreeningService;
import android.telecom.TelecomManager;
import java.time.Instant;
import java.util.UUID;
import org.json.JSONObject;

public final class Screening extends CallScreeningService {
    @Override public void onScreenCall(Call.Details call) {
        if (call.getCallDirection() != Call.Details.DIRECTION_INCOMING) return;
        // Android'in 5 saniyelik karar süresinde ağ, disk veya şifreleme bekleme.
        respondToCall(call, new CallResponse.Builder().build());
        try {
            Uri handle = call.getHandle();
            if (handle == null || !"tel".equals(handle.getScheme()) ||
                call.getHandlePresentation() != TelecomManager.PRESENTATION_ALLOWED || !Store.active(this)) return;
            String phone = Policy.mobile(handle.getSchemeSpecificPart());
            if (phone == null) return;
            String epoch = Store.prefs(this).getString("epoch", "");
            if (epoch.isEmpty()) return;
            long createdAt = call.getCreationTimeMillis();
            long now = System.currentTimeMillis();
            long at = createdAt > 0 ? createdAt : now;
            if (!Policy.fresh(now, at)) return;
            UUID id = Policy.eventId(epoch, phone, createdAt);
            JSONObject event = new JSONObject().put("phone", phone).put("eventId", id.toString())
                .put("occurredAt", Instant.ofEpochMilli(at).toString());
            Bundle payload = new Bundle();
            payload.putString("epoch", epoch);
            payload.putLong("at", at);
            payload.putString("sealed", Store.seal(event));
            JobInfo job = new JobInfo.Builder(id.hashCode() & Integer.MAX_VALUE, new ComponentName(this, Delivery.class))
                .setTransientExtras(payload).setOverrideDeadline(0)
                .setBackoffCriteria(15000, JobInfo.BACKOFF_POLICY_EXPONENTIAL).build();
            if (getSystemService(JobScheduler.class).schedule(job) == JobScheduler.RESULT_FAILURE)
                Store.prefs(this).edit().putString("last", "Çağrı kuyruğa alınamadı.").apply();
        } catch (Exception ignored) {
            Store.prefs(this).edit().putString("last", "Çağrı iletilemedi.").apply();
        }
    }
}
