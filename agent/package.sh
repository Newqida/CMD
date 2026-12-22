#!/usr/bin/env bash
# Builds .deb and .rpm packages of the agent, into dist/.
#
#   ./package.sh            every package whose binary is in dist/ (amd64 and arm64, .deb and .rpm)
#   ./package.sh deb        only the .deb
#   ./package.sh rpm        only the .rpm
#
# Why packages at all, when install.sh and `curl … | sh` exist: a fleet is managed by whatever already
# manages packages there — apt, dnf, Satellite, Ansible's package module. Stage 4 of the platform plan asks
# for mass rollout, and piping a script to sh is not how a hundred machines are handled.
#
# What a package does NOT do is enrol the server: enrolment needs a one-time token that only an admin has.
# So the package puts the files in place and says what to run next — three commands, none of which guesses
# anything on the server's behalf:
#
#   apt install ./cmd-agent_<version>_amd64.deb
#   cmd-agent enrol --hub https://cmd.example.com --token cmd-enrol-…
#   systemctl enable --now cmd-agent.timer cmd-agent-disks.timer
#
# The binary lands in /usr/bin here, not in /usr/local/bin where install.sh puts it: /usr/local is for what
# a package manager does not own. The units inside the package are rewritten to match, and that is the only
# difference between the two ways of installing.
set -euo pipefail

# Who the package says it comes from. Nothing here may carry one site's own domain: these packages are
# built from a public repository and end up on other people's machines. A site that wants its own name
# on them sets these two variables.
PACKAGE_MAINTAINER="${CMD_PACKAGE_MAINTAINER:-CMD <noreply@users.noreply.github.com>}"
PACKAGE_HOMEPAGE="${CMD_PACKAGE_HOMEPAGE:-https://github.com/Newqida/CMD}"
cd "$(dirname "${BASH_SOURCE[0]}")"

what="${1:-all}"
version="$(sed -n 's/^const version = "\(.*\)"$/\1/p' main.go)"
[ -n "$version" ] || { echo "could not read the version out of main.go" >&2; exit 1; }
mkdir -p dist

# Every removal this script makes is of a build directory it created itself, inside dist/. Checked rather
# than trusted: a packaging script is run by hand, late, and `rm -rf` deserves a guard that reads itself.
clean_build_dir() {
  local target="$1"
  case "$target" in
    dist/.deb-*|dist/.rpm) ;;
    *) echo "refusing to remove $target — only dist/.deb-* and dist/.rpm are mine" >&2; exit 1 ;;
  esac
  [ -e "$target" ] || return 0
  rm -rf -- "$target"
}

# dpkg-deb and rpmbuild may be on this machine or only in a container, the way build.sh does it with Go.
have_tool() { command -v "$1" >/dev/null; }
in_container() { # $1 image, rest: the command line
  local image="$1"; shift
  docker run --rm -v "$PWD":/work -w /work -e HOME=/tmp "$image" "$@"
}

# the units with the package's own path in them, so a packaged install is consistent with itself
unit_for_package() { # $1 source unit, $2 destination
  sed 's#/usr/local/bin/#/usr/bin/#g' "$1" > "$2"
  chmod 644 "$2"
}

build_deb() { # $1 arch as dpkg names it, $2 arch as the binary is named
  local arch="$1" goarch="$2"
  local binary="dist/cmd-agent-$version-linux-$goarch"
  if [ ! -s "$binary" ]; then
    echo "no $binary — run ./build.sh $goarch first; skipping the $arch .deb"
    return 0
  fi

  local root="dist/.deb-$arch"
  clean_build_dir "$root"
  install -d "$root/DEBIAN" "$root/usr/bin" "$root/usr/lib/systemd/system" \
             "$root/usr/share/cmd-agent" "$root/usr/share/doc/cmd-agent"

  install -m 755 "$binary" "$root/usr/bin/cmd-agent"
  for unit in cmd-agent.service cmd-agent.timer cmd-agent-disks.service cmd-agent-disks.timer cmd-agent-power.service cmd-agent-power.timer cmd-agent-sources.service cmd-vmagent.service; do
    unit_for_package "$unit" "$root/usr/lib/systemd/system/$unit"
  done
  install -m 644 vmagent-scrape.yml "$root/usr/share/cmd-agent/vmagent-scrape.yml"
  # The step the package road was missing. cmd-vmagent.service travels in the package and nothing it needs
  # did, so a packaged server reported its iron and showed no numbers; this is the one command that closes
  # that, and it is shipped beside the unit rather than described in a document nobody has on the server.
  install -m 755 setup-metrics.sh "$root/usr/share/cmd-agent/setup-metrics.sh"
  # Proxmox hosts are Debian, so only the .deb carries this: the one command that lets CMD show and drive
  # the guests through the tunnel. It asks before doing anything (setup-proxmox.sh).
  install -m 755 setup-proxmox.sh "$root/usr/bin/cmd-agent-setup-proxmox"
  # letting the web terminal in: SSH server, the terminal's key, the machine in the hub's list (setup-terminal.sh)
  install -m 755 setup-terminal.sh "$root/usr/bin/cmd-agent-setup-terminal"
  install -m 644 README.md "$root/usr/share/doc/cmd-agent/README.md"
  install -m 644 ../LICENSE "$root/usr/share/doc/cmd-agent/copyright"

  cat > "$root/DEBIAN/control" <<CONTROL
Package: cmd-agent
Version: $version
Architecture: $arch
Maintainer: ${PACKAGE_MAINTAINER}
Section: admin
Priority: optional
Recommends: curl, dmidecode, smartmontools, wireguard-tools
Homepage: ${PACKAGE_HOMEPAGE}
Description: CMD agent - reports a server's inventory to a CMD hub
 Sends an hourly snapshot of the iron (chassis, disks with SMART health,
 physical network cards) and the events between those snapshots. Report-only:
 it accepts no commands from the hub. A static binary with no dependencies.
 .
 The package installs the files; enrolling the server needs a one-time token
 from an admin:
 .
   cmd-agent enrol --hub https://cmd.example.com --token cmd-enrol-...
   systemctl enable --now cmd-agent.timer cmd-agent-disks.timer
 .
 Metrics are a second step on this road, because the package carries no vmagent:
 .
   /usr/share/cmd-agent/setup-metrics.sh
CONTROL

  cat > "$root/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
install -d -m 700 /var/lib/cmd-agent
if command -v systemctl >/dev/null; then systemctl daemon-reload || true; fi
# Not enrolled and not started on purpose: the token belongs to an admin, and a timer that fails every hour
# is worse than one that was never started.
if [ ! -s /var/lib/cmd-agent/token ]; then
  echo "cmd-agent: installed. Next, with a token from CMD (Settings -> Agents):"
  echo "  cmd-agent enrol --hub https://<hub> --token cmd-enrol-..."
  echo "  systemctl enable --now cmd-agent.timer cmd-agent-disks.timer"
  echo "  /usr/share/cmd-agent/setup-metrics.sh   # and for graphs as well as iron"
fi
POSTINST
  chmod 755 "$root/DEBIAN/postinst"

  cat > "$root/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
set -e
if command -v systemctl >/dev/null; then
  systemctl disable --now cmd-agent.timer 2>/dev/null || true
  systemctl disable --now cmd-agent-disks.timer 2>/dev/null || true
  systemctl disable --now cmd-agent-power.timer 2>/dev/null || true
  systemctl disable --now cmd-agent-sources.service 2>/dev/null || true
fi
PRERM
  chmod 755 "$root/DEBIAN/prerm"

  # The token and the client certificate are this server's identity. Removing the package must not throw
  # them away — that is why there is no postrm deleting /var/lib/cmd-agent. Whoever wants the server gone
  # revokes it in CMD, which is the decision that actually matters.
  local out="dist/cmd-agent_${version}_${arch}.deb"
  if have_tool dpkg-deb; then
    dpkg-deb --root-owner-group --build "$root" "$out"
  else
    in_container debian:trixie-slim dpkg-deb --root-owner-group --build "$root" "$out"
  fi
  clean_build_dir "$root"
  ( cd dist && sha256sum "$(basename "$out")" > "$(basename "$out").sha256" )
  echo "built $out ($(du -h "$out" | cut -f1))"
}

build_rpm() { # $1 arch as rpm names it, $2 arch as the binary is named
  local arch="$1" goarch="$2"
  local binary="dist/cmd-agent-$version-linux-$goarch"
  if [ ! -s "$binary" ]; then
    echo "no $binary — run ./build.sh $goarch first; skipping the $arch .rpm"
    return 0
  fi

  local top="dist/.rpm"
  clean_build_dir "$top"
  install -d "$top/BUILD" "$top/RPMS" "$top/SOURCES" "$top/SPECS" \
             "$top/files/usr/bin" "$top/files/usr/lib/systemd/system" "$top/files/usr/share/cmd-agent"
  install -m 755 "$binary" "$top/files/usr/bin/cmd-agent"
  for unit in cmd-agent.service cmd-agent.timer cmd-agent-disks.service cmd-agent-disks.timer cmd-agent-power.service cmd-agent-power.timer cmd-agent-sources.service cmd-vmagent.service; do
    unit_for_package "$unit" "$top/files/usr/lib/systemd/system/$unit"
  done
  install -m 644 vmagent-scrape.yml "$top/files/usr/share/cmd-agent/vmagent-scrape.yml"
  install -m 755 setup-metrics.sh "$top/files/usr/share/cmd-agent/setup-metrics.sh"
  install -m 755 setup-terminal.sh "$top/files/usr/bin/cmd-agent-setup-terminal"
  install -m 644 ../LICENSE "$top/files/LICENSE"

  cat > "$top/SPECS/cmd-agent.spec" <<SPEC
Name:           cmd-agent
Version:        $version
Release:        1%{?dist}
Summary:        CMD agent - reports a server's inventory to a CMD hub
License:        MIT
URL:            ${PACKAGE_HOMEPAGE}
Recommends:     curl
Recommends:     dmidecode
Recommends:     smartmontools
Recommends:     wireguard-tools
# a static Go binary: there is nothing to find, and rpm must not go looking
AutoReqProv:    no
%global _build_id_links none
%global __brp_strip %{nil}
%global __brp_strip_static_archive %{nil}
%global __brp_check_rpaths %{nil}
%global __os_install_post %{nil}

%description
Sends an hourly snapshot of the iron (chassis, disks with SMART health, physical
network cards) and the events between those snapshots. Report-only: it accepts
no commands from the hub. A static binary with no dependencies.

The package installs the files; enrolling the server needs a one-time token from
an admin:

  cmd-agent enrol --hub https://cmd.example.com --token cmd-enrol-...
  systemctl enable --now cmd-agent.timer cmd-agent-disks.timer

Metrics are a second step on this road, because the package carries no vmagent:

  /usr/share/cmd-agent/setup-metrics.sh

And the web terminal, when CMD should be able to open a shell here (it asks first):

  cmd-agent-setup-terminal

%install
mkdir -p %{buildroot}
cp -a %{_topdir}/files/usr %{buildroot}/
install -D -m 644 %{_topdir}/files/LICENSE %{buildroot}%{_datadir}/licenses/cmd-agent/LICENSE

%files
%license %{_datadir}/licenses/cmd-agent/LICENSE
%{_bindir}/cmd-agent
/usr/lib/systemd/system/cmd-agent.service
/usr/lib/systemd/system/cmd-agent.timer
/usr/lib/systemd/system/cmd-agent-disks.service
/usr/lib/systemd/system/cmd-agent-disks.timer
/usr/lib/systemd/system/cmd-agent-power.service
/usr/lib/systemd/system/cmd-agent-power.timer
/usr/lib/systemd/system/cmd-agent-sources.service
/usr/lib/systemd/system/cmd-vmagent.service
%dir %{_datadir}/cmd-agent
%{_datadir}/cmd-agent/vmagent-scrape.yml
%attr(755,root,root) %{_datadir}/cmd-agent/setup-metrics.sh
%attr(755,root,root) %{_bindir}/cmd-agent-setup-terminal

%post
install -d -m 700 /var/lib/cmd-agent
systemctl daemon-reload >/dev/null 2>&1 || true
if [ ! -s /var/lib/cmd-agent/token ]; then
  echo "cmd-agent: installed. Next, with a token from CMD (Settings -> Agents):"
  echo "  cmd-agent enrol --hub https://<hub> --token cmd-enrol-..."
  echo "  systemctl enable --now cmd-agent.timer cmd-agent-disks.timer"
  echo "  /usr/share/cmd-agent/setup-metrics.sh   # and for graphs as well as iron"
fi

%preun
# only on removal, not on an upgrade; the token and the certificate stay either way
if [ \$1 -eq 0 ]; then
  systemctl disable --now cmd-agent.timer >/dev/null 2>&1 || true
  systemctl disable --now cmd-agent-disks.timer >/dev/null 2>&1 || true
  systemctl disable --now cmd-agent-power.timer >/dev/null 2>&1 || true
  systemctl disable --now cmd-agent-sources.service >/dev/null 2>&1 || true
fi

%changelog
SPEC

  if have_tool rpmbuild; then
    rpmbuild --target "$arch" --define "_topdir $PWD/$top" -bb "$top/SPECS/cmd-agent.spec"
  else
    # The last line is not decoration: inside the container this runs as root, so everything it writes
    # belongs to root — and then the `mv` below, and the cleanup after it, fail for whoever ran the script,
    # with the .rpm finished and unreachable a directory away. It hands the output back before leaving.
    in_container almalinux:9 sh -c "dnf install -q -y rpm-build >/dev/null && rpmbuild --target '$arch' --define '_topdir /work/$top' -bb /work/$top/SPECS/cmd-agent.spec && chown -R $(id -u):$(id -g) /work/$top"
  fi

  local built
  built="$(ls -1 "$top"/RPMS/*/cmd-agent-"$version"-1*.rpm 2>/dev/null | tail -1 || true)"
  [ -n "$built" ] || { echo "rpmbuild produced nothing" >&2; return 1; }
  mv "$built" dist/
  local out="dist/$(basename "$built")"
  clean_build_dir "$top"
  ( cd dist && sha256sum "$(basename "$out")" > "$(basename "$out").sha256" )
  echo "built $out ($(du -h "$out" | cut -f1))"
}

case "$what" in
  deb) build_deb amd64 amd64; build_deb arm64 arm64 ;;
  rpm) build_rpm x86_64 amd64; build_rpm aarch64 arm64 ;;
  all) build_deb amd64 amd64; build_deb arm64 arm64; build_rpm x86_64 amd64; build_rpm aarch64 arm64 ;;
  *) echo "usage: ./package.sh [deb|rpm|all]" >&2; exit 1 ;;
esac
