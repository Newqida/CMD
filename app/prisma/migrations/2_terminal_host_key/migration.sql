-- Web terminal: a machine may use its own private key from terminal-keys/ (file name).
-- AlterTable
ALTER TABLE "terminal_hosts" ADD COLUMN     "keyFile" TEXT;

