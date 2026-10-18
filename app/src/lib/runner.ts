// Client of cc-runner (runner/server.js): admin bash scripts and Ansible playbooks run there, in a container
// without the app's secrets. The answer is the job's text output ending with `[exit: N]`.
// Aborting `signal` (the browser went away) closes the request, and the runner stops the job.

export type RunnerJob = { kind: 'script'; content: string } | { kind: 'ansible'; name: string }

export async function runnerJob(job: RunnerJob, signal?: AbortSignal): Promise<Response> {
  const url = process.env.RUNNER_URL, token = process.env.RUNNER_TOKEN
  if (!url || !token) return new Response('runner is not configured (RUNNER_URL / RUNNER_TOKEN)', { status: 503 })
  try {
    return await fetch(`${url}/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-runner-token': token },
      body: JSON.stringify(job),
      signal,
    })
  } catch (e) {
    return new Response(`runner unavailable: ${(e as Error).message}`, { status: 502 })
  }
}
