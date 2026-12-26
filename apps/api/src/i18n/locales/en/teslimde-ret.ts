const dict: Record<string, string> = {
  "Geri çevrilen miktarla nedeni birlikte girin.": "Enter the rejected quantity together with its reason.",
  "Geri çevrilen mal için ekrandaki teslim sayısı (receiptCount) gönderilmeli.": "For rejected goods, the number of deliveries shown on screen (receiptCount) must be sent.",
  "Geri çevrilen (%)": "Rejected (%)",
  "Geri çevrilen (TL)": "Rejected (TL)",
  "{no} siparişinde bu mal geri çevrildi. Bağsız kalan miktar bu faturanın onayıyla stoğa girer. Miktar bu siparişin malı değilse onaylayarak devam edin.": "These goods were rejected on order {no}. The unlinked quantity enters stock when this invoice is approved. If the quantity does not belong to this order, confirm to continue.",
  "{no} siparişinde mal geri çevrildi. Koruma açık kalırsa geri çevrilen mal bu faturayla stoğa girmez; fatura bu siparişin malı değilse korumayı kaldırarak devam edin.": "Goods were rejected on order {no}. While protection stays on, the rejected goods do not enter stock with this invoice; if the invoice does not belong to this order, continue by removing the protection.",
  "geri çevrilen mal %{oran}": "rejected goods {oran}%",
};

export default dict;
