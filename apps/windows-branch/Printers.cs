using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

// "Yazıcılar" window of the till: what the panel defined, whether this PC can
// reach each one, a test receipt, and help for finding a printer's name or IP.
internal sealed class Printers : Form
{
    private readonly Func<Bridge> bridge;
    /// <summary>Local hub lines for the diagnostics file (role, port, firewall rule); no keys.</summary>
    public Func<string> HubStatus { get; set; }
    private readonly ListView list = new ListView {
        Dock = DockStyle.Fill, View = View.Details, FullRowSelect = true, HideSelection = false, MultiSelect = false,
        Font = new Font("Segoe UI", 12), HeaderStyle = ColumnHeaderStyle.Nonclickable
    };
    private readonly ListBox found = new ListBox { Dock = DockStyle.Fill, Font = new Font("Segoe UI", 12), IntegralHeight = false };
    private readonly Label status = new Label { Dock = DockStyle.Top, Height = 64, Font = new Font("Segoe UI", 12), Padding = new Padding(12, 8, 12, 0) };
    private readonly Label hint = new Label {
        Dock = DockStyle.Top, Height = 58, Font = new Font("Segoe UI", 10), Padding = new Padding(12, 6, 12, 0),
        Text = "Yazıcı eklemek için: yönetim paneli › Satış ekranı › Yazıcılar. USB yazıcıda aşağıdaki adı, ağ yazıcısında IP adresini yazın."
    };
    private readonly Button test = Big("Deneme fişi bas");
    private readonly Button drawer = Big("Çekmeceyi aç");
    private readonly Button scan = Big("Ağda yazıcı ara");
    private readonly Button copy = Big("Adı kopyala");
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 2000 };
    private CancellationTokenSource scanning;
    private readonly PrintModes modes;
    private readonly Button ring = Big("Zili dene");
    private readonly Button report = Big("Tanılama dosyası");
    private readonly ComboBox mode = new ComboBox {
        DropDownStyle = ComboBoxStyle.DropDownList, Width = 520, Font = new Font("Segoe UI", 11), AccessibleName = "Fiş biçimi", Margin = new Padding(6, 8, 6, 6)
    };
    private readonly CheckBox startup = new CheckBox {
        Text = "Windows açılınca kasayı başlat", AccessibleName = "Windows açılınca kasayı başlat", AutoSize = true,
        Font = new Font("Segoe UI", 11), Margin = new Padding(18, 10, 6, 6)
    };
    private static readonly string[] ModeIds = { PrintModes.Auto, PrintModes.Image, PrintModes.Text };
    private readonly string folder, origin;
    private string shown;

    private static Button Big(string text)
    {
        return new Button { Text = text, AccessibleName = text, Width = 190, Height = 52, Font = new Font("Segoe UI", 11, FontStyle.Bold), Margin = new Padding(6) };
    }

    public Printers(Func<Bridge> bridge, PrintModes modes, string folder, string origin)
    {
        this.bridge = bridge;
        this.modes = modes;
        this.folder = folder;
        this.origin = origin;
        Text = "Yazıcılar";
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterParent;
        MinimizeBox = false;
        ShowInTaskbar = false;
        Size = new Size(900, 720);
        MinimumSize = new Size(640, 480);
        list.Columns.Add("Yazıcı", 220);
        list.Columns.Add("Bağlantı", 250);
        list.Columns.Add("Durum", 340);

        var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 132, Padding = new Padding(6, 2, 6, 2) };
        buttons.Controls.AddRange(new Control[] { test, drawer, ring, scan, copy, report });
        var options = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 52, Padding = new Padding(6, 0, 6, 0), WrapContents = false };
        mode.Items.AddRange(new object[] {
            "Fiş biçimi: otomatik (adisyon resim, mutfak fişi metin)",
            "Fiş biçimi: hep resim (Türkçe harfler bozuk çıkıyorsa)",
            "Fiş biçimi: hep metin (en hızlı)",
        });
        options.Controls.Add(mode);
        options.Controls.Add(startup);
        var lower = new GroupBox { Dock = DockStyle.Bottom, Height = 200, Text = "Bu bilgisayarda bulunan yazıcılar", Font = new Font("Segoe UI", 10), Padding = new Padding(8) };
        lower.Controls.Add(found);
        Controls.Add(list);
        Controls.Add(lower);
        Controls.Add(options);
        Controls.Add(buttons);
        Controls.Add(hint);
        Controls.Add(status);

        test.Click += async (_, e) => {
            var b = bridge();
            var printer = Selected();
            if (b == null || printer == null) return;
            test.Enabled = false;
            try {
                await b.Test(printer);
                MessageBox.Show(this, "Deneme fişi \"" + printer.Name + "\" yazıcısına gönderildi. Kâğıt çıktı mı kontrol edin; Türkçe harfler düzgün olmalı.", Text);
            } catch (Exception error) {
                MessageBox.Show(this, "Basılamadı: " + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            test.Enabled = true;
        };
        drawer.Click += async (_, e) => {
            var b = bridge();
            var printer = Selected();
            if (b == null || printer == null) return;
            try { await b.OpenDrawer(printer); }
            catch (Exception error) { MessageBox.Show(this, "Çekmece açılamadı: " + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        };
        copy.Click += (_, e) => {
            var text = found.SelectedItem as string;
            if (string.IsNullOrEmpty(text)) return;
            try { Clipboard.SetText(text.StartsWith("Ağ: ", StringComparison.Ordinal) ? text.Substring(4) : text); } catch (Exception) { }
        };
        scan.Click += async (_, e) => {
            if (scanning != null) return;
            scanning = new CancellationTokenSource();
            scan.Text = "Aranıyor…";
            try {
                var addresses = await new WindowsPorts().Discover(scanning.Token);
                ShowFound(addresses);
                if (addresses.Count == 0) MessageBox.Show(this, "Ağda 9100 kapısından yanıt veren yazıcı bulunamadı. Yazıcı açık ve aynı ağda mı kontrol edin.", Text);
            } catch (Exception) {
            }
            scan.Text = "Ağda yazıcı ara";
            scanning = null;
        };
        list.SelectedIndexChanged += (_, e) => {
            var printer = list.SelectedItems.Count > 0 ? list.SelectedItems[0].Tag as PanelPrinter : null;
            mode.Enabled = printer != null;
            mode.SelectedIndex = printer == null ? 0 : Array.IndexOf(ModeIds, modes.Get(printer.Id));
        };
        mode.SelectionChangeCommitted += (_, e) => {
            var printer = list.SelectedItems.Count > 0 ? list.SelectedItems[0].Tag as PanelPrinter : null;
            if (printer != null && mode.SelectedIndex >= 0) modes.Set(printer.Id, ModeIds[mode.SelectedIndex]);
        };
        ring.Click += async (_, e) => {
            var b = bridge();
            var printer = Selected();
            if (b == null || printer == null) return;
            try { await b.Ring(printer); }
            catch (Exception error) { MessageBox.Show(this, "Zil çalınamadı: " + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        };
        report.Click += (_, e) => {
            try {
                var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "kasa-tanilama-" + DateTime.Now.ToString("yyyyMMdd-HHmm") + ".txt");
                File.WriteAllText(path, Report(), Encoding.UTF8);
                MessageBox.Show(this, "Tanılama dosyası masaüstüne kaydedildi:\n" + path + "\n\nİçinde şifre ya da eşleme anahtarı yoktur. Destek ekibine gönderebilirsiniz.", Text);
            } catch (Exception error) {
                MessageBox.Show(this, "Dosya yazılamadı: " + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        };
        startup.Checked = Startup.Enabled();
        startup.Click += (_, e) => {
            try { Startup.Set(startup.Checked); }
            catch (Exception error) { MessageBox.Show(this, "Ayar kaydedilemedi: " + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); }
            startup.Checked = Startup.Enabled();
        };
        timer.Tick += (_, e) => Fill();
        Shown += (_, e) => { ShowFound(new List<string>()); Fill(); timer.Start(); };
        FormClosed += (_, e) => { timer.Stop(); if (scanning != null) scanning.Cancel(); };
    }

    private PanelPrinter Selected()
    {
        var printer = list.SelectedItems.Count > 0 ? list.SelectedItems[0].Tag as PanelPrinter : null;
        if (printer == null) MessageBox.Show(this, "Önce listeden bir yazıcı seçin.", Text);
        return printer;
    }

    private void ShowFound(List<string> network)
    {
        found.BeginUpdate();
        found.Items.Clear();
        try {
            foreach (var name in new WindowsPorts().Installed())
                if (!WindowsPorts.Virtual(name)) found.Items.Add(name);
        } catch (Exception) { }
        foreach (var address in network) found.Items.Add("Ağ: " + address);
        found.EndUpdate();
    }

    /// <summary>Everything support needs to see, in one text file. No key, password or customer data.</summary>
    private string Report()
    {
        var text = new StringBuilder();
        var ports = new WindowsPorts();
        text.AppendLine("İşletme Kontrol · Kasa tanılama · " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
        text.AppendLine("Sürüm: " + Bridge.Version + "  Windows: " + Environment.OSVersion.VersionString + "  64 bit: " + Environment.Is64BitOperatingSystem);
        text.AppendLine("Sunucu: " + origin);
        if (HubStatus != null) { try { text.AppendLine(HubStatus()); } catch (Exception e) { text.AppendLine("Ana kasa durumu okunamadı: " + e.Message); } }
        var b = bridge();
        if (b == null) text.AppendLine("Kasa eşlenmemiş.");
        else {
            text.AppendLine("Panele bağlı: " + (b.Connected ? "evet" : "hayır") + "  Durduruldu: " + (b.Blocked ? "evet" : "hayır") + "  Son hata: " + (b.LastError ?? "-"));
            text.AppendLine("Basılan: " + b.PrintedCount + "  Sırada: " + b.Waiting + "  Onay bekleyen: " + b.PendingAcks);
            text.AppendLine();
            text.AppendLine("Panelde tanımlı yazıcılar:");
            foreach (var p in b.Printers) text.AppendLine("  " + p.Name + " | " + p.Where + " | " + p.State + " | biçim: " + modes.Get(p.Id));
        }
        text.AppendLine();
        text.AppendLine("Windows'ta kurulu yazıcılar:");
        try { foreach (var name in ports.Installed()) text.AppendLine("  " + name); } catch (Exception e) { text.AppendLine("  okunamadı: " + e.Message); }
        text.AppendLine();
        text.AppendLine("Bu bilgisayarın ağları: " + string.Join(", ", ports.Networks().Select(n => n + ".x")));
        foreach (var name in new[] { "gunluk.log.eski", "gunluk.log" }) {
            try {
                var path = Path.Combine(folder, name);
                if (!File.Exists(path)) continue;
                var lines = File.ReadAllLines(path, Encoding.UTF8);
                text.AppendLine();
                text.AppendLine("--- " + name + " (son " + Math.Min(lines.Length, 400) + " satır)");
                foreach (var line in lines.Skip(Math.Max(0, lines.Length - 400))) text.AppendLine(line);
            } catch (Exception e) {
                text.AppendLine(name + " okunamadı: " + e.Message);
            }
        }
        return text.ToString();
    }

    private void Fill()
    {
        var b = bridge();
        if (b == null) {
            status.ForeColor = Color.FromArgb(170, 90, 0);
            status.Text = "Kasa henüz eşlenmedi. Önce satış ekranında eşleme kodunu girin; yazıcılar ardından kendiliğinden bağlanır.";
            list.Items.Clear();
            shown = null;
            test.Enabled = drawer.Enabled = ring.Enabled = false;
            return;
        }
        var printers = b.Printers;
        var ready = printers.Count(p => p.Problem == null && p.Offline == null);
        if (b.Blocked) { status.ForeColor = Color.Firebrick; status.Text = b.LastError; }
        else if (!b.Connected) { status.ForeColor = Color.Firebrick; status.Text = "Panele bağlı değil. " + (b.LastError ?? "Bağlanılıyor…"); }
        else {
            status.ForeColor = ready > 0 ? Color.FromArgb(0, 110, 70) : Color.FromArgb(170, 90, 0);
            status.Text = (ready > 0 ? "Bağlı. " + ready + " yazıcı hazır." : "Bağlı, ancak kullanılabilir yazıcı yok.") +
                "  Basılan: " + b.PrintedCount + "  Sırada: " + b.Waiting + (b.PendingAcks > 0 ? "  Onay bekleyen: " + b.PendingAcks : "");
        }
        var signature = string.Join("|", printers.Select(p => p.Id + "\n" + p.Name + "\n" + p.Where + "\n" + p.State));
        test.Enabled = drawer.Enabled = ring.Enabled = printers.Count > 0;
        if (signature == shown) return;
        shown = signature;
        var chosen = list.SelectedItems.Count > 0 ? ((PanelPrinter)list.SelectedItems[0].Tag).Id : null;
        list.BeginUpdate();
        list.Items.Clear();
        foreach (var p in printers) {
            var item = new ListViewItem(new[] { p.Name, p.Where, p.State }) { Tag = p };
            item.ForeColor = p.Problem == null && p.Offline == null ? SystemColors.WindowText : Color.Firebrick;
            if (p.Id == chosen) item.Selected = true;
            list.Items.Add(item);
        }
        if (list.SelectedItems.Count == 0 && list.Items.Count > 0) list.Items[0].Selected = true;
        list.EndUpdate();
    }
}

/// <summary>Starts the till when this Windows user signs in. Only this user's own setting.</summary>
internal static class Startup
{
    private const string Key = @"Software\Microsoft\Windows\CurrentVersion\Run", Name = "IsletmeKontrolKasa";
    private static string Command { get { return "\"" + Application.ExecutablePath + "\""; } }

    public static bool Enabled()
    {
        try {
            using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(Key))
                return key != null && string.Equals(key.GetValue(Name) as string, Command, StringComparison.OrdinalIgnoreCase);
        } catch (Exception) {
            return false;
        }
    }

    public static void Set(bool on)
    {
        using (var key = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(Key)) {
            if (on) key.SetValue(Name, Command);
            else key.DeleteValue(Name, false);
        }
    }
}
