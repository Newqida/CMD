// The steps of Setup — plain data, so the server page can check a step name and the client parts can draw them.
export const SETUP_STEPS = ['sources', 'modules', 'hardware', 'network', 'extras'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]
export const isSetupStep = (x: string): x is SetupStep => (SETUP_STEPS as readonly string[]).includes(x)
