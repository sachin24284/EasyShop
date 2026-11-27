FROM jenkins/jenkins:lts-jdk17
USER root

RUN apt-get update && apt-get install -y --no-install-recommends \
      docker.io unzip curl wget git nodejs npm ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Trivy (filesystem + image scans)
RUN curl -sfL https://raw.githubusercontent.com/aquasecurity/trivy/main/contrib/install.sh \
      | sh -s -- -b /usr/local/bin v0.55.0

# OWASP Dependency-Check CLI
RUN curl -fsSL -o /tmp/dc.zip https://github.com/jeremylong/DependencyCheck/releases/download/v10.0.3/dependency-check-10.0.3-release.zip \
    && unzip -q /tmp/dc.zip -d /opt && rm /tmp/dc.zip \
    && chmod +x /opt/dependency-check/bin/dependency-check.sh

# SonarScanner CLI
RUN curl -fsSL -o /tmp/sonar.zip https://binaries.sonarsource.com/Distribution/sonar-scanner-cli/sonar-scanner-cli-6.1.0.4477-linux-x64.zip \
    && unzip -q /tmp/sonar.zip -d /opt && mv /opt/sonar-scanner-* /opt/sonar-scanner && rm /tmp/sonar.zip

ENV PATH=/opt/sonar-scanner/bin:/opt/dependency-check/bin:$PATH

COPY plugins.txt /usr/share/jenkins/ref/plugins.txt
RUN jenkins-plugin-cli -f /usr/share/jenkins/ref/plugins.txt

COPY casc.yaml /var/jenkins_home/casc.yaml
ENV CASC_JENKINS_CONFIG=/var/jenkins_home/casc.yaml
ENV JAVA_OPTS="-Djenkins.install.runSetupWizard=false"

# Runs as root locally so the container can use the host Docker socket
USER root
