// The version of CMD that is installed. Taken from package.json at build time, so the running image always
// names the release it was built from: nothing to set by hand, and nothing that can drift from the VERSION
// file — the release commit changes both together.
import pkg from '../../package.json'

export const CMD_VERSION: string = pkg.version
