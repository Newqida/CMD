import { describe, test, expect, vi, beforeEach } from 'vitest'

// Clients are a label on a site, and the rule that matters is what happens when one is deleted: the sites
// must stay. The database is stood in for; the rules are the subject.
vi.mock('@/lib/prisma', () => {
  const client = {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  }
  return { prisma: { client } }
})

const { prisma } = await import('@/lib/prisma')
const { listClients, createClient, updateClient, deleteClient } = await import('@/lib/clients')

const client = prisma.client as unknown as Record<string, ReturnType<typeof vi.fn>>

beforeEach(() => {
  for (const fn of Object.values(client)) fn.mockReset()
})

describe('clients, the layer above a site', () => {
  test('a new client gets a readable slug from its name', async () => {
    client.findUnique.mockResolvedValue(null)
    client.create.mockImplementation(async ({ data }: { data: { name: string; slug: string } }) => ({
      id: 7, name: data.name, slug: data.slug, notes: null,
    }))
    const made = await createClient({ name: 'ООО Ромашка' })
    expect(made).toEqual({ id: 7, name: 'ООО Ромашка', slug: 'ooo-romashka', notes: null, sites: 0 })
  })

  test('a slug that is taken is refused instead of making a second client with it', async () => {
    client.findUnique.mockResolvedValue({ id: 1 })
    expect(await createClient({ name: 'Acme' })).toEqual({ error: 'slug is taken' })
    expect(client.create).not.toHaveBeenCalled()
  })

  test('a client with no name is refused', async () => {
    expect(await createClient({ name: '   ' })).toEqual({ error: 'name is required' })
  })

  test('deleting a client leaves its sites standing, and says how many lost their label', async () => {
    client.findUnique.mockResolvedValue({ _count: { sites: 3 } })
    client.delete.mockResolvedValue({})
    expect(await deleteClient(4)).toEqual({ ok: true, sites: 3 })
  })

  test('deleting a client that is not there is an error, not a silent success', async () => {
    client.findUnique.mockResolvedValue(null)
    expect(await deleteClient(99)).toEqual({ error: 'no such client' })
    expect(client.delete).not.toHaveBeenCalled()
  })

  test('an update with nothing in it changes nothing', async () => {
    expect(await updateClient(1, {})).toBe(false)
    expect(client.updateMany).not.toHaveBeenCalled()
  })

  test('the list counts the sites of every client', async () => {
    client.findMany.mockResolvedValue([{ id: 1, slug: 'acme', name: 'Acme', notes: null, _count: { sites: 2 } }])
    expect(await listClients()).toEqual([{ id: 1, slug: 'acme', name: 'Acme', notes: null, sites: 2 }])
  })
})
