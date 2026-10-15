# CMD Ansible playbooks

Playbooks запускаются из cc-app контейнера через `/ansible` UI или напрямую:
```bash
docker exec cc-app ansible-playbook -i /app/ansible/inventory.yml /app/ansible/playbooks/ping.yml
```

## Формат

Первые 2 строки каждого playbook — комментарии, парсятся UI:
```yaml
# name: Human-readable название
# description: Короткое описание что делает и safe/destructive
---
- name: Playbook
  hosts: all
  ...
```

## Whitelist

`/api/ansible/run` принимает **только** имена файлов из этой папки без расширения
(`.yml`), плюс паттерн `^[a-z][a-z0-9-]*$`. Никакой path traversal.

## SSH ключ

Ключ на CMD: `/opt/command-center/terminal-keys/id_ed25519`. Mount:
`/ansible-keys/id_ed25519` внутри контейнера, mode 600, owner nextjs (1001).

Публичная часть должна быть в `authorized_keys` каждого target-хоста. Сейчас
работают: `proxmox` (<ip>), `gateway` (<ip>). Остальные CT надо
инициализировать вручную (см. INSTALL.md).

## Добавить playbook

1. Создай `playbooks/foo.yml` с header-комментами.
2. Commit + push CMD → CI пересобирает образ (COPY app/ansible включит новый файл).
3. Появится в `/ansible` UI автоматически.
