package tr.isletmekontrol.caller;

import android.app.role.RoleManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

final class Store {
    private static final String ALIAS = "caller.v1";
    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("caller", Context.MODE_PRIVATE);
    }
    static boolean role(Context c) {
        RoleManager roles = c.getSystemService(RoleManager.class);
        return roles != null && roles.isRoleAvailable(RoleManager.ROLE_CALL_SCREENING)
            && roles.isRoleHeld(RoleManager.ROLE_CALL_SCREENING);
    }
    static boolean active(Context c) {
        return prefs(c).getBoolean("enabled", false) && role(c);
    }
    private static synchronized SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return (SecretKey)ks.getKey(ALIAS, null);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    static String seal(JSONObject value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] data = cipher.doFinal(value.toString().getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + "." +
            Base64.encodeToString(data, Base64.NO_WRAP);
    }
    static JSONObject open(String sealed) throws Exception {
        int sep = sealed.indexOf('.');
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(),
            new GCMParameterSpec(128, Base64.decode(sealed.substring(0, sep), Base64.NO_WRAP)));
        byte[] data = cipher.doFinal(Base64.decode(sealed.substring(sep + 1), Base64.NO_WRAP));
        return new JSONObject(new String(data, StandardCharsets.UTF_8));
    }
    static void pair(Context c, JSONObject session) throws Exception {
        if (!prefs(c).edit().clear().putString("session", seal(session)).commit())
            throw new java.io.IOException();
    }
    static JSONObject session(Context c) throws Exception {
        String sealed = prefs(c).getString("session", null);
        return sealed == null ? null : open(sealed);
    }
}
