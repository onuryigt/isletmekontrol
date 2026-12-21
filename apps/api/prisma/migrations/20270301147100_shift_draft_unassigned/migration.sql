-- Kişisi atanmamış taslak vardiya: şablonun kişisiz satırı taslağa "atanmamış" yazılır;
-- onaylanınca açık vardiya olarak yayınlanır.
ALTER TABLE "shift_drafts" ALTER COLUMN "membership_id" DROP NOT NULL;
