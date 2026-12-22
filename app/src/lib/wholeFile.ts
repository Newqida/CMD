// Files one part of the hub writes while another reads them: a reader gets the old text or the new one, never half of it.
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'

/** Written beside and put in place in one step. The name of the unfinished one does not end in .json: whoever lists the
 *  folder does not see it. */
export async function writeWhole(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, text, 'utf-8')
    await rename(tmp, path)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {})
    throw e
  }
}

/** What the file says; null — it is not there, or it is not whole. One bad file must not take a page down. */
export async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf-8')) as unknown } catch { return null }
}
