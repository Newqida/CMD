# cc-runner — runs admin scripts and Ansible playbooks away from the app's secrets (see server.js).
FROM node:24-trixie-slim
# bash scripts commonly use these: ssh, ipmitool, ping, curl; ansible-core pulls in python3
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssh-client ansible-core sshpass ipmitool \
      iputils-ping curl jq \
 && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 1001 runner && useradd --system --uid 1001 --gid runner --create-home runner
WORKDIR /runner
COPY server.js ./server.js
USER runner
EXPOSE 3002
CMD ["node", "server.js"]
