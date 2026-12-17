package tr.isletmekontrol.caller;

import java.net.URI;
import java.util.UUID;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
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

    // Stable when Android repeats the same screening callback. The random
    // per-activation nonce never leaves the phone and keeps numbers unlinkable.
    static UUID eventId(String epoch, String phone, long createdAt) throws NoSuchAlgorithmException {
        if (createdAt <= 0) return UUID.randomUUID();
        byte[] key = (epoch + "|" + phone + "|" + createdAt).getBytes(StandardCharsets.UTF_8);
        ByteBuffer bytes = ByteBuffer.wrap(MessageDigest.getInstance("SHA-256").digest(key));
        return new UUID((bytes.getLong() & 0xffffffffffff0fffL) | 0x8000L,
                        (bytes.getLong() & 0x3fffffffffffffffL) | 0x8000000000000000L);
    }

    static boolean fresh(long now, long at) {
        return at > 0 && at <= now + 30_000 && at >= now - 270_000;
    }

    static boolean retry(int status) {
        return status == 0 || status == 408 || status == 429 || status >= 500;
    }
}
