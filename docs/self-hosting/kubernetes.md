# Kubernetes

!!! warning "Not tested"
    This manifest follows the Kubernetes documentation and the settings that were
    tested with Docker, but it has not been applied to a cluster. Treat it as a
    starting point and review it.

cargopeek is stateless, so it is a plain `Deployment` and a `Service`. You can
run as many replicas as you like; nothing is shared between them.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: cargopeek
spec:
  replicas: 2
  selector:
    matchLabels:
      app: cargopeek
  template:
    metadata:
      labels:
        app: cargopeek
    spec:
      securityContext:
        runAsNonRoot: true
        seccompProfile:
          type: RuntimeDefault
      containers:
        - name: cargopeek
          image: ghcr.io/marcemv90/cargopeek:1.2.3
          ports:
            - containerPort: 8080
          env:
            - name: CARGOPEEK_PRIVATE_HOSTS
              value: "registry.corp.example"
            - name: CARGOPEEK_DISABLE_SEARCH
              value: "true"
          readinessProbe:
            httpGet: { path: /healthz, port: 8080 }
            periodSeconds: 10
          livenessProbe:
            httpGet: { path: /healthz, port: 8080 }
            initialDelaySeconds: 5
            periodSeconds: 30
          resources:
            requests: { cpu: 50m, memory: 64Mi }
            limits: { memory: 256Mi }
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop: ["ALL"]
---
apiVersion: v1
kind: Service
metadata:
  name: cargopeek
spec:
  selector:
    app: cargopeek
  ports:
    - port: 80
      targetPort: 8080
```

Put an Ingress or Gateway in front for TLS and authentication, following the
rules in [Reverse proxy and TLS](reverse-proxy.md): root path, no response
buffering, long timeouts.

## A private certificate authority

Mount the CA bundle from a `ConfigMap` and point `NODE_EXTRA_CA_CERTS` at it:

```yaml
          env:
            - name: NODE_EXTRA_CA_CERTS
              value: /certs/ca.pem
          volumeMounts:
            - name: ca
              mountPath: /certs
              readOnly: true
      volumes:
        - name: ca
          configMap:
            name: corp-ca
```

## Network policy

The gateway has to reach your registries and, unless search is off and your
registries are internal, the internet. If you use `NetworkPolicy`, allow egress
to those destinations and to DNS. Denying egress to everything else is a good
second line of defence next to the checks the gateway makes itself.

## Memory and CPU

The values above are guesses to start from, not measurements. The server streams
layers and holds only a few small static files, so memory should stay low; watch
it under your own load.
