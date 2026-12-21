import { NextResponse } from 'next/server'
import { bundleFile, bundleRevision, fileStream, PLATFORMS, sha256Of, versionOf } from '@/lib/agentBundle'
import { logger } from '@/lib/logger'

// GET /install/<name> — one file of the agent folder, for the bootstrap at /install.
//
// These shapes, and nothing else exists:
//   cmd-agent-linux-amd64            the binary itself
//   cmd-agent-linux-amd64.sha256     its checksum, to catch a torn download
//   vmagent-linux-amd64.version      the version in its file name, which install.sh expects to see
//   linux-amd64.revision             the name of all of it together, to see whether a server is behind
//   install.sh, cmd-agent.service …  the files that travel beside the binary
//
// The name is matched against a list (lib/agentBundle.ts) and never joined onto a path, so there is no
// "../" to defend against. Public like /install: these are the same files the project publishes with every
// release, and the enrolment token — the actual secret — is not among them.
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  const { file: asked } = await ctx.params

  const platform = PLATFORMS.find((p) => asked === `${p}.revision`)
  const revision = platform ? await bundleRevision(platform) : null
  if (revision) return new Response(revision + '\n', { headers: plain })

  const wantsSum = asked.endsWith('.sha256')
  const wantsVersion = asked.endsWith('.version')
  const key = wantsSum ? asked.slice(0, -'.sha256'.length)
    : wantsVersion ? asked.slice(0, -'.version'.length)
    : asked

  const found = await bundleFile(key)
  if (!found) {
    return NextResponse.json({ error: 'the hub does not serve that' }, { status: 404 })
  }

  if (wantsVersion) {
    return new Response(versionOf(found.name) + '\n', { headers: plain })
  }

  if (wantsSum) {
    return new Response((await sha256Of(found.path)) + '\n', { headers: plain })
  }

  logger.info({ audit: 'agent-install', file: found.name, bytes: found.size }, 'served an install file')
  return new Response(fileStream(found.path), {
    headers: {
      'Content-Type': found.type,
      'Content-Length': String(found.size),
      'Cache-Control': 'no-store',
    },
  })
}

const plain = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
