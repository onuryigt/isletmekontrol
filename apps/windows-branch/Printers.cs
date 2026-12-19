using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;

// "Yazıcılar" window of the till: what the panel defined, whether this PC can
// reach each one, a test receipt, and help for finding a printer's name or IP.
internal sealed class Printers : Form
{
    private readonly Func<Bridge> bridge;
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
    private readonly DrawnPrinters drawn;
    private readonly CheckBox image = new CheckBox {
        Text = "Seçili yazıcıda fişi resim olarak bas (Türkçe harfler bozuk çıkıyorsa işaretleyin)", AccessibleName = "Fişi resim olarak bas",
        Dock = DockStyle.Bottom, Height = 40, Font = new Font("Segoe UI", 11), Padding = new Padding(14, 0, 0, 0)
    };
    private string shown;

    private static Button Big(string text)
    {
        return new Button { Text = text, AccessibleName = text, Width = 190, Height = 52, Font = new Font("Segoe UI", 11, FontStyle.Bold), Margin = new Padding(6) };
    }

    public Printers(Func<Bridge> bridge, DrawnPrinters drawn)
    {
        this.bridge = bridge;
        this.drawn = drawn;
        Text = "Yazıcılar";
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterParent;
        MinimizeBox = false;
        ShowInTaskbar = false;
        Size = new Size(860, 640);
        MinimumSize = new Size(640, 480);
        list.Columns.Add("Yazıcı", 220);
        list.Columns.Add("Bağlantı", 250);
        list.Columns.Add("Durum", 340);

        var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 68, Padding = new Padding(6, 2, 6, 2) };
        buttons.Controls.AddRange(new Control[] { test, drawer, scan, copy });
        var lower = new GroupBox { Dock = DockStyle.Bottom, Height = 200, Text = "Bu bilgisayarda bulunan yazıcılar", Font = new Font("Segoe UI", 10), Padding = new Padding(8) };
        lower.Controls.Add(found);
        Controls.Add(list);
        Controls.Add(lower);
        Controls.Add(image);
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
                var addresses = await WindowsPorts.Discover(Networks(), scanning.Token);
                ShowFound(addresses);
                if (addresses.Count == 0) MessageBox.Show(this, "Ağda 9100 kapısından yanıt veren yazıcı bulunamadı. Yazıcı açık ve aynı ağda mı kontrol edin.", Text);
            } catch (Exception) {
            }
            scan.Text = "Ağda yazıcı ara";
            scanning = null;
        };
        list.SelectedIndexChanged += (_, e) => {
            var printer = list.SelectedItems.Count > 0 ? list.SelectedItems[0].Tag as PanelPrinter : null;
            image.Enabled = printer != null;
            image.Checked = printer != null && drawn.Has(printer.Id);
        };
        image.Click += (_, e) => {
            var printer = list.SelectedItems.Count > 0 ? list.SelectedItems[0].Tag as PanelPrinter : null;
            if (printer != null) drawn.Set(printer.Id, image.Checked);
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

    /// <summary>The /24 prefixes of this PC's private IPv4 addresses.</summary>
    private static List<string> Networks()
    {
        var prefixes = new List<string>();
        try {
            foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces()) {
                if (adapter.OperationalStatus != OperationalStatus.Up || adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var address in adapter.GetIPProperties().UnicastAddresses) {
                    if (address.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    var b = address.Address.GetAddressBytes();
                    var local = b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168);
                    var prefix = b[0] + "." + b[1] + "." + b[2];
                    if (local && !prefixes.Contains(prefix) && prefixes.Count < 3) prefixes.Add(prefix);
                }
            }
        } catch (Exception) { }
        return prefixes;
    }

    private void Fill()
    {
        var b = bridge();
        if (b == null) {
            status.ForeColor = Color.FromArgb(170, 90, 0);
            status.Text = "Kasa henüz eşlenmedi. Önce satış ekranında eşleme kodunu girin; yazıcılar ardından kendiliğinden bağlanır.";
            list.Items.Clear();
            shown = null;
            test.Enabled = drawer.Enabled = false;
            return;
        }
        var printers = b.Printers;
        var ready = printers.Count(p => p.Problem == null);
        if (b.Blocked) { status.ForeColor = Color.Firebrick; status.Text = b.LastError; }
        else if (!b.Connected) { status.ForeColor = Color.Firebrick; status.Text = "Panele bağlı değil. " + (b.LastError ?? "Bağlanılıyor…"); }
        else {
            status.ForeColor = ready > 0 ? Color.FromArgb(0, 110, 70) : Color.FromArgb(170, 90, 0);
            status.Text = (ready > 0 ? "Bağlı. " + ready + " yazıcı hazır." : "Bağlı, ancak kullanılabilir yazıcı yok.") +
                "  Basılan: " + b.PrintedCount + "  Sırada: " + b.Waiting + (b.PendingAcks > 0 ? "  Onay bekleyen: " + b.PendingAcks : "");
        }
        var signature = string.Join("|", printers.Select(p => p.Id + "\n" + p.Name + "\n" + p.Where + "\n" + p.Problem));
        test.Enabled = drawer.Enabled = printers.Count > 0;
        if (signature == shown) return;
        shown = signature;
        var chosen = list.SelectedItems.Count > 0 ? ((PanelPrinter)list.SelectedItems[0].Tag).Id : null;
        list.BeginUpdate();
        list.Items.Clear();
        foreach (var p in printers) {
            var item = new ListViewItem(new[] { p.Name, p.Where, p.Problem ?? "Hazır" }) { Tag = p };
            item.ForeColor = p.Problem == null ? SystemColors.WindowText : Color.Firebrick;
            if (p.Id == chosen) item.Selected = true;
            list.Items.Add(item);
        }
        if (list.SelectedItems.Count == 0 && list.Items.Count > 0) list.Items[0].Selected = true;
        list.EndUpdate();
    }
}
