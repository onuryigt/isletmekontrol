package tr.isletmekontrol.caller;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public final class Contract {
    static int count;
    static void check(boolean condition) {
        if (!condition) throw new AssertionError("Kontrol " + (count + 1));
        count++;
    }

    // Test sürecindeki tüm HTTPS çağrıları bu bellek nesnesine gider.
    static class Endpoint extends HttpsURLConnection {
        final ByteArrayOutputStream payload = new ByteArrayOutputStream();
        Endpoint(URL u) { super(u); }
        @Override public void connect() {}
        @Override public void disconnect() {}
        @Override public boolean usingProxy() { return false; }
        @Override public String getCipherSuite() { return null; }
        @Override public Certificate[] getLocalCertificates() { return null; }
        @Override public Certificate[] getServerCertificates() { return null; }
        @Override public int getResponseCode() { return status; }
        @Override public OutputStream getOutputStream() { return payload; }
        @Override public InputStream getInputStream() {
            return new ByteArrayInputStream(response.getBytes(StandardCharsets.UTF_8));
        }
        JSONObject body() { return new JSONObject(payload.toString(StandardCharsets.UTF_8)); }
    }

    static int status = 201;
    static String response;
    static Endpoint last;
    static final String TOKEN = "ipc_" + "x".repeat(43);

    public static void main(String[] args) throws Exception {
        String mobile = "+905000000000";
        for (String n : new String[] {"5000000000", "0 (500) 000-00-00", mobile, "905000000000", "0090 500 000 00 00"})
            check(mobile.equals(Policy.mobile(n)));
        for (String n : new String[] {null, "hidden", "+902120000000", "112", "05000000000;1", "+15550000000", "0500000000#"})
            check(Policy.mobile(n) == null);
        long now = 1700000000000L;
        java.util.UUID id = Policy.eventId("session1", mobile, now);
        check(id.version() == 8 && id.variant() == 2);
        check(id.equals(Policy.eventId("session1", Policy.mobile("05000000000"), now)));
        check(!id.equals(Policy.eventId("session1", mobile, now + 1)));
        check(!id.equals(Policy.eventId("session1", "+905000000001", now)));
        check(!id.equals(Policy.eventId("session2", mobile, now)));
        check(!Policy.eventId("session1", mobile, 0).equals(Policy.eventId("session1", mobile, 0)));
        check(Policy.fresh(now, now));
        check(!Policy.fresh(now, now - 270001));
        check(!Policy.fresh(now, now + 30001));
        for (int s : new int[]{0, 408, 429, 503}) check(Policy.retry(s));
        for (int s : new int[]{200, 302, 400, 401, 403}) check(!Policy.retry(s));
        for (String s : new String[] {"http://shop.invalid", "https://user@shop.invalid", "https://shop.invalid?a",
            "https://shop.invalid/redirect", "https://shop.invalid#x", "https://shop.invalid:99999", "https:///"}) {
            try { Policy.origin(s); throw new AssertionError("Şüpheli adres kabul edildi"); }
            catch (IllegalArgumentException expected) { count++; }
        }
        URL.setURLStreamHandlerFactory(protocol -> !"https".equals(protocol) ? null : new URLStreamHandler() {
            @Override protected URLConnection openConnection(URL u) { return last = new Endpoint(u); }
        });
        String host = Policy.origin("https://SHOP.invalid/");
        check(host.equals("https://shop.invalid"));
        response = new JSONObject().put("token", TOKEN).put("branchName", "Test")
            .put("deviceId", "00000000-0000-4000-8000-000000000001").toString();
        JSONObject session = Api.pair(host, "01234567", "Test");
        check(last.getURL().toString().equals(host + "/api/pos/caller/pair"));
        check(!last.getInstanceFollowRedirects() && !last.getUseCaches());
        check(last.getRequestMethod().equals("POST") && last.getRequestProperty("Authorization") == null);
        check(last.body().length() == 2 && last.body().getString("code").equals("01234567"));
        check(last.body().getString("deviceName").equals("Test"));
        status = 200;
        response = new JSONObject().put("deviceId", session.getString("deviceId")).put("branchName", "Test").toString();
        check(Api.status(session).equals("Test"));
        check(last.getURL().getPath().equals("/api/pos/caller/status"));
        check(last.getRequestMethod().equals("GET") && last.payload.size() == 0);
        check(!last.getInstanceFollowRedirects() && !last.getUseCaches());
        check(("Bearer " + TOKEN).equals(last.getRequestProperty("Authorization")));
        response = new JSONObject().put("deviceId", "wrong").put("branchName", "Test").toString();
        try { Api.status(session); throw new AssertionError("Yanlış cihaz kabul edildi"); }
        catch (Api.Failure expected) { check(expected.status == 400); }
        status = 401;
        try { Api.status(session); throw new AssertionError("Geçersiz eşleme kabul edildi"); }
        catch (Api.Failure expected) { check(expected.status == 401); }
        status = 201;
        JSONObject event = new JSONObject().put("eventId", "00000000-0000-4000-8000-000000000002")
            .put("phone", mobile).put("occurredAt", "2026-01-01T00:00:00Z");
        response = "{\"ok\":true,\"duplicate\":true}";
        Api.deliver(session, event);
        check(last.getURL().getPath().equals("/api/pos/caller/events"));
        check(last.body().similar(event));
        check(("Bearer " + TOKEN).equals(last.getRequestProperty("Authorization")));
        status = 302;
        try { Api.deliver(session, event); throw new AssertionError("Yönlendirme kabul edildi"); }
        catch (Api.Failure expected) { check(expected.status == 302); }
        status = 200;
        Api.deliver(session, null);
        check(last.getURL().getPath().equals("/api/pos/caller/revoke"));
        check(last.body().length() == 0 && !last.getInstanceFollowRedirects());
        System.out.println(count + " kontrol geçti. Ağ bağlantısı kurulmadı.");
    }
}
