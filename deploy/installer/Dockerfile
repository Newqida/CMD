# The installer as a container, for a machine that has Docker and nothing else.
#
# Build it on a machine with the tree (or pull it, once a release publishes it):
#   docker build -t cmd-installer -f deploy/installer/Dockerfile .
#
# Then, on the machine CMD is to live on:
#   docker run --rm -it --network host \
#     -v /var/run/docker.sock:/var/run/docker.sock \
#     -v /opt/command-center:/opt/command-center \
#     cmd-installer
#
# --network host is not decoration: the installer asks the machine for its own address to offer as the one
# people will open CMD at, and at the end it enrols the machine into its own CMD over 127.0.0.1. In a
# network of its own, 127.0.0.1 is this container and the address is this container's — both wrong, and
# wrong in a way that only shows up later.
#
# Two mounts and no third. The socket is how it starts the seven containers — it drives the machine's own
# Docker, it does not run a Docker of its own. The folder is mounted **at the same path inside as outside**
# on purpose: compose paths are resolved by the daemon on the host, so a bind mount written as
# /opt/command-center has to mean that on the host as well. Mounting it anywhere else would produce a
# configuration that points at a folder nobody has.
#
# What it does is what ./install.sh does, because it is ./install.sh: the tree is baked in, copied to the
# mounted folder on the first run and the install carries on from there. Nothing about installing CMD is
# written twice; this image only means that a person does not have to clone anything or install python,
# openssl and ssh-keygen on the machine first.
#
# Without questions, as everywhere else:
#   docker run --rm --network host -v /var/run/docker.sock:/var/run/docker.sock -v /opt/command-center:/opt/command-center \
#     -e CMD_NONINTERACTIVE=1 -e CMD_SOURCE=none -e CMD_PORT=48000 cmd-installer
#
# With the published images instead of building them here (a small machine, or no compiler toolchain):
#   … -e CMD_IMAGE_PREFIX=ghcr.io/<owner>/<repository> -e CMD_IMAGE_TAG=latest cmd-installer
FROM debian:13-slim

# The Docker client and compose, not the daemon: the daemon is the machine's own, reached through the
# socket. python3, openssl and openssh-client are what install.sh needs — the same list it would otherwise
# offer to install on the host, which is the point of this image.
#
# Debian's docker-compose is v2 and installs itself as a CLI plugin as well, so `docker compose` — which
# everything in CMD is written as — works here without the link install.sh offers to make on a host. The
# version call at the end is the check that this stays true in a later Debian.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl python3 openssl openssh-client docker-cli docker-compose tar \
 && rm -rf /var/lib/apt/lists/* \
 && docker compose version

# The tree as it was built, under a name that is not the install itself: install.sh copies it into
# /opt/command-center (or CMD_HOME) and re-executes from there, exactly as a clone would.
WORKDIR /src
COPY . /src

# The folder has to be given away to the unprivileged user inside the CMD containers, so this runs as root
# — in a container of its own, with one socket and one folder, which is less than the host root it stands
# in for.
ENV CMD_HOME=/opt/command-center \
    CMD_INSTALL_DEPS=0

ENTRYPOINT ["bash", "/src/install.sh"]
