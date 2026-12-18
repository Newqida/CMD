# CMD Ansible playbooks

Playbooks run from the cc-app container through the `/ansible` UI or directly:
```bash
docker exec cc-app ansible-playbook -i /app/ansible/inventory.yml /app/ansible/playbooks/ping.yml
```

## Format

The first 2 lines of every playbook are comments parsed by the UI:
```yaml
# name: Human-readable name
# description: Short description of what it does and whether it is safe or destructive
---
- name: Playbook
  hosts: all
  ...
```

## Whitelist

`/api/ansible/run` accepts **only** file names from this folder without the extension
(`.yml`), matching `^[a-z][a-z0-9-]*$`. No path traversal.

## SSH key

Key in CMD: `terminal-keys/id_ed25519`. Mounted as
`/ansible-keys/id_ed25519` inside the container, mode 600, owner nextjs (1001); without Docker systemd
hands it to the runner as a credential. Either way the runner gives it to Ansible as
`ANSIBLE_PRIVATE_KEY_FILE`, so the inventory does not need to name it.

Its public part must be in `authorized_keys` of every target host.
Hosts are listed in your inventory file.
See INSTALL.md.

## Adding a playbook

1. Create `playbooks/foo.yml` with the header comments.
2. Rebuild the image (COPY app/ansible picks up the new file).
3. It appears in the `/ansible` UI automatically.
