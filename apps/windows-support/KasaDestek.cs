using System;
using System.Drawing;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

// No listener, unattended access, credentials or remote input. Windows owns the session.
sealed class Support : Form {
    static readonly Color saffron = Color.FromArgb(255,194,51);
    const string store = "https://apps.microsoft.com/store/detail/quick-assist/9P7BP5VNWKX5";
    static Label Line(string text, float size, Color color) {
        return new Label {Text=text, AutoSize=true, MaximumSize=new Size(516,0), ForeColor=color,
            Font=new Font("Segoe UI",size), Margin=new Padding(0,0,0,16)};
    }
    static Button ActionButton(string text, bool primary) {
        var b=new Button {Text=text, Width=508, Height=51, FlatStyle=FlatStyle.Flat,
            BackColor=primary?saffron:Color.FromArgb(45,64,72), ForeColor=primary?Color.FromArgb(22,38,44):Color.White,
            Margin=new Padding(0,6,0,2), Cursor=Cursors.Hand};
        b.FlatAppearance.BorderSize=primary?0:1;
        b.FlatAppearance.BorderColor=Color.FromArgb(133,149,155);
        b.FlatAppearance.MouseOverBackColor=primary?Color.FromArgb(237,169,12):Color.FromArgb(66,87,95);
        b.FlatAppearance.MouseDownBackColor=primary?Color.FromArgb(237,169,12):Color.FromArgb(66,87,95);
        return b;
    }
    Support() {
        Text="Kasa Destek";
        Font=new Font("Segoe UI",11);
        BackColor=Color.FromArgb(22,38,44);
        ForeColor=Color.White;
        AutoScaleMode=AutoScaleMode.Dpi;
        StartPosition=FormStartPosition.CenterScreen;
        ClientSize=new Size(590,640);
        var list=new FlowLayoutPanel { Dock=DockStyle.Fill, AutoScroll=true, WrapContents=false,
            FlowDirection=FlowDirection.TopDown, Padding=new Padding(29,24,16,12)};
        Controls.Add(list);
        list.Controls.Add(Line("Kasa teknik destek",10,Color.FromArgb(179,193,197)));
        list.Controls.Add(Line("Ekran paylaşımına hazırlan",20,Color.White));
        list.Controls.Add(Line("1    Talebi sen açtıysan kayıtlı destek numarasını ara. Müşteri bilgilerini, ödeme ekranını ve diğer uygulamaları kapat.",11,Color.White));
        list.Controls.Add(Line("2    Yetkili kişinin verdiği geçici kodu yalnızca Microsoft Hızlı Yardım’a gir. İsmi doğruladıktan sonra ekran paylaşımına izin ver.",11,Color.White));
        list.Controls.Add(Line("3    Fare ve klavye kontrolü ayrı izin ister. Bitirmek için Hızlı Yardım’da Ayrıl’ı seç. Bu pencereyi kapatmak bağlantıyı kesmez.",11,Color.White));
        var verified=new CheckBox {AutoSize=true,MaximumSize=new Size(510,0),Text="Talebi ben başlattım ve destek görevlisini doğruladım.",Margin=new Padding(0,8,0,10)};
        var start=ActionButton("Microsoft Hızlı Yardım’ı aç",true);
        start.Enabled=false;
        verified.CheckedChanged+=(s,e)=>start.Enabled=verified.Checked;
        start.Click+=(s,e)=>{
            verified.Checked=false;
            try {
                var sys=Environment.GetFolderPath(Environment.SpecialFolder.System);
                var legacy=Path.Combine(sys,"QuickAssist.exe");
                if(File.Exists(legacy))
                    Process.Start(new ProcessStartInfo(legacy){UseShellExecute=false,WorkingDirectory=sys});
                else
                    Process.Start(new ProcessStartInfo("shell:AppsFolder\\MicrosoftCorporationII.QuickAssist_8wekyb3d8bbwe!App"){UseShellExecute=true});
            } catch(Exception) { MessageBox.Show("Windows + Ctrl + Q tuşlarına basın. Uygulama yoksa Microsoft Store’dan yükleyin.","Hızlı Yardım"); }
        };
        var get=ActionButton("Microsoft Store’da Hızlı Yardım",false);
        get.Click+=(s,e)=>{
            try {Process.Start(new ProcessStartInfo(store){UseShellExecute=true});}
            catch(Exception){MessageBox.Show("Microsoft Store’da Hızlı Yardım uygulamasını arayın.");}
        };
        list.Controls.Add(verified);
        list.Controls.Add(start);
        list.Controls.Add(get);
        list.Controls.Add(Line("Açılmadıysa Windows + Ctrl + Q tuşlarına bas. Parola, kart bilgisi veya doğrulama kodu paylaşma.",10,Color.White));
    }
    [STAThread] static void Main(){
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Support());
    }
}
