package tr.isletmekontrol.caller;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class Api {
    static final class Failure extends IOException {
        final int status;
        Failure(int status) { this.status = status; }
    }

    static JSONObject pair(String origin, String code, String name) throws Exception {
        JSONObject res = send(origin, "pair", null, new JSONObject().put("code", code).put("deviceName", name));
        String token = res.getString("token");
        if (!token.matches("ipc_[a-zA-Z0-9_-]{43}")) throw new Failure(400);
        return new JSONObject().put("origin", origin).put("token", token)
                .put("deviceId", UUID.fromString(res.getString("deviceId")).toString())
                .put("branchName", res.getString("branchName"));
    }

    static String status(JSONObject session) throws Exception {
        JSONObject res = send(session.getString("origin"), "status", session.getString("token"), null);
        if (!session.getString("deviceId").equals(res.getString("deviceId"))) throw new Failure(400);
        return res.getString("branchName");
    }

    static void deliver(JSONObject session, JSONObject event) throws Exception {
        String path = event == null ? "revoke" : "events";
        if (!send(session.getString("origin"), path, session.getString("token"),
                event == null ? new JSONObject() : event).getBoolean("ok")) throw new Failure(400);
    }

    private static JSONObject send(String origin, String action, String token, JSONObject body) throws Exception {
        URL target = new URL(Policy.origin(origin) + "/api/pos/caller/" + action);
        HttpsURLConnection h = (HttpsURLConnection)target.openConnection();
        try {
            h.setInstanceFollowRedirects(false);
            h.setUseCaches(false);
            h.setRequestMethod(body == null ? "GET" : "POST");
            h.setConnectTimeout(6000);
            h.setReadTimeout(6000);
            if (token != null) h.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
                h.setFixedLengthStreamingMode(data.length);
                try (OutputStream out = h.getOutputStream()) { out.write(data); }
            }
            int status = h.getResponseCode();
            if (status < 200 || status >= 300) throw new Failure(status);
            try (InputStream in = h.getInputStream(); ByteArrayOutputStream result = new ByteArrayOutputStream()) {
                byte[] buf = new byte[2048];
                int n;
                while ((n = in.read(buf)) >= 0) {
                    if (result.size() + n > 16384) throw new Failure(400);
                    result.write(buf, 0, n);
                }
                return new JSONObject(result.toString("UTF-8"));
            }
        } finally { h.disconnect(); }
    }
}
