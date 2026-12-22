# A fresh Ubuntu machine with what a developer normally has before opening a setup guide.
ARG BASE
FROM $BASE
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      build-essential ca-certificates curl git python3 python3-dev python3-pip python3-venv sudo unzip wget \
 && echo 'APT::Get::Assume-Yes "true";' > /etc/apt/apt.conf.d/90yes
RUN useradd -m -s /bin/bash dev && echo 'dev ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/dev
USER dev
WORKDIR /home/dev
# A new volume takes over the owner of the folder it covers.
RUN mkdir -p .cache/pip
