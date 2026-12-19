using System;
using System.Drawing;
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

    public static void Configure()
    {
        using (var form = new Form { Text = "İşletme Kontrol · Sunucu adresi", ClientSize = new Size(620, 310),
            FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterScreen,
            BackColor = Color.FromArgb(243,246,245), ForeColor = Color.FromArgb(18,35,31),
            MaximizeBox = false, Font = new Font("Segoe UI", 11), AutoScaleMode = AutoScaleMode.Dpi }) {
            var field = new TextBox { Left = 24, Top = 100, Width = 572, MaxLength = 270, Text = Read()?.Origin ?? "https://" };
            var confirm = new CheckBox { Left = 24, Top = 144, Width = 572, Height = 72,
                Text = "Bu adresin ayrı bir test sunucusu olduğunu doğruladım. Adres değişirse eski eşleşme ve bekleyen kayıtlar bu bilgisayarda ayrı kalacak." };
            var save = new Button { Left = 374, Top = 232, Height = 54, Width = 222, Text = "Adresi kaydet", Enabled = false,
                FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = Color.FromArgb(223,230,227) };
            save.FlatAppearance.BorderSize = 0;
            save.FlatAppearance.MouseOverBackColor = Color.FromArgb(0,90,67);
            save.FlatAppearance.MouseDownBackColor = Color.FromArgb(6,42,32);
            save.EnabledChanged += (_, e) => save.BackColor = save.Enabled ? Color.FromArgb(0,110,81) : Color.FromArgb(223,230,227);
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
                MessageBox.Show(form, "Kaydedildi. KasaSube.exe dosyasını normal kullanıcı olarak yeniden açın.");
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
