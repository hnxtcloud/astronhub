FROM python:3.12.12-slim-bookworm

# Static inspection toolchain: msitools provides msiinfo, rpm provides the
# RPM query tool, dpkg-deb ships with dpkg on Debian. No compilers, no
# package managers beyond install time.
# Immutable Debian snapshot fixes the static parser toolchain resolution.
RUN sed -i 's@http://deb.debian.org/debian-security@https://snapshot.debian.org/archive/debian-security/20260901T000000Z@g; s@http://deb.debian.org/debian@https://snapshot.debian.org/archive/debian/20260901T000000Z@g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Check-Valid-Until=false update \
    && apt-get install -y --no-install-recommends msitools rpm \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY inspector/ ./inspector/
RUN python -c 'import json,pathlib,subprocess; pathlib.Path("/app/inspector/toolchain.json").write_text(json.dumps({p: subprocess.check_output(["dpkg-query","-W","-f=${Version}",p],text=True) for p in ["msitools","rpm","dpkg"]}))'


# Non-root, writable only in /tmp; the worker holds no secrets beyond the
# inspector token supplied at runtime.
RUN useradd --system --no-create-home inspector \
    && mkdir -p /tmp/inspector && chown inspector /tmp/inspector
USER inspector

ENV INSPECTOR_WORK_DIR=/tmp/inspector \
    PYTHONUNBUFFERED=1

CMD ["python", "-m", "inspector.worker"]
