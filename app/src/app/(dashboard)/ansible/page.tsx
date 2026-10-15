import { redirect } from 'next/navigation'

// /ansible was merged into /scripts (Ansible playbooks — the section on top).
// Keep the redirect so old bookmarks do not 404.
export default function AnsibleRedirect() {
  redirect('/scripts')
}
