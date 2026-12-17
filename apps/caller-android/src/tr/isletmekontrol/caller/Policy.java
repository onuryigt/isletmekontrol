package tr.isletmekontrol.caller;

import java.net.URI;
import java.util.Locale;

final class Policy {
    static String origin(String raw) {
        URI uri = URI.create(raw.trim());
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
            uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null ||
            !(uri.getPath().isEmpty() || "/".equals(uri.getRawPath())) ||
            uri.getPort() > 65535 || uri.getPort() == 0) throw new IllegalArgumentException();
        return "https://" + uri.getRawAuthority().toLowerCase(Locale.ROOT);
    }

    static String mobile(String raw) {
        if (raw == null || raw.length() > 40) return null;
        String n = raw.replaceAll("[ ()-]", "");
        if (!n.matches("(?:(?:\\+|00)?90|0)?5[0-9]{9}")) return null;
        return "+90" + n.substring(n.length() - 10);
    }

    static boolean fresh(long now, long at) {
        return at > 0 && at <= now + 30_000 && at >= now - 270_000;
    }

    static boolean retry(int status) {
        return status == 0 || status == 408 || status == 429 || status >= 500;
    }
}
