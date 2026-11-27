# Build images and deploy EasyShop plus monitoring straight to the current kubectl context
# (Docker Desktop Kubernetes). Use this for a quick local run WITHOUT ArgoCD.
# Run from PowerShell:  .\deploy.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$user = 'sachin24284'

# Use whatever tag the manifests currently reference (so local build == what k8s expects)
$tag = ((Select-String -Path k8s/20-auth.yaml -Pattern 'image: .*:(.+)$').Matches[0].Groups[1].Value).Trim()

foreach ($s in 'auth', 'products', 'orders') {
  docker build -t "$user/easyshop-${s}:$tag" "services/$s"
}
docker build -t "$user/easyshop-frontend:$tag" frontend

node scripts/gen-configmaps.js
kubectl apply -f k8s/00-namespace.yaml
kubectl apply -f k8s/01-secret.yaml
kubectl apply -f k8s/05-monitoring-configmaps.yaml
kubectl apply -f k8s/10-mongodb.yaml -f k8s/11-redis.yaml
kubectl apply -f k8s/20-auth.yaml -f k8s/21-products.yaml -f k8s/22-orders.yaml -f k8s/23-frontend.yaml
kubectl apply -f k8s/30-monitoring.yaml
kubectl apply -f k8s/50-networkpolicies.yaml

Write-Host ''
Write-Host 'Shop:          http://localhost:30080'
Write-Host 'Grafana:       http://localhost:30300   (admin / admin)'
Write-Host 'Prometheus:    http://localhost:30090'
Write-Host 'Alertmanager:  http://localhost:30093'
Write-Host 'Watch pods:    kubectl get pods -n easyshop -w'
