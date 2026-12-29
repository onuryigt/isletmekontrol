// ESC/POS baytlarını 203 dpi termal fişe çevirir ve PDF olarak çizer.
// Kasanın kodlayıcısının (apps/kasa-ajani/src/yazdirma/escpos.js) ve yaygın Epson
// uyumlularının komutlarını tanır; bilinmeyen komut atlanır.
import AppKit
import CoreImage

struct Yazi {
    var kalin = false, ters = false, alti = false, kucuk = false
    var en = 1, boy = 1
}

enum Oge {
    case metin([(Yazi, String)], hiza: Int)
    case bosluk(CGFloat)
    case resim(CGImage, hiza: Int)
    case barkod([Bool], metin: String, yukseklik: CGFloat, modul: CGFloat, hiza: Int)
}

struct Fis {
    var sayfalar: [[Oge]] = []
    var cekmece = false
    var bip = false
}

private let cp857: [UInt8: Character] = {
    let ust: [UInt8: Character] = [
        0x80: "Ç", 0x81: "ü", 0x82: "é", 0x83: "â", 0x84: "ä", 0x85: "à", 0x86: "å", 0x87: "ç", 0x88: "ê", 0x89: "ë", 0x8a: "è", 0x8b: "ï",
        0x8c: "î", 0x8d: "ı", 0x8e: "Ä", 0x8f: "Å", 0x90: "É", 0x91: "æ", 0x92: "Æ", 0x93: "ô", 0x94: "ö", 0x95: "ò", 0x96: "û", 0x97: "ù",
        0x98: "İ", 0x99: "Ö", 0x9a: "Ü", 0x9b: "ø", 0x9c: "£", 0x9d: "Ø", 0x9e: "Ş", 0x9f: "ş", 0xa0: "á", 0xa1: "í", 0xa2: "ó", 0xa3: "ú",
        0xa4: "ñ", 0xa5: "Ñ", 0xa6: "Ğ", 0xa7: "ğ", 0xa8: "¿", 0xab: "½", 0xac: "¼", 0xad: "¡", 0xae: "«", 0xaf: "»", 0xb5: "Á", 0xb6: "Â",
        0xb7: "À", 0xb8: "©", 0xbd: "¢", 0xbe: "¥", 0xc6: "ã", 0xc7: "Ã", 0xcf: "¤", 0xd0: "º", 0xd1: "ª", 0xd2: "Ê", 0xd3: "Ë", 0xd4: "È",
        0xd5: "€", 0xd6: "Í", 0xd7: "Î", 0xd8: "Ï", 0xde: "Ì", 0xe0: "Ó", 0xe1: "ß", 0xe2: "Ô", 0xe3: "Ò", 0xe4: "õ", 0xe5: "Õ", 0xe6: "µ",
        0xe8: "×", 0xe9: "Ú", 0xea: "Û", 0xeb: "Ù", 0xec: "ì", 0xed: "ÿ", 0xee: "¯", 0xef: "´", 0xf1: "±", 0xf3: "¾", 0xf4: "¶", 0xf5: "§",
        0xf6: "÷", 0xf8: "°", 0xf9: "¨", 0xfa: "·", 0xfb: "¹", 0xfc: "³", 0xfd: "²",
    ]
    return ust
}()

/// EAN-13 çubukları (95 modül); denetim basamağı verilmiş olmalı.
func ean13(_ s: String) -> [Bool]? {
    let d = s.compactMap { $0.wholeNumberValue }
    guard d.count == 13, s.count == 13 else { return nil }
    let l = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"]
    let duzen = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]
    let r = l.map { String($0.map { $0 == "0" ? Character("1") : Character("0") }) }
    var b = "101"
    for (i, t) in duzen[d[0]].enumerated() { b += t == "L" ? l[d[i + 1]] : String(r[d[i + 1]].reversed()) }
    b += "01010"
    for i in 7...12 { b += r[d[i]] }
    return (b + "101").map { $0 == "1" }
}

/// Core Image'ın ürettiği siyah beyaz kodu modül modül okur.
private func moduller(_ cikti: CIImage?) -> (CGImage, Int, Int)? {
    guard let c = cikti, let g = CIContext(options: [.useSoftwareRenderer: true]).createCGImage(c, from: c.extent) else { return nil }
    return (g, g.width, g.height)
}

func coz(_ veri: Data) -> Fis {
    let b = [UInt8](veri)
    var fis = Fis(), sayfa: [Oge] = [], satir: [(Yazi, String)] = []
    var y = Yazi(), hiza = 0, i = 0
    var barYuk: CGFloat = 80, barEn: CGFloat = 2, qr = Data(), qrModul: CGFloat = 6
    var dolu = false
    func al(_ k: Int) -> Int { k < b.count ? Int(b[k]) : 0 }
    func ekle(_ c: Character) {
        if let son = satir.indices.last, ayni(satir[son].0, y) { satir[son].1.append(c) } else { satir.append((y, String(c))) }
    }
    func bitir() {
        if satir.isEmpty { sayfa.append(.bosluk(30 * CGFloat(y.boy))) } else { sayfa.append(.metin(satir, hiza: hiza)); dolu = true; satir = [] }
    }
    func kes() {
        if !satir.isEmpty { bitir() }
        if dolu { fis.sayfalar.append(sayfa) }
        sayfa = []; dolu = false
    }
    while i < b.count {
        let c = b[i]
        switch c {
        case 0x0a: bitir(); i += 1
        case 0x10: // DLE EOT n, DLE ENQ n, DLE DC4 fn m t
            i += al(i + 1) == 0x14 ? 5 : 3
        case 0x1b:
            let n = al(i + 2)
            switch al(i + 1) {
            case 0x40: y = Yazi(); hiza = 0; i += 2
            case 0x61: hiza = n % 48 % 3; i += 3
            case 0x45, 0x47: y.kalin = n & 1 == 1; i += 3
            case 0x4d: y.kucuk = n & 1 == 1; i += 3
            case 0x2d: y.alti = n % 48 != 0; i += 3
            case 0x21:
                y.kucuk = n & 1 != 0; y.kalin = n & 8 != 0; y.boy = n & 16 != 0 ? 2 : 1; y.en = n & 32 != 0 ? 2 : 1; y.alti = n & 128 != 0; i += 3
            case 0x64:
                if !satir.isEmpty { bitir() }
                if n > 0 { sayfa.append(.bosluk(30 * CGFloat(n))) }
                i += 3
            case 0x4a:
                if !satir.isEmpty { bitir() }
                sayfa.append(.bosluk(CGFloat(n))); i += 3
            case 0x42: fis.bip = true; i += 4
            case 0x70: fis.cekmece = true; i += 5
            case 0x32, 0x69, 0x6d:
                if al(i + 1) != 0x32 { kes() }
                i += 2
            case 0x44: // sekme durakları, 0 ile biter
                i += 2
                while i < b.count && b[i] != 0 { i += 1 }
                i += 1
            case 0x24, 0x5c, 0x63: i += 4
            case 0x2a: // eski usul nokta resim: atlanır
                let k = al(i + 3) + 256 * al(i + 4)
                i += 5 + k * (n >= 32 ? 3 : 1)
            default: i += 3
            }
        case 0x1c: i += [0x26, 0x2e].contains(al(i + 1)) ? 2 : al(i + 1) == 0x70 ? 4 : 3
        case 0x1d:
            let n = al(i + 2)
            switch al(i + 1) {
            case 0x21: y.en = (n >> 4 & 7) + 1; y.boy = (n & 7) + 1; i += 3
            case 0x42: y.ters = n & 1 == 1; i += 3
            case 0x56:
                kes()
                i += n >= 65 ? 4 : 3
            case 0x68: barYuk = CGFloat(max(1, n)); i += 3
            case 0x77: barEn = CGFloat(min(6, max(2, n))); i += 3
            case 0x4c, 0x57, 0x24, 0x5c, 0x50: i += 4
            case 0x6b:
                var son = i + 3
                if n >= 65 { son = i + 4 + al(i + 3) } else { while son < b.count && b[son] != 0 { son += 1 } }
                let ilk = min(b.count, n >= 65 ? i + 4 : i + 3)
                var deger = String(decoding: b[ilk..<max(ilk, min(son, b.count))], as: UTF8.self)
                i = n >= 65 ? son : son + 1
                var cubuk: [Bool]? = nil
                if [2, 67].contains(n) { cubuk = ean13(deger) }
                if cubuk == nil {
                    if n == 73, deger.hasPrefix("{") { deger = String(deger.dropFirst(2)).replacingOccurrences(of: "{{", with: "{") }
                    let f = CIFilter(name: "CICode128BarcodeGenerator")
                    f?.setValue(deger.data(using: .ascii), forKey: "inputMessage")
                    f?.setValue(0, forKey: "inputQuietSpace")
                    f?.setValue(1, forKey: "inputBarcodeHeight")
                    if let (g, w, _) = moduller(f?.outputImage) {
                        let r = NSBitmapImageRep(cgImage: g)
                        cubuk = (0..<w).map { (r.colorAt(x: $0, y: 0)?.usingColorSpace(.deviceRGB)?.brightnessComponent ?? 1) < 0.5 }
                    }
                }
                sayfa.append(.barkod(cubuk ?? [], metin: deger, yukseklik: barYuk, modul: barEn, hiza: hiza)); dolu = true
            case 0x76: // GS v 0: tek renkli resim
                let en = al(i + 4) + 256 * al(i + 5), boy = al(i + 6) + 256 * al(i + 7)
                let ilk = i + 8, son = ilk + en * boy
                if en > 0, boy > 0, son <= b.count,
                   let kaynak = CGDataProvider(data: Data(b[ilk..<son].map { ~$0 }) as CFData),
                   let g = CGImage(width: en * 8, height: boy, bitsPerComponent: 1, bitsPerPixel: 1, bytesPerRow: en, space: CGColorSpaceCreateDeviceGray(),
                                   bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue), provider: kaynak, decode: nil, shouldInterpolate: false, intent: .defaultIntent) {
                    if !satir.isEmpty { bitir() }
                    sayfa.append(.resim(g, hiza: hiza)); dolu = true
                }
                i = son
            case 0x28:
                let boy = al(i + 3) + 256 * al(i + 4), fn = al(i + 6)
                let ilk = min(b.count, i + 7), son = min(b.count, i + 5 + boy)
                if n == 0x6b, al(i + 5) == 0x31 {
                    if fn == 0x43 { qrModul = CGFloat(max(1, al(i + 7))) }
                    if fn == 0x50, son > ilk { qr = Data(b[ilk..<son].dropFirst()) }
                    if fn == 0x51, !qr.isEmpty {
                        let f = CIFilter(name: "CIQRCodeGenerator")
                        f?.setValue(qr, forKey: "inputMessage")
                        f?.setValue("M", forKey: "inputCorrectionLevel")
                        if let c = f?.outputImage?.samplingNearest().transformed(by: CGAffineTransform(scaleX: qrModul, y: qrModul)), let (g, _, _) = moduller(c) {
                            if !satir.isEmpty { bitir() }
                            sayfa.append(.resim(g, hiza: hiza)); dolu = true
                        }
                    }
                }
                i += 5 + boy
            default: i += 3
            }
        case 0x20...0x7e: ekle(Character(UnicodeScalar(c))); i += 1
        case 0x80...0xff: ekle(cp857[c] ?? "?"); i += 1
        default: i += 1
        }
    }
    kes()
    return fis
}

private func ayni(_ a: Yazi, _ b: Yazi) -> Bool {
    a.kalin == b.kalin && a.ters == b.ters && a.alti == b.alti && a.kucuk == b.kucuk && a.en == b.en && a.boy == b.boy
}

/// Fişi PDF'e çizer: her kesim bir sayfa. Kâğıt 80 mm (576 nokta) ya da 58 mm (384 nokta).
func pdf(_ fis: Fis, kagit: Int) -> Data? {
    let nokta = 72.0 / 203.2
    let en: CGFloat = kagit == 58 ? 384 : 576
    let kenar = (CGFloat(kagit) / 25.4 * 203.2 - en) / 2
    let cikti = NSMutableData()
    guard !fis.sayfalar.isEmpty, let hedef = CGDataConsumer(data: cikti as CFMutableData), let g = CGContext(consumer: hedef, mediaBox: nil, nil) else { return nil }
    // Yazıcının harf hücresi: A 12x24, B 9x17 nokta.
    func hucre(_ y: Yazi) -> (CGFloat, CGFloat) { y.kucuk ? (9, 17) : (12, 24) }
    /// Satırı kâğıda sığmayan yerden böler, yazıcı gibi.
    func bol(_ parcalar: [(Yazi, String)]) -> [[(Yazi, String)]] {
        var satirlar: [[(Yazi, String)]] = [[]], x: CGFloat = 0
        for (y, s) in parcalar {
            let w = hucre(y).0 * CGFloat(y.en)
            for c in s {
                if x + w > en + 0.5 { satirlar.append([]); x = 0 }
                x += w
                let r = satirlar.count - 1
                if let k = satirlar[r].indices.last, ayni(satirlar[r][k].0, y) { satirlar[r][k].1.append(c) } else { satirlar[r].append((y, String(c))) }
            }
        }
        return satirlar
    }
    func genislik(_ p: [(Yazi, String)]) -> CGFloat { p.reduce(0) { $0 + hucre($1.0).0 * CGFloat($1.0.en * $1.1.count) } }
    func yukseklik(_ p: [(Yazi, String)]) -> CGFloat { p.map { hucre($0.0).1 * CGFloat($0.0.boy) }.max() ?? 24 }
    func bas(_ hiza: Int, _ w: CGFloat) -> CGFloat { hiza == 1 ? (en - w) / 2 : hiza == 2 ? en - w : 0 }
    func boy(_ o: Oge) -> CGFloat {
        switch o {
        case .bosluk(let h): return h
        case .metin(let p, _): return bol(p).reduce(0) { $0 + yukseklik($1) + 6 }
        case .resim(let r, _): return CGFloat(r.height)
        case .barkod(_, _, let h, _, _): return h + 30
        }
    }
    for sayfa in fis.sayfalar {
        let toplam = sayfa.reduce(0) { $0 + boy($1) } + 2 * kenar
        var kutu = CGRect(x: 0, y: 0, width: (en + 2 * kenar) * nokta, height: toplam * nokta)
        g.beginPDFPage([kCGPDFContextMediaBox as String: Data(bytes: &kutu, count: MemoryLayout<CGRect>.size)] as CFDictionary)
        g.setFillColor(gray: 1, alpha: 1); g.fill(kutu)
        g.scaleBy(x: nokta, y: nokta)
        var ust = toplam - kenar
        for o in sayfa {
            switch o {
            case .bosluk: break
            case .metin(let p, let hiza):
                var y0 = ust
                for satir in bol(p) {
                    let h = yukseklik(satir)
                    var x = kenar + bas(hiza, genislik(satir))
                    for (s, metin) in satir {
                        let (hw, hh) = hucre(s)
                        let w = hw * CGFloat(s.en * metin.count), th = hh * CGFloat(s.boy)
                        if s.ters { g.setFillColor(gray: 0, alpha: 1); g.fill(CGRect(x: x, y: y0 - h - 3, width: w, height: th + 6)) }
                        // Eşit aralıklı yazının ilerlemesi hücre enine eşitlenir; büyütme bağlam ölçeğiyle.
                        let deneme = NSFont.monospacedSystemFont(ofSize: 100, weight: s.kalin ? .bold : .regular)
                        let ilerleme = ("0" as NSString).size(withAttributes: [.font: deneme]).width / 100
                        let f = NSFont.monospacedSystemFont(ofSize: hw / ilerleme, weight: s.kalin ? .bold : .regular)
                        let oz: [NSAttributedString.Key: Any] = [.font: f, .foregroundColor: s.ters ? NSColor.white : NSColor.black, .ligature: 0]
                        g.saveGState()
                        g.translateBy(x: x, y: y0 - h + hh * 0.22 * CGFloat(s.boy))
                        g.scaleBy(x: CGFloat(s.en), y: CGFloat(s.boy))
                        g.textMatrix = .identity; g.textPosition = .zero
                        CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string: metin, attributes: oz)), g)
                        g.restoreGState()
                        if s.alti { g.setFillColor(gray: 0, alpha: 1); g.fill(CGRect(x: x, y: y0 - h - 1, width: w, height: 2)) }
                        x += w
                    }
                    y0 -= h + 6
                }
            case .resim(let r, let hiza):
                g.interpolationQuality = .none
                g.draw(r, in: CGRect(x: kenar + bas(hiza, CGFloat(r.width)), y: ust - CGFloat(r.height), width: CGFloat(r.width), height: CGFloat(r.height)))
            case .barkod(let cubuk, let metin, let h, let modul, let hiza):
                let x = kenar + bas(hiza, CGFloat(cubuk.count) * modul)
                g.setFillColor(gray: 0, alpha: 1)
                for (k, siyah) in cubuk.enumerated() where siyah { g.fill(CGRect(x: x + CGFloat(k) * modul, y: ust - h, width: modul, height: h)) }
                let yazi = CTLineCreateWithAttributedString(NSAttributedString(string: metin, attributes: [.font: NSFont.monospacedSystemFont(ofSize: 19, weight: .regular), .foregroundColor: NSColor.black]))
                let w = CTLineGetTypographicBounds(yazi, nil, nil, nil)
                g.textMatrix = .identity
                g.textPosition = CGPoint(x: kenar + bas(hiza, CGFloat(w)), y: ust - h - 22)
                CTLineDraw(yazi, g)
            }
            ust -= boy(o)
        }
        g.endPDFPage()
    }
    g.closePDF()
    return cikti as Data
}
