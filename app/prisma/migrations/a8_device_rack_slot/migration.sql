-- A box narrower than the rack (a mini-PC or a laptop on a shelf, template width 0.25) shares its unit with others:
-- rackSlot says which quarter of the unit it takes, 0–3 from the left as seen from the front. Null — the full width.
ALTER TABLE "devices" ADD COLUMN "rackSlot" INTEGER;
