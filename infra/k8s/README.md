# NUME Kubernetes manifests (Phase 31)

Target shape: managed Postgres (with pgvector) outside the cluster; NUME
server and worker as Deployments; ingress terminates TLS. Secrets come from
External Secrets Operator backed by your cloud KMS/Secrets Manager, never
committed as manifests.

    kubectl apply -f k8s/namespace.yaml
    kubectl create secret generic nume-secrets -n nume --from-env-file=.env   # bootstrap; replace with ESO
    kubectl apply -f k8s/server.yaml -f k8s/worker.yaml

Scaling: the server Deployment has an HPA on CPU (2-6 replicas); the worker
scales on outbox backlog in Phase 32 (KEDA) once the backlog metric is
exposed to the metrics server. Multiple server replicas require the Phase 23
shared_kv rate limiting and a shared ReadWriteMany media volume (or object
storage backend).
