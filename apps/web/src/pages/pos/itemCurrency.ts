import { createContext, useContext } from 'react';

// Ürün seçimi ve alt pencereleri aynı menünün fiyatlarını gösterir.
export const ItemCurrency = createContext<string | undefined>(undefined);
export const useItemCurrency = () => useContext(ItemCurrency);
