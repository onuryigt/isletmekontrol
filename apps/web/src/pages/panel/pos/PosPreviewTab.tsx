/**
 * POS-1b "Satış ekranı görünümü": seçilen şubenin satış ekranındaki kategori,
 * alt kategori ve ürün ızgarası (görsel, renk, şube fiyatı) salt okunur.
 * Satış ekranının kendi parçaları kullanılır; görünüm birebir aynıdır.
 */
import { Alert, Box, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useRef, useState } from 'react';

import { SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import type { MenuAdmin, SaleCategory, SaleItem } from '../../../lib/pos';
import { ALL, CatalogPane, catalogNav, CategoryRail, filterItems } from '../../pos/CatalogPane';

/** Panel kataloğundan şubenin satış paketindeki görünüm (sunucunun paket kuralları). */
export function previewPackage(menu: MenuAdmin, branchId: string | undefined): { categories: SaleCategory[]; items: SaleItem[] } {
  const categories = menu.categories
    .filter((c) => !c.archived)
    .map((c) => ({ id: c.id, name: c.name, color: c.color, sortOrder: c.sortOrder, parentId: c.parentId, showOnPos: c.showOnPos }));
  const items: SaleItem[] = [];
  for (const i of menu.items) {
    if (i.archived || !i.active) continue;
    if (i.kind === 'SET' && i.setSlots.length === 0) continue;
    const bp = branchId ? i.branchPrices.find((p) => p.branchId === branchId) : undefined;
    if (bp && !bp.available) continue;
    items.push({
      id: i.id,
      categoryId: i.menuCategoryId,
      name: i.name,
      code: i.code,
      barcode: i.barcode,
      price: bp?.price ?? i.price,
      taxRateBp: i.taxRateBp,
      color: i.color,
      sortOrder: i.sortOrder,
      kind: i.kind,
      groupIds: i.optionGroupIds,
      slots: [],
      saleUnit: i.saleUnit,
      imageUrl: i.imageUrl,
      barcodes: i.barcodes,
    });
  }
  items.sort((a, b) => a.sortOrder - b.sortOrder);
  return { categories, items };
}

const NO_TICKET: ReadonlyMap<string, number> = new Map();

export function PosPreviewTab({ menu }: { menu: MenuAdmin }) {
  const ds = useDs();
  const [branchId, setBranchId] = useState(menu.branches[0]?.id ?? '');
  const [category, setCategory] = useState(ALL);
  const [sub, setSub] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const pkg = useMemo(() => previewPackage(menu, branchId || undefined), [menu, branchId]);
  const nav = useMemo(() => catalogNav(pkg.categories), [pkg]);
  const names = useMemo(() => new Map(pkg.categories.map((c) => [c.id, c.name])), [pkg]);
  const visible = useMemo(() => filterItems(pkg.items, category, query, { sub, hidden: nav.hidden }), [pkg, category, query, sub, nav]);
  const hiddenCount = nav.hidden.size;

  return (
    <SectionCard title="Satış ekranı görünümü" subtitle="Kasiyerin göreceği düzen; şube fiyatları ve satışa kapalı ürünler şubeye göre uygulanır. Burada değişiklik yapılmaz.">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ sm: 'center' }}>
        {menu.branches.length > 0 && (
          <TextField select size="small" label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
            {menu.branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <Typography variant="body2" color="text.secondary">
          {pkg.items.length} ürün satışta{hiddenCount ? ` · ${hiddenCount} kategori satış ekranında gizli (ürünleri arama ve barkodla bulunur)` : ''}
        </Typography>
      </Stack>
      {pkg.items.length === 0 ? (
        <Alert severity="info">Bu şubede satışta ürün yok.</Alert>
      ) : (
        <Box
          role="region"
          aria-label="Satış ekranı ön izlemesi"
          sx={{
            height: { xs: 640, md: 560 },
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: '176px minmax(0,1fr)' },
            gridTemplateRows: { xs: 'auto minmax(0,1fr)', md: 'minmax(0,1fr)' },
            border: `1px solid ${ds.line}`,
            borderRadius: 2,
            overflow: 'hidden',
            bgcolor: ds.bg,
          }}
        >
          <CategoryRail
            categories={nav.roots}
            colors={nav.colors}
            value={query ? ALL : category}
            onChange={(id) => {
              setCategory(id);
              setSub(null);
              setQuery('');
            }}
          />
          <CatalogPane
            items={visible}
            allItems={pkg.items}
            colors={nav.colors}
            categoryNames={names}
            query={query}
            onQuery={setQuery}
            onAdd={() => undefined}
            onSearchEnter={() => undefined}
            searchRef={searchRef}
            inTicket={NO_TICKET}
            loading={false}
            error={null}
            nav={nav}
            category={category}
            sub={sub}
            onSub={setSub}
            readOnly
          />
        </Box>
      )}
    </SectionCard>
  );
}
