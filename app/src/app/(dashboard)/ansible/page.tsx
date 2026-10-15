import { redirect } from 'next/navigation'

// /ansible консолидировался в /scripts (Ansible playbooks — секция сверху).
// Оставляем redirect чтобы старые bookmarks не 404-ились.
export default function AnsibleRedirect() {
  redirect('/scripts')
}
