using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Security.Principal;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Setup
{
    public static bool Elevated()
    {
        using (var user = WindowsIdentity.GetCurrent())
            return new WindowsPrincipal(user).IsInRole(WindowsBuiltInRole.Administrator);
    }

    public static Policy Read()
    {
        using (var key = Registry.LocalMachine.OpenSubKey(Policy.Key))
            return Policy.Parse(key?.GetValue("Origin", null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string);
    }

    /// <summary>Local hub port: `HubPort` (REG_DWORD, administrators only) or 47820.</summary>
    public static int HubPort()
    {
        try {
            using (var key = Registry.LocalMachine.OpenSubKey(Policy.Key))
                return Policy.HubPort(key?.GetValue("HubPort"));
        } catch (Exception) {
            return Policy.HubPortDefault;
        }
    }

    /// <summary>Outcome of the last firewall step of setup (`HubFirewall`), for the diagnostics screen.</summary>
    public static string FirewallState()
    {
        try {
            using (var key = Registry.LocalMachine.OpenSubKey(Policy.Key))
                return key?.GetValue("HubFirewall") as string ?? "kural kurulumda eklenmedi";
        } catch (Exception) {
            return "okunamadı";
        }
    }

    /// <summary>
    /// Allows incoming hub traffic to this program on private and domain networks (§23.3).
    /// A failure does not stop setup; it is recorded and shown on the diagnostics screen.
    /// </summary>
    private static string AddFirewall()
    {
        string result;
        try {
            var program = Application.ExecutablePath;
            foreach (var args in Policy.FirewallRemove()) Netsh(args);
            var codes = Policy.FirewallAdd(program, HubPort()).Select(Netsh).ToList();
            result = codes.All(c => c == 0) ? "eklendi" : "eklenemedi (netsh " + string.Join("/", codes) + ")";
        } catch (Exception e) {
            result = "eklenemedi (" + e.GetType().Name + ")";
        }
        Record(result);
        return result;
    }

    /// <summary>`KasaSube.exe --kaldir` as administrator: removes the firewall rules.</summary>
    public static void Remove()
    {
        string result;
        try {
            var codes = Policy.FirewallRemove().Select(Netsh).ToList();
            result = codes.All(c => c == 0) ? "kaldırıldı" : "kaldırılamadı ya da yoktu (netsh " + string.Join("/", codes) + ")";
        } catch (Exception e) {
            result = "kaldırılamadı (" + e.GetType().Name + ")";
        }
        Record(result);
        MessageBox.Show("Ana kasa güvenlik duvarı kuralı: " + result + ".\nOrigin değerini ve program klasörünü README'deki adımlarla kaldırın.");
    }

    private static void Record(string result)
    {
        try {
            using (var key = Registry.LocalMachine.CreateSubKey(Policy.Key))
                key.SetValue("HubFirewall", result + " · " + DateTime.Now.ToString("yyyy-MM-dd HH:mm"), RegistryValueKind.String);
        } catch (Exception) { }
    }

    private static int Netsh(string args)
    {
        var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "netsh.exe"), args) {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
        };
        using (var process = Process.Start(info)) {
            var output = process.StandardOutput.ReadToEndAsync();
            var error = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(20000)) {
                try { process.Kill(); } catch (Exception) { }
                return -1;
            }
            output.Wait(1000);
            error.Wait(1000);
            return process.ExitCode;
        }
    }

    public static void Configure()
    {
        using (var form = new Form { Text = "İşletme Kontrol · Sunucu adresi", ClientSize = new Size(620, 310),
            FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterScreen,
            BackColor = Color.FromArgb(255,255,255), ForeColor = Color.FromArgb(17,17,17),
            MaximizeBox = false, Font = new Font("Segoe UI", 11), AutoScaleMode = AutoScaleMode.Dpi }) {
            var field = new TextBox { Left = 24, Top = 100, Width = 572, MaxLength = 270, Text = Read()?.Origin ?? "https://" };
            var confirm = new CheckBox { Left = 24, Top = 144, Width = 572, Height = 72,
                Text = "Bu adresin ayrı bir test sunucusu olduğunu doğruladım. Adres değişirse eski eşleşme ve bekleyen kayıtlar bu bilgisayarda ayrı kalacak." };
            var save = new Button { Left = 374, Top = 232, Height = 54, Width = 222, Text = "Adresi kaydet", Enabled = false,
                FlatStyle = FlatStyle.Flat, ForeColor = Color.FromArgb(17,17,17), BackColor = Color.FromArgb(241,241,241) };
            save.FlatAppearance.BorderSize = 0;
            save.FlatAppearance.MouseOverBackColor = Color.FromArgb(48,48,48);
            save.FlatAppearance.MouseDownBackColor = Color.FromArgb(48,48,48);
            save.EnabledChanged += (_, e) => {
                save.BackColor = save.Enabled ? Color.FromArgb(17,17,17) : Color.FromArgb(241,241,241);
                save.ForeColor = save.Enabled ? Color.White : Color.FromArgb(96,96,96);
            };
            field.TextChanged += (_, e) => confirm.Checked = false;
            confirm.CheckedChanged += (_, e) => save.Enabled = confirm.Checked;
            save.Click += (_, e) => {
                var policy = Policy.Parse(field.Text.Trim());
                if (policy == null) {
                    MessageBox.Show(form, "Yalnız https:// ile başlayan tam alan adını girin. Yol, kullanıcı bilgisi, IP veya demo adresi kullanmayın.");
                    return;
                }
                if (MessageBox.Show(form, "Tüm Windows kullanıcıları için kaydedilsin mi?\n" + policy.Origin,
                    form.Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
                try {
                    using (var key = Registry.LocalMachine.CreateSubKey(Policy.Key))
                        key.SetValue("Origin", policy.Origin, RegistryValueKind.String);
                } catch (Exception) {
                    MessageBox.Show(form, "Windows kayıt defterine yazılamadı. Yönetici izinlerini kontrol edin.");
                    return;
                }
                var firewall = AddFirewall();
                MessageBox.Show(form, "Kaydedildi. KasaSube.exe dosyasını normal kullanıcı olarak yeniden açın." +
                    (firewall == "eklendi" ? "" : "\n\nAna kasa için güvenlik duvarı kuralı " + firewall + ". Bu kasa ana kasa seçilirse öteki kasalar ona ulaşamayabilir; ayrıntı Yazıcılar → Tanılama dosyasında."));
                form.Close();
            };
            form.Controls.AddRange(new Control[] {
                new Label { Left = 24, Top = 16, Width = 572, Height = 78,
                    Text = "Test ortamının HTTPS adresini girin. Satış ekranı /satis ve API /api aynı adreste olmalı. Şifre ya da eşleme kodu girmeyin." },
                field, confirm, save
            });
            form.ShowDialog();
        }
    }
}
