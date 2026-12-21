-- Which set of installer files a server runs, as its agent reports it: how CMD knows that it is behind.
ALTER TABLE "agents" ADD COLUMN "revision" TEXT;
