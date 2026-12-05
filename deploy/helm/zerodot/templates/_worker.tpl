{{/*
One worker Deployment. Arguments: root, component, pool (name or ""), replicas, concurrency, keda.
Every worker pod has the label zerodot.io/worker, which the sandbox NetworkPolicy allows.
*/}}
{{- define "zerodot.workerDeployment" -}}
{{- $values := .root.Values }}
{{- $grace := div (add (int $values.worker.shutdownGraceMs) 999) 1000 }}
{{- $period := int ($values.worker.terminationGracePeriodSeconds | default (add $grace 30)) }}
{{- if le $period (int $grace) }}
{{- fail "worker.terminationGracePeriodSeconds must be more than worker.shutdownGraceMs in seconds" }}
{{- end }}
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ include "zerodot.fullname" .root }}-{{ .component }}
  labels: {{- include "zerodot.labels" (dict "root" .root "component" .component) | nindent 4 }}
spec:
  {{- if not .keda.enabled }}
  replicas: {{ .replicas }}
  {{- end }}
  selector:
    matchLabels: {{- include "zerodot.selector" (dict "root" .root "component" .component) | nindent 6 }}
  template:
    metadata:
      labels:
        {{- include "zerodot.labels" (dict "root" .root "component" .component) | nindent 8 }}
        zerodot.io/worker: "true"
      annotations: {{- include "zerodot.checksums" .root | nindent 8 }}
    spec:
      {{- include "zerodot.podCommon" .root | nindent 6 }}
      terminationGracePeriodSeconds: {{ $period }}
      containers:
        - name: worker
          image: {{ include "zerodot.image" .root }}
          imagePullPolicy: {{ $values.image.pullPolicy }}
          args: [worker]
          ports: [{ name: http, containerPort: 3001 }]
          {{- include "zerodot.envFrom" .root | nindent 10 }}
          env:
            - { name: SANDBOX_URL, value: "http://{{ include "zerodot.fullname" .root }}-sandbox:3002" }
            - { name: ZERODOT_WORKER_CONCURRENCY, value: {{ .concurrency | int | quote }} }
            - { name: ZERODOT_SHUTDOWN_GRACE_MS, value: {{ $values.worker.shutdownGraceMs | int | quote }} }
            - { name: ZERODOT_WORKER_POOLS, value: {{ .pool | default "default" | quote }} }
          {{- include "zerodot.probes" .root | nindent 10 }}
          {{- include "zerodot.containerSecurity" .root | nindent 10 }}
          {{- include "zerodot.sharedMounts" .root | nindent 10 }}
          resources: {{- toYaml $values.worker.resources | nindent 12 }}
      {{- include "zerodot.sharedVolumes" .root | nindent 6 }}
{{- end -}}

{{/* One KEDA ScaledObject. Arguments: root, component, pool (name or ""), concurrency, keda. */}}
{{- define "zerodot.scaledObject" -}}
{{- if lt (int .keda.minReplicas) 1 }}
{{- fail "keda.minReplicas must be 1 or more" }}
{{- end }}
{{- $fullname := include "zerodot.fullname" .root }}
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata:
  name: {{ $fullname }}-{{ .component }}
  labels: {{- include "zerodot.labels" (dict "root" .root "component" .component) | nindent 4 }}
spec:
  scaleTargetRef:
    name: {{ $fullname }}-{{ .component }}
  minReplicaCount: {{ int .keda.minReplicas }}
  maxReplicaCount: {{ int .keda.maxReplicas }}
  advanced:
    horizontalPodAutoscalerConfig:
      behavior:
        scaleDown:
          stabilizationWindowSeconds: {{ int .keda.scaleDownSeconds }}
  triggers:
    # Every worker reports the count of the whole queue, so ask the Service of these workers,
    # not each pod.
    - type: metrics-api
      metricType: AverageValue
      metadata:
        url: "http://{{ $fullname }}-{{ .component }}.{{ .root.Release.Namespace }}.svc:3001/queue"
        format: json
        valueLocation: {{ if .pool }}pools.{{ .pool }}.backlog{{ else }}runs.backlog{{ end }}
        targetValue: {{ .keda.targetBacklog | default .concurrency | int | quote }}
        aggregateFromKubeServiceEndpoints: "false"
{{- end -}}
