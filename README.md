# DevSecOps & GitOps Project

**EasyShop**: a microservices e-commerce platform delivered through a complete DevSecOps + GitOps pipeline on Kubernetes, with monitoring, alerting and production-style hardening. Everything runs on your laptop (Docker Desktop). AWS is optional.

> GitHub repo name: `EasyShop` | Docker Hub images: `sachin24284/easyshop-*` | Kubernetes namespace: `easyshop`

## Delivery flow

```
Developer ─push─► GitHub ─pull─► Jenkins CI job
                                   ├─ unit tests (Jest)
                                   ├─ OWASP Dependency-Check
                                   ├─ SonarQube analysis + quality gate
                                   ├─ Trivy filesystem scan
                                   ├─ Docker build ─► Trivy image scan (fails on fixable CRITICAL) ─► push to Docker Hub
                                   └─ triggers ─► Jenkins CD job
                                                    └─ updates image tag in k8s/ and pushes to GitHub
GitHub ─pull─► ArgoCD ─deploy─► Kubernetes ─► Prometheus + Grafana ─► Alertmanager ─► Gmail
```

| Diagram step | Where it lives |
|---|---|
| Jenkins CI job | `Jenkinsfile` |
| OWASP, SonarQube, Trivy | stages in `Jenkinsfile`, `sonar-project.properties` |
| Docker build and push | stages in `Jenkinsfile` |
| Trigger Jenkins CD job | `post { success }` in `Jenkinsfile` |
| Jenkins CD job (update image version) | `GitOps/Jenkinsfile` |
| ArgoCD pull and deploy | `argocd/application.yaml` |
| Kubernetes | `k8s/` |
| Prometheus, Grafana | `monitoring/`, `k8s/30-monitoring.yaml` |
| Email notification | Jenkins `mail` step + Alertmanager email |

## Application architecture

```
Browser ─► frontend (unprivileged nginx gateway + UI, security headers)
              ├─► auth :4001      register, login, JWT
              ├─► products :4002  catalog, search, Redis cache, atomic stock reservation
              └─► orders :4003    checkout, calls products (3s timeout), rollback on failure, mock payment
auth/products/orders ─► MongoDB (password)      products ─► Redis (password, LRU cache)
```

Orders take prices from the server, never from the browser. The internal stock endpoint is blocked at the gateway and needs an internal token.

## Production-style hardening included

| Area | What is done |
|---|---|
| API security | Helmet security headers, request body size limit, rate limiting (stricter on login/register), `x-powered-by` removed |
| Authentication | bcrypt password hashing, JWT with expiry, admin-only product management, internal-token-protected stock endpoint |
| Data layer | MongoDB and Redis require passwords, Redis capped at 128 MB with LRU eviction |
| Backups | Nightly `mongodump` CronJob (02:00) to its own volume, 7-day retention |
| Reliability | 2 replicas per service, zero-downtime rolling updates, readiness and liveness probes, graceful shutdown, PodDisruptionBudgets, anti-affinity across nodes, HPA (optional), 3 s timeout on service-to-service calls |
| Container security | Non-root users, read-only root filesystem, all capabilities dropped, no privilege escalation, seccomp, unprivileged nginx, multi-stage images with a health check |
| Network | NetworkPolicies: default deny; only the gateway, orders and Prometheus can reach the APIs; only services can reach MongoDB; only products can reach Redis |
| Testing | Jest + Supertest tests in CI (auth, products, orders) |
| Supply chain | OWASP Dependency-Check, SonarQube quality gate, Trivy file and image scans, Dependabot weekly updates |
| Observability | Prometheus metrics from every service, Redis and MongoDB exporters, Grafana dashboard, 5 alert rules, email alerts |
| GitOps | ArgoCD auto-sync with self-heal and prune, monitoring config stored in Git |

Still to add for a real company (not needed for a portfolio demo): real secret management (Sealed Secrets or AWS Secrets Manager), TLS with cert-manager, a MongoDB replica set, centralised logs (Loki), distributed tracing, a staging environment and a real payment provider.

## Monitoring

- Prometheus scrapes the 3 services plus Redis and MongoDB exporters.
- Grafana auto-loads the *EasyShop Overview* dashboard: up/down, request rate, p95 latency, 5xx rate, orders, revenue, cache hit ratio, CPU, memory, event loop lag.
- Alert rules: ServiceDown, HighErrorRate, HighLatencyP95, HighMemoryUsage, OrderFailuresSpike. Alertmanager emails `sachinbarkade01@gmail.com` (set the Gmail App Password in `monitoring/alertmanager/alertmanager.yml`, then run `node scripts/gen-configmaps.js`; do not commit the real password).

---

## Setup guide (do these in order)

### 0. Put the project on GitHub

Create an **empty public repo** named `EasyShop` under `sachin24284` (ArgoCD needs to read it; keep it public or add repo credentials in ArgoCD), then:

```powershell
cd C:\Users\Sachin.Barkade\Downloads\EasyShop
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/sachin24284/EasyShop.git
git push -u origin main
```


### 1. Quick run with Docker Compose (no Kubernetes, no CI)

```powershell
docker compose up -d --build
```

Shop http://localhost:8080 | Grafana http://localhost:3000 (admin/admin) | Prometheus http://localhost:9090 | Alertmanager http://localhost:9093

Sign up as `admin@easyshop.com` to get the admin role. Stop with `docker compose down`.

### 2. Run on Docker Desktop Kubernetes (no CI, no ArgoCD)

Enable Kubernetes in Docker Desktop, then:

```powershell
.\deploy.ps1
```

Shop http://localhost:30080 | Grafana http://localhost:30300 | Prometheus http://localhost:30090 | Alertmanager http://localhost:30093

### 3. Full pipeline: Jenkins + SonarQube + ArgoCD

First delete the quick-run deployment so ArgoCD can own it: `kubectl delete namespace easyshop`.

**a) Start Jenkins and SonarQube**

```powershell
.\cicd\bootstrap.ps1        # first run creates cicd\.env and stops
```

Edit `cicd\.env` and fill in:
- `DOCKERHUB_TOKEN` (Docker Hub > Account settings > Personal access tokens, read/write)
- `GITHUB_PAT` (GitHub > Settings > Developer settings > token with `repo` scope)
- `GMAIL_APP_PASSWORD` (Google Account > Security > App passwords)

Run it again:

```powershell
.\cicd\bootstrap.ps1
```

This starts SonarQube, creates a token for Jenkins, then builds and starts Jenkins with credentials, email and both jobs preconfigured.

- Jenkins: http://localhost:8081 (admin / `JENKINS_ADMIN_PASSWORD`)
- SonarQube: http://localhost:9000 (admin / admin, change the password when asked)

The first image build downloads Trivy, OWASP Dependency-Check and SonarScanner, so allow several minutes. The first OWASP scan downloads the vulnerability database, which is slow without `NVD_API_KEY`.

**b) Install ArgoCD and connect it to the repo**

```powershell
kubectl create namespace argocd
kubectl apply -n argocd --server-side -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
kubectl apply -f argocd/application.yaml
```

Open the ArgoCD UI:

```powershell
kubectl port-forward svc/argocd-server -n argocd 8443:443
```

Go to https://localhost:8443, user `admin`, password:

```powershell
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | ForEach-Object { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($_)) }
```

**c) Run the pipeline**

In Jenkins, open **EasyShop-CI** and click **Build Now** (it also polls GitHub every 2 minutes). Flow: tests, OWASP, SonarQube, Trivy, Docker build and push, then **EasyShop-CD** starts automatically, commits the new image tag (with `[skip ci]`) and ArgoCD syncs it to Kubernetes. You get an email at `sachinbarkade01@gmail.com` on failure from CI and on success or failure from CD. Then open http://localhost:30080.

### Useful checks

```powershell
kubectl get pods -n easyshop
kubectl get cronjob -n easyshop                       # nightly Mongo backup
kubectl create job --from=cronjob/mongo-backup backup-now -n easyshop   # run a backup now
```

Run the unit tests locally: `cd services\auth; npm install; npm test`.

---

## Troubleshooting

- **SonarQube will not start on Docker Desktop**: run `wsl -d docker-desktop sysctl -w vm.max_map_count=262144`, then start it again.
- **Pods in `ImagePullBackOff` under ArgoCD**: the CI job has to push the images to Docker Hub first (`sachin24284/easyshop-*`), or run `.\deploy.ps1` once to build `:1.0` locally.
- **ArgoCD cannot read the repo**: make the GitHub repo public or add credentials under ArgoCD Settings > Repositories.
- **HPA shows `<unknown>`**: install metrics-server, then remove the `exclude` line from `argocd/application.yaml`.
- **Changed anything in `monitoring/`**: run `node scripts/gen-configmaps.js` and commit the regenerated `k8s/05-monitoring-configmaps.yaml`.
- **Changed service settings in `k8s/gen-apps.js`**: run `node k8s/gen-apps.js` and commit the regenerated `k8s/20-22` files.
- **Trivy fails the build**: a fixable CRITICAL vulnerability was found in an image; update the base image or dependency.

## Project layout

```
services/{auth,products,orders}   Node.js microservices, Dockerfile + Jest tests each
frontend/                         UI + unprivileged nginx gateway
monitoring/                       Prometheus, Alertmanager, Grafana (source of truth)
k8s/                              Kubernetes manifests (ArgoCD deploys this folder)
argocd/application.yaml           GitOps application
cicd/                             Local Jenkins (configured as code) + SonarQube
Jenkinsfile                       CI pipeline
GitOps/Jenkinsfile                CD pipeline
scripts/gen-configmaps.js         builds k8s/05-monitoring-configmaps.yaml
.github/dependabot.yml            weekly dependency updates
docker-compose.yml  deploy.ps1
```

## Later (optional)

AWS: the same `k8s/` manifests run on k3s on one small EC2 instance, or on EKS, with no changes except image names and replacing NodePorts with an Ingress. Ideas to extend: Stripe test payments, TLS with cert-manager, Loki logs, OpenTelemetry tracing, k6 load tests.
