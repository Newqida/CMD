# Migrations and the order they run in

Prisma applies migrations in the order their folder names sort **as text**, not as numbers. That is why
`10_clients` was wrong: as text, `10` comes right after `0_init` and before `1_equipment_registry`, so on a
fresh install the clients migration ran before the table it refers to existed. An installation that had been
upgrading step by step never noticed — only a first install broke, which is the worst way to find out.

The digits are used up at `9_collector`. **The next migration after it is named `a0_`, then `a1_` … `a9_`,
then `b0_`.** Letters sort after digits, two characters sort without surprises, and the name says the order
it runs in — which is the only thing Prisma reads it for.

Renaming a folder that is already applied somewhere means its row in `_prisma_migrations` has to be renamed
too, or Prisma will see one migration missing and one pending. `a0_clients` was renamed while it existed only
on the stand it was written on; anything already published keeps the name it was published under.
