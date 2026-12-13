# The hub in a virtual machine, or in a cloud

Inside a guest, CMD is an ordinary Linux install — there is no hypervisor-specific anything, and
[hub-linux-docker.md](hub-linux-docker.md) is the whole of it. What a virtual machine adds is that the
hypervisor can do the install for you, through cloud-init, from the distribution's own cloud image.

`deploy/cloud-init/cmd.yaml` is that user data, and it carries no second installer: it fetches
`scripts/bootstrap.sh` and runs it.

```bash
# libvirt / KVM, from a Debian cloud image
virt-install --name cmd --memory 4096 --vcpus 2 --os-variant debian13 \
  --disk size=24,backing_store=/var/lib/libvirt/images/debian-13-genericcloud-amd64.qcow2 \
  --cloud-init user-data=deploy/cloud-init/cmd.yaml --import --noautoconsole
```

```bash
# Proxmox VE, as a VM rather than a container
cp deploy/cloud-init/cmd.yaml /var/lib/vz/snippets/cmd.yaml
qm set <vmid> --cicustom "user=local:snippets/cmd.yaml"
```

On VMware (vSphere 7+ with a cloud image), OpenStack or any cloud, the same file goes in as the instance's
user data.

The machine comes up with CMD installed, `/etc/motd` saying where it is, and the install's own log in
`/var/log/cmd-install.log`. The generated admin password is read once:

```bash
sudo sed -n 's/^ADMIN_PASSWORD=//p' /opt/command-center/.env
```

Putting a password into the user data instead is possible, and the file says why not to.

**Sizing.** Four cores and 4 GB are comfortable; 2 GB is enough to run CMD but not to build it. The disk
wants 24 GB with Docker.

**A ready-made image with CMD inside it** — an OVA, a qcow2 — is not offered. Cloud-init on a
distribution's own image does the same job without anyone having to build, host and trust a multi-gigabyte
artefact, and it stays current by construction, because it installs the latest release at first boot.

## The installer as a container

For a machine that has Docker and nothing else — no clone, no `python3`, no `openssl`:

```bash
docker build -t cmd-installer -f deploy/installer/Dockerfile .     # on a machine that has the tree
docker run --rm -it --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /opt/command-center:/opt/command-center \
  cmd-installer
```

It is `install.sh` in an image. Three things about the way it is run, each load-bearing:

- **The socket** is how it starts the seven containers. It drives the machine's own Docker and runs none of
  its own.
- **The folder is mounted at the same path inside as outside.** Compose paths are resolved by the daemon on
  the host, so a bind mount written as `/opt/command-center` has to mean that on the host too.
- **`--network host`** is not decoration: the installer asks the machine for its own address to offer as the
  one people open CMD at, and at the end it enrols the machine into its own CMD over `127.0.0.1`.
