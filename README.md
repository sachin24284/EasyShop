<!--
  Before publishing, fill in the parts this README could not know from the pipeline diagram:
  - <your-org>/<your-repo>, <dockerhub-user>, <image>, <app-name>, <jenkins-host>
  - the paths of your Jenkinsfiles, Prometheus alert rules and Grafana dashboard
  - the list of microservices
  - the alert recipient address
  Search for "<" to find every placeholder.
-->

# EasyShop: DevSecOps & GitOps Pipeline

EasyShop is an e-commerce application built as microservices. This repository's pipeline takes every code change from a developer's laptop to a running, monitored Kubernetes deployment without manual steps, and it refuses to ship code that fails its tests or security checks.

> Code → Build → Scan → Deploy → Monitor → Alert

<p align="center">
  <img src="./easyshop-pipeline.svg" width="100%"
       alt="Animated walkthrough of the EasyShop pipeline: a developer pushes to GitHub, the Jenkins CI job tests, scans and builds an image, the Jenkins CD job updates the Kubernetes manifests, Argo CD deploys them, and Prometheus, Grafana and Alertmanager watch the services and send email alerts.">
</p>

<p align="center"><sub>Follow the glowing dot from git push to alert email. The animation shows the order of the steps. It is an illustration, not a live status feed.</sub></p>

<details>
<summary>Text version of the diagram</summary>

```mermaid
flowchart TD
    dev(["Developer"]) -->|push code| gh["GitHub repository"]
    gh -->|webhook trigger| CI

    subgraph CI["Jenkins CI job: build, test, security, build image"]
        direction LR
        ci1["Pull code"] --> ci2["Unit tests (Jest)"] --> ci3["OWASP Dependency-Check"] --> ci4["SonarQube analysis and quality gate"] --> ci5["Trivy filesystem scan"] --> ci6["Docker build, then Trivy image scan"] --> ci7["Push image to Docker Hub"]
    end

    CI -->|successful CI triggers CD| CD

    subgraph CD["Jenkins CD job: update manifests, deploy"]
        direction LR
        cd1["Jenkins CD job"] --> cd2["Update image tag in k8s/"] --> cd3["Push manifests to GitHub"] -->|pull changes| cd4["Argo CD sync"] -->|deploy| cd5["Kubernetes (easyshop namespace)"]
    end

    CD -->|services expose metrics| MON

    subgraph MON["Monitoring, alerting and observability"]
        direction LR
        m1["Kubernetes services"] --> m2["Prometheus"] --> m3["Grafana"] --> m4["Alertmanager"] --> m5["Email alerts"]
    end
```

</details>

## Contents

- [The short version](#the-short-version)
- [How the pipeline works](#how-the-pipeline-works)
- [What can stop a release](#what-can-stop-a-release)
- [Why GitOps](#why-gitops)
- [Alerts and what they mean](#alerts-and-what-they-mean)
- [Tools used](#tools-used)
- [Setting it up](#setting-it-up)
- [Checking each stage by hand](#checking-each-stage-by-hand)
- [When something fails](#when-something-fails)
- [Repository map](#repository-map)
- [Glossary](#glossary)

## The short version

If you read nothing else, read this.

1. **A developer pushes code to GitHub.** GitHub tells Jenkins straight away through a webhook.
2. **Jenkins checks the code.** It runs the unit tests, scans the code and its dependencies for security problems, builds a Docker image, scans that image too, and pushes it to Docker Hub. This is the CI job.
3. **Jenkins records the new version in Git.** A second job, the CD job, writes the new image tag into the Kubernetes manifests in `k8s/` and pushes that change to GitHub.
4. **Argo CD deploys it.** Argo CD watches the repository, sees the manifests changed, and updates the `easyshop` namespace in Kubernetes to match.
5. **The running system is watched.** Prometheus collects metrics, Grafana shows them on the EasyShop Overview dashboard, and Alertmanager emails the team when something goes wrong.

Nobody deploys by hand, and nothing reaches the cluster without passing the checks.

## How the pipeline works

The step numbers below match the numbers in the diagram.

### Source

| # | Step | What happens |
|---|------|--------------|
| 1 | Developer | Writes a change and pushes it. |
| 2 | GitHub | Stores the source code. A webhook notifies Jenkins about the push. |

### Jenkins CI job: build, test, security, build image

| # | Stage | Tool | What it does |
|---|-------|------|--------------|
| 3 | Start | Jenkins | Pulls the code and starts the pipeline. |
| 4 | Unit tests | Jest | Runs the tests to verify code quality. |
| 5 | Dependency scan | OWASP Dependency-Check | Looks for third-party libraries with known vulnerabilities. |
| 6 | Code analysis | SonarQube | Analyses the code and enforces the quality gate. |
| 7 | Filesystem scan | Trivy | Scans the source code and filesystem for vulnerabilities. |
| 8 | Build and image scan | Docker, Trivy | Builds the Docker image, then scans it. The build fails on a fixable CRITICAL vulnerability. |
| 9 | Publish | Docker Hub | Pushes the image that passed every check. |

### Jenkins CD job: update manifests, deploy

| # | Step | Tool | What it does |
|---|------|------|--------------|
| 10 | Start | Jenkins | Runs only after a successful CI job. |
| 11 | Update image tag | `k8s/` manifests | Writes the new image tag into the Kubernetes manifests. |
| 12 | Commit | GitHub | Pushes the updated manifests. |
| 13 | Sync | Argo CD | Detects the change and syncs it automatically. |
| 14 | Deploy | Kubernetes | Runs the microservices in the `easyshop` namespace. |

### Monitoring, alerting and observability

| # | Step | Tool | What it does |
|---|------|------|--------------|
| 15 | Metrics source | Kubernetes services | Every service exposes application metrics. |
| 16 | Collection | Prometheus | Scrapes metrics from the services, Redis and MongoDB. |
| 17 | Dashboards | Grafana | Shows the metrics on the EasyShop Overview dashboard. |
| 18 | Alert handling | Alertmanager | Groups and routes the alerts that fire. |
| 19 | Notification | Gmail | Delivers alert emails to the team. |

## What can stop a release

Security is part of the pipeline, not a review that happens afterwards. That is the "Sec" in DevSecOps.

| Check | Stops the pipeline when |
|-------|-------------------------|
| Unit tests (Jest) | A test fails. |
| SonarQube quality gate | The code does not meet the quality gate. |
| Trivy image scan | The image contains a CRITICAL vulnerability that has a fix available. |

OWASP Dependency-Check and the Trivy filesystem scan also run on every build. Whether their findings fail the build depends on the thresholds set in the Jenkinsfile.

If CI fails, the CD job never starts, so the version already running in Kubernetes stays untouched.

The deployed workloads are hardened as well:

- Containers run as non-root users.
- NetworkPolicies restrict which services may talk to each other.
- Backups are in place.

## Why GitOps

Jenkins does not deploy to the cluster itself. It only changes files in Git, and Argo CD makes the cluster match those files. That gives the project four things:

- **Git is the single source of truth.** What is in `k8s/` is what runs.
- **Every deployment is a commit.** You can see who changed what, and when.
- **Rollback is a `git revert`.** Argo CD syncs the previous version back.
- **Drift gets noticed.** If the cluster stops matching Git, Argo CD reports the application as out of sync.

## Alerts and what they mean

Alertmanager sends these alerts by email. The exact thresholds are defined in the Prometheus alert rules.

| Alert | In plain words | Where to look first |
|-------|----------------|---------------------|
| `ServiceDown` | A service has stopped responding. | Pod status in the `easyshop` namespace. |
| `HighErrorRate` | Too many requests are failing. | The most recent deployment and the service logs. |
| `HighLatency` | Responses are slower than they should be. | Latency panels in Grafana, then Redis and MongoDB. |
| `HighMemory` | A service is using too much memory. | Memory panels in Grafana and the pod's resource limits. |
| `OrderFailures` | Customers' orders are failing. | Logs of the service that handles orders, and its database connection. |

## Tools used

| Area | Tool | Role |
|------|------|------|
| Source control | GitHub | Holds the application code and the Kubernetes manifests. |
| CI/CD | Jenkins | Runs the CI job and the CD job. |
| Testing | Jest | Unit tests. |
| Dependency security | OWASP Dependency-Check | Finds vulnerable libraries. |
| Code quality | SonarQube | Static analysis and quality gate. |
| Vulnerability scanning | Trivy | Scans the filesystem and the container image. |
| Containers | Docker, Docker Hub | Builds and stores the images. |
| GitOps | Argo CD | Syncs the manifests in Git to the cluster. |
| Runtime | Kubernetes | Runs the microservices. |
| Data | MongoDB, Redis | Used by the services and monitored by Prometheus. |
| Metrics | Prometheus | Collects metrics and evaluates alert rules. |
| Dashboards | Grafana | Visualises the metrics. |
| Alerting | Alertmanager, Gmail | Routes alerts and emails them. |

## Setting it up

You need:

- A Kubernetes cluster and `kubectl` access to it
- Jenkins, with Docker available to its build agent
- A SonarQube server
- A Docker Hub account
- Argo CD installed in the cluster
- Prometheus, Grafana and Alertmanager installed in the cluster
- A Gmail account with an app password for sending alert emails

Then, in order:

1. **Get the code.**

   ```bash
   git clone https://github.com/<your-org>/<your-repo>.git
   cd <your-repo>
   ```

2. **Give Jenkins its credentials.** It needs access to GitHub (to push the manifest update), Docker Hub (to push images) and SonarQube (a token for analysis).
3. **Create the two Jenkins jobs.** One pipeline job for CI and one for CD. The CI job triggers the CD job when it succeeds.
4. **Add the GitHub webhook.** Point it at `https://<jenkins-host>/github-webhook/` so each push starts the CI job.
5. **Create the Argo CD application.** Source: this repository, path `k8s/`. Destination: the `easyshop` namespace. Turn on automated sync.
6. **Wire up monitoring.** Make sure Prometheus scrapes the services, Redis and MongoDB. Import the EasyShop Overview dashboard into Grafana. Configure Alertmanager's email receiver with the address that should get the alerts.
7. **Push a commit** and watch it travel through the pipeline.

## Checking each stage by hand

These commands mirror what the pipeline does, which helps when you are learning the project or reproducing a failure. The Jenkinsfile is the authority on the exact options used.

```bash
# 4. Unit tests
npm test

# 5. Dependency scan (the command is dependency-check.sh if you use the release zip)
dependency-check --project easyshop --scan .

# 7. Filesystem scan
trivy fs .

# 8. Build the image, then fail on fixable CRITICAL vulnerabilities
docker build -t <dockerhub-user>/<image>:<tag> .
trivy image --severity CRITICAL --ignore-unfixed --exit-code 1 <dockerhub-user>/<image>:<tag>

# 13. Has Argo CD synced the application?
argocd app get <app-name>

# 14. Are the microservices running?
kubectl get pods -n easyshop
```

## When something fails

| Symptom | Likely cause | What to do |
|---------|--------------|------------|
| A push does not start the CI job | The webhook is not reaching Jenkins. | Check the webhook's recent deliveries in the GitHub repository settings. |
| CI fails at unit tests | A test is broken. | Run `npm test` locally and fix it. |
| CI fails at the quality gate | SonarQube found issues above the allowed limit. | Open the project in SonarQube and fix what the gate lists. |
| CI waits forever at the quality gate | Jenkins never hears the result. | Check the webhook from SonarQube back to Jenkins. |
| CI fails at the image scan | The image has a fixable CRITICAL vulnerability. | Update the base image or the affected package, then rebuild. |
| The image is pushed but nothing deploys | The CD job did not run, or the manifest commit failed. | Look at the CD job log in Jenkins and the latest commits under `k8s/`. |
| Argo CD shows OutOfSync or Degraded | The manifests are invalid, or the pods cannot start. | Run `argocd app get <app-name>`, then `kubectl describe pod <pod> -n easyshop`. |
| No alert emails arrive | Alertmanager cannot send mail. | Check the Alertmanager logs and the Gmail app password. |

## Repository map

<!-- Extend this with the real layout: service folders, Jenkinsfiles, monitoring config. -->

```text
.
├── k8s/                     Kubernetes manifests that Argo CD deploys. The CD job updates the image tag here.
├── easyshop-pipeline.svg    The animated pipeline diagram at the top of this page.
└── README.md
```

## Glossary

| Term | Meaning |
|------|---------|
| CI (continuous integration) | Automatically testing and building every code change. |
| CD (continuous delivery) | Automatically releasing a change that passed CI. |
| DevSecOps | Building security checks into the delivery pipeline instead of adding them at the end. |
| GitOps | Describing the desired state of the system in Git and letting a tool keep the cluster in line with it. |
| Webhook | An automatic message one system sends another when something happens, such as a push. |
| Quality gate | A set of conditions the code must meet. If it does not, the pipeline stops. |
| Docker image | A packaged, runnable copy of a service with everything it needs. |
| Image tag | The version label of an image. |
| Registry | The place images are stored. Here, Docker Hub. |
| Manifest | A YAML file that tells Kubernetes what to run. |
| Namespace | A named area inside a Kubernetes cluster. EasyShop runs in `easyshop`. |
| Microservice | One small service that does one job. Several of them make up the application. |
| Scrape | Prometheus collecting metrics from a service at regular intervals. |
| CVE | A publicly listed security vulnerability. |
