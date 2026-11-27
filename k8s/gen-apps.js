// Generates the three service manifests so they stay consistent. Run: node k8s/gen-apps.js
const fs = require('fs');
const path = require('path');

const MONGO_URI = (db) => `mongodb://$(MONGO_USER):$(MONGO_PASSWORD)@mongo:27017/${db}?authSource=admin`;

const apps = [
  ['20-auth.yaml', 'auth', 4001, [['ADMIN_EMAIL', 'admin@easyshop.com']]],
  ['21-products.yaml', 'products', 4002, [['REDIS_URL', 'redis://:$(REDIS_PASSWORD)@redis:6379']]],
  ['22-orders.yaml', 'orders', 4003, [['PRODUCTS_URL', 'http://products:4002']]],
];

const secretEnv = (name, key = name) =>
  `            - name: ${name}\n              valueFrom: { secretKeyRef: { name: easyshop-secrets, key: ${key} } }`;

for (const [file, name, port, extra] of apps) {
  const needsRedis = extra.some(([k]) => k === 'REDIS_URL');
  const extraEnv = extra.map(([k, v]) => `            - { name: ${k}, value: "${v}" }`).join('\n');
  const yaml = `apiVersion: apps/v1
kind: Deployment
metadata: { name: ${name}, namespace: easyshop, labels: { app: ${name} } }
spec:
  replicas: 2
  selector: { matchLabels: { app: ${name} } }
  strategy: { type: RollingUpdate, rollingUpdate: { maxUnavailable: 0, maxSurge: 1 } }
  template:
    metadata: { labels: { app: ${name} } }
    spec:
      securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: RuntimeDefault } }
      affinity:
        podAntiAffinity:
          preferredDuringSchedulingIgnoredDuringExecution:
            - weight: 100
              podAffinityTerm:
                topologyKey: kubernetes.io/hostname
                labelSelector: { matchLabels: { app: ${name} } }
      terminationGracePeriodSeconds: 30
      containers:
        - name: ${name}
          image: sachin24284/easyshop-${name}:1.0
          imagePullPolicy: IfNotPresent
          ports: [{ containerPort: ${port} }]
          securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ["ALL"] } }
          env:
${secretEnv('MONGO_USER')}
${secretEnv('MONGO_PASSWORD')}
${needsRedis ? secretEnv('REDIS_PASSWORD') + '\n' : ''}${secretEnv('JWT_SECRET')}
${secretEnv('INTERNAL_TOKEN')}
            - { name: PORT, value: "${port}" }
            - { name: MONGO_URI, value: "${MONGO_URI('easyshop_' + name)}" }
${extraEnv}
          readinessProbe: { httpGet: { path: /health, port: ${port} }, initialDelaySeconds: 5, periodSeconds: 10 }
          livenessProbe: { httpGet: { path: /health, port: ${port} }, initialDelaySeconds: 20, periodSeconds: 20, failureThreshold: 5 }
          lifecycle: { preStop: { exec: { command: ["sleep", "5"] } } }
          resources: { requests: { cpu: 100m, memory: 128Mi }, limits: { cpu: 500m, memory: 384Mi } }
---
apiVersion: v1
kind: Service
metadata: { name: ${name}, namespace: easyshop, labels: { app: ${name} } }
spec:
  selector: { app: ${name} }
  ports: [{ port: ${port}, targetPort: ${port} }]
---
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata: { name: ${name}, namespace: easyshop }
spec:
  minAvailable: 1
  selector: { matchLabels: { app: ${name} } }
`;
  fs.writeFileSync(path.join(__dirname, file), yaml);
}
console.log('generated', apps.length, 'manifests');
