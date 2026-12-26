# Build the architecture-neutral JAR on the Buildx host. This avoids emulating
# the complete Maven build when the target image is linux/riscv64.
ARG SERVER_BUILD_BASE=eclipse-temurin:21-jdk-alpine
ARG SERVER_RUNTIME_BASE=eclipse-temurin:21-jre-noble
FROM --platform=$BUILDPLATFORM ${SERVER_BUILD_BASE} AS build
ARG BUILDARCH
WORKDIR /app

# Resolve dependencies before copying sources. Keep a seed in the layer for
# builders that import the layer cache without the local cache mount.
COPY pom.xml .
COPY skillhub-domain/pom.xml skillhub-domain/
COPY skillhub-auth/pom.xml skillhub-auth/
COPY skillhub-search/pom.xml skillhub-search/
COPY skillhub-infra/pom.xml skillhub-infra/
COPY skillhub-storage/pom.xml skillhub-storage/
COPY skillhub-notification/pom.xml skillhub-notification/
COPY skillhub-app/pom.xml skillhub-app/
COPY mvnw .
COPY .mvn .mvn
RUN --mount=type=cache,id=skillhub-maven-${BUILDARCH},target=/root/.m2,sharing=locked \
    sed -i 's/\r$//' mvnw && chmod +x mvnw && \
    ./mvnw -B -ntp dependency:go-offline && \
    cp -a /root/.m2 /opt/maven-dependencies

COPY . .
RUN --mount=type=cache,id=skillhub-maven-${BUILDARCH},target=/root/.m2,sharing=locked \
    cp -an /opt/maven-dependencies/. /root/.m2/ && \
    sed -i 's/\r$//' mvnw && chmod +x mvnw && \
    ./mvnw -B -ntp clean package -DskipTests

# ---- Runtime Stage ----
# The Noble variant publishes a linux/riscv64 image; the Alpine JRE currently
# used by this project is limited to amd64 and arm64.
FROM ${SERVER_RUNTIME_BASE}
ARG TARGETARCH
# Keep the Alpine image's numeric IDs so existing storage volumes remain writable.
RUN --mount=type=cache,id=skillhub-apt-archives-${TARGETARCH},target=/var/cache/apt,sharing=locked \
    --mount=type=cache,id=skillhub-apt-lists-${TARGETARCH},target=/var/lib/apt/lists,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean && \
    apt-get update && \
    apt-get -o APT::Keep-Downloaded-Packages=true install -y --no-install-recommends wget git ca-certificates && \
    groupadd --system --gid 101 app && \
    useradd --system --uid 100 --gid app --create-home app
WORKDIR /app

COPY --from=build /app/skillhub-app/target/*.jar app.jar

# Create storage directory and set permissions
RUN mkdir -p /var/lib/skillhub/storage && \
    chown -R app:app /app /var/lib/skillhub/storage

USER app

EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s --retries=12 \
  CMD wget -qO- http://localhost:8080/actuator/health || exit 1

ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-jar", "app.jar"]
